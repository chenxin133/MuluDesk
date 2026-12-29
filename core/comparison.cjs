'use strict'
const {diffLines,diffChars,createTwoFilesPatch}=require('diff')
const LIMIT=2000000
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
function bounded(s){
  const text=String(s??'').slice(0,LIMIT).replace(/\r\n?/g,'\n')
  let end=-1
  for(let i=0;i<80000;i++){end=text.indexOf('\n',end+1);if(end<0)break}
  return {text:end<0?text:text.slice(0,end),truncated:end>=0||s?.length>LIMIT}
}
function lines(value){
  const a=value.split('\n')
  if(!a.at(-1))a.pop()
  return a
}
function compareText(left,right){
  const l=bounded(left),r=bounded(right)
  // Normalize only line endings. Preserve whitespace, punctuation and Unicode in the body.
  let parts=diffLines(l.text,r.text,{timeout:1000,maxEditLength:9000})
  const coarse=!parts
  if(!parts)parts=[{removed:true,value:l.text},{added:true,value:r.text}]
  const rows=[],changes=[]
  let old=1,next=1,added=0,removed=0,modified=0
  const until=Date.now()+500
  for(let i=0;i<parts.length;i++){
    const part=parts[i]
    if(!part.removed&&!part.added){
      for(const text of lines(part.value))rows.push({a:old++,b:next++,left:text,right:text})
      continue
    }
    const gone=part.removed?lines(part.value):[]
    const fresh=part.added?lines(part.value):parts[i+1]?.added?lines(parts[++i].value):[]
    changes.push(rows.length)
    for(let j=0;j<Math.max(gone.length,fresh.length);j++){
      const a=gone[j],b=fresh[j]
      const row={a:a==null?null:old++,b:b==null?null:next++,left:a,right:b,changed:true}
      if(a!=null&&b!=null){
        modified++
        if(a.length+b.length<12000&&Date.now()<until){
          const chars=diffChars(a,b,{maxEditLength:1000,timeout:20})
          if(chars&&chars.length<500)row.chars=chars
        }
      }else if(a==null)added++
      else removed++
      rows.push(row)
    }
  }
  return {rows,changes,added,removed,modified,truncated:l.truncated||r.truncated,coarse}
}
function visibleRows(rows,context=2){
  if(context==null)return rows.map((_,i)=>i)
  const out=[]
  for(let i=0;i<rows.length;i++)if(rows[i].changed){
    const start=Math.max((out.at(-1)??-1)+1,i-context)
    for(let k=start;k<=Math.min(i+context,rows.length-1);k++)out.push(k)
  }
  return out
}
function cellHTML(row,left){
  const value=left?row.left:row.right
  if(value==null)return '<td class="empty"></td>'
  const text=row.chars?row.chars.filter(p=>!(left?p.added:p.removed)).map(p=>
    p.added||p.removed?'<mark>'+esc(p.value)+'</mark>':esc(p.value)).join(''):esc(value)
  return '<td class="'+(row.changed?(left?'deleted':'added'):'')+'">'+text+'</td>'
}
function label(v){
  return [v.label,v.path,v.at,v.device,v.note].filter(Boolean).join(' · ')
}
function reportHTML({name,left,right,scope,visual}){
  const detail=v=>'<div><strong>'+esc(label(v))+'</strong><code>'+esc(v.hash||'')+'</code></div>'
  const a=compareText(left.text,right.text)
  const ids=visibleRows(a.rows,3)
  const diff=ids.map((k,i)=>{
    const r=a.rows[k]
    return (i&&k>ids[i-1]+1?'<tr><td class="gap" colspan="4">省略相同行</td></tr>':'')+
      '<tr><th>'+(r.a||'')+'</th>'+cellHTML(r,true)+'<th>'+(r.b||'')+'</th>'+cellHTML(r,false)+'</tr>'
  }).join('')
  const warnings=[(left.truncated||right.truncated||a.truncated)&&'内容已截断，报告只覆盖实际读取的部分。',
    a.coarse&&'差异较大，改为整段列出。',scope].filter(Boolean)
  let preview=''
  if(visual){
    if(!/^data:image\/png;base64,[a-z0-9+/]+=*$/i.test(visual.png)||visual.png.length>24000000)throw Error('页面差异图无效或过大')
    preview='<h2>'+esc(visual.caption)+'</h2><img alt="本页版式对照" src="'+visual.png+'">'
  }
  const summary=left.hash&&left.hash===right.hash?'文件字节一致':!ids.length?
    (left.text!=null&&right.text!=null&&!left.error&&!right.error?'所提取的正文没有差异。'+(left.hash&&right.hash?'文件字节不同。':''):'无可比较正文，请查看原件或版式对照。'):
    '修改 '+a.modified+' 行　新增 '+a.added+' 行　删除 '+a.removed+' 行'
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'unsafe-inline\';img-src data:"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>'+esc(name)+'</title><style>'+
    'body{color:#252b37;max-width:1400px;margin:32px auto;padding:0 24px;font:14px/1.7 "Microsoft YaHei",sans-serif;overflow-wrap:anywhere}h1{font-size:23px}h2{font-size:17px}section{display:grid;grid-template-columns:1fr 1fr;gap:20px;border-bottom:1px solid #ced7df;padding-bottom:16px}code{display:block;color:#566475;font-size:11px}p{color:#526070}table{width:100%;border-collapse:collapse;table-layout:fixed}td,th{border:1px solid #dce2e8;padding:5px 8px;vertical-align:top;text-align:left}th,.gap{color:#526070;background:#f2f5f9;font-size:12px}td{white-space:pre-wrap;tab-size:4}.deleted{background:#fff0f0;color:#942626}.added{background:#e7f8ef;color:#18593e}mark{color:inherit;background:#ffbfc0;font-weight:bold}.added mark{background:#a1e8bd}.empty{background:#f5f6fb}img{max-width:100%;border:1px solid #dce2e8}tr{break-inside:avoid}@media print{*{print-color-adjust:exact}body{padding:0;margin:0;font-size:10pt}img{max-height:88vh}}'+
    '</style></head><body><h1>'+esc(name)+'</h1><section>'+detail(left)+detail(right)+'</section>'+
    '<h2>'+esc(summary)+'</h2><p>'+warnings.map(esc).join(' ')+'</p>'+preview+
    (diff?'<table><colgroup><col style="width:60px"><col><col style="width:60px"><col></colgroup><thead><tr><th>行号</th><th>基准版本</th><th>行号</th><th>对比版本</th></tr></thead><tbody>'+diff+'</tbody></table>':'')+
    '<p>木录 · '+esc(new Date().toLocaleString('zh-CN'))+'</p></body></html>'
}
function textPatch({left,right}){
  const l=bounded(left.text),r=bounded(right.text)
  if(l.truncated||r.truncated||left.truncated||right.truncated)throw Error('内容已截断，无法导出完整文本补丁，请改用高亮报告')
  const name=x=>String(x||'正文').replace(/[\r\n\t]/g,' ')
  const patch=createTwoFilesPatch('a/'+name(left.path),'b/'+name(right.path),l.text,r.text,name(left.label),name(right.label),{context:3,maxEditLength:9000,timeout:1200})
  if(!patch)throw Error('差异较大，无法生成补丁，请改用高亮报告')
  return patch
}
module.exports={compareText,visibleRows,reportHTML,textPatch}
