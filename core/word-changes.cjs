'use strict'
const {SaxesParser}=require('saxes')
const {createHash}=require('node:crypto')
const {safeZip}=require('./documents.cjs')

// Compare the visible final text. A replacement can be spread across many w:r elements.
// Do not count deleted text and field instructions alongside their replacements.
function wordChanges(bytes){
  const entries=safeZip(bytes,n=>/^word\/((?:document|header\d+|footer\d+|footnotes|endnotes|comments)\.xml|media\/[^/]+)$/.test(n),160*1024*1024)
  if(!entries['word/document.xml'])throw Error('Word 文档缺少正文部件')
  const lines=[],limit=2000000
  let total=0,truncated=false
  function push(value){
    if(total>=limit){truncated=true;return}
    lines.push(value.slice(0,limit-total));total+=value.length+1
    if(total>limit)truncated=true
  }
  for(const name of Object.keys(entries).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))){
    if(name.startsWith('word/media/')){
      const hash=createHash('sha256').update(entries[name]).digest('hex')
      push('嵌入图片 '+name.split('/').at(-1)+'　'+entries[name].length+' 字节　'+hash.slice(0,16))
      continue
    }
    const part=name.slice(5,-4)
    if(part!=='document')push('【'+part.replace('header','页眉 ').replace('footer','页脚 ').replace('footnotes','脚注').replace('endnotes','尾注').replace('comments','批注')+'】')
    const parser=new SaxesParser({xmlns:false})
    let deleted=0,text=false,par=[],tables=[],tableNo=0
    const add=v=>{if(!deleted&&par.length&&par.at(-1).length<limit)par[par.length-1]+=v}
    parser.on('doctype',()=>{throw Error('不支持文档类型声明')})
    parser.on('opentag',node=>{
      const tag=node.name.split(':').at(-1)
      if(['del','moveFrom'].includes(tag))deleted++
      if(deleted)return
      if(tag==='tbl')tables.push({id:++tableNo,row:0,col:0})
      if(tag==='tr'&&tables.length){tables.at(-1).row++;tables.at(-1).col=0}
      if(tag==='tc'&&tables.length)tables.at(-1).col++
      if(tag==='p')par.push('')
      if(tag==='t')text=true
      if(tag==='tab')add('\t')
      if(['br','cr'].includes(tag))add('\n')
    })
    parser.on('text',s=>{if(text)add(s)})
    parser.on('closetag',node=>{
      const tag=node.name.split(':').at(-1)
      if(['del','moveFrom'].includes(tag)){deleted--;return}
      if(deleted)return
      if(tag==='t')text=false
      if(tag==='p'&&par.length){
        const value=par.pop(),t=tables.at(-1)
        if(t||value)push((t?'表 '+t.id+' · '+t.row+' 行 '+t.col+' 列　':'')+value)
      }
      if(tag==='tbl')tables.pop()
    })
    parser.write(new TextDecoder().decode(entries[name])).close()
    if(truncated)break
  }
  return {text:lines.join('\n'),truncated}
}
module.exports={wordChanges}
