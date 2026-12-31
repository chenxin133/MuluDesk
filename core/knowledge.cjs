'use strict'
const {marked}=require('marked')
const prefix='#mulu/'
const kinds={note:'知识页',project:'项目',item:'资料',person:'联系人',node:'画布主题',file:'文件',folder:'文件夹'}
const escapeLabel=s=>String(s).replace(/[\r\n]/g,' ').replace(/([\\\[\]|])/g,'\\$1')
const encode=s=>encodeURIComponent(s).replace(/\(/g,'%28').replace(/\)/g,'%29')
function link(kind,id,name,image=false,anchor=''){
  return (image?'!':'')+'['+escapeLabel(name)+']('+prefix+kind+'/'+encode(id)+(anchor?'#'+encode(anchor):'')+')'
}
function reference(href){
  if(!href?.startsWith(prefix))return
  const [kind,part]=href.slice(prefix.length).split('/')
  if(!Object.hasOwn(kinds,kind)||!part)return
  const [id,anchor='']=part.split('#')
  try{return {kind,id:decodeURIComponent(id),anchor:decodeURIComponent(anchor)}}catch{}
}
function rewriteLinks(text,replace,parser=marked){
  const tokens=parser.lexer(text)
  const edits=[]
  let offset=0
  parser.walkTokens(tokens,t=>{
    if(!['code','codespan','image','link','html','vaultLink'].includes(t.type))return
    const start=text.indexOf(t.raw,offset)
    if(start<0)return
    offset=start+t.raw.length
    if(t.href){
      const out=replace(t)
      if(out!=null&&out!==t.raw)edits.push([start,offset,out])
    }
  })
  for(const [a,b,value] of edits.reverse())text=text.slice(0,a)+value+text.slice(b)
  return text
}
function rewritePaths(body,move){
  if(!body.includes(prefix))return body
  return rewriteLinks(body,t=>{
    const ref=reference(t.href)
    if(!ref||!['file','folder'].includes(ref.kind))return
    const path=move(ref.id)
    if(path!==ref.id)return t.raw.replace(t.href,prefix+ref.kind+'/'+encode(path))
  })
}
const memo=new WeakMap()
function referencedBy(note,target){
  if(note.id===target.id||!note.body)return false
  let data=memo.get(note)
  if(!data||data.body!==note.body){
    const ids=new Set(),plain=[]
    marked.walkTokens(marked.lexer(note.body),t=>{
      if(t.type==='link'||t.type==='image'){
        const ref=reference(t.href)
        if(ref)ids.add(ref.kind+'/'+ref.id)
        if(t.tokens)for(const part of t.tokens)part.inLink=true
      }else if(t.type==='text'&&!t.tokens&&!t.inLink)plain.push(t.text)
    })
    data={body:note.body,ids,plain:plain.join('\n')};memo.set(note,data)
  }
  if(data.ids.has(target.kind+'/'+target.id))return true
  // Older pages only stored the literal @name.
  return !!target.name&&data.plain.includes('@'+target.name)&&new RegExp('@'+target.name.replace(/[.*+?^{}$()|[\]\\]/g,'\\$&')+'(?![\\p{L}\\p{N}_])','u').test(data.plain)
}
function headings(){
  let levels=[]
  return depth=>{
    levels=levels.filter(v=>v.depth<=depth)
    if(levels.at(-1)?.depth!==depth)levels.push({depth,n:0})
    levels.at(-1).n++
    return levels.map(v=>v.n).join('.')
  }
}
function family(notes,root){
  const children=new Map(),seen=new Set([root])
  for(const n of notes){if(!children.has(n.parent))children.set(n.parent,[]);children.get(n.parent).push(n.id)}
  for(const id of seen)for(const next of children.get(id)||[])seen.add(next)
  return seen
}
function validateTree(rows,changes){
  const parents=new Map(rows.filter(r=>r.kind==='note').map(r=>[r.id,r.parent]))
  for(const c of changes)if(c.data?.kind==='note')parents.set(c.id,c.data.parent)
  for(const {id,data} of changes)if(data?.kind==='note'){
    const seen=new Set([id])
    let p=data.parent
    while(p){
      if(seen.has(p))throw Error('知识页不能移到自己或子页面下')
      seen.add(p)
      if(!parents.has(p))throw Error('上级知识页已不存在，请重新选择')
      p=parents.get(p)
    }
  }
}
module.exports={prefix,kinds,link,reference,rewriteLinks,rewritePaths,referencedBy,headings,family,validateTree}
