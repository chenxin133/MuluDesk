'use strict'
// 测试用百度开放平台模拟服务：openapi（授权）、pan（xpan 接口）、pcs（分片上传与下载）各一个本地端口，共享内存状态。
// 真实校验 access_token、User-Agent、分片 MD5、合并大小、rtype 同名策略；可注入频控、HTTP 500、令牌过期、挂起等故障。
const http=require('node:http')
const {createHash,randomBytes}=require('node:crypto')
const md5=b=>createHash('md5').update(b).digest('hex')
const hex=(n=8)=>randomBytes(n).toString('hex')
const BLOCK=4*1024*1024
const EMPTY=md5(Buffer.alloc(0))
const UA='pan.baidu.com'

async function startBaiduMock({appKey='mock-app-key',secretKey='mock-secret',appName='mulu-test',maxLimit=1000,maxDelete=100,
  deviceScript=['authorization_pending','slow_down','ok'],locate=true,uk=3141592653,netdiskName='木录测试账号'}={}){
  const s={files:new Map(),blocks:new Map(),uploads:new Map(),access:new Map(),refresh:new Map(),devices:new Map(),
    links:new Map(),faults:[],log:[],nextId:400000000000001}
  const base=`/apps/${appName}`
  const url={}
  const parentOf=p=>p.slice(0,p.lastIndexOf('/'))||'/'
  const nameOf=p=>p.slice(p.lastIndexOf('/')+1)
  const now=()=>Math.floor(Date.now()/1000)
  function ensureDir(p){
    if(p==='/'||s.files.has(p))return
    ensureDir(parentOf(p))
    s.files.set(p,{fs_id:s.nextId++,isdir:1,size:0,mtime:now(),ctime:now()})
  }
  function putFile(p,data,blocks){
    ensureDir(parentOf(p))
    const f={fs_id:s.nextId++,isdir:0,size:data.length,data,blocks:blocks||splitBlocks(data),mtime:now(),ctime:now()}
    s.files.set(p,f);return f
  }
  function splitBlocks(data){
    if(!data.length)return [EMPTY]
    const out=[]
    for(let o=0;o<data.length;o+=BLOCK)out.push(md5(data.subarray(o,o+BLOCK)))
    return out
  }
  function issue(who=uk){
    const access='AT.'+hex(),refresh='RT.'+hex()
    s.access.set(access,{uk:who,expired:false});s.refresh.set(refresh,who)
    return {access_token:access,refresh_token:refresh,expires_in:2592000,scope:'basic netdisk',session_key:'',session_secret:''}
  }
  function takeFault(op){
    const f=s.faults.find(x=>x.op===op&&x.left>0)
    if(f)f.left--
    return f
  }
  const send=(res,status,body,headers={})=>{
    const text=typeof body==='string'?body:JSON.stringify(body)
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Length':Buffer.byteLength(text),...headers})
    res.end(text)
  }
  const ok=(res,body)=>send(res,200,{errno:0,request_id:Number('9'+Math.floor(Math.random()*1e8)),...body})
  const err=(res,errno,extra={})=>send(res,200,{errno,request_id:1,...extra})
  const pcsErr=(res,code,msg,status=400)=>send(res,status,{error_code:code,error_msg:msg,request_id:1})
  const readBody=req=>new Promise((done,fail)=>{const parts=[];req.on('data',d=>parts.push(d));req.on('end',()=>done(Buffer.concat(parts)));req.on('error',fail)})
  async function formOf(req,buf){
    const type=req.headers['content-type']||''
    if(type.startsWith('multipart/form-data'))return new Response(buf,{headers:{'content-type':type}}).formData()
    return new URLSearchParams(buf.toString('utf8'))
  }
  // 返回 true 表示令牌有效；否则已回复错误
  function auth(res,q,pcs=false){
    const t=s.access.get(q.get('access_token')||'')
    if(t&&!t.expired)return true
    const code=t?111:-6
    if(pcs)pcsErr(res,code,t?'Access token expired':'Access token invalid or no longer valid',401)
    else err(res,code,{errmsg:t?'access token expired':'invalid access token'})
    return false
  }
  const inApp=p=>typeof p==='string'&&(p===base||p.startsWith(base+'/'))

  const routes={
    openapi:{
      '/oauth/2.0/device/code'(req,res,q){
        if(q.get('client_id')!==appKey)return send(res,401,{error:'invalid_client',error_description:'unknown client id'})
        if(q.get('response_type')!=='device_code'||!/netdisk/.test(q.get('scope')||''))return send(res,400,{error:'invalid_request',error_description:'bad params'})
        const code='DC.'+hex()
        s.devices.set(code,{polls:0,done:false})
        ok(res,{device_code:code,user_code:hex(3),verification_url:`${url.openapi}/device`,qrcode_url:`${url.openapi}/device/qrcode/${code}`,expires_in:300,interval:5})
      },
      '/device/qrcode'(req,res){
        const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64')
        res.writeHead(200,{'Content-Type':'image/png','Content-Length':png.length});res.end(png)
      },
      '/oauth/2.0/token'(req,res,q){
        if(q.get('client_id')!==appKey||q.get('client_secret')!==secretKey)return send(res,401,{error:'invalid_client',error_description:'unknown client id'})
        const grant=q.get('grant_type')
        if(grant==='device_token'){
          const d=s.devices.get(q.get('code'))
          if(!d||d.done)return send(res,400,{error:'invalid_grant',error_description:'Invalid device code'})
          const step=deviceScript[Math.min(d.polls++,deviceScript.length-1)]
          if(step!=='ok')return send(res,400,{error:step,error_description:step})
          d.done=true
          return send(res,200,issue())
        }
        if(grant==='refresh_token'){
          const old=q.get('refresh_token'),who=s.refresh.get(old)
          if(who==null)return send(res,400,{error:'invalid_grant',error_description:'refresh token has been used'})
          s.refresh.delete(old)                              // 轮换：旧 refresh_token 只能用一次
          return send(res,200,issue(who))
        }
        send(res,400,{error:'unsupported_grant_type',error_description:'bad grant type'})
      }
    },
    pan:{
      '/rest/2.0/xpan/nas'(req,res,q){
        if(q.get('method')!=='uinfo')return err(res,2)
        if(!auth(res,q))return
        ok(res,{uk:s.access.get(q.get('access_token')).uk,baidu_name:'mulu***',netdisk_name:netdiskName,avatar_url:'https://example.invalid/a.jpg',vip_type:0})
      },
      '/api/quota'(req,res,q){
        if(!auth(res,q))return
        let used=0
        for(const f of s.files.values())used+=f.size
        ok(res,{total:2*1024**4,used,free:2*1024**4-used,expire:false})
      },
      async '/rest/2.0/xpan/file'(req,res,q,body){
        const m=q.get('method')
        if(!auth(res,q))return
        if(m==='list'){
          const dir=q.get('dir')
          if(dir!=='/'&&!s.files.get(dir)?.isdir)return err(res,-9)
          const start=Number(q.get('start')||0),limit=Math.min(Number(q.get('limit')||1000),maxLimit)
          const kids=[...s.files].filter(([p])=>p!=='/'&&parentOf(p)===dir).sort(([a],[b])=>a<b?-1:a>b?1:0)
          return ok(res,{guid:0,guid_info:'',list:kids.slice(start,start+limit).map(([p,f])=>({fs_id:f.fs_id,path:p,server_filename:nameOf(p),size:f.size,
            server_mtime:f.mtime,server_ctime:f.ctime,local_mtime:f.mtime,local_ctime:f.ctime,isdir:f.isdir,category:f.isdir?6:6,md5:f.isdir?undefined:md5(f.data||Buffer.alloc(0))}))})
        }
        const f=await formOf(req,body)
        if(m==='precreate'){
          const path=f.get('path'),size=Number(f.get('size')),rtype=Number(f.get('rtype')||1)
          let blocks
          try{blocks=JSON.parse(f.get('block_list'))}catch{return err(res,2,{errmsg:'block_list'})}
          if(!inApp(path)||path===base)return err(res,-7)
          if(f.get('isdir')!=='0'||f.get('autoinit')!=='1'||!Number.isInteger(size)||size<0||!Array.isArray(blocks))return err(res,2)
          const n=size?Math.ceil(size/BLOCK):1
          if(blocks.length!==n||!blocks.every(b=>/^[0-9a-f]{32}$/.test(b))||!size&&blocks[0]!==EMPTY)return err(res,2,{errmsg:'block_list mismatch'})
          const exists=s.files.get(path)
          if(exists&&rtype===0)return err(res,-8)
          if(exists?.isdir)return err(res,-8)
          const same=[...s.files.values()].find(x=>!x.isdir&&x.size===size&&x.blocks.join()===blocks.join())
          if(same&&(rtype===3||!exists)){                    // 秒传
            const g=putFile(path,same.data,blocks)
            return ok(res,{return_type:2,path,info:{fs_id:g.fs_id,path,size,md5:blocks[0],isdir:0}})
          }
          const uploadid='N1-'+hex()
          s.uploads.set(uploadid,{path,size,blocks,parts:new Map()})
          return ok(res,{path,uploadid,return_type:1,block_list:blocks.map((b,i)=>s.blocks.has(b)?-1:i).filter(i=>i>=0)})
        }
        if(m==='create'){
          const path=f.get('path'),size=Number(f.get('size')),rtype=Number(f.get('rtype')||1),u=s.uploads.get(f.get('uploadid'))
          if(!u||u.path!==path)return err(res,31365,{errmsg:'uploadid invalid'})
          if(u.size!==size||f.get('block_list')!==JSON.stringify(u.blocks))return err(res,2,{errmsg:'block_list mismatch'})
          const missing=u.blocks.findIndex(b=>!s.blocks.has(b))
          if(missing>=0)return err(res,31363,{errmsg:'block miss in superfile2'})
          const data=Buffer.concat(u.blocks.map(b=>s.blocks.get(b)))
          if(data.length!==size)return err(res,31363,{errmsg:'size mismatch'})
          let target=path
          if(s.files.has(path)){
            if(rtype===0)return err(res,-8)
            if(rtype!==3)target=path.replace(/(\.[^./]*)?$/,m=>'_'+now()+m)
          }
          s.uploads.delete(f.get('uploadid'))
          const g=putFile(target,data,u.blocks)
          return ok(res,{fs_id:g.fs_id,md5:md5(data),server_filename:nameOf(target),category:6,path:target,size,ctime:g.ctime,mtime:g.mtime,isdir:0})
        }
        if(m==='filemanager'){
          if(q.get('opera')!=='delete')return err(res,2)
          let list
          try{list=JSON.parse(f.get('filelist'))}catch{return err(res,2)}
          if(!Array.isArray(list)||!list.length||list.length>maxDelete)return err(res,2,{errmsg:'filelist too long'})
          const info=list.map(p=>{
            if(!inApp(p)||!s.files.has(p))return {errno:-9,path:p}
            for(const k of [...s.files.keys()])if(k===p||k.startsWith(p+'/'))s.files.delete(k)
            return {errno:0,path:p}
          })
          return ok(res,{errno:info.some(x=>x.errno)?12:0,info,taskid:0})
        }
        err(res,2,{errmsg:'unknown method'})
      },
      '/rest/2.0/xpan/multimedia'(req,res,q){
        if(q.get('method')!=='filemetas')return err(res,2)
        if(!auth(res,q))return
        let ids
        try{ids=JSON.parse(q.get('fsids')).map(String)}catch{return err(res,2)}
        const list=[]
        for(const [p,f] of s.files)if(ids.includes(String(f.fs_id))){
          const item={fs_id:f.fs_id,filename:nameOf(p),path:p,size:f.size,isdir:f.isdir,category:6,server_mtime:f.mtime}
          if(q.get('dlink')==='1'&&!f.isdir){const sign=hex();s.links.set(sign,f);item.dlink=`${url.pcs}/file/${hex(4)}?fid=${f.fs_id}&dstime=${now()}&sign=${sign}&expires=8h`}
          list.push(item)
        }
        if(!list.length)return err(res,12,{errmsg:'file not exist'})
        ok(res,{list,names:{}})
      }
    },
    pcs:{
      '/rest/2.0/pcs/file'(req,res,q){
        if(q.get('method')!=='locateupload'||!locate)return pcsErr(res,31023,'param error',404)
        if(!auth(res,q,true))return
        send(res,200,{error_code:0,host:'mock',servers:[{server:url.pcs}],bak_servers:[],quic_servers:[],expire:60,request_id:1})
      },
      async '/rest/2.0/pcs/superfile2'(req,res,q,body){
        if(q.get('method')!=='upload'||q.get('type')!=='tmpfile')return pcsErr(res,31023,'param error')
        if(!auth(res,q,true))return
        const u=s.uploads.get(q.get('uploadid'))
        if(!u||u.path!==q.get('path'))return pcsErr(res,31299,'uploadid not exist')
        const i=Number(q.get('partseq'))
        if(!Number.isInteger(i)||i<0||i>=u.blocks.length)return pcsErr(res,31023,'partseq error')
        const file=(await formOf(req,body)).get?.('file')
        if(!file||typeof file.arrayBuffer!=='function')return pcsErr(res,31023,'no file')
        const data=Buffer.from(await file.arrayBuffer())
        const want=i<u.blocks.length-1?BLOCK:u.size-i*BLOCK
        if(data.length!==want)return pcsErr(res,31364,'block size error')
        if(md5(data)!==u.blocks[i])return pcsErr(res,31352,'block md5 mismatch')
        s.blocks.set(u.blocks[i],data);u.parts.set(i,data)
        send(res,200,{md5:u.blocks[i],request_id:1,partseq:String(i),uploadid:q.get('uploadid')})
      },
      '/file'(req,res,q){                                    // dlink：校验 UA 与令牌后 302 到数据地址
        if(req.headers['user-agent']!==UA)return pcsErr(res,31326,'user is not authorized, hitcode:119',403)
        if(!auth(res,q,true))return
        const f=s.links.get(q.get('sign'))
        if(!f||![...s.files.values()].includes(f))return pcsErr(res,31066,'file does not exist',404)
        const key=hex();s.links.set(key,f)
        res.writeHead(302,{Location:`${url.pcs}/cdn/${f.fs_id}?key=${key}`,'Content-Length':0});res.end()
      },
      '/cdn'(req,res,q){
        if(req.headers['user-agent']!==UA)return pcsErr(res,31326,'user is not authorized',403)
        const f=s.links.get(q.get('key'))
        if(!f)return pcsErr(res,31066,'file does not exist',404)
        res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':f.size})
        res.end(f.data)
      }
    }
  }
  const opName=(path,q)=>({'/oauth/2.0/device/code':'device','/oauth/2.0/token':'token','/rest/2.0/xpan/nas':'uinfo','/api/quota':'quota',
    '/rest/2.0/xpan/multimedia':'filemetas','/rest/2.0/pcs/file':'locateupload','/rest/2.0/pcs/superfile2':'superfile2','/file':'download','/cdn':'cdn'}[path]
    ||(q.get('method')==='filemanager'?'delete':q.get('method')))
  function handler(role){
    return async(req,res)=>{
      try{
        const u=new URL(req.url,'http://x'),q=u.searchParams
        const key=Object.keys(routes[role]).find(k=>u.pathname===k||(k==='/file'||k==='/cdn'||k==='/device/qrcode')&&u.pathname.startsWith(k+'/'))
        const body=await readBody(req)
        if(!key)return send(res,404,{error_code:31023,error_msg:'not found: '+u.pathname})
        const op=opName(key,q)
        s.log.push({role,op,method:req.method,ua:req.headers['user-agent'],partseq:q.get('partseq'),size:body.length})
        const fault=takeFault(op)
        if(fault){
          if(fault.kind==='500')return send(res,500,'<html>server error</html>',{'Retry-After':'0.01','Content-Type':'text/html'})
          if(fault.kind==='31034')return role==='pcs'?pcsErr(res,31034,'hit frequency limit',200):send(res,200,{errno:31034,errmsg:'hit frequency limit'},{'Retry-After':'0.01'})
          if(fault.kind==='hang')return
          if(fault.kind==='expire'){const t=s.access.get(q.get('access_token'));if(t)t.expired=true}
          if(fault.kind.startsWith('errno:'))return err(res,Number(fault.kind.slice(6)))
        }
        await routes[role][key](req,res,q,body)
      }catch(e){if(!res.headersSent)send(res,500,{error:String(e.stack||e)})}
    }
  }
  const servers={}
  for(const role of ['openapi','pan','pcs']){
    const srv=http.createServer(handler(role))
    await new Promise(done=>srv.listen(0,'127.0.0.1',done))
    servers[role]=srv;url[role]=`http://127.0.0.1:${srv.address().port}`
  }
  return {
    state:s,endpoints:{...url},credentials:{appKey,secretKey,appName},base,uk,netdiskName,
    issue,
    // 生成一个现成的账号对象（跳过设备码授权）
    account(expiresIn=2592000){const t=issue();return {provider:'baidu',id:String(uk),name:netdiskName,tokens:{access:t.access_token,refresh:t.refresh_token,expiresAt:Date.now()+expiresIn*1000},extra:{}}},
    expire(token){const t=s.access.get(token);if(t)t.expired=true},
    fault(op,kind,times=1){s.faults.push({op,kind,left:times})},
    seed(path,data=Buffer.alloc(0)){return putFile(path,Buffer.from(data))},
    file(path){return s.files.get(path)},
    count(op){return s.log.filter(x=>x.op===op).length},
    async close(){for(const srv of Object.values(servers)){srv.closeAllConnections();await new Promise(done=>srv.close(done))}}
  }
}
module.exports={startBaiduMock,BLOCK,EMPTY}
