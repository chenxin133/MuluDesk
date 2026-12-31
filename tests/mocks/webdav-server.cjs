'use strict'
// RFC 4918 本地 WebDAV 模拟服务：用于单元测试和 Electron 端到端测试（真实 HTTP 通信）。
const http=require('node:http'),crypto=require('node:crypto')

function escXml(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}
function encodePath(p){return '/'+p.split('/').filter(Boolean).map(encodeURIComponent).join('/')}
function decodePath(p){return '/'+p.split('/').filter(Boolean).map(s=>{try{return decodeURIComponent(s)}catch{return s}}).join('/')}

function parseDigestAuth(h){
  const out={},re=/([a-zA-Z0-9_-]+)=(?:"([^"]*)"|([^\s,]+))/g
  let m
  while((m=re.exec(h.replace(/^Digest\s+/i,''))))out[m[1].toLowerCase()]=m[2]??m[3]??''
  return out
}

async function startWebDavMock({
  prefix='/dav/百度网盘',
  username='tester',
  password='app-password-123',
  authMode='basic',          // 'basic' | 'digest' | 'none'
  digestAlgorithm='MD5',
  quotaTotal=10*1024*1024*1024,
  forbidRootMkcol=false,
  failNextPut=0
}={}){
  const dirs=new Set(['/'])
  const files=new Map() // decodedPath -> {data:Buffer, mtime:Date}
  let cur='',putsLeft=failNextPut,nonce='nonce-'+crypto.randomBytes(6).toString('hex')
  const realm='MuluWebDAV'
  for(const seg of prefix.split('/').filter(Boolean)){cur+='/'+seg;dirs.add(cur)}
  const parentOf=p=>{const i=p.lastIndexOf('/');return i<=0?'/':p.slice(0,i)}
  const usedBytes=()=>[...files.values()].reduce((n,f)=>n+f.data.length,0)

  function checkAuth(req,res){
    if(authMode==='none')return true
    const hdr=req.headers.authorization||''
    if(authMode==='basic'){
      const want='Basic '+Buffer.from(`${username}:${password}`,'utf8').toString('base64')
      if(hdr===want)return true
      res.writeHead(401,{'WWW-Authenticate':`Basic realm="${realm}"`});res.end('Unauthorized');return false
    }
    if(authMode==='digest'){
      if(hdr.startsWith('Digest ')){
        const p=parseDigestAuth(hdr)
        const alg=digestAlgorithm.toUpperCase().startsWith('SHA-256')?'sha256':'md5'
        const h=s=>crypto.createHash(alg).update(s).digest('hex')
        const ha1=h(`${username}:${realm}:${password}`)
        const ha2=h(`${req.method}:${p.uri}`)
        const expected=p.qop==='auth'?h(`${ha1}:${nonce}:${p.nc}:${p.cnonce}:auth:${ha2}`):h(`${ha1}:${nonce}:${ha2}`)
        if(p.username===username&&p.nonce===nonce&&p.response===expected)return true
        const stale=p.nonce!==nonce?'true':'false'
        res.writeHead(401,{'WWW-Authenticate':`Digest realm="${realm}", nonce="${nonce}", qop="auth", algorithm=${digestAlgorithm}, stale=${stale}`})
        res.end('Unauthorized');return false
      }
      res.writeHead(401,{'WWW-Authenticate':`Digest realm="${realm}", nonce="${nonce}", qop="auth", algorithm=${digestAlgorithm}`})
      res.end('Unauthorized');return false
    }
    return true
  }

  function propXml(hrefPath,entry){
    const href=encodePath(hrefPath)+(entry.dir&&hrefPath!=='/'?'/':'')
    const used=usedBytes(),avail=Math.max(0,quotaTotal-used)
    return `<D:response><D:href>${escXml(href)}</D:href>`+
      `<D:propstat><D:prop>`+
      (entry.dir?`<D:resourcetype><D:collection/></D:resourcetype>`:`<D:resourcetype/><D:getcontentlength>${entry.data.length}</D:getcontentlength>`)+
      `<D:getlastmodified>${entry.mtime.toUTCString()}</D:getlastmodified>`+
      (entry.dir&&quotaTotal!=null?`<D:quota-used-bytes>${used}</D:quota-used-bytes><D:quota-available-bytes>${avail}</D:quota-available-bytes>`:'')+
      `</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>`+
      `<D:propstat><D:prop><D:getetag/></D:prop><D:status>HTTP/1.1 404 Not Found</D:status></D:propstat>`+
      `</D:response>`
  }

  const server=http.createServer(async(req,res)=>{
    try{
      if(!checkAuth(req,res))return
      const u=new URL(req.url,'http://127.0.0.1')
      const p=decodePath(u.pathname)
      if(req.method==='PROPFIND'){
        const depth=String(req.headers.depth??'1')
        if(files.has(p)){
          const f=files.get(p)
          const xml=`<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${propXml(p,{dir:false,...f})}</D:multistatus>`
          res.writeHead(207,{'Content-Type':'application/xml; charset=utf-8'});res.end(xml);return
        }
        if(!dirs.has(p)){res.writeHead(404);res.end('Not Found');return}
        const rows=[propXml(p,{dir:true,mtime:new Date()})]
        if(depth!=='0'){
          for(const d of dirs)if(d!==p&&parentOf(d)===p)rows.push(propXml(d,{dir:true,mtime:new Date()}))
          for(const [fp,f] of files)if(parentOf(fp)===p)rows.push(propXml(fp,{dir:false,...f}))
        }
        const xml=`<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${rows.join('')}</D:multistatus>`
        res.writeHead(207,{'Content-Type':'application/xml; charset=utf-8'});res.end(xml);return
      }
      if(req.method==='MKCOL'){
        if(forbidRootMkcol&&parentOf(p)===decodePath(prefix)){res.writeHead(405);res.end('Method Not Allowed');return}
        if(dirs.has(p)||files.has(p)){res.writeHead(405);res.end('Already Exists');return}
        if(!dirs.has(parentOf(p))){res.writeHead(409);res.end('Conflict');return}
        dirs.add(p)
        res.writeHead(201);res.end();return
      }
      if(req.method==='PUT'){
        const chunks=[]
        for await(const c of req)chunks.push(c)
        if(putsLeft>0){putsLeft--;res.writeHead(503,{'Retry-After':'0'});res.end('Busy');return}
        if(!dirs.has(parentOf(p))){res.writeHead(409);res.end('Missing Parent');return}
        const existed=files.has(p)
        files.set(p,{data:Buffer.concat(chunks),mtime:new Date()})
        res.writeHead(existed?204:201);res.end();return
      }
      if(req.method==='GET'){
        const f=files.get(p)
        if(!f){res.writeHead(404);res.end('Not Found');return}
        res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':String(f.data.length)})
        res.end(f.data);return
      }
      if(req.method==='DELETE'){
        if(files.delete(p)){res.writeHead(204);res.end();return}
        if(dirs.has(p)){
          for(const d of [...dirs])if(d===p||d.startsWith(p+'/'))dirs.delete(d)
          for(const fp of [...files.keys()])if(fp.startsWith(p+'/'))files.delete(fp)
          res.writeHead(204);res.end();return
        }
        res.writeHead(404);res.end('Not Found');return
      }
      res.writeHead(405);res.end('Method Not Allowed')
    }catch(e){
      res.writeHead(500);res.end(String(e?.message||e))
    }
  })
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
  const port=server.address().port
  const baseUrl=`http://127.0.0.1:${port}${encodePath(prefix)}`
  return {
    port,baseUrl,username,password,dirs,files,
    rotateNonce(){nonce='nonce-'+crypto.randomBytes(6).toString('hex')},
    close(){return new Promise(ok=>{server.close(ok);server.closeAllConnections?.()})}
  }
}

module.exports={startWebDavMock}
