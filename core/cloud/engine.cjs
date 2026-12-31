'use strict'
// 加密增量备份引擎。网盘上的布局（均位于驱动的「木录备份」根目录下）：
//   <工作区标识>/repo.json             加密参数与被口令包裹的主密钥（不含明文内容）
//   <工作区标识>/snapshots/<时间>_<随机>.snap / .info   加密的完整清单与摘要，按名称排序即时间顺序
//   <工作区标识>/objects/<HMAC>.bin    加密的数据对象：大文件按 256 MB 分段各成一个对象，小文件合并为数据包
// 清单记录每个文件的大小、修改时间、SHA-256 和数据位置；大小与修改时间未变的文件直接沿用上一份清单，不重新读取。
const fsp=require('node:fs/promises'),path=require('node:path'),zlib=require('node:zlib')
const {randomUUID,randomBytes,createHash}=require('node:crypto')
const C=require('./crypto.cjs')
const {META,scan}=require('../paths.cjs')
const {CloudError}=require('./http.cjs')
const SMALL=512*1024,PACK=16*1024*1024,PART=256*1024*1024,GRACE=48*3600*1000
const SPACE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SNAP=/^\d{8}T\d{9}Z_[0-9a-f]{8}\.snap$/
function dirOf(space){if(!SPACE.test(space||''))throw new CloudError('config','工作区标识无效');return space.toLowerCase()}
function safeRel(p){
  const parts=typeof p==='string'?p.split('/'):[]
  if(!parts.length||p.length>4000||parts.some(s=>!s||s==='.'||s==='..'||s.length>255||/[<>:"\\|?*\x00-\x1f]/.test(s)||/[. ]$/.test(s)))throw Error('备份清单中的路径无效：'+String(p).slice(0,80))
  return parts
}
const cancelled=signal=>{if(signal?.aborted)throw new CloudError('cancel','已取消')}
async function pool(items,n,fn){
  let i=0
  await Promise.all(Array.from({length:Math.min(n,items.length)},async()=>{while(i<items.length){const j=i++;await fn(items[j],j)}}))
}
class Job{
  // ctx: {provider, keys, space, tmpDir, cacheDir, signal, progress}
  constructor(ctx){
    Object.assign(this,ctx)
    this.dir=dirOf(ctx.space)
    this.work=path.join(ctx.tmpDir,'job-'+randomUUID())
    this.state={phase:'',done:0,total:0,bytesDone:0,bytesTotal:0,uploaded:0,current:''}
  }
  report(patch){Object.assign(this.state,patch);this.progress?.({...this.state})}
  tick(field,n){this.state[field]+=n;this.progress?.({...this.state})}
  async temp(){await fsp.mkdir(this.work,{recursive:true});return path.join(this.work,randomUUID())}
  async cleanup(){await fsp.rm(this.work,{recursive:true,force:true}).catch(()=>{})}
  opts(extra){return {signal:this.signal,onBytes:n=>this.tick('uploaded',n),...extra}}
  async putBuffer(rel,buf,overwrite=false){
    const file=await this.temp()
    await fsp.writeFile(file,buf,{flag:'wx'})
    try{await this.provider.put(this.dir+'/'+rel,file,this.opts({overwrite}))}finally{await fsp.unlink(file).catch(()=>{})}
  }
  async sealed(rel,cache=true){
    const cacheFile=path.join(this.cacheDir,this.dir,rel.replaceAll('/','_'))
    if(cache)try{return C.decryptBuffer(this.keys,await fsp.readFile(cacheFile))}catch{}
    const file=await this.temp()
    try{
      await this.provider.get(this.dir+'/'+rel,file,{signal:this.signal})
      const box=await fsp.readFile(file),plain=C.decryptBuffer(this.keys,box)
      if(cache){await fsp.mkdir(path.dirname(cacheFile),{recursive:true});await fsp.writeFile(cacheFile,box)}
      return plain
    }finally{await fsp.unlink(file).catch(()=>{})}
  }
  async manifest(name){
    const m=JSON.parse(zlib.gunzipSync(await this.sealed('snapshots/'+name)))
    if(m.format!==1||m.space!==this.dir||!Array.isArray(m.files))throw Error('备份清单格式无效')
    return m
  }
  async snapshotNames(){
    return (await this.provider.list(this.dir+'/snapshots',{signal:this.signal})).filter(f=>!f.dir&&SNAP.test(f.name)).map(f=>f.name).sort()
  }
  async remoteObjects(){
    return new Map((await this.provider.list(this.dir+'/objects',{signal:this.signal})).filter(f=>!f.dir).map(f=>[f.name,f]))
  }
}
async function readRepo(provider,space,tmpDir,signal){
  const dir=dirOf(space)
  const items=await provider.list(dir,{signal})
  if(!items.some(f=>f.name==='repo.json'&&!f.dir))return null
  await fsp.mkdir(tmpDir,{recursive:true})
  const file=path.join(tmpDir,'repo-'+randomUUID())
  try{
    await provider.get(dir+'/repo.json',file,{signal})
    const repo=JSON.parse(await fsp.readFile(file,'utf8'))
    if(repo.space!==dir)throw Error('网盘上的备份标识与此工作区不一致')
    return repo
  }finally{await fsp.unlink(file).catch(()=>{})}
}
async function writeRepo(provider,repo,tmpDir,overwrite){
  await fsp.mkdir(tmpDir,{recursive:true})
  const file=path.join(tmpDir,'repo-'+randomUUID())
  await fsp.writeFile(file,JSON.stringify(repo,null,2))
  try{await provider.put(dirOf(repo.space)+'/repo.json',file,{overwrite})}finally{await fsp.unlink(file).catch(()=>{})}
}
async function initRepo(provider,space,password,tmpDir){
  if(await readRepo(provider,space,tmpDir))throw Error('网盘上已有此工作区的备份，请输入原备份密码连接')
  const {repo,keys}=await C.createRepo(password,dirOf(space))
  await writeRepo(provider,repo,tmpDir,false)
  return {repo,keys}
}
async function changePassword(provider,repo,keys,password,tmpDir){
  const next=await C.rewrap(repo,keys,password)
  await writeRepo(provider,next,tmpDir,true)
  return next
}
// 列出网盘上的全部工作区备份，用于在新电脑上恢复。
async function listRepos(provider,signal){
  const out=[]
  for(const d of (await provider.list('',{signal})).filter(f=>f.dir&&SPACE.test(f.name))){
    const snaps=(await provider.list(d.name+'/snapshots',{signal})).filter(f=>SNAP.test(f.name)).map(f=>f.name).sort()
    if(snaps.length){
      const last=snaps.at(-1)
      const lastAt=last.slice(0,15).replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)$/,'$1-$2-$3T$4:$5:$6Z')
      out.push({space:d.name,count:snaps.length,last,lastAt})
    }
  }
  return out
}
async function walkMeta(root,warnings,includeRevisions=true){
  const out=[],queue=['']
  while(queue.length){
    const rel=queue.shift(),abs=path.join(root,META,...rel.split('/').filter(Boolean))
    let items
    try{items=await fsp.readdir(abs,{withFileTypes:true})}catch(e){warnings.push(META+'/'+rel+'：'+e.message);continue}
    for(const e of items){
      if(e.isSymbolicLink()||/^\.mulu-.*\.tmp$/i.test(e.name))continue
      if(!includeRevisions&&!rel&&e.name==='文件版本')continue
      const p=(rel?rel+'/':'')+e.name
      try{
        const st=await fsp.lstat(path.join(abs,e.name))
        if(st.isDirectory()){out.push({path:META+'/'+p,dir:true});queue.push(p)}
        else if(st.isFile())out.push({path:META+'/'+p,size:st.size,mtime:Math.trunc(st.mtimeMs)})
      }catch(err){warnings.push(META+'/'+p+'：'+err.message)}
    }
  }
  return out
}
const stampName=()=>new Date().toISOString().replace(/[-:.]/g,'')+'_'+randomBytes(4).toString('hex')
class Changed extends Error{}
async function backup(ctx,{root,scope='all',device='',version='',keep=30,label=''}){
  const job=new Job(ctx),warnings=[],started=Date.now()
  try{
    job.report({phase:'scan'})
    const list=[...await walkMeta(root,warnings,scope==='all')]
    if(!list.some(f=>f.path===META+'/工作区.json'))throw Error('没有找到「'+META+'/工作区.json」，不是有效的木录工作区')
    if(scope==='all'){
      const s=await scan(root,[''],{limit:2000000})
      if(s.truncated)throw Error('工作区文件超过 200 万个，请改为只备份记录')
      for(const i of s.issues)warnings.push(i.path+'：'+i.message)
      list.push(...s.files.map(f=>({path:f.path,dir:f.dir,size:f.size,mtime:f.mtime})))
    }
    cancelled(job.signal)
    const names=await job.snapshotNames()
    const prev=names.length?await job.manifest(names.at(-1)).catch(()=>null):null
    const remote=await job.remoteObjects()
    const has=(o,plain)=>remote.get(o)?.size===C.encryptedSize(plain)
    const prevPacks=prev?.packs||{}
    const before=new Map((prev?.files||[]).map(f=>[f.p,f]))
    const smallIndex=new Map()
    for(const f of prev?.files||[])if(f.k&&has(f.k.o,prevPacks[f.k.o]))smallIndex.set(f.h,f.k)
    const files=[],dirs=list.filter(f=>f.dir).map(f=>f.path),packs={},todo=[],big=[]
    for(const f of list.filter(f=>!f.dir)){
      const pe=before.get(f.path)
      const intact=pe&&pe.s===f.size&&pe.m===f.mtime&&(pe.k?has(pe.k.o,prevPacks[pe.k.o]):pe.parts?.every(x=>has(x.o,x.s)))
      if(intact){files.push(pe);if(pe.k)packs[pe.k.o]=prevPacks[pe.k.o]}
      else (f.size<(job.smallSize||SMALL)?todo:big).push(f)
    }
    job.report({phase:'upload',total:todo.length+big.length,bytesTotal:[...todo,...big].reduce((n,f)=>n+f.size,0)})
    const abs=p=>path.join(root,...p.split('/'))
    let pack={bufs:[],size:0,waiting:[]}
    const pending=new Map()
    async function flush(){
      if(!pack.size&&!pack.waiting.length)return
      const buf=Buffer.concat(pack.bufs),name=C.objectName(job.keys,C.sha256(buf))
      if(!has(name,buf.length)){
        job.report({current:'数据包 '+name.slice(0,8)})
        await job.putBuffer('objects/'+name,C.encryptBuffer(job.keys,buf))
        remote.set(name,{name,size:C.encryptedSize(buf.length)})
      }
      packs[name]=buf.length
      for(const k of pack.waiting)k.o=name
      for(const [h,k] of pending)smallIndex.set(h,k)
      pending.clear();pack={bufs:[],size:0,waiting:[]}
    }
    async function stable(f,read){
      for(let attempt=0;;attempt++){
        try{
          const st=await fsp.stat(abs(f.path))
          const out=await read(st)
          const after=await fsp.stat(abs(f.path))
          if(after.size!==st.size||after.mtimeMs!==st.mtimeMs)throw new Changed()
          return out
        }catch(e){
          if(e instanceof Changed&&attempt<1)continue
          if(e instanceof Changed){warnings.push(f.path+'：备份期间仍在修改，本次跳过');return null}
          if(e instanceof CloudError)throw e
          warnings.push(f.path+'：'+(e.code==='EBUSY'||e.code==='EPERM'?'文件正被其他程序占用':e.code==='ENOENT'?'文件已被移走':e.message));return null
        }
      }
    }
    for(const f of todo){
      cancelled(job.signal)
      job.report({current:f.path})
      const entry=await stable(f,async st=>{
        const buf=await fsp.readFile(abs(f.path))
        if(buf.length!==st.size)throw new Changed()
        const h=C.sha256(buf)
        let k=smallIndex.get(h)||pending.get(h)
        if(!k){
          k={o:null,off:pack.size,len:buf.length}
          pack.bufs.push(buf);pack.size+=buf.length;pack.waiting.push(k);pending.set(h,k)
        }
        return {p:f.path,s:buf.length,m:Math.trunc(st.mtimeMs),h,k}
      })
      job.report({done:job.state.done+1,bytesDone:job.state.bytesDone+f.size})
      if(entry){files.push(entry);if(entry.k.o)packs[entry.k.o]=packs[entry.k.o]??prevPacks[entry.k.o]}
      if(pack.size>=(job.packSize||PACK))await flush()
    }
    await flush()
    // 引用同一批里尚未落盘数据包的条目，在 flush 后补齐数据包大小。
    for(const f of files)if(f.k&&packs[f.k.o]==null)packs[f.k.o]=prevPacks[f.k.o]
    await pool(big,2,async f=>{
      cancelled(job.signal)
      job.report({current:f.path})
      let counted=0
      const entry=await stable(f,async st=>{
        const whole=createHash('sha256'),parts=[]
        const partSize=job.partSize||job.provider?.partSize||PART
        for(let start=0;start<st.size;start+=partSize){
          const end=Math.min(st.size,start+partSize)-1,tmp=await job.temp()
          try{
            async function* tap(){for await(const b of C.fileStream(abs(f.path),start,end)){whole.update(b);yield b}}
            const r=await C.encryptStream(job.keys,tap(),tmp,{signal:job.signal,onBytes:n=>{counted+=n;job.tick('bytesDone',n)}})
            if(r.size!==end-start+1)throw new Changed()
            const name=C.objectName(job.keys,r.hash)
            if(!has(name,r.size)){
              await job.provider.put(job.dir+'/objects/'+name,tmp,job.opts())
              remote.set(name,{name,size:C.encryptedSize(r.size)})
            }
            parts.push({o:name,s:r.size,h:r.hash})
          }finally{await fsp.unlink(tmp).catch(()=>{})}
        }
        return {p:f.path,s:st.size,m:Math.trunc(st.mtimeMs),h:whole.digest('hex'),parts}
      })
      job.report({done:job.state.done+1,bytesDone:job.state.bytesDone-counted+f.size})
      if(entry)files.push(entry)
    })
    cancelled(job.signal)
    files.sort((a,b)=>a.p<b.p?-1:a.p>b.p?1:0)
    const at=new Date().toISOString(),name=stampName()
    const bytes=files.reduce((n,f)=>n+f.s,0)
    const manifest={format:1,space:job.dir,at,device,version,scope,label,files,dirs,packs,warnings:warnings.slice(0,500)}
    job.report({phase:'manifest',current:''})
    const box=C.encryptBuffer(job.keys,zlib.gzipSync(JSON.stringify(manifest)))
    await job.putBuffer('snapshots/'+name+'.snap',box)
    await fsp.mkdir(path.join(job.cacheDir,job.dir),{recursive:true})
    await fsp.writeFile(path.join(job.cacheDir,job.dir,'snapshots_'+name+'.snap'),box).catch(()=>{})
    const info={format:1,at,device,version,scope,label,files:files.length,bytes,uploaded:job.state.uploaded,warnings:warnings.length}
    await job.putBuffer('snapshots/'+name+'.info',C.encryptBuffer(job.keys,Buffer.from(JSON.stringify(info))))
    let pruned={snapshots:0,objects:0}
    try{pruned=await prune(job,keep)}catch(e){if(e instanceof CloudError&&e.code==='cancel')throw e;warnings.push('清理旧备份未完成：'+e.message)}
    job.report({phase:'done'})
    return {snapshot:name+'.snap',at,files:files.length,bytes,uploaded:job.state.uploaded,changed:todo.length+big.length,warnings,pruned,seconds:Math.round((Date.now()-started)/1000)}
  }finally{await job.cleanup()}
}
async function prune(job,keep){
  job.report({phase:'prune',current:''})
  keep=Math.max(1,Math.min(1000,Math.trunc(keep)||30))
  const names=await job.snapshotNames()
  const drop=names.slice(0,Math.max(0,names.length-keep)),kept=names.slice(drop.length)
  if(drop.length)await job.provider.remove(drop.flatMap(n=>['snapshots/'+n,'snapshots/'+n.replace(/\.snap$/,'.info')]).map(r=>job.dir+'/'+r),{signal:job.signal})
  for(const n of drop)for(const ext of ['.snap','.info'])await fsp.unlink(path.join(job.cacheDir,job.dir,'snapshots_'+n.replace(/\.snap$/,ext))).catch(()=>{})
  // 任何一份保留清单读不出来都不删数据对象，宁可多占空间。
  const used=new Set()
  for(const n of kept){
    const m=await job.manifest(n)
    for(const f of m.files){if(f.k)used.add(f.k.o);for(const x of f.parts||[])used.add(x.o)}
  }
  const now=Date.now()
  const garbage=[...(await job.remoteObjects()).values()].filter(o=>!used.has(o.name)&&Number.isFinite(o.mtime)&&now-o.mtime>GRACE).map(o=>job.dir+'/objects/'+o.name)
  for(let i=0;i<garbage.length;i+=100)await job.provider.remove(garbage.slice(i,i+100),{signal:job.signal})
  return {snapshots:drop.length,objects:garbage.length}
}
async function snapshots(ctx){
  const job=new Job(ctx)
  try{
    const out=[]
    for(const n of (await job.snapshotNames()).reverse()){
      let info={}
      try{info=JSON.parse(await job.sealed('snapshots/'+n.replace(/\.snap$/,'.info')))}catch{}
      out.push({name:n,at:info.at||n.slice(0,15).replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)$/,'$1-$2-$3T$4:$5:$6Z'),device:info.device||'',files:info.files,bytes:info.bytes,uploaded:info.uploaded,scope:info.scope,version:info.version,warnings:info.warnings})
    }
    return out
  }finally{await job.cleanup()}
}
async function verify(ctx,{snapshot}){
  const job=new Job(ctx)
  try{
    job.report({phase:'verify'})
    const name=snapshot||(await job.snapshotNames()).at(-1)
    if(!name)throw Error('网盘上还没有备份')
    const m=await job.manifest(name),remote=await job.remoteObjects(),missing=new Set()
    let checked=0
    const expect=(o,n)=>{checked++;if(remote.get(o)?.size!==C.encryptedSize(n))missing.add(o)}
    for(const [o,n] of Object.entries(m.packs||{}))expect(o,n)
    for(const f of m.files)for(const x of f.parts||[])expect(x.o,x.s)
    const broken=m.files.filter(f=>f.k?missing.has(f.k.o):f.parts?.some(x=>missing.has(x.o))).map(f=>f.p)
    return {snapshot:name,files:m.files.length,objects:checked,missing:missing.size,broken:broken.slice(0,200),brokenCount:broken.length}
  }finally{await job.cleanup()}
}
async function emptyTarget(target){
  if(!path.isAbsolute(target))throw Error('请选择恢复目录')
  try{if((await fsp.readdir(target)).length)throw Error('请选择一个空文件夹作为恢复目录，避免覆盖已有文件')}
  catch(e){if(e.code!=='ENOENT')throw e}
  await fsp.mkdir(target,{recursive:true})
}
async function restore(ctx,{snapshot,target,only}){
  const job=new Job(ctx),errors=[]
  try{
    await emptyTarget(target)
    job.report({phase:'download'})
    const m=await job.manifest(snapshot)
    const pick=f=>!only||f.p===only||f.p.startsWith(only+'/')
    const files=m.files.filter(pick)
    const out=p=>path.join(target,...safeRel(p))
    for(const f of files)safeRel(f.p)
    for(const d of (m.dirs||[]).filter(d=>!only||pick({p:d})))await fsp.mkdir(out(d),{recursive:true})
    job.report({total:files.length,bytesTotal:files.reduce((n,f)=>n+f.s,0)})
    const finish=async(f)=>{await fsp.utimes(out(f.p),new Date(),new Date(f.m)).catch(()=>{});job.report({done:job.state.done+1,bytesDone:job.state.bytesDone+f.s})}
    const byPack=new Map()
    for(const f of files.filter(f=>f.k))byPack.set(f.k.o,[...(byPack.get(f.k.o)||[]),f])
    for(const [o,list] of byPack){
      cancelled(job.signal)
      job.report({current:'数据包 '+o.slice(0,8)})
      const tmp=await job.temp()
      let buf
      try{
        await job.provider.get(job.dir+'/objects/'+o,tmp,job.opts())
        buf=C.decryptBuffer(job.keys,await fsp.readFile(tmp))
      }catch(e){
        if(e instanceof CloudError&&e.code==='cancel')throw e
        for(const f of list)errors.push(f.p+'：'+(e.code==='notfound'?'网盘上缺少对应数据':e.message))
        continue
      }finally{await fsp.unlink(tmp).catch(()=>{})}
      for(const f of list){
        const data=buf.subarray(f.k.off,f.k.off+f.k.len)
        if(data.length!==f.s||C.sha256(data)!==f.h){errors.push(f.p+'：内容校验不一致');continue}
        await fsp.mkdir(path.dirname(out(f.p)),{recursive:true})
        await fsp.writeFile(out(f.p),data,{flag:'wx'})
        await finish(f)
      }
    }
    await pool(files.filter(f=>f.parts),2,async f=>{
      cancelled(job.signal)
      job.report({current:f.p})
      const dest=out(f.p)
      await fsp.mkdir(path.dirname(dest),{recursive:true})
      const handle=await fsp.open(dest,'wx'),whole=createHash('sha256')
      let ok=true
      try{
        for(const x of f.parts){
          const tmp=await job.temp()
          try{
            await job.provider.get(job.dir+'/objects/'+x.o,tmp,job.opts())
            const r=await C.decryptFile(job.keys,tmp,async b=>{whole.update(b);await handle.write(b)},{signal:job.signal})
            if(r.hash!==x.h||r.size!==x.s)throw Error('内容校验不一致')
          }finally{await fsp.unlink(tmp).catch(()=>{})}
        }
        if(whole.digest('hex')!==f.h)throw Error('内容校验不一致')
      }catch(e){
        if(e instanceof CloudError&&e.code==='cancel')throw e
        ok=false;errors.push(f.p+'：'+(e.code==='notfound'?'网盘上缺少对应数据':e.message))
      }finally{await handle.close()}
      if(ok)await finish(f)
      else await fsp.rename(dest,dest+'.损坏').catch(()=>{})
    })
    job.report({phase:'done',current:''})
    return {snapshot,target,files:files.length-errors.length,bytes:job.state.bytesDone,errors,at:m.at,device:m.device}
  }finally{await job.cleanup()}
}
module.exports={readRepo,initRepo,changePassword,listRepos,backup,snapshots,verify,restore,dirOf,SMALL,PACK,PART}
