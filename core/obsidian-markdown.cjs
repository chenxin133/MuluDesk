'use strict'
const {Marked}=require('marked')

// The reading view and backlink index share one tokenizer. Code spans and
// fenced examples are left to Marked and never contribute accidental links.
const wiki={
  name:'vaultLink',level:'inline',
  start(src){
    const n=src.indexOf('[[')
    if(n>=0)return n&&src[n-1]==='!'?n-1:n
  },
  tokenizer(src){
    const hit=/^(!?)\[\[([^\]\n]{1,2048})\]\]/.exec(src)
    if(!hit)return
    const [target,...labels]=hit[2].replaceAll('\\|','|').split('|')
    const href=target.trim(),title=labels.join('|').trim()
    if(href)return {type:'vaultLink',raw:hit[0],embed:!!hit[1],href,title}
  }
}
const markdown=new Marked({gfm:true,extensions:[wiki]})
const fold=s=>s.normalize('NFC').toLowerCase()
const noteName=s=>s.split('/').at(-1).replace(/\.md$/i,'')
const imageName=s=>/\.(?:jpe?g|png|webp|gif|bmp|avif)$/i.test(s)
const unique=list=>Array.from(new Set(list.filter(Boolean)))

// Read only the two common Obsidian list properties. Never reserialize YAML:
// nested objects, comments, quoting and other properties survive every edit.
function propertyValues(line){
  const values=[]
  let value='',quote=''
  for(let i=0;i<line.length;i++){
    const c=line[i]
    if(quote){
      if(c==='\\'&&quote==='"'&&['\\','"'].includes(line[i+1]))value+=line[++i]
      else if(c==="'"&&quote==="'"&&line[i+1]==="'")value+=line[++i]
      else if(c===quote)quote=''
      else value+=c
    }else if((c==='"'||c==="'")&&!value.trim())quote=c
    else if(c==='#'&&/\s/.test(line[i-1])&&/\s/.test(line[i+1]))break
    else if(c===','){values.push(value.trim());value=''}
    else if(c!=='['&&c!==']')value+=c
  }
  return [...values,value.trim()].filter(Boolean)
}
function splitProperties(text){
  const prop=/^---[ \t]*\r?\n([\s\S]*?)^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(text)
  const tags=[],aliases=[]
  if(!prop||prop.index!==0)return {body:text,properties:'',tags,aliases}
  let list
  for(const line of prop[1].split(/\r?\n/)){
    const key=/^(tags?|aliases|alias)\s*:\s*(.*)$/i.exec(line)
    if(key){
      list=/^tag/i.test(key[1])?tags:aliases
      list.push(...propertyValues(key[2]))
    }else if(list&&/^\s*-\s+/.test(line))list.push(...propertyValues(line.replace(/^\s*-\s+/,'')))
    else if(line.trim()&&!/^\s*#/.test(line))list=null
  }
  return {body:text.slice(prop[0].length),properties:prop[1].trimEnd(),tags:tags.map(t=>t.replace(/^#/,'')).filter(Boolean),aliases:unique(aliases)}
}
// Marked.walkTokens concatenates visitor return arrays at every step. Avoid
// materializing those arrays for long link lists and large Markdown tables.
function visitTokens(tokens,visit){
  for(const token of tokens){
    visit(token)
    if(token.type==='table'){
      for(const cell of token.header)visitTokens(cell.tokens,visit)
      for(const row of token.rows)for(const cell of row)visitTokens(cell.tokens,visit)
    }else if(token.type==='list')visitTokens(token.items,visit)
    else if(token.tokens)visitTokens(token.tokens,visit)
  }
}
function describe(text){
  const {body,tags,aliases}=splitProperties(text)
  const refs=new Map()
  visitTokens(markdown.lexer(body),token=>{
    if(token.type==='vaultLink'||token.type==='link'){
      if(token.href&&!/^[a-z][a-z0-9+.-]*:/i.test(token.href)&&token.href.length<=2048)
        refs.set(token.type+':'+token.href,{href:token.href,wiki:token.type==='vaultLink'})
    }
    if(token.type==='text'&&!token.tokens){
      for(const t of token.raw.matchAll(/(?:^|[\s（(【，,。])#([\p{L}\p{M}\p{N}_/-]+)/gu)){
        if(!/^\d+$/.test(t[1]))tags.push(t[1])
      }
    }
  })
  return {tags:unique(tags),aliases,refs:[...refs.values()]}
}
function linkIndex(notes,images=[]){
  const paths=new Map(),short=new Map(),aliases=new Map()
  function add(map,key,path){
    key=fold(key)
    if(!map.has(key))map.set(key,[])
    const arr=map.get(key)
    if(arr.at(-1)!==path)arr.push(path)
  }
  for(const note of notes){
    const path=note.path
    add(paths,path,path)
    add(short,noteName(path),path)
    for(const a of note.aliases||[])add(aliases,a,path)
  }
  for(const path of images){
    add(paths,path,path)
    add(short,path.split('/').at(-1),path)
  }
  return {paths,short,aliases}
}
function decode(value){try{return decodeURIComponent(value)}catch{return value}}
function normalized(root,target){
  const parts=root?root.split('/'):[]
  for(const part of target.split('/')){
    if(part===''||part==='.')continue
    if(part==='..'){
      if(!parts.length)return null
      parts.pop()
    }else{
      if(part.startsWith('.')||/[\\:*?"<>|\x00-\x1f]/.test(part))return null
      parts.push(part)
    }
  }
  return parts.join('/')
}
// Only return paths from the already authorized index. Ambiguous short names
// stay ambiguous instead of linking to an unrelated document by list order.
function resolveLink(index,from,{href,wiki}){
  if(/^https?:\/\//i.test(href))return {url:href}
  const [path,...sections]=href.split('#')
  const anchor=decode(sections.join('#')).trim()
  if(!path)return {path:from,anchor}
  const target=wiki?path:decode(path)
  if(/^(?:\/|\\)|[\\:]/.test(target))return {}
  const parent=from.split('/').slice(0,-1).join('/')
  const explicit=/^\.\.?\//.test(target)
  const exact=/\.md$/i.test(target)||imageName(target)?target:target+'.md'
  const local=normalized(parent,exact)
  if(!local)return {}
  const full=normalized('',exact)
  const roots=explicit?[local]:wiki&&target.includes('/')?[full,local]:[local,full]
  let hits
  for(const candidate of roots){
    if(candidate&&(hits=index.paths.get(fold(candidate))))break
  }
  if(!hits&&wiki&&!explicit){
    hits=index.short.get(fold(noteName(exact)))
    if(hits&&target.includes('/'))hits=hits.filter(p=>p.toLowerCase().endsWith('/'+fold(exact)))
    if(!hits?.length)hits=index.aliases.get(fold(target))
  }
  if(!hits?.length)return {missing:target,anchor}
  return hits.length===1?{path:hits[0],anchor}:{options:hits,anchor}
}
function backlinks(index,notes){
  const out=new Map()
  for(const note of notes){
    const found=new Set()
    for(const ref of note.refs||[]){
      const {path}=resolveLink(index,note.path,ref)
      if(!path||note.path===path||found.has(path)||imageName(path))continue
      found.add(path)
      if(!out.has(path))out.set(path,[])
      out.get(path).push(note.path)
    }
  }
  return out
}
module.exports={wiki,noteName,imageName,splitProperties,describe,linkIndex,resolveLink,backlinks}
