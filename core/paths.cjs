'use strict'
const fs = require('node:fs/promises')
const path = require('node:path')
const {randomUUID, createHash} = require('node:crypto')
const native = require('node:fs')
const META = '_木录数据'
const MANIFEST = '工作区.json'
const denyName = /^(con|nul|prn|aux|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i
const ignored = name => name.toLowerCase() === META.toLowerCase() ||
  /^(?:\.git|\.svn|\.obsidian|\.trash|node_modules|\$recycle\.bin|System Volume Information|\.DS_Store|desktop\.ini|thumbs\.db|~\$.*|\.mulu-.*\.tmp)$/i.test(name)
function part(s) {
  if (typeof s !== 'string' || !s || s.length > 255 || /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(s) ||
      denyName.test(s) || s === '.' || s === '..' || ignored(s)) throw Error('文件名不可用或属于保留目录：'+String(s).slice(0,80))
  return s
}
function relative(s, allowRoot=true) {
  if (s === '' && allowRoot) return ''
  if (typeof s !== 'string' || s.length>10000) throw Error('需要工作区内的相对路径')
  return s.replaceAll('\\','/').split('/').map(part).join('/')
}
function join(...paths) { return relative(paths.filter(Boolean).join('/')) }
const base = s => s.split('/').at(-1)
const parent = s => s.split('/').slice(0,-1).join('/')
function inside(root, target) {
  const r=path.relative(root,target)
  return !r || (!path.isAbsolute(r) && r!=='..' && !r.startsWith('..'+path.sep))
}
function under(s,root) {
  return typeof s==='string' && (!root || s.toLowerCase()===root.toLowerCase() || s.toLowerCase().startsWith(root.toLowerCase()+'/'))
}
async function resolveIn(root, s, {missing=false,allowRoot=true}={}) {
  const rel=relative(s,allowRoot)
  let file=root
  for (const name of rel.split('/').filter(Boolean)) {
    file=path.join(file,name)
    try {
      const st=await fs.lstat(file)
      if(st.isSymbolicLink()) throw Error('为保护资料，不能穿过符号链接或目录联接')
      if(!inside(root,await fs.realpath(file))) throw Error('目标超出工作区')
    } catch(e) {
      if(!missing || e.code!=='ENOENT') throw e
    }
  }
  return file
}
const exists=async p=>{try{await fs.lstat(p);return true}catch(e){if(e.code==='ENOENT')return false;throw e}}
async function assertPlainDir(p) {
  const s=await fs.lstat(p)
  if(s.isSymbolicLink() || !s.isDirectory()) throw Error('数据目录无效或是符号链接')
}
async function readSmall(file,limit=8*1024*1024) {
  const st=await fs.lstat(file)
  if(!st.isFile() || st.isSymbolicLink()) throw Error('只能读取普通文件')
  if(st.size>limit) throw Error('文件超过本次读取上限 '+Math.ceil(limit/1024/1024)+' MB，请用系统程序打开')
  return fs.readFile(file)
}
// Unique final names and same-directory publication keep partial JSON out of cloud merges.
async function publish(file,bytes,replace=false) {
  const tmp=path.join(path.dirname(file),'.mulu-'+randomUUID()+'.tmp')
  const handle=await fs.open(tmp,'wx')
  try {
    try { await handle.writeFile(bytes); await handle.sync() } finally { await handle.close() }
    if(!replace && await exists(file)) throw Error('同名文件已存在，不覆盖')
    await fs.rename(tmp,file)
  } finally {await fs.unlink(tmp).catch(()=>{})}
}
async function digest(file) {
  const hash=createHash('sha256')
  for await (const chunk of native.createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}
function compare(a,b) {return a.localeCompare(b,'zh-CN',{numeric:true,sensitivity:'base'})}
async function batch(items,n,fn) {
  const out=[]; let i=0
  await Promise.all(Array.from({length:Math.min(n,items.length)},async()=>{
    while(i<items.length){const j=i++; out[j]=await fn(items[j],j)}
  }))
  return out
}
async function scan(root,folders,{recursive=true,limit=30000,dirsOnly=false}={}) {
  const files=[],issues=[],queue=[],seen=new Set()
  for (const r of folders) {
    const rel=relative(r)
    try {
      const p=await resolveIn(root,rel)
      await assertPlainDir(p)
      queue.push({abs:p,rel})
    } catch(e){issues.push({path:rel,message:e.code==='ENOENT'?'目录不存在或尚未同步':e.message})}
  }
  let truncated=false
  for(let i=0;i<queue.length;i++) {
    const {abs,rel}=queue[i]
    if(seen.has(rel.toLowerCase())) continue
    seen.add(rel.toLowerCase())
    let list
    try{list=await fs.readdir(abs,{withFileTypes:true})}
    catch(e){issues.push({path:rel,message:e.message});continue}
    list=list.filter(e=>!ignored(e.name)&&!e.isSymbolicLink()&&(e.isDirectory()||(!dirsOnly&&e.isFile())))
      .sort((a,b)=>Number(b.isDirectory())-Number(a.isDirectory())||compare(a.name,b.name))
    if(list.length+files.length>limit){list=list.slice(0,limit-files.length);truncated=true}
    const more=await batch(list,20,async entry=>{
      let p
      try {
        p=join(rel,entry.name)
        const full=path.join(abs,entry.name)
        const st=await fs.lstat(full)
        if(st.isSymbolicLink())return
        return {name:entry.name,path:p,dir:st.isDirectory(),size:st.size,mtime:Math.trunc(st.mtimeMs)}
      }catch(e){if(issues.length<100)issues.push({path:p||entry.name,message:e.message})}
    })
    for(const item of more.filter(Boolean)){
      files.push(item)
      if(item.dir&&recursive)queue.push({abs:path.join(root,item.path),rel:item.path})
    }
    if(truncated) break
  }
  return {files,issues,truncated}
}
module.exports={META,MANIFEST,ignored,part,relative,join,base,parent,under,inside,resolveIn,exists,assertPlainDir,readSmall,publish,digest,batch,scan,compare}
