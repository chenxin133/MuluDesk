'use strict'
const fs=require('node:fs/promises'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const {Marked}=require('marked')
const {resolveIn,relative,ignored,readSmall,assertPlainDir,base,parent,inside}=require('./paths.cjs')
const {ensureDirectories}=require('./files.cjs')
const {wiki,linkIndex,resolveLink,noteName,imageName,splitProperties}=require('./obsidian-markdown.cjs')
const {link,rewriteLinks}=require('./knowledge.cjs')

function deletedGroups(s,now=Date.now()){
  const groups=new Map()
  for(const [id,tips] of s.tips){
    if(tips.length!==1||tips[0].data)continue
    const {op,parents}=tips[0]
    const expires=Date.parse(op.at)+30*86400000
    if(!(expires>now))continue
    const data=s.versions.get(id).get(parents[0])?.data
    if(data?.kind!=='note')continue
    if(!groups.has(op.id))groups.set(op.id,{id:op.id,at:op.at,expires,rows:[]})
    groups.get(op.id).rows.push(data)
  }
  return [...groups.values()].sort((a,b)=>b.at.localeCompare(a.at))
}
function bin(s){
  return deletedGroups(s).map(({rows,...g})=>{
    const ids=new Set(rows.map(n=>n.id))
    const root=rows.find(n=>!ids.has(n.parent))||rows[0]
    return {...g,name:root.name,count:rows.length,root:root.id}
  })
}
async function undelete(s,op){
  await s.refresh()
  const group=deletedGroups(s).find(g=>g.id===op)
  if(!group)throw Error('页面已恢复或已超过回收站保留期，请查看操作历史')
  const ids=new Set(group.rows.map(n=>n.id))
  await s.commit(group.rows.map(n=>({heads:[op],data:{...n,parent:ids.has(n.parent)||s.row(n.parent)?.kind==='note'?n.parent:''}})),'从回收站恢复知识页')
}
const md=/\.(?:md|markdown)$/i
const parser=new Marked({gfm:true,extensions:[wiki]})
async function importPages(s,{folder,files},confirm){
  const root=folder||path.dirname(files[0])
  await assertPlainDir(root)
  if(path.parse(root).root===root&&folder)throw Error('请选择具体的笔记目录')
  if(folder&&inside(root,s.root))throw Error('请选择单独的笔记仓库，不能包含当前工作区')
  const sources=[],assets=[],queue=['']
  let visited=0
  if(folder){
    for(const dir of queue){
      for(const entry of await fs.readdir(await resolveIn(root,dir),{withFileTypes:true})){
        if(++visited>100000)throw Error('目录项过多，请选择较小的子目录')
        if(entry.name.startsWith('.')||ignored(entry.name)||entry.isSymbolicLink())continue
        const rel=relative([dir,entry.name].filter(Boolean).join('/'))
        if(entry.isDirectory())queue.push(rel)
        else if(entry.isFile())(md.test(rel)?sources:assets).push(rel)
      }
    }
  }else for(const f of files){
    if(!md.test(f)||!inside(root,f)||path.dirname(f)!==root)throw Error('请从同一目录选择 Markdown 文件')
    sources.push(relative(path.basename(f)))
  }
  if(!sources.length)throw Error('没有找到 Markdown 笔记')
  if(sources.length>3000)throw Error('单次最多导入 3000 篇，请分目录导入')
  const notes=[],rows=[],targets=new Map(),folders=new Map(),copy=new Map()
  let bytes=0,unresolved=0
  const out='知识库附件/'+randomUUID()
  function directory(dir){
    if(!dir&&!folder)return ''
    if(!folders.has(dir)){
      const row={kind:'note',id:randomUUID(),name:dir?base(dir):path.basename(root),body:'',icon:'FolderOpen',parent:dir?directory(parent(dir)):''}
      folders.set(dir,row.id);rows.push(row)
    }
    return folders.get(dir)
  }
  for(const file of sources.sort()){
    const b=await readSmall(await resolveIn(root,file),8*1024*1024)
    if((bytes+=b.length)>12*1024*1024)throw Error('笔记合计超过 12 MB，请分目录导入')
    const text=new TextDecoder('utf-8',{fatal:true}).decode(b).replace(/\r\n?/g,'\n')
    if(text.includes('\0'))throw Error('需要 UTF-8 格式的 Markdown 文本')
    const {aliases,tags,body}=splitProperties(text)
    const row={kind:'note',id:randomUUID(),name:base(file).replace(md,''),parent:directory(parent(file)),body:text,tags:tags.join('、'),obsidian:true,paths:[]}
    const key=file.replace(md,'.md')
    targets.set(key,row)
    notes.push({path:key,aliases,row,body})
    rows.push(row)
  }
  // Only files under the explicitly selected folder can be copied. For a
  // single Markdown import ask before including neighboring relative assets.
  const index=linkIndex(notes,assets)
  const byName=new Map()
  for(const p of assets){
    const k=base(p).toLowerCase()
    byName.set(k,byName.has(k)?null:p)
  }
  for(const {row,body,path:from} of notes){
    const prefix=row.body.slice(0,row.body.length-body.length)
    row.body=prefix+rewriteLinks(body,t=>{
      const href=t.href
      if(!href||/^([a-z][\w+.-]*:|[#/\\])/i.test(href))return
      const isWiki=t.type==='vaultLink'
      const hit=resolveLink(index,from,{href:href.replace(/\.markdown(?=#|$)/i,'.md'),wiki:isWiki})
      const dest=targets.get(hit.path)
      if(dest)return link('note',dest.id,t.title&&isWiki?t.title:t.text||dest.name,false,hit.anchor)
      let p=hit.path
      if(!p){
        let raw=href.split('#')[0]
        if(!isWiki)try{raw=decodeURIComponent(raw)}catch{return}
        const local=path.posix.join(parent(from),raw)
        if(!raw.startsWith('/')&&!raw.includes('\\')&&local.split('/').every(x=>x&&!x.startsWith('.')&&!ignored(x))&&!md.test(raw)){
          if(folder)p=index.paths.get(local.toLowerCase())?.[0]||(isWiki?(index.paths.get(raw.toLowerCase())?.[0]||byName.get(raw.toLowerCase())):null)
          else if(/\.(?:jpe?g|png|webp|gif|bmp|avif|pdf|xlsx?|docx?|pptx?|csv|txt|zip|mp[34]|wav)$/i.test(raw))p=local
        }
      }
      if(!p||md.test(p)){unresolved++;return}
      const next=out+'/'+p
      copy.set(p,next)
      if(!row.paths.includes(next))row.paths.push(next)
      return link('file',next,t.text||base(p),imageName(p)&&(t.type==='image'||t.embed))
    },parser)
  }
  const sizes=[]
  for(const [p,dest] of copy){
    const src=await resolveIn(root,p).catch(()=>null)
    if(!src)throw Error('找不到笔记引用的附件，请检查文件或改用文件夹导入。'+p)
    if(!folder&&sizes.length>=12)throw Error('单次引用超过 12 份附件，请将笔记和所需附件放到独立目录，再使用文件夹导入')
    const info=await fs.lstat(src)
    if(!info.isFile())throw Error('附件必须是普通文件 '+p)
    sizes.push({p,dest,size:info.size})
  }
  if(!await confirm('导入知识库','导入 '+notes.length+' 篇笔记，复制 '+copy.size+' 份附件？',
    root+'\n\n不改动来源。副本将随工作区同步。'+(unresolved?'有 '+unresolved+' 个未解析的链接将保留原文。':'')+
    (sizes.length?'\n附件共 '+(sizes.reduce((n,f)=>n+f.size,0)/1048576).toFixed(1)+' MB\n'+sizes.slice(0,12).map(f=>f.p).join('\n')+(sizes.length>12?'\n…':''):''),'确认导入'))return null
  if(copy.size)await ensureDirectories(s.root,[...copy.values()].map(parent))
  for(const [src,dest] of copy)await fs.copyFile(await resolveIn(root,src),await resolveIn(s.root,dest,{missing:true}),fs.constants.COPYFILE_EXCL)
  await s.commit(rows.map(data=>({data})),'导入知识库 · '+notes.length+' 篇')
  return {id:folders.get('')||notes[0].row.id,count:notes.length,assets:copy.size,unresolved}
}
module.exports={bin,undelete,importPages}
