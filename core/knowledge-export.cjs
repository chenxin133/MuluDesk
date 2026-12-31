'use strict'
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path')
const {marked}=require('marked')
const {Document,Packer,Paragraph,TextRun,ImageRun,Table,TableRow,TableCell,WidthType,HeadingLevel,ExternalHyperlink}=require('docx')
const {resolveIn,readSmall,base}=require('./paths.cjs')
const {reference,headings,rewriteLinks}=require('./knowledge.cjs')
const {splitProperties,imageName}=require('./obsidian-markdown.cjs')
const esc=v=>String(v).replace(/[<>"&]/g,c=>({'<':'&lt;','>':'&gt;','"':'&quot;','&':'&amp;'}[c]))
const styles=[HeadingLevel.TITLE,...[1,2,3,4,5,6].map(i=>HeadingLevel['HEADING_'+i])]
const plain=s=>String(s||'').replace(/&(?:amp|lt|gt|quot|#39);/g,v=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'"})[v])
async function format(s,n,nativeImage){
  const tokens=marked.lexer(n.obsidian?splitProperties(n.body).body:n.body,{gfm:true,breaks:true})
  const images=new Map(),number=headings(),attachments=new Set([n.path,...(n.paths||[])].filter(Boolean))
  let total=0
  marked.walkTokens(tokens,t=>{
    const r=reference(t.href)
    if(r&&t.type==='image'&&r.kind==='file'&&attachments.has(r.id)&&imageName(r.id))images.set(r.id,null)
  })
  for(const p of images.keys()){
    const bytes=await readSmall(await resolveIn(s.root,p),16*1024*1024)
    if((total+=bytes.length)>64*1024*1024)throw Error('插图合计超过 64 MB，请分篇导出')
    const source=nativeImage.createFromBuffer(bytes)
    if(source.isEmpty())throw Error('无法导出图片 '+base(p))
    const {width,height}=source.getSize()
    const scale=Math.min(1,555/width,780/height)
    images.set(p,{data:source.toPNG(),transformation:{width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))}})
  }
  const html=[],word=[]
  function rich(items,opts={}){
    const runs=[]
    let text=''
    for(const t of items){
      const r=reference(t.href),ref=r&&s.row(r.id)
      if(t.type==='checkbox')continue
      if(t.type==='br'){runs.push(new TextRun({break:1}));text+='<br>';continue}
      if(t.type==='image'&&images.get(r?.id)){
        const pic=images.get(r.id)
        runs.push(new ImageRun({type:'png',...pic}))
        text+='<img src="data:image/png;base64,'+pic.data.toString('base64')+'">'
        continue
      }
      const attr={...opts}
      if(t.type==='strong')attr.bold=true
      if(t.type==='em')attr.italics=true
      if(t.type==='del')attr.strike=true
      if(t.type==='codespan')attr.font='Consolas'
      if(t.type==='link')attr.color='3651AC'
      const value=r&&ref?.kind===r.kind?ref.name:plain(t.text??t.raw)
      const a=t.tokens&&!r?rich(t.tokens,attr):{runs:[new TextRun({...attr,text:value})],text:esc(value)}
      const tag=({em:'em',strong:'strong',del:'s',codespan:'code',link:'span'})[t.type]
      if(t.type==='link'&&/^https?:\/\//i.test(t.href)){
        runs.push(new ExternalHyperlink({link:t.href,children:a.runs}))
        text+='<a href="'+esc(t.href)+'">'+a.text+'</a>'
      }else{
        runs.push(...a.runs);text+=tag?'<'+tag+'>'+a.text+'</'+tag+'>':a.text
      }
    }
    return {runs,text}
  }
  function paragraph(items,depth,lead='',quote=false){
    const content=rich(items,depth===0?{bold:true,size:40,color:'111111'}:{})
    const tag=depth==null?'p':depth===0?'h1':'h'+Math.min(6,depth+1)
    html.push('<'+tag+'>'+esc(lead)+content.text+'</'+tag+'>')
    word.push(new Paragraph({heading:styles[depth],keepNext:depth!=null,spacing:{before:depth?200:50,after:120,line:340},
      ...(quote?{shading:{fill:'EEF4FF'},indent:{left:200}}:{}),children:[new TextRun(lead),...content.runs]}))
  }
  function blocks(list,quote=false,indent=0){
    for(const t of list){
      if(t.type==='heading')paragraph(t.tokens,t.depth,n.numbered?number(t.depth)+'  ':'',quote)
      else if(t.type==='table'){
        const rows=[t.header,...t.rows].map((row,i)=>row.map(c=>rich(c.tokens,{bold:!i})))
        html.push('<table>'+rows.map(row=>'<tr>'+row.map(c=>'<td>'+c.text+'</td>').join('')+'</tr>').join('')+'</table>')
        word.push(new Table({width:{size:100,type:WidthType.PERCENTAGE},rows:rows.map((row,i)=>new TableRow({tableHeader:i===0,children:row.map(c=>new TableCell({
          shading:{fill:i?'FFFFFF':'E5EDFA'},margins:{top:70,bottom:70,left:90,right:90},children:[new Paragraph({children:c.runs})]}))}))}))
      }else if(t.type==='blockquote'){
        const tag=t.tokens[0]?.tokens?.[0],flag=tag?.text?.match(/^\[!(TIP|NOTE|WARNING|CAUTION|IMPORTANT|INFO)\]/i)
        if(flag){
          const title=({TIP:'提示',NOTE:'说明',WARNING:'警告',CAUTION:'注意',IMPORTANT:'重要',INFO:'信息'})[flag[1].toUpperCase()]
          tag.text=tag.text.slice(flag[0].length)||title
          if(tag.text!==title)tag.text=title+'　'+tag.text
          tag.type='strong'
        }
        html.push('<blockquote>');blocks(t.tokens,true);html.push('</blockquote>')
      }
      else if(t.type==='list')t.items.forEach((it,i)=>{
        const lead='　'.repeat(indent)+(it.task?(it.checked?'☑ ':'☐ '):t.ordered?((t.start||1)+i)+'. ':'• ')
        const parts=it.tokens.filter(a=>a.type!=='list')
        paragraph(parts.flatMap(v=>v.tokens||[v]),undefined,lead,quote)
        blocks(it.tokens.filter(a=>a.type==='list'),quote,indent+1)
      })
      else if(t.type==='code')for(const line of t.text.split('\n'))paragraph([{type:'codespan',text:line}],undefined,'',true)
      else if(t.type==='hr')paragraph([{text:'────────────────'}])
      else if(t.type!=='space'&&t.type!=='def')paragraph(t.tokens||[t],undefined,'',quote)
    }
  }
  paragraph([{text:n.name}],0);blocks(tokens)
  if(attachments.size){
    paragraph([{text:'附件'}],2)
    for(const f of attachments)paragraph([{text:base(f)}])
  }
  return {word,html:html.join('\n')}
}
async function exportNote(s,id,type,{BrowserWindow,nativeImage}){
  const n=s.row(id)
  if(n?.kind!=='note')throw Error('知识页已移除')
  if(type==='noteZip'){
    const {zipSync}=require('fflate')
    const entries={},paths=new Map()
    let total=0
    for(const rel of new Set([n.path,...(n.paths||[])].filter(Boolean))){
      const bytes=await readSmall(await resolveIn(s.root,rel),128*1024*1024)
      if((total+=bytes.length)>256*1024*1024)throw Error('附件超过 256 MB，请单独复制原件')
      const filename='assets/'+(paths.size+1)+'-'+base(rel)
      entries[filename]=bytes;paths.set(rel,filename)
    }
    entries['index.md']=Buffer.from(rewriteLinks(n.body,t=>{
      const r=reference(t.href)
      if(r?.kind==='file'&&paths.has(r.id))return t.raw.replace(t.href,paths.get(r.id).split('/').map(v=>encodeURIComponent(v).replace(/\(/g,'%28').replace(/\)/g,'%29')).join('/'))
    }))
    return zipSync(entries,{level:1})
  }
  const {word,html}=await format(s,n,nativeImage)
  if(type==='noteWord')return Packer.toBuffer(new Document({title:n.name,sections:[{children:word}]}))
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'MuluPage-')),file=path.join(dir,'page.html')
  const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,javascript:false,nodeIntegration:false,contextIsolation:true}})
  try{
    await fs.writeFile(file,'<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:"><style>@page{size:A4;margin:21mm}body{font:11pt/1.75 "Microsoft YaHei",sans-serif;color:#182235;overflow-wrap:anywhere}p{white-space:pre-wrap;margin:6pt 0}h1,h2,h3,h4{break-after:avoid}h1{color:#111;font-size:21pt}h2{font-size:16pt}table{border-collapse:collapse;width:100%;table-layout:fixed}td{border:1px solid #b8c8da;padding:4pt}tr{break-inside:avoid}tr:first-child,blockquote{background:#eef4ff}tr:first-child{font-weight:bold}blockquote{margin:10pt 0;padding:6pt 12pt;border-left:3pt solid #415da7}img{max-width:100%;max-height:200mm}span{color:#3651AC}</style>'+html)
    await win.loadFile(file)
    return await win.webContents.printToPDF({preferCSSPageSize:true,printBackground:true})
  }finally{win.destroy();await fs.unlink(file).catch(()=>{});await fs.rmdir(dir).catch(()=>{})}
}
module.exports={format,exportNote}
