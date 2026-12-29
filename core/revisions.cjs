'use strict'
// Store commits own the paths and parent links. Each distinct byte stream is stored once,
// independent of file name. Snapshot blobs are never used as the editable working file.
const path=require('node:path')
const fs=require('node:fs/promises')
const native=require('node:fs')
const {pipeline}=require('node:stream/promises')
const {Transform}=require('node:stream')
const {createHash,randomUUID}=require('node:crypto')
const {META,assertPlainDir,base,relative,resolveIn,readSmall,digest,exists}=require('./paths.cjs')

const FOLDER='文件版本'
const AUTO_LIMIT=128*1024*1024
const isDocument=rel=>/\.(docx?|docm|wps|xls[xm]?|et|ppt[xm]?|pdf|md|markdown|txt|csv|tsv|rtf|odt|ods|odp|xml|json|html?|tex|rst|log)$/i.test(rel)
const key=s=>s.toLowerCase()
const sha=buf=>createHash('sha256').update(buf).digest('hex')
const changed=()=>Error('文件在操作期间发生变化，请刷新后重新核对')
const sameStat=(a,b)=>a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs&&a.ino===b.ino
const blobName=hash=>FOLDER+'/'+hash.slice(0,2)+'/'+hash+'.bin'

async function folder(s,hash,create=false){
  if(!/^[0-9a-f]{64}$/.test(hash))throw Error('文件指纹无效')
  let dir=path.join(s.root,META)
  await assertPlainDir(dir)
  for(const part of [FOLDER,hash.slice(0,2)]){
    dir=path.join(dir,part)
    if(create)await fs.mkdir(dir).catch(e=>{if(e.code!=='EEXIST')throw e})
    await assertPlainDir(dir)
  }
  return dir
}
async function checkedBlob(s,entry){
  try{
    const file=path.join(await folder(s,entry.hash),entry.hash+'.bin')
    const st=await fs.lstat(file)
    if(!st.isFile()||st.isSymbolicLink()||st.size!==entry.size||await digest(file)!==entry.hash)
      throw Error('文件版本校验失败，已停止读取。请检查备份或同步状态')
    return file
  }catch(e){
    if(e.code==='ENOENT')throw Error('历史原件尚未同步或备份不含原件，请核对「_木录数据/文件版本」')
    throw e
  }
}
async function working(s,rel,hash=true){
  const file=await resolveIn(s.root,rel,{allowRoot:false,missing:true})
  try{
    const st=await fs.lstat(file)
    if(!st.isFile()||st.isSymbolicLink())throw Error('只能记录普通文件')
    const info={file,st,hash:hash?await digest(file):undefined,size:st.size,mtime:st.mtimeMs,ctime:st.ctimeMs}
    if(hash&&!sameStat(st,await fs.lstat(file)))throw changed()
    return info
  }catch(e){
    if(e.code==='ENOENT'&&!(await exists(file)))return {missing:true,file,hash:null}
    throw e
  }
}
async function writeBlob(s,info){
  const dir=await folder(s,info.hash,true),file=path.join(dir,info.hash+'.bin')
  if(!(await exists(file))){
    const tmp=path.join(dir,'.mulu-'+randomUUID()+'.tmp')
    try{
      const sum=createHash('sha256')
      await pipeline(native.createReadStream(info.file),
        new Transform({transform(chunk,_,done){sum.update(chunk);done(null,chunk)}}),
        native.createWriteStream(tmp,{flags:'wx'}))
      if(sum.digest('hex')!==info.hash||!sameStat(info.st,await fs.lstat(info.file)))throw changed()
      if(!await exists(file))await fs.rename(tmp,file)
    }finally{await fs.unlink(tmp).catch(()=>{})}
  }
  await checkedBlob(s,info)
}
function find(s,rel){
  const list=s.rows().filter(r=>r.kind==='fileRevision'&&key(r.path)===key(rel))
  if(list.length>1)throw Error('同一路径存在多条版本线，请先核对同步状态')
  return list[0]
}
function reference(s,{id,rev}){
  const v=s.versions.get(id)?.get(rev)
  if(!v||v.data?.kind!=='fileRevision'||v.data.missing)throw Error('没有找到这份历史原件')
  return v.data
}
async function revisionBytes(s,ref,limit=AUTO_LIMIT){
  const entry=reference(s,ref)
  if(entry.size>limit)throw Error('历史原件过大，请使用「导出原件」')
  const bytes=await readSmall(await checkedBlob(s,entry),limit)
  if(sha(bytes)!==entry.hash)throw changed()
  return bytes
}
async function exportRevision(s,ref,out){
  const entry=reference(s,ref)
  if(path.extname(out).toLowerCase()!==path.extname(entry.path).toLowerCase())throw Error('请保留原件扩展名')
  await fs.copyFile(await checkedBlob(s,entry),out,fs.constants.COPYFILE_EXCL)
  if(await digest(out)!==entry.hash)throw Error('导出后校验未通过，请检查目标磁盘')
}
function historyOf(s,row){
  if(!row)return []
  // Parent order matters even when two saves have the same timestamp or clocks differ.
  const entries=new Map(s.history(row.id).map(v=>[v.rev,v])),seen=new Set(),ordered=[]
  const todo=[...row._heads].reverse()
  while(todo.length){
    const rev=todo.pop(),v=entries.get(rev)
    if(!v||seen.has(rev))continue
    seen.add(rev)
    if(v.data?.kind==='fileRevision')ordered.push({rev,parents:v.parents,at:v.at,device:v.device,label:v.label,...v.data})
    todo.push(...v.parents.slice().reverse())
  }
  return ordered.map((v,i)=>({...v,number:ordered.length-i}))
}
async function timeline(s,pathName){
  const rel=relative(pathName,false)
  await s.refresh()
  const row=find(s,rel)
  let disk
  try{
    const {hash,size,mtime,missing}=await working(s,rel)
    disk={hash,size,mtime,missing:!!missing}
  }catch(e){disk={error:e.message}}
  return {path:rel,id:row?.id,heads:row?._heads||[],tracking:!!row?.tracking,disk,versions:historyOf(s,row)}
}
async function saveHead(s,row,label){
  if(row._heads?.length>1)throw Error('存在多个离线版本，请先在同步中心选择要保留的版本')
  await s._save([{data:row}],label+' · '+base(row.path))
  return s.row(row.id)
}
async function captureInside(s,rel,opts={},disk){
  if(s.issues.length)throw Error('工作区有同步问题，暂时无法记录文件版本')
  const prev=find(s,rel)
  if(opts.id&&prev?.id!==opts.id)return null
  if(opts.auto&&((prev&&!prev.tracking)||(!prev&&(!isDocument(rel)||opts.knownOnly))))return null
  if(prev?._heads.length>1)throw Error('文件有多个离线版本，请先在同步中心核对')
  if(opts.expected!==undefined&&prev?._heads[0]!==opts.expected)throw changed()
  if(!disk){
    const info=await working(s,rel,false)
    if(opts.auto&&info.size>AUTO_LIMIT)throw Error('文件大于 128 MB，请在「文件历史」中手动保存版本')
    disk=info.missing?info:await working(s,rel)
  }
  if(disk.missing){
    if(!opts.allowMissing)throw Error('原文件缺失，请先核对路径')
    if(!prev||prev.missing)return prev
    return saveHead(s,{...prev,missing:true,source:'missing',note:'路径下未找到原文件',restoredFrom:''},'文件缺失')
  }
  const note=String(opts.note||'').trim().slice(0,1000)
  const tracking=opts.tracking??prev?.tracking??true
  if(prev?.hash===disk.hash&&!prev.missing&&prev.tracking===tracking&&!note&&!opts.force){
    if(!opts.auto||opts.repair)await writeBlob(s,disk)
    return prev
  }
  if(opts.auto&&opts.fromWatch&&prev&&prev._device!==s.device&&s.history(prev.id).some(v=>v.data?.hash===disk.hash))
    throw Error('磁盘文件与其他设备的最新版本不一致，请先核对同步，再手动保存')
  await writeBlob(s,disk)
  let id=prev?.id||'doc-'+sha(key(rel))
  if(!prev&&s.versions.has(id))id=randomUUID()
  const row={id,kind:'fileRevision',name:base(rel),path:rel,hash:disk.hash,size:disk.size,mtime:disk.mtime,ctime:disk.ctime,
    source:opts.source||'manual',note,tracking:!!tracking,restoredFrom:opts.restoredFrom||'',_heads:prev?._heads}
  if(opts.batch){opts.batch.push({data:row});return row}
  return saveHead(s,row,opts.label||(prev?'保存文件版本':'开始记录文件'))
}
async function capture(s,pathName,opts={}){
  const rel=relative(pathName,false)
  return s.enqueue(async()=>{await s.refresh();return captureInside(s,rel,opts)})
}
// Group metadata for bulk imports. Per-file byte snapshots and parent links stay independent.
async function captureBatch(s,paths,{label='批量保存版本',manual=false}={}){
  const distinct=new Map()
  for(const pathName of paths){
    const rel=relative(pathName,false)
    if(manual||isDocument(rel))distinct.set(key(rel),rel)
  }
  const items=[...distinct.values()],errors=[]
  let recorded=0
  for(let start=0;start<items.length;start+=100){
    const batch=[]
    await s.enqueue(async()=>{
      await s.refresh()
      for(const rel of items.slice(start,start+100)){
        try{
          await captureInside(s,rel,{source:manual?'manual':'operation',auto:!manual,batch,label})
        }catch(e){errors.push({path:rel,error:e.message})}
      }
      if(batch.length){
        await s._save(batch,label+' · '+batch.length+' 份')
        recorded+=batch.length
      }
    })
  }
  return {recorded,skipped:items.length-recorded-errors.length,errors}
}
async function setTracking(s,rel,tracking){
  rel=relative(rel,false)
  return s.enqueue(async()=>{
    await s.refresh()
    const prev=find(s,rel)
    if(tracking)return captureInside(s,rel,{tracking:true,source:'track',label:prev?'恢复自动记录':'开始记录文件'})
    if(!prev||!prev.tracking)return prev
    return saveHead(s,{...prev,tracking:false,note:'',source:'pause',restoredFrom:''},'暂停自动记录')
  })
}
async function installCopy(s,entry,rel,expected){
  const blob=await checkedBlob(s,entry)
  const dest=await resolveIn(s.root,rel,{allowRoot:false,missing:true})
  await assertPlainDir(path.dirname(dest))
  const tmp=path.join(path.dirname(dest),'.mulu-'+randomUUID()+'.tmp')
  try{
    await fs.copyFile(blob,tmp,fs.constants.COPYFILE_EXCL)
    if(await digest(tmp)!==entry.hash)throw Error('恢复副本校验失败，当前文件未变')
    const actual=await working(s,rel)
    if(actual.hash!==expected)throw changed()
    if(expected===null)await fs.copyFile(tmp,dest,fs.constants.COPYFILE_EXCL)
    else await fs.rename(tmp,dest)
    const disk=await working(s,rel)
    if(disk.hash!==entry.hash)throw changed()
    return disk
  }finally{await fs.unlink(tmp).catch(()=>{})}
}
function restore(s,req){
  return s.enqueue(async()=>{
    await s.refresh(true)
    const rel=relative(req.path,false),row=find(s,rel),target=reference(s,req)
    if(!row||row.id!==target.id||row._heads.length!==1||row._heads[0]!==req.head||s.issues.length)throw changed()
    if(key(path.extname(target.path))!==key(path.extname(rel)))throw Error('扩展名已变，请使用「导出原件」')
    await checkedBlob(s,target)
    const before=await working(s,rel)
    if(before.hash!==req.expectedHash)throw changed()
    if(before.hash===target.hash&&!row.missing&&row.hash===target.hash)return row
    // Preserve even an unsaved external edit that the watcher has not observed yet.
    const saved=before.missing?null:await captureInside(s,rel,{label:'恢复前自动保留',source:'safety'},before)
    const head=s.row(row.id)._heads[0]
    const disk=await installCopy(s,target,rel,before.hash)
    try{
      await s.refresh()
      return await captureInside(s,rel,{expected:head,source:'restore',force:true,restoredFrom:req.rev,
        label:'恢复文件版本',note:'恢复自 '+req.rev.slice(0,8)},disk)
    }catch(e){
      if(saved){
        try{await installCopy(s,saved,rel,target.hash)}
        catch{throw Error('恢复记录写入失败，旧文件已保留在历史中。请核对当前文件。'+e.message)}
      }
      throw e
    }
  })
}
async function backupBlobs(s,zip){
  const seen=new Set()
  for(const op of s.ops)for(const {data:d} of op.changes){
    if(d?.kind!=='fileRevision'||seen.has(d.hash))continue
    const file=await checkedBlob(s,d)
    zip.addFile(file,META+'/'+blobName(d.hash),{compress:d.size<64*1024*1024})
    seen.add(d.hash)
  }
  return seen.size
}
module.exports={AUTO_LIMIT,isDocument,capture,captureBatch,find,timeline,reference,revisionBytes,checkedBlob,exportRevision,restore,setTracking,working,backupBlobs}
