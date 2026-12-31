'use strict'
// 百度网盘驱动：xpan 开放平台接口，备份放在 /apps/<应用名>/木录备份 下（网页端显示为「我的应用数据」）。
const fsp=require('node:fs/promises')
const {createHash}=require('node:crypto')
const {CloudError,request,json,form}=require('../http.cjs')

const UA='pan.baidu.com'
const BLOCK=4*1024*1024                       // 普通用户分片固定 4MB，会员也接受 4MB
const EMPTY_MD5='d41d8cd98f00b204e9800998ecf8427e'
const HOSTS={openapi:'https://openapi.baidu.com',pan:'https://pan.baidu.com',pcs:'https://d.pcs.baidu.com'}
const AUTH=new Set([-6,110,111,31045])        // 令牌无效或过期
const QUOTA=new Set([-10,31112])              // 空间不足
const RATE=31034                              // 接口频控
const ROOT='木录备份'
const md5=b=>createHash('md5').update(b).digest('hex')
const cancelled=()=>new CloudError('cancel','已取消')
const check=signal=>{if(signal?.aborted)throw cancelled()}
const codeOf=j=>{const n=Number(j?.errno??j?.error_code??0);return Number.isFinite(n)?n:0}
const hosts=(endpoints={})=>Object.fromEntries(Object.entries({...HOSTS,...endpoints}).map(([k,v])=>[k,String(v).replace(/\/+$/,'')]))
const retryable=async res=>{
  if(res.status===408||res.status===429||res.status>=500)return true
  try{return codeOf(JSON.parse(await res.clone().text()))===RATE}catch{return false}
}
function creds(c,secret=true){
  if(!c?.appKey||secret&&!c.secretKey)throw new CloudError('config','请先填写百度网盘开放平台的 AppKey 和 SecretKey')
  return c
}
function fail(n,j,what){
  const msg=j?.errmsg||j?.error_msg||j?.show_msg||''
  if(AUTH.has(n))return new CloudError('auth','百度网盘登录已失效，请重新授权',j)
  if(n===RATE)return new CloudError('rate','百度网盘请求过于频繁，请稍后再试',j)
  if(QUOTA.has(n))return new CloudError('quota','百度网盘空间不足，请清理网盘或扩容后再试',j)
  if(n===-9||n===31066)return new CloudError('notfound','百度网盘上找不到该文件',j)
  if(n===-8)return new CloudError('remote','百度网盘上已有同名文件（errno -8）',j)
  if(n===-7)return new CloudError('remote','文件名不合法或应用无权访问该目录（errno -7）',j)
  return new CloudError('remote',`百度网盘${what}失败（errno ${n}${msg?'：'+msg:''}）`,j)
}
function oauthFail(j){
  if(j?.error==='invalid_client'||j?.error==='unauthorized_client')return new CloudError('config','百度网盘 AppKey 或 SecretKey 无效，请检查开放平台应用设置',j)
  return new CloudError('remote','百度网盘授权失败（'+(j?.error||'未知错误')+(j?.error_description?'：'+j.error_description:'')+'）',j)
}
async function call(fetchImpl,url,init={}){
  try{
    const res=await request(fetchImpl,url,{...init,headers:{'User-Agent':UA,...init.headers}})
    return {res,j:await json(res)}
  }catch(e){
    if(init.signal?.aborted)throw cancelled()
    if(e instanceof CloudError)throw e
    throw new CloudError('network','网盘连接中断：'+(e.cause?.code||e.message),e)
  }
}
const tokensFrom=(j,old)=>({access:j.access_token,refresh:j.refresh_token||old,expiresAt:Date.now()+(Number(j.expires_in)||2592000)*1000})
async function userInfo(fetchImpl,H,access,signal){
  const {res,j}=await call(fetchImpl,H.pan+'/rest/2.0/xpan/nas?'+form({method:'uinfo',access_token:access}),{signal})
  const n=codeOf(j)
  if(n||!res.ok)throw n?fail(n,j,'读取账号信息'):new CloudError('remote','百度网盘读取账号信息失败（HTTP '+res.status+'）')
  return j
}

// 设备码授权第一步：返回给界面展示的用户码与二维码
async function beginAuth({fetch:fetchImpl,credentials,endpoints,signal}={}){
  const c=creds(credentials,false),H=hosts(endpoints)
  const {j}=await call(fetchImpl,H.openapi+'/oauth/2.0/device/code?'+form({response_type:'device_code',client_id:c.appKey,scope:'basic,netdisk'}),{signal})
  if(!j.device_code)throw oauthFail(j)
  return {deviceCode:j.device_code,userCode:j.user_code,verificationUrl:j.verification_url,qrcodeUrl:j.qrcode_url,
    expiresIn:Number(j.expires_in)||300,interval:Number(j.interval)||5}
}
// 只轮询一次；间隔由调用方控制，收到 slow 时应加大间隔
async function pollAuth({fetch:fetchImpl,credentials,endpoints,deviceCode,signal}={}){
  const c=creds(credentials),H=hosts(endpoints)
  if(!deviceCode)throw new CloudError('config','缺少设备码，请重新开始授权')
  const {j}=await call(fetchImpl,H.openapi+'/oauth/2.0/token?'+form({grant_type:'device_token',code:deviceCode,client_id:c.appKey,client_secret:c.secretKey}),{signal})
  if(!j.access_token){
    const status={authorization_pending:'pending',slow_down:'slow',expired_token:'expired',invalid_grant:'expired',authorization_declined:'denied',access_denied:'denied'}[j.error]
    if(status)return {status}
    throw oauthFail(j)
  }
  const tokens=tokensFrom(j),u=await userInfo(fetchImpl,H,tokens.access,signal)
  return {status:'ok',account:{provider:'baidu',id:String(u.uk),name:u.netdisk_name||u.baidu_name||'百度网盘用户',tokens,
    extra:{scope:j.scope||'',vipType:u.vip_type??null,avatar:u.avatar_url||''}}}
}

function create({fetch:fetchImpl,credentials,account,saveAccount,endpoints,retries=4,listLimit=1000}={}){
  const c=creds(credentials),H=hosts(endpoints)
  if(!c.appName)throw new CloudError('config','请填写百度网盘开放平台的应用名称（AppName）')
  if(!account?.tokens?.access&&!account?.tokens?.refresh)throw new CloudError('auth','请先登录百度网盘')
  const root=`/apps/${c.appName}/${ROOT}`
  const full=rel=>{rel=String(rel||'').replace(/^\/+|\/+$/g,'');return rel?root+'/'+rel:root}
  const parentOf=p=>p.slice(0,p.lastIndexOf('/'))
  const ids=new Map()                         // 完整路径 → fs_id（下载需要）
  let acc=account,refreshing=null

  function refresh(){
    return refreshing||=(async()=>{
      if(!acc.tokens?.refresh)throw new CloudError('auth','百度网盘登录已过期，请重新授权')
      const {j}=await call(fetchImpl,H.openapi+'/oauth/2.0/token?'+form({grant_type:'refresh_token',refresh_token:acc.tokens.refresh,client_id:c.appKey,client_secret:c.secretKey}),{retries})
      if(!j.access_token){
        if(j.error==='invalid_client'||j.error==='unauthorized_client')throw oauthFail(j)
        throw new CloudError('auth','百度网盘登录已过期，请重新授权',j)
      }
      acc={...acc,tokens:tokensFrom(j,acc.tokens.refresh)}   // refresh_token 每次刷新都会轮换，必须保存
      await saveAccount?.(acc)
    })().finally(()=>{refreshing=null})
  }
  async function token(){
    const t=acc.tokens||{}
    if(!t.access||t.expiresAt&&Date.now()>t.expiresAt-300000)await refresh()
    return acc.tokens.access
  }
  // 调用开放平台接口：自动带令牌、频控退避、令牌失效时刷新一次
  async function api(base,path,params,{body,signal,what,ok=[],timeout,retries:r=retries}={}){
    for(let again=false;;again=true){
      check(signal)
      const access=await token()
      check(signal)
      const {res,j}=await call(fetchImpl,base+path+'?'+form({...params,access_token:access}),
        {method:body?'POST':'GET',body,signal,timeout,retries:r,shouldRetry:retryable})
      const n=codeOf(j)
      if(!n&&res.ok||ok.includes(n))return j
      if(AUTH.has(n)&&!again){if(acc.tokens.access===access)await refresh();continue}
      throw n?fail(n,j,what):new CloudError('remote',`百度网盘${what}失败（HTTP ${res.status}）`)
    }
  }
  async function listAll(dir,signal){
    const out=[]
    for(let start=0;;){
      const j=await api(H.pan,'/rest/2.0/xpan/file',{method:'list',dir,order:'name',start,limit:listLimit},{signal,what:'列目录',ok:[-9]})
      if(codeOf(j)===-9)return out
      const page=Array.isArray(j.list)?j.list:[]
      for(const x of page){
        const name=x.server_filename??String(x.path).split('/').at(-1)
        if(Number(x.isdir)!==1)ids.set(dir+'/'+name,x.fs_id)
        out.push({name,dir:Number(x.isdir)===1,size:Number(x.size)||0,mtime:(Number(x.server_mtime)||0)*1000})
      }
      start+=page.length
      if(!page.length||page.length<listLimit)return out
    }
  }
  async function uploadHost(path,uploadid,signal){
    try{
      const j=await api(H.pcs,'/rest/2.0/pcs/file',{method:'locateupload',appid:250528,path,uploadid,upload_version:'2.0'},{signal,what:'获取上传地址',retries:1})
      const list=(Array.isArray(j.servers)?j.servers:[]).map(s=>String(s?.server||'').replace(/\/+$/,''))
      const s=list.find(s=>s.startsWith('https://'))||list.find(s=>s.startsWith('http://')&&H.pcs.startsWith('http://'))
      if(s)return s
    }catch(e){if(e.code==='cancel'||e.code==='auth')throw e}
    return H.pcs
  }
  async function readAt(fh,pos,len){
    const buf=Buffer.alloc(len)
    let got=0
    while(got<len){const {bytesRead}=await fh.read(buf,got,len-got,pos+got);if(!bytesRead)break;got+=bytesRead}
    if(got<len)throw new CloudError('config','本地文件在上传过程中发生了变化，请重试')
    return buf
  }
  // 下载前找到 fs_id：先用缓存，缓存失效时重新列父目录
  async function locate(path,rel,signal){
    let cached=ids.has(path)
    for(;;){
      if(!ids.has(path))await listAll(parentOf(path),signal)
      const id=ids.get(path)
      if(id==null)throw new CloudError('notfound','百度网盘上找不到文件：'+rel)
      let meta
      try{
        const j=await api(H.pan,'/rest/2.0/xpan/multimedia',{method:'filemetas',fsids:[id],dlink:1},{signal,what:'获取下载地址'})
        meta=(Array.isArray(j.list)?j.list:[]).find(x=>String(x.fs_id)===String(id))
      }catch(e){if(!cached||!['remote','notfound'].includes(e.code))throw e}
      if(meta?.dlink)return meta
      ids.delete(path)
      if(!cached)throw new CloudError('notfound','百度网盘上找不到文件：'+rel)
      cached=false
    }
  }
  async function remaining(paths,signal){
    const left=[]
    for(const dir of new Set(paths.map(parentOf))){
      const names=new Set((await listAll(dir,signal)).map(x=>x.name))
      left.push(...paths.filter(p=>parentOf(p)===dir&&names.has(p.slice(dir.length+1))))
    }
    return left
  }

  return {
    id:'baidu',root,
    get account(){return acc},
    async info({signal}={}){
      const j=await api(H.pan,'/api/quota',{checkfree:1,checkexpire:1},{signal,what:'查询容量'}).catch(e=>{if(e.code==='remote')return null;throw e})
      const num=v=>v==null||!Number.isFinite(Number(v))?null:Number(v)
      return {name:acc.name||'',used:num(j?.used),total:num(j?.total)}
    },
    list(rel,{signal}={}){return listAll(full(rel),signal)},
    async put(rel,file,{overwrite=false,signal,onBytes}={}){
      const path=full(rel)
      if(path===root)throw new CloudError('config','需要文件路径')
      check(signal)
      const fh=await fsp.open(file,'r')
      try{
        const size=(await fh.stat()).size,blocks=[]
        for(let off=0;off<size;off+=BLOCK){check(signal);blocks.push(md5(await readAt(fh,off,Math.min(BLOCK,size-off))))}
        if(!size)blocks.push(EMPTY_MD5)     // 空文件：block_list 为空内容的 MD5
        const rtype=overwrite?3:0          // 3 覆盖同名；0 不重命名，同名时报错
        const pre=await api(H.pan,'/rest/2.0/xpan/file',{method:'precreate'},{body:form({path,size,isdir:0,autoinit:1,rtype,block_list:blocks}),signal,what:'准备上传'})
        let sent=0
        const tick=n=>{if(n>0){sent+=n;onBytes?.(n)}}
        ids.delete(path)
        if(Number(pre.return_type)===2){
          if(pre.info?.fs_id!=null)ids.set(pre.info.path||path,pre.info.fs_id)
        }else{                             // 2 表示秒传已完成
          if(!pre.uploadid)throw new CloudError('remote','百度网盘没有返回上传编号（uploadid）',pre)
          const want=Array.isArray(pre.block_list)&&pre.block_list.length?pre.block_list.map(Number):blocks.map((_,i)=>i)
          const host=await uploadHost(path,pre.uploadid,signal)
          for(const i of want){
            check(signal)
            if(!(i>=0&&i<blocks.length))throw new CloudError('remote','百度网盘返回了无效的分片序号：'+i,pre)
            const len=Math.min(BLOCK,size-i*BLOCK),body=new FormData()
            body.append('file',new Blob([await readAt(fh,i*BLOCK,len)]),'blob')
            await api(host,'/rest/2.0/pcs/superfile2',{method:'upload',type:'tmpfile',path,uploadid:pre.uploadid,partseq:i},{body,signal,what:'上传分片',timeout:300000})
            tick(len)
          }
          const done=await api(H.pan,'/rest/2.0/xpan/file',{method:'create'},{body:form({path,size,isdir:0,rtype,uploadid:pre.uploadid,block_list:blocks}),signal,what:'合并文件'})
          if(done.size!=null&&Number(done.size)!==size)throw new CloudError('remote',`百度网盘合并后的文件大小不一致（${done.size}/${size}）`,done)
          if(done.fs_id!=null)ids.set(done.path||path,done.fs_id)
        }
        tick(size-sent)
      }finally{await fh.close()}
    },
    async get(rel,dest,{signal,onBytes}={}){
      const path=full(rel)
      const meta=await locate(path,rel,signal),size=Number(meta.size)
      for(let again=false;;again=true){
        check(signal)
        const url=meta.dlink+(meta.dlink.includes('?')?'&':'?')+'access_token='+encodeURIComponent(await token())
        let res
        try{res=await request(fetchImpl,url,{headers:{'User-Agent':UA},signal,retries,timeout:120000+Math.ceil((size||0)/10.24)})}
        catch(e){if(signal?.aborted)throw cancelled();throw e}
        if(!res.ok){
          const j=await json(res).catch(()=>({}))
          const n=codeOf(j)
          if(AUTH.has(n)&&!again){await refresh();continue}
          if(res.status===404||n===31066||n===-9){ids.delete(path);throw new CloudError('notfound','百度网盘上找不到文件：'+rel)}
          throw n?fail(n,j,'下载'):new CloudError('remote','百度网盘下载失败（HTTP '+res.status+'）')
        }
        const out=await fsp.open(dest,'w')
        let got=0
        try{
          if(res.body)for await(const chunk of res.body){
            check(signal)
            await out.write(chunk)
            got+=chunk.length;onBytes?.(chunk.length)
          }
        }catch(e){
          if(signal?.aborted)throw cancelled()
          if(e instanceof CloudError)throw e
          throw new CloudError('network','下载中断：'+(e.cause?.code||e.message),e)
        }finally{await out.close()}
        if(Number.isFinite(size)&&got!==size)throw new CloudError('network',`下载不完整（${got}/${size} 字节），请重试`)
        return
      }
    },
    async remove(rels,{signal}={}){
      const paths=[...new Set([].concat(rels||[]).map(full))].filter(p=>p!==root)
      for(let i=0;i<paths.length;i+=100){
        const batch=paths.slice(i,i+100)
        const j=await api(H.pan,'/rest/2.0/xpan/file',{method:'filemanager',opera:'delete'},{body:form({async:0,filelist:batch}),signal,what:'删除文件',ok:[12,-9]})
        if(codeOf(j)){                      // 12 部分失败：已不存在（-9）的忽略
          const info=Array.isArray(j.info)?j.info:[]
          const bad=info.find(x=>codeOf(x)&&codeOf(x)!==-9)
          if(bad)throw fail(codeOf(bad),bad,'删除文件')
          if(!info.length&&codeOf(j)!==-9&&(await remaining(batch,signal)).length)throw fail(codeOf(j),j,'删除文件')
        }
        for(const p of batch)ids.delete(p)
      }
    }
  }
}

module.exports={id:'baidu',title:'百度网盘',beginAuth,pollAuth,create,BLOCK,EMPTY_MD5}
