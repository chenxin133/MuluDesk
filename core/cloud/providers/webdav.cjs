'use strict'
// 通用 WebDAV 驱动：兼容坚果云、OpenList / AList（可挂载百度/夸克等网盘）、Nextcloud、群晖 NAS 等标准 WebDAV 服务。
// 支持 HTTP Basic 与 Digest 认证、RFC 4918 PROPFIND/MKCOL/PUT/GET/DELETE，单对象上限按 32 MB 分段以适配反向代理与 CDN。
const fsp=require('node:fs/promises')
const crypto=require('node:crypto')
const {SaxesParser}=require('saxes')
const {CloudError,request,sleep}=require('../http.cjs')

const DEFAULT_FOLDER='木录备份'
const PART_SIZE=32*1024*1024 // 32 MB：兼容 Cloudflare 100 MB 与常见反代上传限制，同时支持安全重试
const PROPFIND_LIST='<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/></d:prop></d:propfind>'
const PROPFIND_INFO='<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:quota-used-bytes/><d:quota-available-bytes/></d:prop></d:propfind>'

const cancelled=()=>new CloudError('cancel','已取消')
const check=signal=>{if(signal?.aborted)throw cancelled()}
const drain=res=>res.body?.cancel?.().catch(()=>{})
const retryable=res=>res.status===408||res.status===429||res.status>=500
function safeDecode(s){try{return decodeURIComponent(s)}catch{return s}}
function normPath(p){
  return safeDecode(String(p||'')).replace(/\/{2,}/g,'/').replace(/\/+$/,'')||'/'
}
function cleanFolder(folder){
  if(folder===undefined||folder===null)return DEFAULT_FOLDER
  const raw=String(folder).trim().replace(/\\/g,'/').replace(/^\/+|\/+$/g,'')
  if(!raw)return ''
  const parts=raw.split('/').filter(Boolean)
  if(parts.some(p=>p==='.'||p==='..'||/[\x00-\x1f<>:"|?*]/.test(p)))throw new CloudError('config','远程备份子目录名称无效')
  return parts.join('/')
}
function normalizeConfig({url,username='',password='',folder,label=''}={}){
  const raw=String(url||'').trim()
  if(!raw)throw new CloudError('config','请输入 WebDAV 服务器地址')
  let u
  try{u=new URL(raw)}catch{throw new CloudError('config','WebDAV 地址格式无效，请输入完整的 http:// 或 https:// 地址')}
  if(u.protocol!=='http:'&&u.protocol!=='https:')throw new CloudError('config','WebDAV 地址必须以 http:// 或 https:// 开头')
  if(!u.hostname)throw new CloudError('config','WebDAV 地址缺少主机名')
  let user=String(username||''),pass=String(password||'')
  if(!user&&u.username)user=safeDecode(u.username)
  if(!pass&&u.password)pass=safeDecode(u.password)
  u.username='';u.password='';u.search='';u.hash=''
  u.pathname=u.pathname.replace(/\/{2,}/g,'/').replace(/\/+$/,'')||'/'
  const baseUrl=u.href.replace(/\/+$/,'')
  const sub=cleanFolder(folder)
  const cleanLabel=String(label||'').trim()
  const host=u.host,decodedPath=normPath(u.pathname)
  const defaultName=u.hostname==='dav.jianguoyun.com'
    ? '坚果云'+(user?' · '+user:'')
    : (host+(decodedPath!=='/'?decodedPath:'')+(user?' · '+user:'')).slice(0,72)
  const id=crypto.createHash('sha256').update([baseUrl,sub,user].join('\n')).digest('hex').slice(0,16)
  return {url:baseUrl,username:user,password:pass,folder:sub,label:cleanLabel,name:cleanLabel||defaultName,id}
}
function joinUrl(base,rel,dir=false){
  const segs=String(rel||'').split('/').filter(Boolean).map(s=>encodeURIComponent(s))
  let out=base.replace(/\/+$/,'')
  if(segs.length)out+='/'+segs.join('/')
  if(dir&&!out.endsWith('/'))out+='/'
  return out
}

// 解析 HTTP Digest WWW-Authenticate 头并计算响应头
function parseDigestChallenge(header){
  if(!header)return null
  const idx=header.search(/\bDigest\s+/i)
  if(idx<0)return null
  const rest=header.slice(idx).replace(/^Digest\s+/i,'')
  const out={}
  const re=/([a-zA-Z0-9_-]+)=(?:"([^"]*)"|([^\s,]+))/g
  let m
  while((m=re.exec(rest)))out[m[1].toLowerCase()]=m[2]??m[3]??''
  return out.realm&&out.nonce?out:null
}
function digestHeader(ch,method,urlStr,user,pass,ncNum){
  const algRaw=(ch.algorithm||'MD5').toUpperCase()
  const alg=algRaw.startsWith('SHA-256')?'sha256':'md5'
  const h=s=>crypto.createHash(alg).update(s).digest('hex')
  const u=new URL(urlStr),uri=u.pathname+(u.search||'')
  const ha1=h(`${user}:${ch.realm}:${pass}`)
  const ha2=h(`${method}:${uri}`)
  const qops=String(ch.qop||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean)
  const useAuth=qops.includes('auth')
  const esc=s=>String(s).replace(/\\/g,'\\\\').replace(/"/g,'\\"')
  const parts=[
    `username="${esc(user)}"`,
    `realm="${esc(ch.realm)}"`,
    `nonce="${esc(ch.nonce)}"`,
    `uri="${esc(uri)}"`
  ]
  if(ch.algorithm)parts.push(`algorithm=${ch.algorithm}`)
  if(ch.opaque)parts.push(`opaque="${esc(ch.opaque)}"`)
  if(useAuth){
    const nc=ncNum.toString(16).padStart(8,'0')
    const cnonce=crypto.randomBytes(8).toString('hex')
    const resp=h(`${ha1}:${ch.nonce}:${nc}:${cnonce}:auth:${ha2}`)
    parts.push('qop=auth',`nc=${nc}`,`cnonce="${cnonce}"`,`response="${resp}"`)
  }else{
    const resp=h(`${ha1}:${ch.nonce}:${ha2}`)
    parts.push(`response="${resp}"`)
  }
  return 'Digest '+parts.join(', ')
}

// 解析 RFC 4918 PROPFIND 多状态 XML（兼容 D:/d:/DAV:/默认命名空间）
function parseMultistatus(xml){
  const parser=new SaxesParser({xmlns:true})
  const stack=[],responses=[]
  let cur=null,ps=null,text='',parseErr=null
  const local=tag=>String(tag.local||tag.name||'').toLowerCase()
  const has=name=>stack.includes(name)
  parser.on('error',e=>{if(!parseErr)parseErr=e})
  parser.on('opentag',tag=>{
    const n=local(tag)
    stack.push(n)
    text=''
    if(n==='response'){cur={href:'',propstats:[]};return}
    if(cur&&n==='propstat'){ps={status:'',dir:false,size:null,mtime:0,quotaUsed:null,quotaAvail:null};return}
    if(ps&&n==='collection'&&has('resourcetype'))ps.dir=true
  })
  parser.on('text',s=>{if(cur)text+=s})
  parser.on('cdata',s=>{if(cur)text+=s})
  parser.on('closetag',tag=>{
    const n=local(tag)
    const val=text.trim()
    if(cur&&!ps&&n==='href'&&!cur.href)cur.href=val
    else if(ps){
      if(n==='status'&&!ps.status)ps.status=val
      else if(n==='getcontentlength'&&has('prop')){const num=Number(val);if(Number.isFinite(num)&&num>=0)ps.size=num}
      else if(n==='getlastmodified'&&has('prop')){const t=Date.parse(val);if(Number.isFinite(t))ps.mtime=t}
      else if(n==='quota-used-bytes'&&has('prop')){const num=Number(val);if(Number.isFinite(num)&&num>=0)ps.quotaUsed=num}
      else if(n==='quota-available-bytes'&&has('prop')){const num=Number(val);if(Number.isFinite(num)&&num>=0)ps.quotaAvail=num}
      else if(n==='propstat'){cur.propstats.push(ps);ps=null}
    }
    if(cur&&n==='response'){
      const okStats=cur.propstats.filter(x=>!x.status||/\b200\b/.test(x.status))
      const merged={href:cur.href,dir:false,size:0,mtime:0,quotaUsed:null,quotaAvail:null}
      for(const x of okStats){
        if(x.dir)merged.dir=true
        if(x.size!=null)merged.size=x.size
        if(x.mtime)merged.mtime=x.mtime
        if(x.quotaUsed!=null)merged.quotaUsed=x.quotaUsed
        if(x.quotaAvail!=null)merged.quotaAvail=x.quotaAvail
      }
      if(merged.href)responses.push(merged)
      cur=null;ps=null
    }
    text=''
    stack.pop()
  })
  parser.write(String(xml||'')).close()
  if(parseErr&&!responses.length)throw new CloudError('remote','WebDAV 返回了无法解析的 XML 目录响应',parseErr.message)
  return responses
}

function makeClient({fetchImpl,username,password,retries=4,retryDelay=1000}){
  const basic=(username||password)?'Basic '+Buffer.from(`${username}:${password}`,'utf8').toString('base64'):null
  let digest=null,nc=0
  function backoff(attempt,res){
    const after=Number(res?.headers?.get?.('retry-after'))
    if(after>0&&after<120)return after*1000
    return Math.min(30000,retryDelay*2**attempt)+Math.floor(Math.random()*Math.min(400,retryDelay*0.4))
  }
  async function send(url,{method='GET',headers={},body,signal,timeout=120000,stream=false}={}){
    for(let digestTried=false,attempt=0;;){
      check(signal)
      const auth=digest?digestHeader(digest,method,url,username,password,++nc):basic
      const h={...headers,...(auth?{Authorization:auth}:{})}
      let res
      try{
        res=await request(fetchImpl,url,{method,headers:h,body,signal,timeout,retries:stream?0:retries,shouldRetry:retryable})
      }catch(e){
        if(e.code==='network')throw new CloudError('network',/超时/.test(e.message)?'WebDAV 服务器响应超时，请检查网络连接':'无法连接 WebDAV 服务器：'+(e.detail?.cause?.code||e.detail?.message||e.message),e.detail||e)
        throw e
      }
      if(res.status===401&&(username||password)){
        const ch=parseDigestChallenge(res.headers.get('www-authenticate'))
        if(ch&&(!digestTried||String(ch.stale).toLowerCase()==='true')){
          await drain(res);digest=ch;digestTried=true;continue
        }
      }
      if(stream&&attempt<retries&&retryable(res)){
        await drain(res);await sleep(backoff(attempt++,res),signal);continue
      }
      return res
    }
  }
  return {send}
}

function httpError(res,what,baseUrl){
  const isJgy=/dav\.jianguoyun\.com/i.test(baseUrl||'')
  const tag=`（HTTP ${res.status}）`
  if(res.status===401)return new CloudError('auth','WebDAV 账号或密码不正确'+(isJgy?'（坚果云请使用官网生成的应用密码）':'')+tag)
  if(res.status===403)return new CloudError('auth',`WebDAV 拒绝了${what}操作${tag}`+(isJgy?'（坚果云请先在网页端创建目标文件夹并使用应用密码）':'，请检查账号写入权限'))
  if(res.status===404)return new CloudError('notfound',`WebDAV 上找不到目标路径${tag}`)
  if(res.status===405)return new CloudError('remote',`WebDAV 服务器不允许${what}操作${tag}`+(isJgy?'（坚果云 /dav 根目录不支持直接建目录，请在地址中指定子文件夹）':''))
  if(res.status===409)return new CloudError('remote',`WebDAV 上级目录不存在，无法${what}${tag}`)
  if(res.status===413)return new CloudError('remote',`文件体积超过 WebDAV 服务器或代理的单次上传上限${tag}`)
  if(res.status===429)return new CloudError('rate',`WebDAV 请求过于频繁，请稍后再试${tag}`)
  if(res.status===507)return new CloudError('quota',`WebDAV 空间不足，请清理云端空间后重试${tag}`)
  return new CloudError('remote',`WebDAV ${what}失败${tag}`)
}

// 连接并校验 WebDAV 服务器地址和账号，返回可直接加密保存的账号对象
async function connect({fetch:fetchImpl=globalThis.fetch,url,username='',password='',folder,label='',signal,retries=1}={}){
  const cfg=normalizeConfig({url,username,password,folder,label})
  const {send}=makeClient({fetchImpl,username:cfg.username,password:cfg.password,retries})
  const target=joinUrl(cfg.url,'',true)
  const res=await send(target,{method:'PROPFIND',headers:{Depth:'0','Content-Type':'application/xml; charset=utf-8'},body:PROPFIND_INFO,signal,timeout:30000})
  if(res.status===404){await drain(res);throw new CloudError('config','WebDAV 目录不存在，请确认地址正确（坚果云请先在网页端创建对应文件夹）')}
  if(res.status===405||res.status===501){await drain(res);throw new CloudError('config','该地址不支持 WebDAV 协议，请确认路径完整（例如包含 /dav）')}
  if(res.status!==207&&!res.ok){await drain(res);throw httpError(res,'连接',cfg.url)}
  const text=await res.text()
  if(res.status===207&&text.trim()){
    const items=parseMultistatus(text)
    if(items.length&&!items[0].dir)throw new CloudError('config','该 WebDAV 地址指向的是文件而不是文件夹')
  }
  return {
    provider:'webdav',
    id:cfg.id,
    name:cfg.name,
    tokens:{url:cfg.url,username:cfg.username,password:cfg.password,folder:cfg.folder},
    extra:{url:cfg.url,username:cfg.username,folder:cfg.folder,label:cfg.label}
  }
}

function create({fetch:fetchImpl=globalThis.fetch,account,retries=4,retryDelay=1000,partSize=PART_SIZE}={}){
  const t=account?.tokens||{}
  if(!t.url)throw new CloudError('auth','尚未配置 WebDAV 连接，请先添加 WebDAV 服务')
  const cfg=normalizeConfig({url:t.url,username:t.username||'',password:t.password||'',folder:t.folder??DEFAULT_FOLDER,label:account.extra?.label||account.name||''})
  const rootUrl=cfg.folder?joinUrl(cfg.url,cfg.folder,false):cfg.url
  const {send}=makeClient({fetchImpl,username:cfg.username,password:cfg.password,retries,retryDelay})
  const knownDirs=new Set()
  const inflightDirs=new Map()
  const relClean=rel=>String(rel||'').split('/').filter(Boolean).join('/')
  const urlFor=(rel,dir=false)=>joinUrl(rootUrl,relClean(rel),dir)

  async function dirExists(url,signal){
    const res=await send(url,{method:'PROPFIND',headers:{Depth:'0','Content-Type':'application/xml; charset=utf-8'},body:PROPFIND_LIST,signal,timeout:30000})
    await drain(res)
    return res.status===207||res.ok
  }
  async function mkcolUrl(url,key,signal){
    if(knownDirs.has(key))return
    let p=inflightDirs.get(key)
    if(!p){
      p=(async()=>{
        const res=await send(url,{method:'MKCOL',signal,timeout:30000})
        if(res.status===201||res.status===200||res.status===204){await drain(res);knownDirs.add(key);return}
        if(res.status===405||res.status===301||res.status===302){
          await drain(res)
          if(await dirExists(url,signal)){knownDirs.add(key);return}
          throw httpError(res,'创建目录',cfg.url)
        }
        await drain(res)
        throw httpError(res,'创建目录',cfg.url)
      })().finally(()=>{if(inflightDirs.get(key)===p)inflightDirs.delete(key)})
      inflightDirs.set(key,p)
    }
    await p
  }
  async function ensureDir(dirRel,signal){
    if(cfg.folder){
      let pre=''
      for(const seg of cfg.folder.split('/')){
        pre=pre?pre+'/'+seg:seg
        await mkcolUrl(joinUrl(cfg.url,pre,true),'root:'+pre,signal)
      }
    }
    const clean=relClean(dirRel)
    if(!clean)return
    let acc=''
    for(const seg of clean.split('/')){
      acc=acc?acc+'/'+seg:seg
      await mkcolUrl(urlFor(acc,true),'rel:'+acc,signal)
    }
  }

  return {
    id:'webdav',
    root:rootUrl,
    partSize,
    async info({signal}={}){
      const probe=async url=>{
        const res=await send(url,{method:'PROPFIND',headers:{Depth:'0','Content-Type':'application/xml; charset=utf-8'},body:PROPFIND_INFO,signal,timeout:30000})
        if(res.status===404){await drain(res);return null}
        if(res.status!==207&&!res.ok){await drain(res);throw httpError(res,'查询目录信息',cfg.url)}
        const items=parseMultistatus(await res.text())
        return items[0]||{}
      }
      const hit=(await probe(urlFor('',true)))||(cfg.folder?await probe(joinUrl(cfg.url,'',true)):null)
      if(!hit)throw new CloudError('config','WebDAV 目录不存在，请确认地址正确')
      const used=hit.quotaUsed,avail=hit.quotaAvail
      const total=(used!=null&&avail!=null)?used+avail:null
      return {name:account.name||cfg.name,used:used??null,total,free:avail??null}
    },
    async list(rel,{signal}={}){
      check(signal)
      const reqUrl=urlFor(rel,true)
      const res=await send(reqUrl,{method:'PROPFIND',headers:{Depth:'1','Content-Type':'application/xml; charset=utf-8'},body:PROPFIND_LIST,signal,timeout:60000})
      if(res.status===404){await drain(res);return []}
      if(res.status!==207&&!res.ok){await drain(res);throw httpError(res,'列目录',cfg.url)}
      const items=parseMultistatus(await res.text())
      const reqPath=normPath(new URL(reqUrl).pathname)
      const prefix=reqPath==='/'?'/':reqPath+'/'
      const out=[],seen=new Set()
      items.forEach((item,idx)=>{
        let itemPath
        try{itemPath=normPath(new URL(item.href,reqUrl).pathname)}catch{return}
        if(itemPath===reqPath)return
        let name=''
        if(itemPath.startsWith(prefix)){
          const rest=itemPath.slice(prefix.length)
          if(!rest||rest.includes('/'))return
          name=rest
        }else{
          // 兼容反向代理重写外部路径前缀的场景：首条目录项通常是自身
          if(idx===0&&item.dir)return
          name=itemPath.split('/').filter(Boolean).at(-1)||''
        }
        if(!name||seen.has(name))return
        seen.add(name)
        out.push({name,dir:!!item.dir,size:item.dir?0:Number(item.size)||0,mtime:Number(item.mtime)||0})
      })
      return out
    },
    async put(rel,file,{overwrite=false,signal,onBytes}={}){
      check(signal)
      const clean=relClean(rel)
      if(!clean)throw new CloudError('config','上传路径无效')
      const idx=clean.lastIndexOf('/'),parent=idx<0?'':clean.slice(0,idx)
      const data=await fsp.readFile(file)
      const url=urlFor(clean,false)
      for(let again=0;;again++){
        await ensureDir(parent,signal)
        const res=await send(url,{
          method:'PUT',
          headers:{'Content-Type':'application/octet-stream'},
          body:data,
          signal,
          timeout:120000+Math.ceil(data.length/50)
        })
        if(res.ok||res.status===201||res.status===204){
          await drain(res)
          if(data.length>0)onBytes?.(data.length)
          return {size:data.length}
        }
        if((res.status===409||res.status===404)&&!again){
          await drain(res)
          knownDirs.clear()
          continue
        }
        await drain(res)
        throw httpError(res,'上传文件',cfg.url)
      }
    },
    async get(rel,dest,{signal,onBytes}={}){
      check(signal)
      const clean=relClean(rel)
      if(!clean)throw new CloudError('notfound','WebDAV 上找不到该文件')
      const url=urlFor(clean,false)
      const res=await send(url,{method:'GET',signal,stream:true,timeout:300000})
      if(res.status===404){await drain(res);throw new CloudError('notfound','WebDAV 上找不到文件：'+clean)}
      if(!res.ok){await drain(res);throw httpError(res,'下载文件',cfg.url)}
      const lenHeader=res.headers.get('content-length')
      const encoded=!!res.headers.get('content-encoding')
      const expected=(!encoded&&lenHeader!=null&&lenHeader!=='')?Number(lenHeader):NaN
      const fh=await fsp.open(dest,'w')
      let got=0
      try{
        if(res.body)for await(const chunk of res.body){
          check(signal)
          await fh.write(chunk)
          got+=chunk.length
          onBytes?.(chunk.length)
        }
      }catch(e){
        if(signal?.aborted)throw cancelled()
        if(e instanceof CloudError)throw e
        throw new CloudError('network','WebDAV 下载中断：'+(e.cause?.code||e.message),e)
      }finally{await fh.close()}
      if(Number.isFinite(expected)&&got!==expected)throw new CloudError('network',`WebDAV 下载不完整（${got}/${expected} 字节），请重试`)
    },
    async remove(rels,{signal}={}){
      for(const rel of [].concat(rels||[])){
        check(signal)
        const clean=relClean(rel)
        if(!clean)continue
        const res=await send(urlFor(clean,false),{method:'DELETE',signal,timeout:60000})
        if(res.ok||res.status===204||res.status===404){await drain(res);continue}
        await drain(res)
        throw httpError(res,'删除文件',cfg.url)
      }
    }
  }
}

module.exports={id:'webdav',title:'WebDAV 网盘',connect,create,normalizeConfig,parseMultistatus,PART_SIZE,DEFAULT_FOLDER}
