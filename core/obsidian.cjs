'use strict'
const fs=require('node:fs/promises')
const path=require('node:path')
const {randomUUID,createHash}=require('node:crypto')
const {ignored,relative,join,inside,resolveIn,exists,assertPlainDir,readSmall,batch,compare}=require('./paths.cjs')
const {describe,linkIndex,backlinks,noteName,imageName}=require('./obsidian-markdown.cjs')

const MB=1024*1024,NOTE_LIMIT=8*MB,INDEX_LIMIT=64*MB
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const cache=new WeakMap(),queues=new WeakMap()
const conflict='笔记已在其他窗口修改或移走。未覆盖文件，请另存草稿或重新读取后再编辑。'
const actions={before:'编辑前的文件',new:'新建笔记',save:'保存笔记',restore:'恢复历史版本'}

// An absolute root can only come from the native directory chooser. Every
// command carries the connection ID, so a stale editor cannot change vaults.
async function inspectRoot(folder,s,profile){
  if(!path.isAbsolute(folder))throw Error('请选择本机文件夹')
  await assertPlainDir(folder)
  const root=await fs.realpath(folder)
  if(path.relative(folder,root)||root===path.parse(root).root||root.split(path.sep).some(n=>ignored(n)||/^\.(obsidian|trash)$/i.test(n)))
    throw Error('请选择仓库根目录，不能选择整个磁盘、保留目录或目录联接')
  if(!inside(s.root,root)&&(inside(profile,root)||inside(root,profile)))throw Error('请选择木录配置目录以外的笔记文件夹')
  const st=await fs.lstat(root,{bigint:true})
  return {root,key:String(st.dev)+'-'+String(st.ino)}
}
const status=entry=>entry?{id:entry.id,root:entry.root,name:path.basename(entry.root),obsidian:entry.obsidian}:null
function notePath(p,kind='note'){
  const rel=relative(p,false)
  if(rel.split('/').some(name=>name.startsWith('.'))||(kind==='image'?!imageName(rel):!/\.md$/i.test(rel)))
    throw Error(kind==='image'?'仅支持仓库内的常用位图':'仅支持仓库内可见的 Markdown 文件')
  return rel
}
function workspacePath(s,abs){
  return inside(s.root,abs)?relative(path.relative(s.root,abs),false):null
}
function utf8(bytes){
  let text
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{}
  if(text==null||text.includes('\x00'))throw Error('请先将该笔记另存为 UTF-8 Markdown 文件')
  return text
}
async function read(root,rel){
  const abs=await resolveIn(root,rel,{allowRoot:false})
  const before=await fs.lstat(abs)
  const bytes=await readSmall(abs,NOTE_LIMIT)
  const after=await fs.lstat(abs)
  if(before.ino!==after.ino||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs||after.size!==bytes.length)
    throw Error('笔记正在被其他程序修改，请刷新重试')
  return {bytes,text:utf8(bytes),hash:digest(bytes),mtime:after.mtimeMs}
}
async function bind(s,a,ctx,prior){
  const {prefs,savePrefs,chooseFolder,confirm,profile}=ctx
  let next
  if(a.op==='connect'){
    const folder=await chooseFolder('选择 Obsidian 仓库或 Markdown 文件夹',prior?.root||s.root)
    if(!folder)return null
    const info=await inspectRoot(folder,s,profile)
    const marker=await fs.lstat(path.join(info.root,'.obsidian')).catch(()=>null)
    const obsidian=!!marker?.isDirectory()&&!marker.isSymbolicLink()
    const accepted=await confirm('连接 Obsidian 仓库',obsidian?'连接这个 Obsidian 仓库？':'将此文件夹作为 Markdown 仓库连接？',
      info.root+'\n\n木录会在本机索引笔记，读取网盘文件可能触发下载。仅在你保存时写入原文件，不改动 .obsidian 配置。工作区内的文件历史随工作区保存，外部笔记的编辑历史仅存本机，断开后保留。','连接')
    if(!accepted)return null
    next={...info,id:randomUUID(),obsidian}
  }
  const old=prefs.vaults
  prefs.vaults={...old}
  if(next)prefs.vaults[s.space]=next
  else delete prefs.vaults[s.space]
  try{await savePrefs()}catch(e){prefs.vaults=old;throw e}
  cache.delete(s)
  return status(next)
}

// Keep full-text data in memory, separated from the synchronized Store. A
// manual refresh also re-reads files that a sync client gave the same mtime.
async function buildIndex(s,entry,force){
  const {root}=entry,prior=cache.get(s)
  const dirs=[''],images=[],notes=[],documents=new Map(),search=[]
  let visited=0,truncated=false,unreadable=0,partial=0,bytes=0
  for(let i=0;i<dirs.length&&!truncated;i++){
    const dir=dirs[i]
    let list
    try{list=await fs.readdir(await resolveIn(root,dir),{withFileTypes:true})}
    catch(e){if(!dir)throw e;unreadable++;continue}
    for(const item of list.sort((a,b)=>compare(a.name,b.name))){
      if(++visited>100000||notes.length>=15000){truncated=true;break}
      if(item.isSymbolicLink()||item.name.startsWith('.')||ignored(item.name))continue
      let file
      try{file=join(dir,item.name)}catch{unreadable++;continue}
      if(item.isDirectory())dirs.push(file)
      else if(item.isFile()){
        if(/\.md$/i.test(file))notes.push({path:file,name:noteName(file),aliases:[],tags:[]})
        else if(imageName(file))images.push(file)
      }
    }
  }
  await batch(notes,6,async note=>{
    let text=''
    try{
      const file=await resolveIn(root,note.path,{allowRoot:false})
      const st=await fs.lstat(file)
      if(!st.isFile()||st.isSymbolicLink())throw Error('笔记已移走')
      note.mtime=st.mtimeMs;note.size=st.size
      if(st.size>MB||bytes+st.size>INDEX_LIMIT){partial++;note.partial=true}
      else {
        bytes+=st.size
        const key=[st.size,st.mtimeMs,st.ctimeMs,st.ino].join('/')
        let doc=!force&&prior?.id===entry.id&&prior.documents.get(note.path)
        if(!doc||doc.key!==key){
          text=utf8(await readSmall(file,MB))
          doc={key,text:text.toLowerCase(),meta:describe(text)}
        }
        documents.set(note.path,doc)
        Object.assign(note,doc.meta)
        text=doc.text
      }
    }catch{unreadable++;note.partial=true}
    search.push({path:note.path,tags:note.tags.map(t=>t.toLowerCase()),label:[note.path,...note.aliases,...note.tags].join('\n').toLowerCase(),text})
  })
  const reverse=backlinks(linkIndex(notes,images),notes)
  for(const note of notes){note.backlinks=reverse.get(note.path)||[];delete note.refs}
  cache.set(s,{id:entry.id,documents,search})
  return {notes,images,dirs,unreadable,truncated,partial}
}
function searchIndex(s,a){
  const index=cache.get(s)
  if(index?.id!==a.id)throw Error('请重新加载仓库')
  const terms=String(a.q||'').trim().slice(0,512).toLowerCase().split(/\s+/).filter(Boolean)
  return index.search.filter(n=>terms.every(t=>t.startsWith('#')&&t.length>1
    ?n.tags.some(tag=>tag===t.slice(1)||tag.startsWith(t.slice(1)+'/'))
    :n.label.includes(t)||n.text.includes(t))).map(n=>n.path)
}

// External vault history never goes into the workspace or the vault itself.
// Filenames are immutable timestamps, operation codes and content digests.
async function history(s,entry,rel,ctx,create=false){
  const key=digest(JSON.stringify([s.space,entry.root,entry.key,rel.toLowerCase()]))
  const root=path.join(ctx.profile,'Obsidian历史'),dir=path.join(root,key)
  for(const folder of [root,dir]){
    if(!await exists(folder)){
      if(!create)return {dir,versions:[]}
      await fs.mkdir(folder)
    }
    await assertPlainDir(folder)
  }
  const versions=[]
  for(const id of await fs.readdir(dir)){
    const hit=/^(\d{13})-(before|new|save|restore)-([a-f0-9]{64})\.v$/.exec(id)
    if(hit)versions.push({id,at:Number(hit[1]),label:actions[hit[2]],hash:hit[3]})
  }
  versions.sort((a,b)=>b.at-a.at)
  return {dir,versions}
}
async function revision(s,entry,rel,ctx,id){
  const {dir,versions}=await history(s,entry,rel,ctx)
  const source=versions.find(r=>r.id===id)
  if(!source)throw Error('此版本不属于当前笔记')
  const bytes=await readSmall(path.join(dir,id),NOTE_LIMIT)
  if(digest(bytes)!==source.hash)throw Error('历史版本内容校验失败')
  return bytes
}
async function snapshot(s,entry,rel,ctx,workspace,bytes,action){
  if(workspace)return ctx.track(workspace,'Obsidian · '+actions[action])
  const {dir,versions}=await history(s,entry,rel,ctx,true)
  const hash=digest(bytes),last=versions[0]
  if(last?.hash===hash&&digest(await readSmall(path.join(dir,last.id),NOTE_LIMIT))===hash)return
  const at=Math.max(Date.now(),(last?.at||0)+1)
  const file=path.join(dir,at+'-'+action+'-'+hash+'.v')
  const handle=await fs.open(file,'wx',0o600)
  try{
    try{await handle.writeFile(bytes);await handle.sync()}finally{await handle.close()}
  }catch(e){await fs.unlink(file).catch(()=>{});throw e}
}
async function save(s,entry,ctx,rel,a){
  const {root}=entry
  const create=a.op==='create',restore=a.op==='restore'
  const abs=await resolveIn(root,rel,{missing:create,allowRoot:false})
  const workspace=workspacePath(s,abs)
  const old=create?null:await read(root,rel)
  if(old&&old.hash!==a.expected)throw Error(conflict)
  let bytes
  if(restore){
    if(workspace)throw Error('请使用工作区文件历史恢复此版本')
    bytes=await revision(s,entry,rel,ctx,a.rev)
  }else{
    if(typeof a.text!=='string'||a.text.includes('\x00'))throw Error('需要有效的 Markdown 正文')
    if(old&&old.text===a.text)return {path:rel,unchanged:true}
    const eol=old?.text.match(/\r?\n/)?.[0]||'\n'
    const bom=old?.bytes.subarray(0,3).equals(Buffer.from([239,187,191]))?'\ufeff':''
    bytes=Buffer.from(bom+a.text.replace(/\r\n?|\n/g,eol))
  }
  if(bytes.length>NOTE_LIMIT)throw Error('笔记超过 8 MB，请在原程序中编辑')
  if(old&&bytes.equals(old.bytes))return {path:rel,unchanged:true}
  if(create){
    if(await exists(abs))throw Error('同名文件已存在，请换一个名称')
    await fs.mkdir(path.dirname(abs),{recursive:true})
    await resolveIn(root,rel,{missing:true,allowRoot:false})
    // Exclusive creation also covers files added during the directory check.
    await fs.writeFile(abs,bytes,{flag:'wx',flush:true})
  }else{
    await snapshot(s,entry,rel,ctx,workspace,old.bytes,'before')
    const tmp=path.join(path.dirname(abs),'.mulu-'+randomUUID()+'.tmp')
    const handle=await fs.open(tmp,'wx')
    try{
      try{await handle.writeFile(bytes);await handle.sync()}finally{await handle.close()}
      if((await read(root,rel)).hash!==old.hash)throw Error(conflict)
      await fs.rename(tmp,abs)
    }finally{await fs.unlink(tmp).catch(()=>{})}
  }
  const result={path:rel}
  cache.get(s)?.documents.delete(rel)
  try{await snapshot(s,entry,rel,ctx,workspace,bytes,create?'new':restore?'restore':'save')}
  catch(e){result.warning='文件已保存，但新版本尚未登记。'+e.message}
  return result
}
async function dispatch(s,a,ctx){
  const entry=ctx.prefs.vaults?.[s.space]
  if(a.op==='status')return status(entry)
  if(a.op==='connect')return bind(s,a,ctx,entry)
  if(!entry||a.id!==entry.id)throw Error('仓库已断开或切换，请刷新后重试')
  if(a.op==='disconnect')return bind(s,a,ctx,entry)
  const info=await inspectRoot(entry.root,s,ctx.profile)
  if(info.key!==entry.key)throw Error('仓库目录已被替换，请重新选择')
  if(a.op==='index')return buildIndex(s,entry,!!a.force)
  if(a.op==='search')return searchIndex(s,a)
  const rel=notePath(a.path,a.op==='image'?'image':'note')
  const {root}=entry
  if(['create','save','restore'].includes(a.op))return save(s,entry,ctx,rel,a)
  const abs=await resolveIn(root,rel,{allowRoot:false})
  const workspace=workspacePath(s,abs)
  if(a.op==='image')return readSmall(abs,16*MB)
  if(a.op==='read'){
    const {text,hash,mtime}=await read(root,rel)
    return {text,hash,mtime,path:rel,workspace}
  }
  if(a.op==='open'){
    if(!(await fs.lstat(abs)).isFile())throw Error('请选择 Markdown 文件')
    if(!await ctx.confirm('用 Obsidian 打开','将笔记路径传给本机 Obsidian 应用？',abs,'打开'))return false
    if(entry.id!==ctx.prefs.vaults?.[s.space]?.id||(await inspectRoot(root,s,ctx.profile)).key!==entry.key)
      throw Error('仓库已切换，请重新选择笔记')
    await resolveIn(root,rel,{allowRoot:false})
    if(workspace)await ctx.track(workspace,'用 Obsidian 打开前保留')
    try{await ctx.shell.openExternal('obsidian://open?path='+encodeURIComponent(abs));return true}
    catch{throw Error('无法启动 Obsidian，请确认已安装并注册应用链接')}
  }
  if(workspace)throw Error('请使用工作区文件历史')
  if(a.op==='history')return (await history(s,entry,rel,ctx)).versions
  if(a.op==='version'){
    const bytes=await revision(s,entry,rel,ctx,a.rev)
    return {text:utf8(bytes),size:bytes.length}
  }
  throw Error('不支持的仓库操作')
}
async function vault(s,a,ctx){
  if(['status','read','search','image','version','history','open'].includes(a.op))return dispatch(s,a,ctx)
  // Do not use Store.enqueue here. Tracking a workspace file can itself
  // enqueue a Store commit, and would otherwise wait on its own promise.
  const prev=queues.get(ctx.prefs)||Promise.resolve()
  const next=prev.then(()=>dispatch(s,a,ctx))
  queues.set(ctx.prefs,next.catch(()=>{}))
  return next
}
module.exports={vault}
