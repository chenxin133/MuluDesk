'use strict'
const path=require('node:path')
const {unzipSync,zipSync}=require('fflate')
const {resolveIn,readSmall}=require('./paths.cjs')
function decode(data){
  if(data[0]===255&&data[1]===254)return new TextDecoder('utf-16le').decode(data)
  if(data[0]===254&&data[1]===255)return new TextDecoder('utf-16be').decode(data)
  try{return new TextDecoder('utf-8',{fatal:true}).decode(data)}
  catch{return new TextDecoder('gb18030').decode(data)}
}
function xmlDecode(str){
  return str.replace(/&(lt|gt|amp|quot|apos|#x[\da-f]+|#\d+);/gi,(_,v)=>v[0]==='#'
    ? String.fromCodePoint(parseInt(v.slice(v[1]==='x'?2:1),v[1]==='x'?16:10))
    : ({lt:'<',gt:'>',amp:'&',quot:'"',apos:"'"})[v])
}
function xmlEncode(s){return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')}
function safeZip(data,filter=()=>true,limit=100*1024*1024){
  let total=0
  return unzipSync(data,{filter:f=>{
    if(!filter(f.name))return false
    total+=f.originalSize
    if(!Number.isFinite(total)||total>limit||f.name.startsWith('/')||f.name.split('/').includes('..'))throw Error('压缩包内容过大或路径异常')
    return true
  }})
}
function extractOffice(data,ext) {
  const entries=safeZip(data,n=>/^(word\/(document|header\d+|footer\d+)|ppt\/slides\/slide\d+|xl\/(sharedStrings|worksheets\/sheet\d+))\.xml$/.test(n))
  const text=n=>entries[n]?new TextDecoder().decode(entries[n]):''
  const files=Object.keys(entries).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))
  const strip=s=>xmlDecode(s.replace(/<[^>]+>/g,''))
  if(ext==='.xlsx'||ext==='.xlsm'){
    const shared=Array.from(text('xl/sharedStrings.xml').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g),m=>strip(m[1]))
    return files.filter(n=>n.includes('worksheets/')).map((n,i)=>{
      const rows=['工作表 '+(i+1)]
      for(const m of text(n).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)){
        const cells=[]
        for(const cell of m[1].matchAll(/<c\b([^>]*?)(?<!\/)>([\s\S]*?)<\/c>/g)){
          const col=cell[1].match(/\br="([A-Z]+)\d+"/)?.[1]
          const idx=col?Array.from(col).reduce((r,c)=>r*26+c.charCodeAt(0)-64,0)-1:cells.length
          const raw=cell[2].match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1]??cell[2]
          if(idx>=0&&idx<16384)cells[idx]=/\bt="s"/.test(cell[1])?(shared[Number(raw)]||''):strip(raw)
        }
        rows.push(cells.join('\t'))
        if(rows.length>10000){rows.push('预览仅列出前 10000 行');break}
      }
      return rows.join('\n')
    }).join('\n\n')
  }
  return files.map((n,i)=>{
    const plain=text(n).replace(/<w:tab\b[^>]*\/>|<\/w:tc>/g,'\t').replace(/<\/(?:a|w):p>|<(?:a|w):br\b[^>]*\/>/g,'\n')
    return (n.startsWith('ppt/')?'第 '+(i+1)+' 页\n':'')+strip(plain).replace(/\n{3,}/g,'\n\n')
  }).join('\n\n').trim()
}
// Preserve runs outside a substitution, including placeholders split by Word into several runs.
function fillParagraph(xml,fields){
  const runs=Array.from(xml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g))
  if(!runs.length)return xml
  let raw=''
  const offsets=runs.map(m=>{const start=raw.length;raw+=xmlDecode(m[1]);return start})
  const replacements=runs.map(m=>xmlDecode(m[1]))
  for(const match of Array.from(raw.matchAll(/\{\{([^{}\r\n]+)\}\}|〔([^〔〕\r\n]+)〕/g)).reverse()){
    const field=(match[1]||match[2]).trim()
    if(!Object.hasOwn(fields,field)||!String(fields[field]??'').trim())continue
    const start=match.index,end=start+match[0].length
    const a=offsets.findLastIndex(v=>v<=start),b=offsets.findLastIndex(v=>v<end)
    const left=replacements[a].slice(0,start-offsets[a]),right=replacements[b].slice(end-offsets[b])
    for(let j=a;j<=b;j++)replacements[j]=''
    replacements[a]=left+String(fields[field])
    replacements[b]+=right
  }
  let i=0
  return xml.replace(/(<w:t\b[^>]*>)[\s\S]*?(<\/w:t>)/g,(_,start,end)=>start+xmlEncode(replacements[i++])+end)
}
function fillTemplate(bytes,fields){
  const entries=safeZip(bytes)
  if(!entries['word/document.xml'])throw Error('需要未加密的 DOCX 文档')
  for(const file of Object.keys(entries)){
    if(!/^word\/(document|header\d+|footer\d+)\.xml$/.test(file))continue
    const xml=new TextDecoder().decode(entries[file])
    entries[file]=Buffer.from(xml.replace(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g,p=>fillParagraph(p,fields)))
  }
  return Buffer.from(zipSync(entries))
}
const isText=ext=>/^\.(txt|csv|tsv|md|json|geojson|xml|kml|log|ini|cfg|toml|yml|yaml|rtf|sql|js|ts|c|h|py|rst|java|css|html|srt|prj|wkt|tfw|dxf)$/i.test(ext)
async function readDocument(root,rel){
  const file=await resolveIn(root,rel,{allowRoot:false})
  const ext=path.extname(rel).toLowerCase()
  const bytes=await readSmall(file,48*1024*1024)
  return documentBytes(bytes,ext)
}
async function documentBytes(bytes,ext){
  let text=''
  if(isText(ext)) text=decode(bytes)
  else if(['.docx','.xlsx','.pptx','.docm','.xlsm','.pptm'].includes(ext))text=extractOffice(bytes,ext)
  else if(ext==='.doc'||ext==='.wps'){
    try{
      if(bytes[0]===80&&bytes[1]===75)text=extractOffice(bytes,'.docx')
      else {
        const WordExtractor=require('word-extractor')
        text=(await new WordExtractor().extract(bytes)).getBody()
      }
    }catch{throw Error('该旧格式无法提取文字，请使用系统程序打开')}
  }else throw Error('当前文件没有可提取的文本')
  return {text:text.slice(0,2000000),truncated:text.length>2000000}
}
module.exports={decode,readDocument,documentBytes,fillTemplate,extractOffice,safeZip,isText}
