'use strict'
// Google Drive 驱动：本机回环 + PKCE 授权；drive.file 权限下在「我的云端硬盘/木录备份」里按相对路径存取文件，大文件走可续传上传。
const http=require('node:http'),crypto=require('node:crypto'),fsp=require('node:fs/promises')
const {CloudError,request,json,form,sleep}=require('../http.cjs')
const SCOPE='https://www.googleapis.com/auth/drive.file',FOLDER='application/vnd.google-apps.folder',ROOT='木录备份'
const FIELDS='id,name,size,modifiedTime,createdTime,mimeType',UNIT=256*1024,CHUNK=32*UNIT,AUTH_TIMEOUT=5*60*1000
const NET='无法连接 Google，请确认网络或代理设置'
const RATE=new Set(['rateLimitExceeded','userRateLimitExceeded','sharingRateLimitExceeded'])
const urls=(e={})=>({
  auth:e.auth||(e.accounts||'https://accounts.google.com')+'/o/oauth2/v2/auth',
  token:e.token||(e.oauth2||'https://oauth2.googleapis.com')+'/token',
  api:(e.api||'https://www.googleapis.com').replace(/\/+$/,'')
})
const b64=buf=>buf.toString('base64url')
const cancelled=()=>new CloudError('cancel','已取消')
// Drive 查询字符串里的 ' 与 \ 需要用反斜杠转义
const quote=s=>"'"+String(s).replace(/\\/g,'\\\\').replace(/'/g,"\\'")+"'"
const clean=rel=>String(rel||'').split('/').filter(Boolean).join('/')
const split=rel=>{const r=clean(rel),i=r.lastIndexOf('/');return {dir:i<0?'':r.slice(0,i),name:r.slice(i+1)}}
const drain=res=>res.body?.cancel?.().catch(()=>{})
const retryable=res=>res.status===408||res.status===429||res.status>=500
const time=s=>Date.parse(s)||0
const oldest=list=>list.slice().sort((a,b)=>time(a.createdTime)-time(b.createdTime))[0]
function backoff(attempt,res,base=1000){
  const after=Number(res?.headers?.get?.('retry-after'))
  if(after>0&&after<120)return after*1000
  return Math.min(30000,base*2**attempt)+Math.floor(Math.random()*base*0.4)
}
async function call(fetchImpl,url,opts){
  try{return await request(fetchImpl,url,opts)}
  catch(e){
    if(e.code==='network')throw new CloudError('network',/超时/.test(e.message)?'Google 响应超时，请确认网络或代理设置':NET,e.detail||e)
    throw e
  }
}
async function body(res){const text=await res.text().catch(()=>'');try{return JSON.parse(text)}catch{return {text:text.slice(0,300)}}}
function reasonOf(j){const e=j?.error;if(!e)return '';if(typeof e==='string')return e;return e.errors?.[0]?.reason||e.status||''}
async function rateLimited(res){return res.status===403&&RATE.has(reasonOf(await body(res.clone())))}
async function failure(res){
  const j=await body(res),reason=reasonOf(j),msg=(typeof j.error==='object'?j.error.message:j.error_description)||j.text||''
  const tag=`（HTTP ${res.status}${reason?' '+reason:''}）`
  if(res.status===429||RATE.has(reason))return new CloudError('rate','Google Drive 请求过于频繁，请稍后再试'+tag,j)
  if(reason==='storageQuotaExceeded')return new CloudError('quota','Google Drive 空间不足，请清理云端硬盘或扩容后重试'+tag,j)
  if(res.status===401)return new CloudError('auth','Google 授权已失效，请重新连接 Google Drive'+tag,j)
  if(res.status===404)return new CloudError('notfound','云端文件不存在'+tag,j)
  return new CloudError('remote',`Google Drive 返回错误${tag}${msg?'：'+String(msg).slice(0,200):''}`,j)
}
const ok=async res=>{if(res.ok)return res;throw await failure(res)}
const tokensFrom=(data,old)=>({access:data.access_token,refresh:data.refresh_token||old?.refresh||null,expiresAt:Date.now()+(Number(data.expires_in)||3600)*1000})
async function tokenRequest(fetchImpl,url,params,signal,retries){
  const res=await call(fetchImpl,url,{method:'POST',body:form(params),signal,retries})
  if(res.ok){const data=await json(res);if(!data.access_token)throw new CloudError('remote','Google 没有返回访问令牌',data);return data}
  const j=await body(res),err=typeof j.error==='string'?j.error:reasonOf(j)
  if(err==='invalid_grant')throw new CloudError('auth','Google 授权已失效或已被撤销，请重新连接 Google Drive',j)
  if(err==='invalid_client'||err==='unauthorized_client')throw new CloudError('config','Google 客户端 ID 或密钥无效，请检查凭据设置',j)
  throw new CloudError(res.status===429?'rate':'remote',`Google 令牌接口返回错误（HTTP ${res.status}${err?' '+err:''}）`,j)
}
function page(res,status,title,text){
  res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',Connection:'close'})
  res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>木录 · ${title}</title><body style="font:16px/1.6 system-ui,'Microsoft YaHei',sans-serif;text-align:center;padding-top:22vh;color:#222"><h2>${title}</h2><p>${text}</p></body></html>`)
}

/** 本机回环 + PKCE 授权，返回账号对象 {provider,id,name,tokens,extra} */
async function authorize({fetch:fetchImpl=globalThis.fetch,credentials={},endpoints,openExternal,signal,timeout=AUTH_TIMEOUT,retries=2}={}){
  const {clientId,clientSecret}=credentials||{}
  if(!clientId)throw new CloudError('config','缺少 Google 客户端 ID，请先填写凭据')
  if(typeof openExternal!=='function')throw new CloudError('config','无法打开系统浏览器')
  if(signal?.aborted)throw cancelled()
  const e=urls(endpoints),verifier=b64(crypto.randomBytes(48)),state=b64(crypto.randomBytes(24))
  const challenge=b64(crypto.createHash('sha256').update(verifier).digest())
  const server=http.createServer()
  await new Promise((done,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',done)})
  const redirect='http://127.0.0.1:'+server.address().port
  try{
    const code=await new Promise((done,fail)=>{
      let timer=null
      const abort=()=>finish(cancelled())
      const finish=(err,value)=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);err?fail(err):done(value)}
      timer=setTimeout(()=>finish(new CloudError('auth','等待浏览器授权超时，请重新连接 Google Drive')),timeout)
      signal?.addEventListener('abort',abort,{once:true})
      server.on('request',(req,res)=>{
        const p=new URL(req.url,redirect).searchParams
        if(req.method!=='GET'||!['state','code','error'].some(k=>p.has(k)))return page(res,404,'页面不存在','请回到木录继续操作。')
        if(p.get('state')!==state){page(res,400,'授权未完成','请求校验失败，请回到木录重新授权。');return finish(new CloudError('auth','授权回调校验失败（state 不匹配），请重新授权'))}
        const err=p.get('error')
        if(err){
          page(res,200,'已取消授权','可以关闭此页面，回到木录。')
          return finish(err==='access_denied'?new CloudError('cancel','已在浏览器中取消 Google 授权'):new CloudError('auth','Google 授权失败：'+err))
        }
        if(!p.get('code')){page(res,400,'授权未完成','没有收到授权码，请回到木录重新授权。');return finish(new CloudError('auth','没有收到 Google 授权码，请重新授权'))}
        page(res,200,'授权完成','可以关闭此页面，回到木录。');finish(null,p.get('code'))
      })
      const q=new URLSearchParams({client_id:clientId,redirect_uri:redirect,response_type:'code',scope:SCOPE,code_challenge:challenge,code_challenge_method:'S256',state,access_type:'offline',prompt:'consent'})
      Promise.resolve().then(()=>openExternal(e.auth+'?'+q)).catch(err=>finish(new CloudError('config','无法打开系统浏览器：'+(err?.message||err))))
    })
    const data=await tokenRequest(fetchImpl,e.token,{code,client_id:clientId,client_secret:clientSecret||undefined,redirect_uri:redirect,grant_type:'authorization_code',code_verifier:verifier},signal,retries)
    if(data.scope&&!String(data.scope).split(/\s+/).includes(SCOPE))throw new CloudError('auth','没有授予木录访问 Google Drive 文件的权限，请重新授权并勾选相应权限')
    const tokens=tokensFrom(data)
    const about=await json(await ok(await call(fetchImpl,e.api+'/drive/v3/about?fields=user,storageQuota',{headers:{Authorization:'Bearer '+tokens.access},signal,retries})))
    const email=about.user?.emailAddress
    if(!email)throw new CloudError('remote','Google 没有返回账号邮箱')
    return {provider:'gdrive',id:email,name:email,tokens,extra:{displayName:about.user.displayName||''}}
  }finally{
    server.close();server.closeIdleConnections?.()
    setTimeout(()=>server.closeAllConnections?.(),1000).unref()
  }
}

function create({fetch:fetchImpl=globalThis.fetch,credentials={},account,saveAccount,endpoints,chunkSize=CHUNK,retries=4,retryDelay=1000}={}){
  if(!account?.tokens?.access&&!account?.tokens?.refresh)throw new CloudError('auth','尚未连接 Google Drive，请先授权')
  const e=urls(endpoints),A=e.api,chunk=Math.max(UNIT,Math.floor(chunkSize/UNIT)*UNIT)
  const acct={...account,tokens:{...account.tokens},extra:{...account.extra}}
  const dirs=new Map() // 相对路径 → Promise<文件夹 id|null>
  let refreshing=null,rootP=null
  const save=async()=>{if(saveAccount)await saveAccount({...acct,tokens:{...acct.tokens},extra:{...acct.extra}})}
  const reset=()=>{dirs.clear();rootP=null}

  function refresh(){
    return refreshing||=(async()=>{
      if(!acct.tokens.refresh)throw new CloudError('auth','Google 授权已过期，请重新连接 Google Drive')
      if(!credentials?.clientId)throw new CloudError('config','缺少 Google 客户端 ID，请先填写凭据')
      const data=await tokenRequest(fetchImpl,e.token,{client_id:credentials.clientId,client_secret:credentials.clientSecret||undefined,refresh_token:acct.tokens.refresh,grant_type:'refresh_token'},undefined,retries)
      acct.tokens=tokensFrom(data,acct.tokens) // Google 刷新时一般不返回新的 refresh_token，沿用旧的
      await save()
    })().finally(()=>{refreshing=null})
  }
  async function token(){
    if(refreshing)await refreshing
    if(acct.tokens.access&&!(acct.tokens.expiresAt<Date.now()+60000))return acct.tokens.access
    await refresh();return acct.tokens.access
  }
  // 带令牌的请求：401 时刷新令牌并重试一次；stream=true 时自己做退避（避免 request 克隆大响应体）
  async function api(url,{method='GET',headers={},body,signal,timeout,stream=false}={}){
    for(let renewed=false,attempt=0;;){
      const access=await token()
      const res=await call(fetchImpl,url,{method,headers:{...headers,Authorization:'Bearer '+access},body,signal,timeout,retries:stream?0:retries,shouldRetry:async r=>retryable(r)||await rateLimited(r)})
      if(res.status===401&&!renewed){
        await drain(res);renewed=true
        if(acct.tokens.access===access)await refresh()
        continue
      }
      if(stream&&attempt<retries&&(retryable(res)||await rateLimited(res))){await drain(res);await sleep(backoff(attempt++,res,retryDelay),signal);continue}
      return res
    }
  }
  async function listAll(q,signal){
    const out=[];let pageToken
    do{
      const p=new URLSearchParams({q,fields:`nextPageToken,files(${FIELDS})`,pageSize:'1000',spaces:'drive'})
      if(pageToken)p.set('pageToken',pageToken)
      const res=await api(A+'/drive/v3/files?'+p,{signal})
      if(res.status===404){await drain(res);return []}
      const j=await json(await ok(res))
      out.push(...(j.files||[]));pageToken=j.nextPageToken
    }while(pageToken)
    return out
  }
  const children=(parent,name,signal)=>listAll(`name=${quote(name)} and ${quote(parent)} in parents and trashed=false`,signal)
  async function mkdir(name,parent){
    const res=await api(A+'/drive/v3/files?fields=id',{method:'POST',headers:{'Content-Type':'application/json; charset=UTF-8'},body:JSON.stringify({name,mimeType:FOLDER,parents:[parent]})})
    return (await json(await ok(res))).id
  }
  function root(){
    return rootP||=(async()=>{
      const saved=acct.extra.rootId
      if(saved){
        const res=await api(`${A}/drive/v3/files/${encodeURIComponent(saved)}?fields=id,mimeType,trashed`)
        if(res.ok){const j=await json(res);if(!j.trashed&&j.mimeType===FOLDER)return saved}
        else if(res.status===404)await drain(res)
        else throw await failure(res)
      }
      const found=(await listAll(`name=${quote(ROOT)} and mimeType=${quote(FOLDER)} and 'root' in parents and trashed=false`)).filter(f=>f.mimeType===FOLDER)
      const id=found.length?oldest(found).id:await mkdir(ROOT,'root')
      if(id!==saved){acct.extra.rootId=id;await save()}
      return id
    })().catch(err=>{rootP=null;throw err})
  }
  async function lookup(rel,make){
    const {dir,name}=split(rel),parent=await folder(dir,make)
    if(!parent)return null
    const hit=(await children(parent,name)).filter(f=>f.mimeType===FOLDER)
    return hit.length?oldest(hit).id:make?mkdir(name,parent):null // 有重名文件夹时固定取最早的那个
  }
  // 进行中的查找/创建以 Promise 缓存，并发 put 同一新目录只会建一个文件夹；查不到（null）或失败的结果不缓存
  async function folder(rel,make){
    if(!rel)return root()
    for(;;){
      let p=dirs.get(rel)
      if(!p){
        p=lookup(rel,make);dirs.set(rel,p)
        const drop=()=>{if(dirs.get(rel)===p)dirs.delete(rel)}
        p.then(id=>{if(!id)drop()},drop)
      }
      const id=await p
      if(id||!make)return id
    }
  }
  async function findFiles(rel,signal){
    const {dir,name}=split(rel),parent=await folder(dir,false)
    if(signal?.aborted)throw cancelled()
    if(!parent||!name)return []
    return (await children(parent,name,signal)).filter(f=>f.mimeType!==FOLDER).sort((a,b)=>time(b.modifiedTime)-time(a.modifiedTime))
  }
  // 向会话地址分块上传。返回文件元数据；会话失效（404/410）返回 null 由调用方重建会话
  async function sendChunks(session,fh,size,{signal,onBytes}){
    let offset=0,reported=0,fails=0,query=false
    const advance=n=>{offset=n;if(n>reported){const d=n-reported;reported=n;onBytes?.(d)}}
    for(;;){
      if(signal?.aborted)throw cancelled()
      let res
      try{
        if(query||size===0)res=await call(fetchImpl,session,{method:'PUT',headers:{'Content-Range':`bytes */${size}`},signal,retries})
        else{
          const len=Math.min(chunk,size-offset),buf=Buffer.allocUnsafe(len)
          const {bytesRead}=await fh.read(buf,0,len,offset)
          if(bytesRead!==len)throw new CloudError('config','本地文件在上传过程中被修改，请重试')
          res=await call(fetchImpl,session,{method:'PUT',headers:{'Content-Type':'application/octet-stream','Content-Range':`bytes ${offset}-${offset+len-1}/${size}`},body:buf,signal,retries:0,timeout:120000+Math.ceil(len/50)})
        }
      }catch(err){
        if(err.code!=='network'||++fails>retries)throw err
        await sleep(backoff(fails-1,null,retryDelay),signal);query=true;continue // 断线后先查询服务端已收到多少
      }
      query=false
      if(res.status===308&&size>0){
        const m=/bytes=\d+-(\d+)/.exec(res.headers.get('range')||''),n=m?Number(m[1])+1:0
        await drain(res)
        if(n>offset)fails=0
        advance(Math.min(n,size));continue
      }
      if(res.status===200||res.status===201){const j=await json(res);advance(size);return j}
      if(res.status===404||res.status===410){await drain(res);return null}
      if(retryable(res)||await rateLimited(res)){
        if(++fails>retries)throw await failure(res)
        await sleep(backoff(fails-1,res,retryDelay),signal);await drain(res);query=true;continue
      }
      throw await failure(res)
    }
  }
  async function upload(parent,name,file,size,existing,opts){
    const fh=await fsp.open(file,'r')
    try{
      for(let restart=0;;restart++){
        const url=existing?`${A}/upload/drive/v3/files/${encodeURIComponent(existing.id)}?uploadType=resumable&fields=${FIELDS}`:`${A}/upload/drive/v3/files?uploadType=resumable&fields=${FIELDS}`
        const res=await ok(await api(url,{method:existing?'PATCH':'POST',signal:opts.signal,
          headers:{'Content-Type':'application/json; charset=UTF-8','X-Upload-Content-Type':'application/octet-stream','X-Upload-Content-Length':String(size)},
          body:JSON.stringify(existing?{}:{name,parents:[parent]})}))
        const session=res.headers.get('location');await drain(res)
        if(!session)throw new CloudError('remote','Google Drive 没有返回上传会话地址')
        const done=await sendChunks(session,fh,size,opts)
        if(done)return done
        if(restart>=1)throw new CloudError('remote','Google Drive 上传会话已失效，请稍后重试')
      }
    }finally{await fh.close()}
  }

  return {
    id:'gdrive',
    async info({signal}={}){
      const j=await json(await ok(await api(A+'/drive/v3/about?fields=user,storageQuota',{signal})))
      const q=j.storageQuota||{}
      return {name:j.user?.emailAddress||acct.name,used:q.usage!=null?Number(q.usage):null,total:q.limit!=null?Number(q.limit):null}
    },
    async list(rel,{signal}={}){
      if(signal?.aborted)throw cancelled()
      const id=await folder(clean(rel),false)
      if(signal?.aborted)throw cancelled()
      if(!id)return []
      const files=await listAll(`${quote(id)} in parents and trashed=false`,signal)
      return files.map(f=>({name:f.name,dir:f.mimeType===FOLDER,size:Number(f.size)||0,mtime:time(f.modifiedTime)}))
    },
    async put(rel,file,{overwrite=false,signal,onBytes}={}){
      if(signal?.aborted)throw cancelled()
      const {dir,name}=split(rel)
      if(!name)throw new CloudError('config','上传路径无效：'+rel)
      const size=(await fsp.stat(file)).size
      for(let again=0;;again++){
        try{
          const parent=await folder(dir,true)
          if(signal?.aborted)throw cancelled()
          const existing=overwrite?(await children(parent,name,signal)).filter(f=>f.mimeType!==FOLDER).sort((a,b)=>time(b.modifiedTime)-time(a.modifiedTime))[0]:null
          const f=await upload(parent,name,file,size,existing,{signal,onBytes})
          return {id:f.id,size}
        }catch(err){
          if(err.code!=='notfound'||again)throw err
          reset() // 缓存的文件夹已被删除：清缓存后重新查找或创建一次
        }
      }
    },
    async get(rel,dest,{signal,onBytes}={}){
      if(signal?.aborted)throw cancelled()
      const notfound=()=>new CloudError('notfound','云端文件不存在：'+clean(rel))
      const f=(await findFiles(rel,signal))[0]
      if(!f)throw notfound()
      const res=await api(`${A}/drive/v3/files/${encodeURIComponent(f.id)}?alt=media`,{signal,stream:true,timeout:120000+Math.ceil((Number(f.size)||0)/50)})
      if(res.status===404){await drain(res);throw notfound()}
      await ok(res)
      const fh=await fsp.open(dest,'w');let got=0
      try{
        if(res.body)for await(const c of res.body){
          await fh.write(c);got+=c.length;onBytes?.(c.length)
          if(signal?.aborted)throw cancelled()
        }
      }catch(err){
        if(signal?.aborted)throw cancelled()
        if(err instanceof CloudError)throw err
        throw new CloudError('network','下载中断，'+NET,err)
      }finally{await fh.close()}
      if(f.size!=null&&got!==Number(f.size))throw new CloudError('network','下载不完整，'+NET)
    },
    async remove(rels,{signal}={}){
      for(const rel of [].concat(rels||[])){
        if(signal?.aborted)throw cancelled()
        for(const f of await findFiles(rel,signal)){
          const res=await api(`${A}/drive/v3/files/${encodeURIComponent(f.id)}`,{method:'DELETE',signal})
          if(res.ok||res.status===404){await drain(res);continue}
          throw await failure(res)
        }
      }
    }
  }
}

module.exports={id:'gdrive',title:'Google Drive',scope:SCOPE,authorize,create}
