'use strict'
// 测试用 Google OAuth + Drive v3 模拟服务：支持本机回环授权、PKCE S256 校验、令牌刷新、
// Drive files.list（含 q 解析与分页）、文件夹创建、可续传上传（POST/PATCH + PUT 分块 + 308 + Range 查询）、alt=media、DELETE、about。
const http=require('node:http')
const {createHash,randomBytes}=require('node:crypto')
const FOLDER='application/vnd.google-apps.folder'
const hex=(n=8)=>randomBytes(n).toString('hex')
const s256=v=>createHash('sha256').update(v).digest('base64url')

function parseQ(q){
  const conds=[]
  // 支持 name='...'、mimeType='...'、'ID' in parents、trashed=false
  const re=/name\s*=\s*'((?:\\.|[^'])*)'|mimeType\s*=\s*'((?:\\.|[^'])*)'|'((?:\\.|[^'])*)'\s+in\s+parents|trashed\s*=\s*(true|false)/g
  let m
  const unescape=s=>s.replace(/\\(.)/g,'$1')
  while((m=re.exec(q||''))){
    const [,name,mime,parent,trashed]=m
    if(name!=null)conds.push(f=>f.name===unescape(name))
    else if(mime!=null)conds.push(f=>f.mimeType===unescape(mime))
    else if(parent!=null)conds.push(f=>(f.parents||[]).includes(unescape(parent)))
    else if(trashed!=null)conds.push(f=>Boolean(f.trashed)===(trashed==='true'))
  }
  return f=>conds.every(fn=>fn(f))
}

async function startGDriveMock({clientId='mock-google-client',clientSecret='mock-google-secret',email='mulu@example.com',
  maxPageSize=1000,authOutcome='ok',quotaLimit=15*1024**3}={}){
  const s={files:new Map(),sessions:new Map(),codes:new Map(),access:new Map(),refresh:new Map(),faults:[],log:[],seq:1}
  let baseUrl=''
  const nowIso=()=>new Date(Date.now()+s.seq++).toISOString()
  function issue(who=email,includeRefresh=true){
    const access='ya29.'+hex(),refresh=includeRefresh?'1//'+hex():undefined
    s.access.set(access,{email:who,expired:false})
    if(refresh)s.refresh.set(refresh,who)
    return {access_token:access,...(refresh?{refresh_token:refresh}:{}),expires_in:3600,token_type:'Bearer',scope:'https://www.googleapis.com/auth/drive.file'}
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
  const gerr=(res,status,reason,message,headers={})=>send(res,status,{error:{code:status,message:message||reason,errors:[{reason,message:message||reason}]}},headers)
  const readBody=req=>new Promise((done,fail)=>{const parts=[];req.on('data',d=>parts.push(d));req.on('end',()=>done(Buffer.concat(parts)));req.on('error',fail)})
  function auth(req,res){
    const m=/^Bearer\s+(.+)$/i.exec(req.headers.authorization||'')
    const t=m&&s.access.get(m[1])
    if(t&&!t.expired)return t
    gerr(res,401,'authError','Invalid Credentials')
    return null
  }
  function metaOf(f){
    return {id:f.id,name:f.name,mimeType:f.mimeType,parents:f.parents,trashed:!!f.trashed,size:f.mimeType===FOLDER?undefined:String(f.data.length),createdTime:f.createdTime,modifiedTime:f.modifiedTime}
  }
  function makeFile({name,mimeType='application/octet-stream',parents=['root'],data=Buffer.alloc(0)}){
    const id='gd_'+hex(6),t=nowIso()
    const f={id,name,mimeType,parents:[...parents],trashed:false,data:Buffer.from(data),createdTime:t,modifiedTime:t}
    s.files.set(id,f);return f
  }

  const server=http.createServer(async(req,res)=>{
    try{
      const u=new URL(req.url,'http://x'),q=u.searchParams
      const body=await readBody(req)
      const op=(()=>{
        if(u.pathname==='/o/oauth2/v2/auth')return 'auth'
        if(u.pathname==='/token')return 'token'
        if(u.pathname==='/drive/v3/about')return 'about'
        if(u.pathname==='/upload/session')return 'chunk'
        if(u.pathname.startsWith('/upload/drive/v3/files'))return 'upload-init'
        if(u.pathname==='/drive/v3/files'&&req.method==='GET')return 'list'
        if(u.pathname==='/drive/v3/files'&&req.method==='POST')return 'create'
        if(u.pathname.startsWith('/drive/v3/files/')&&req.method==='GET'&&q.get('alt')==='media')return 'download'
        if(u.pathname.startsWith('/drive/v3/files/')&&req.method==='GET')return 'get-meta'
        if(u.pathname.startsWith('/drive/v3/files/')&&req.method==='DELETE')return 'delete'
        return 'other'
      })()
      s.log.push({op,method:req.method,path:u.pathname,range:req.headers['content-range']||'',size:body.length})
      const fault=takeFault(op)
      if(fault){
        if(fault.kind==='500')return gerr(res,500,'backendError','Backend Error',{'Retry-After':'0.01'})
        if(fault.kind==='429')return gerr(res,429,'rateLimitExceeded','Rate Limit',{'Retry-After':'0.01'})
        if(fault.kind==='403-rate')return gerr(res,403,'userRateLimitExceeded','User Rate Limit',{'Retry-After':'0.01'})
        if(fault.kind==='quota')return gerr(res,403,'storageQuotaExceeded','Storage quota exceeded')
        if(fault.kind==='drop'){req.socket.destroy();return}
        if(fault.kind==='expire'){
          const m=/^Bearer\s+(.+)$/i.exec(req.headers.authorization||'')
          if(m&&s.access.has(m[1]))s.access.get(m[1]).expired=true
        }
      }

      // OAuth 授权页：直接 302 回调
      if(u.pathname==='/o/oauth2/v2/auth'){
        if(q.get('client_id')!==clientId)return send(res,400,{error:'invalid_client'})
        const redirect=q.get('redirect_uri'),state=q.get('state')
        const back=new URL(redirect)
        if(authOutcome==='bad_state'){back.searchParams.set('state','wrong-state');back.searchParams.set('code','x')}
        else if(authOutcome==='denied'){back.searchParams.set('state',state);back.searchParams.set('error','access_denied')}
        else{
          const code='4/'+hex()
          s.codes.set(code,{redirect,challenge:q.get('code_challenge'),method:q.get('code_challenge_method'),scope:q.get('scope')})
          back.searchParams.set('state',state);back.searchParams.set('code',code)
        }
        res.writeHead(302,{Location:back.toString(),'Content-Length':0});res.end();return
      }
      // OAuth 令牌端点
      if(u.pathname==='/token'&&req.method==='POST'){
        const f=new URLSearchParams(body.toString('utf8'))
        if(f.get('client_id')!==clientId||(clientSecret&&f.get('client_secret')!==clientSecret))return send(res,401,{error:'invalid_client'})
        const grant=f.get('grant_type')
        if(grant==='authorization_code'){
          const rec=s.codes.get(f.get('code'))
          if(!rec||rec.redirect!==f.get('redirect_uri'))return send(res,400,{error:'invalid_grant',error_description:'bad code'})
          if(rec.method==='S256'&&s256(f.get('code_verifier')||'')!==rec.challenge)return send(res,400,{error:'invalid_grant',error_description:'PKCE mismatch'})
          s.codes.delete(f.get('code'))
          return send(res,200,issue(email,true))
        }
        if(grant==='refresh_token'){
          const who=s.refresh.get(f.get('refresh_token'))
          if(!who)return send(res,400,{error:'invalid_grant',error_description:'revoked'})
          // Google 刷新通常不返回新的 refresh_token
          return send(res,200,issue(who,false))
        }
        return send(res,400,{error:'unsupported_grant_type'})
      }
      // 可续传分块上传（session URL 自带鉴权，无需 Authorization）
      if(u.pathname==='/upload/session'&&req.method==='PUT'){
        const sess=s.sessions.get(q.get('id'))
        if(!sess)return gerr(res,404,'notFound','Session expired')
        const cr=req.headers['content-range']||''
        if(cr==='bytes */0'&&sess.total===0){
          s.sessions.delete(sess.id)
          const f=sess.existing?Object.assign(sess.existing,{data:Buffer.alloc(0),modifiedTime:nowIso()}):makeFile({name:sess.name,parents:sess.parents,data:Buffer.alloc(0)})
          return send(res,200,metaOf(f))
        }
        if(/^\s*bytes \*\/\d+$/.test(cr)){
          const headers=sess.received>0?{Range:`bytes=0-${sess.received-1}`}:{}
          res.writeHead(308,{'Content-Length':0,...headers});res.end();return
        }
        const m=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(cr)
        if(!m)return gerr(res,400,'invalid','Bad Content-Range: '+cr)
        const start=Number(m[1]),end=Number(m[2]),total=Number(m[3])
        if(total!==sess.total||body.length!==end-start+1||start>sess.received)return gerr(res,400,'invalid','Range mismatch')
        if(end+1<total&&body.length%(256*1024)!==0)return gerr(res,400,'invalid','Chunk not multiple of 256KiB')
        body.copy(sess.buf,start)
        sess.received=Math.max(sess.received,end+1)
        if(sess.received<total){
          res.writeHead(308,{Range:`bytes=0-${sess.received-1}`,'Content-Length':0});res.end();return
        }
        s.sessions.delete(sess.id)
        const f=sess.existing?Object.assign(sess.existing,{data:Buffer.from(sess.buf),modifiedTime:nowIso()}):makeFile({name:sess.name,parents:sess.parents,data:sess.buf})
        return send(res,200,metaOf(f))
      }

      if(!auth(req,res))return
      if(u.pathname==='/drive/v3/about'){
        let usage=0;for(const f of s.files.values())if(!f.trashed&&f.mimeType!==FOLDER)usage+=f.data.length
        return send(res,200,{user:{emailAddress:email,displayName:'木录测试'},storageQuota:{usage:String(usage),limit:String(quotaLimit)}})
      }
      if(u.pathname==='/drive/v3/files'&&req.method==='GET'){
        const pred=parseQ(q.get('q')||'')
        const all=[...s.files.values()].filter(pred)
        const pageSize=Math.min(Number(q.get('pageSize')||1000),maxPageSize)
        const offset=Number(q.get('pageToken')||0)
        const page=all.slice(offset,offset+pageSize)
        const nextPageToken=offset+page.length<all.length?String(offset+page.length):undefined
        return send(res,200,{files:page.map(metaOf),...(nextPageToken?{nextPageToken}:{})})
      }
      if(u.pathname==='/drive/v3/files'&&req.method==='POST'){
        const meta=JSON.parse(body.toString('utf8')||'{}')
        const parents=meta.parents||['root']
        if(parents[0]!=='root'&&!s.files.has(parents[0]))return gerr(res,404,'notFound','Parent not found')
        const f=makeFile({name:meta.name,mimeType:meta.mimeType||'application/octet-stream',parents})
        return send(res,200,metaOf(f))
      }
      if(u.pathname.startsWith('/upload/drive/v3/files')&&(req.method==='POST'||req.method==='PATCH')){
        if(q.get('uploadType')!=='resumable')return gerr(res,400,'invalid','Expect resumable')
        const meta=body.length?JSON.parse(body.toString('utf8')):{},total=Number(req.headers['x-upload-content-length']||0)
        let existing=null
        if(req.method==='PATCH'){
          const id=decodeURIComponent(u.pathname.slice('/upload/drive/v3/files/'.length))
          existing=s.files.get(id)
          if(!existing||existing.trashed)return gerr(res,404,'notFound','File not found')
        }else{
          const parents=meta.parents||['root']
          if(parents[0]!=='root'&&!s.files.has(parents[0]))return gerr(res,404,'notFound','Parent not found')
        }
        const id='sess_'+hex()
        s.sessions.set(id,{id,name:meta.name||existing?.name,parents:meta.parents||existing?.parents||['root'],existing,total,buf:Buffer.alloc(total),received:0})
        res.writeHead(200,{Location:`${baseUrl}/upload/session?id=${id}`,'Content-Length':0});res.end();return
      }
      if(u.pathname.startsWith('/drive/v3/files/')){
        const id=decodeURIComponent(u.pathname.slice('/drive/v3/files/'.length))
        const f=s.files.get(id)
        if(!f)return gerr(res,404,'notFound','File not found')
        if(req.method==='DELETE'){s.files.delete(id);res.writeHead(204);res.end();return}
        if(req.method==='GET'&&q.get('alt')==='media'){
          res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':f.data.length})
          res.end(f.data);return
        }
        if(req.method==='GET')return send(res,200,metaOf(f))
      }
      gerr(res,404,'notFound','Unknown path '+u.pathname)
    }catch(e){if(!res.headersSent)send(res,500,{error:{code:500,message:String(e.stack||e)}})}
  })
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  baseUrl=`http://127.0.0.1:${server.address().port}`
  const endpoints={accounts:baseUrl,oauth2:baseUrl,api:baseUrl}
  return {
    state:s,endpoints,credentials:{clientId,clientSecret},email,
    setAuthOutcome(v){authOutcome=v},
    account(expiresIn=3600){const t=issue();return {provider:'gdrive',id:email,name:email,tokens:{access:t.access_token,refresh:t.refresh_token,expiresAt:Date.now()+expiresIn*1000},extra:{}}},
    expire(token){const t=s.access.get(token);if(t)t.expired=true},
    fault(op,kind,times=1){s.faults.push({op,kind,left:times})},
    foldersNamed(name){return [...s.files.values()].filter(f=>f.mimeType===FOLDER&&f.name===name&&!f.trashed)},
    filesNamed(name){return [...s.files.values()].filter(f=>f.mimeType!==FOLDER&&f.name===name&&!f.trashed)},
    count(op){return s.log.filter(x=>x.op===op).length},
    async close(){server.closeAllConnections();await new Promise(done=>server.close(done))}
  }
}
module.exports={startGDriveMock}
