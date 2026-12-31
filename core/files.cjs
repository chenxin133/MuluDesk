'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const {relative,under,base,join,exists,resolveIn,assertPlainDir,inside,digest,batch,readSmall}=require('./paths.cjs')
const {stem}=require('./rules.cjs')

async function ensureDirectories(root,paths) {
  const names=Array.from(new Set(paths.map(p=>relative(p,false))))
  for(const rel of names) {
    const abs=await resolveIn(root,rel,{missing:true})
    if(await exists(abs))await assertPlainDir(abs)
  }
  for(const rel of names)await fs.mkdir(await resolveIn(root,rel,{missing:true}),{recursive:true})
}
async function fingerprints(root,paths,full=false){
  return batch([...new Set(paths)],4,async rel=>{
    try{
      const file=await resolveIn(root,rel)
      const st=await fs.stat(file)
      const v={path:rel,name:base(rel),size:st.size,mtime:Math.trunc(st.mtimeMs),dir:st.isDirectory()}
      if(full&&st.isFile()){
        v.hash=await digest(file)
        const now=await fs.stat(file)
        if(now.size!==st.size||now.mtimeMs!==st.mtimeMs)throw Error('读取期间文件已变更')
      }
      return v
    }catch(e){return {path:rel,missing:true,message:e.code==='ENOENT'?'文件尚未同步或已移走':e.message}}
  })
}
function rewrite(row,moves) {
  function rep(p){
    if(typeof p!=='string')return p
    const move=moves.find(m=>under(p,m.from))
    return move ? move.to+p.slice(move.from.length) : p
  }
  const node=p=>p?.startsWith('f:')?'f:'+rep(p.slice(2)):p
  // Deliveries and operation history describe the actual state at the time, never rewrite them.
  if(row.kind==='fileAction'||row.kind==='delivery')return row
  const d={...row}
  if(d.path!=null)d.path=rep(d.path)
  if(d.paths)d.paths=d.paths.map(rep)
  if(d.kind==='note')d.body=require('./knowledge.cjs').rewritePaths(d.body,rep)
  if(d.roots)d.roots=d.roots.map(rep)
  if(d.versions)d.versions=d.versions.map(v=>({...v,path:rep(v.path)}))
  if(d.final)d.final=rep(d.final)
  if(d.kind==='fileRevision'&&d.path!==row.path){
    d.name=base(d.path);d.note=row.path+' → '+d.path;d.source='move';delete d.restoredFrom
  }
  if(d.kind==='node'&&d.type==='file'&&d.name===base(row.path||''))d.name=base(d.path)
  for(const key of ['target','from','to','anchor'])if(typeof d[key]==='string')d[key]=node(d[key])
  return d
}
async function planMoves(store,moves) {
  if(!Array.isArray(moves)||!moves.length||moves.length>2000)throw Error('请选择 1 至 2000 个文件')
  const list=moves.map(m=>({from:relative(m.from,false),to:relative(m.to,false),expected:m.expected}))
  const unique=new Set()
  for(const m of list){
    if(under(m.to,m.from)||list.some(other=>other!==m&&under(m.from,other.from)))throw Error('不能包含重复文件、父子目录或移动到自身')
    if(unique.has(m.to.toLowerCase()))throw Error('多个文件的目标相同：'+m.to)
    unique.add(m.to.toLowerCase())
    const source=await resolveIn(store.root,m.from)
    const st=await fs.lstat(source)
    if(!st.isFile()&&!st.isDirectory())throw Error('只能处理普通文件和文件夹')
    if(m.expected&&(st.size!==m.expected.size||Math.trunc(st.mtimeMs)!==m.expected.mtime))throw Error('文件已在其他程序中变更，请刷新 '+m.from)
    const dest=await resolveIn(store.root,m.to,{missing:true})
    if(await exists(dest))throw Error('同名文件已存在，未覆盖 '+m.to)
    await assertPlainDir(path.dirname(dest))
    if(list.some(o=>under(m.to,o.from)))throw Error('目标中包含正要移动的目录')
    m.source=source;m.dest=dest
  }
  return list
}
async function moveBatch(store,moves,label,undoId) {
  return store.enqueue(async()=>{
    await store.refresh(true)
    if(store.issues.length||store.snapshot().conflicts.length)throw Error('工作区有待处理的同步问题，请先在同步中心解决')
    const list=await planMoves(store,moves)
    const changes=[]
    for(const r of store.rows()){
      const data=rewrite(r,list)
      if(JSON.stringify(data)!==JSON.stringify(r))changes.push({data})
    }
    const action={kind:'fileAction',id:randomUUID(),name:label,moves:list.map(({from,to})=>({from,to})),undoId:undoId||''}
    if(undoId){
      const prior=store.row(undoId)
      if(!prior||prior.undone||prior.kind!=='fileAction')throw Error('无法重复撤销')
      changes.push({data:{...prior,undone:true}})
    }
    const completed=[]
    try{
      for(const m of list){
        if(await exists(m.dest))throw Error('目标已被占用：'+m.to)
        await fs.rename(m.source,m.dest)
        completed.push(m)
      }
      const after=await fingerprints(store.root,list.map(m=>m.to))
      action.moves=action.moves.map((m,i)=>({...m,expected:{size:after[i].size,mtime:after[i].mtime}}))
      changes.push({data:action})
      return await store._save(changes,label)
    }catch(error){
      const failed=[]
      for(const m of completed.reverse()){
        try{if(await exists(m.source))throw Error('occupied'); await fs.rename(m.dest,m.source)}
        catch{failed.push(m.from+' → '+m.to)}
      }
      if(failed.length)throw Error('部分文件无法还原，请手动核对 '+failed.join('，')+'；'+error.message)
      throw error
    }
  })
}
async function undoMove(store,id){
  const r=store.row(id)
  if(!r||r.kind!=='fileAction'||r.undone)throw Error('此操作已撤销或不存在')
  return moveBatch(store,r.moves.map(m=>({from:m.to,to:m.from,expected:m.expected})),'撤销 '+r.name,r.id)
}
async function copyInto(root,files,directory){
  const target=await resolveIn(root,directory)
  await assertPlainDir(target)
  const out=[]
  for(const src of files){
    const st=await fs.lstat(src)
    if(st.isSymbolicLink()||!st.isFile())throw Error('只可复制普通文件')
    const name=path.basename(src)
    const rel=join(directory,name),to=await resolveIn(root,rel,{missing:true,allowRoot:false})
    if(await exists(to)||out.some(item=>item.rel.toLowerCase()===rel.toLowerCase()))throw Error('目标同名，未复制 '+name)
    out.push({src,rel,to})
  }
  const done=[]
  try{
    for(const item of out){
      await fs.copyFile(item.src,item.to,fs.constants.COPYFILE_EXCL)
      done.push(item.rel)
    }
  }catch(e){throw Error('已复制 '+done.length+' 份，剩余文件未处理。'+e.message)}
  return done
}
async function importOrLink(root,files,dir,copy=false) {
  const linked=[],external=[]
  for(const f of files){
    const actual=await fs.realpath(f)
    if(!copy&&inside(root,actual)){
      const rel=relative(path.relative(root,actual),false)
      await resolveIn(root,rel)
      linked.push(rel)
    }else external.push(f)
  }
  if(external.length){
    if(dir)await ensureDirectories(root,[dir])
    linked.push(...await copyInto(root,external,dir))
  }
  return linked
}
async function makeFile(root,rel,body) {
  const dest=await resolveIn(root,rel,{missing:true,allowRoot:false})
  await fs.writeFile(dest,body,{flag:'wx'})
  return rel
}
async function snippet(root,p,start,length) {
  const file=await resolveIn(root,p,{allowRoot:false})
  if(!Number.isSafeInteger(start)||start<0||!Number.isSafeInteger(length)||length<1||length>16*1024*1024)throw Error('读取范围不合规')
  const h=await fs.open(file,'r')
  try{
    const s=await h.stat()
    if(!s.isFile())throw Error('只能读取文件')
    const buf=Buffer.alloc(Math.min(length,Math.max(0,s.size-start)))
    const {bytesRead}=await h.read(buf,0,buf.length,start)
    return buf.subarray(0,bytesRead)
  }finally{await h.close()}
}
async function saveVersion(store,projectId,srcRel,note=''){
  const rel=relative(srcRel,false)
  const src=await resolveIn(store.root,rel,{allowRoot:false})
  const st=await fs.lstat(src)
  if(st.isSymbolicLink()||!st.isFile())throw Error('只能为普通文件存为新版本')
  const dir=path.posix.dirname(rel)==='.'?'':path.posix.dirname(rel)
  const ext=path.extname(rel)
  const clean=stem(rel)||path.basename(rel,ext)
  const existing=store.rows().find(r=>r.kind==='group'&&r.project===projectId&&r.versions?.some(v=>v.path===rel))
  let n=existing?existing.versions.length+1:2
  let nextRel,dest
  while(n<999){
    nextRel=join(dir,clean+'_v'+n+ext)
    dest=await resolveIn(store.root,nextRel,{missing:true,allowRoot:false})
    if(!(await exists(dest)))break
    n++
  }
  if(!dest||await exists(dest))throw Error('无法生成不重名的新版本号')
  await fs.copyFile(src,dest,fs.constants.COPYFILE_EXCL)
  const [srcMeta,newMeta]=await fingerprints(store.root,[rel,nextRel],false)
  const entry={...newMeta,status:'草稿',body:String(note||'').trim()}
  const group=existing
    ? {...existing,versions:[...existing.versions,entry]}
    : {kind:'group',id:randomUUID(),project:projectId,name:clean,versions:[{...srcMeta,status:'草稿'},entry],final:''}
  await store.commit([{data:group}],'存为新版本 · '+base(nextRel))
  return {path:nextRel,group}
}
module.exports={ensureDirectories,moveBatch,undoMove,copyInto,importOrLink,makeFile,rewrite,fingerprints,snippet,saveVersion}
