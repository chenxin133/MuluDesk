import React,{useEffect,useMemo,useRef,useState} from 'react'
import {useApp,useLoad,basename,ext,size,Btn,Check,Msg,Loader,Icon,cx} from './kit'
import {VisualCompare} from './visual-compare'
import {pdfTextFromBytes} from './pdf-viewer'
import comparison from '../core/comparison.cjs'
import './revisions.css'
const {compareText,visibleRows}=comparison
const PAGE=250
const canPrint=v=>/^(pdf|docx?|xlsx?|pptx?)$/.test(ext(v.path||''))

function Cell({row,left}){
  const value=left?row.left:row.right
  const cls=row.changed?(value==null?'empty':left?'deleted':'added'):''
  return <div className={cx('change-cell',cls)}><span className="line-number">{(left?row.a:row.b)??''}</span>
    <span className="line-text">{value==null?'':row.chars?row.chars.map((p,i)=>{
      if(left?p.added:p.removed)return null
      return p.added||p.removed?<mark key={i}>{p.value}</mark>:p.value
    }):value||' '}</span></div>
}
export function LineDiff({left,right,labels=['基准版本','对比版本'],result,children}){
  const diff=useMemo(()=>result||compareText(left,right),[left,right,result])
  const [all,setAll]=useState(false),[page,setPage]=useState(0),[focus,setFocus]=useState(-1)
  const box=useRef()
  const indexes=useMemo(()=>visibleRows(diff.rows,all?null:2),[diff,all])
  const pages=Math.max(1,Math.ceil(indexes.length/PAGE)),chunk=Math.min(pages-1,page)
  const shown=indexes.slice(chunk*PAGE,(chunk+1)*PAGE)
  useEffect(()=>{setPage(0);setFocus(-1);setAll(false)},[diff])
  useEffect(()=>{
    const el=box.current
    if(!el)return
    const row=el.querySelector('[data-row="'+diff.changes[focus]+'"]')
    if(row)el.scrollTop=Math.max(0,row.offsetTop-el.clientHeight/3)
    else el.scrollTop=0
  },[page,focus,diff])
  function jump(direction){
    const n=diff.changes.length
    if(!n)return
    const next=focus<0?(direction>0?0:n-1):(focus+direction+n)%n
    setFocus(next);setPage(Math.floor(indexes.indexOf(diff.changes[next])/PAGE))
  }
  return <div className="line-diff">
    <div className="row wrap gap8 diff-actions">
      <b>{diff.modified} 行修改</b><span className="plus">+ {diff.added} 行新增</span><span className="minus">− {diff.removed} 行删除</span>
      {diff.changes.length>0&&<div className="row gap5">
        <Btn small kind="ghost" icon="ChevronUp" title="上一处差异" onClick={()=>jump(-1)}/>
        <small>{focus<0?diff.changes.length+' 处':(focus+1)+' / '+diff.changes.length}</small>
        <Btn small kind="ghost" icon="ChevronDown" title="下一处差异" onClick={()=>jump(1)}/>
      </div>}
      <span className="grow"/><Check value={all} onChange={v=>{setAll(v);setPage(0);setFocus(-1)}}>显示全文</Check>{children}
    </div>
    {(diff.truncated||diff.coarse)&&<Msg tone="warning">{diff.truncated?'对比范围为每版前 200 万字符、最多 8 万行。':''}{diff.coarse?'两版差异较大，按整段显示。':''}</Msg>}
    {!indexes.length?<Msg icon="CheckCheck">{left===right?'所提取的内容一致。':'本次对比范围内没有文本差异。'}</Msg>:<>
      <div className="diff-head">{labels.map((label,i)=><b key={i} title={label} className="truncate">{label}</b>)}</div>
      <div className="diff-rows" ref={box}>
        {shown.map((i,j)=><React.Fragment key={i}>
          {i>(j?shown[j-1]+1:chunk*PAGE?indexes[chunk*PAGE-1]+1:0)&&<div className="unchanged-gap">··· 省略相同行 ···</div>}
          <div className={cx('change-row',i===diff.changes[focus]&&'active')} data-row={i}>
            <Cell row={diff.rows[i]} left/><Cell row={diff.rows[i]}/>
          </div>
        </React.Fragment>)}
      </div>
      {pages>1&&<div className="row gap6 spread"><Btn small disabled={!chunk} onClick={()=>{setFocus(-1);setPage(chunk-1)}}>上一页</Btn>
        <small>第 {chunk+1} / {pages} 页</small><Btn small disabled={chunk===pages-1} onClick={()=>{setFocus(-1);setPage(chunk+1)}}>下一页</Btn></div>}
    </>}
  </div>
}
async function readSide(v,call){
  if(v.text!=null)return v
  const path=v.path,ref=v.rev?{id:v.id,rev:v.rev}:undefined
  const args={path,ref,limit:128*1024*1024}
  const meta=ref?v:(await call('stats',{paths:[path],full:true}))[0]
  if(!ref&&v.hash&&meta.hash!==v.hash)throw Error('工作文件已变化，请刷新后对比')
  if(meta.missing||meta.dir)throw Error('无法读取 '+path+'，请核对文件位置和同步状态')
  const side={label:v.label,path,ref,size:meta.size,hash:meta.hash,note:v.note,device:v.device,at:v.at}
  try{
    let body
    if(/\.pdf$/i.test(path)){
      const pdf=await pdfTextFromBytes(await call('binary',args),{details:true})
      body={text:pdf.text,truncated:pdf.truncated}
      if(!pdf.text.trim())throw Error('此 PDF 没有可提取的文字层')
    }else if(/\.xls[xm]$/i.test(path)){
      const {workbookChanges}=await import('./workbook')
      body=await workbookChanges(await call('binary',args))
    }else if(/\.doc[xm]$/i.test(path)){
      body=await call('wordChanges',args)
    }else body=await call('doc',args)
    Object.assign(side,body)
  }catch(e){side.error=e.message}
  if(!ref){
    const [after]=await call('stats',{paths:[path],full:true})
    if(after.hash!==side.hash)throw Error('对比时文件已变化，请刷新后再试')
  }
  return side
}
export function Difference({left,right,name='文档差异',description}){
  const {call,exp,ask}=useApp()
  const [visual,setVisual]=useState(false)
  const {data,loading,error}=useLoad(async()=>{
    const [a,b]=await Promise.all([left,right].map(v=>readSide(v,call)))
    const errors=[a,b].filter(v=>v.error).map(v=>v.label+' · '+v.error)
    const available=!errors.length
    const diff=available?compareText(a.text,b.text):null
    const scope=description||(/\.xls[xm]$/i.test(a.path)?'按工作表、单元格、原值、公式及已识别的格式对比。':
      /\.doc[xm]$/i.test(a.path)?'对比正文、表格、页眉页脚和嵌入图片指纹，排版请看版式对比。':
      /\.pdf$/i.test(a.path)?'按文字层对比，扫描件或图片请查看版式对比。':'按文本内容对比，忽略换行符格式差别。')
    const report={left:{...a},right:{...b},name,scope:[scope,...errors].join(' ')}
    if(!available){report.left.text='';report.right.text=''}
    return {a,b,errors,diff,report,available,scope}
  },[left.rev,right.rev,left.path,right.path,left.text,right.text,left.hash,right.hash])
  if(loading)return <Loader text="正在核对两个版本…"/>
  if(error)return <Msg tone="warning">{error}</Msg>
  const {a,b,errors,diff,report,available,scope}=data
  const same=a.hash&&a.hash===b.hash,canVisual=canPrint(a)&&canPrint(b)
  function switchMode(){
    if(visual||[a,b].every(v=>ext(v.path)==='pdf')){setVisual(!visual);return}
    ask({title:'对照两版打印页面？',body:'仅对可信文件使用。木录将用本机 Office 打开临时副本，按相同页码高亮显示两版的渲染差异。',action:'开始版式对比',onConfirm:()=>setVisual(true)})
  }
  function exportReport(image){return exp('reportDiff',{...report,visual:image})}
  const truncated=a.truncated||b.truncated||diff?.truncated
  return <div className="difference">
    <div className="row wrap gap6 diff-summary">
      {a.hash&&<><span className={cx('row','gap5',same?'plus':'muted')} title={a.hash+'\n'+b.hash}><Icon name={same?'CheckCheck':'GitCompare'} size={14}/>{same?'字节一致':'字节不同'} · {size(a.size)} / {size(b.size)}</span><span className="grow"/></>}
      {canVisual&&<Btn small icon={visual?'AlignLeft':'ScanSearch'} kind={visual?'soft':''} onClick={switchMode}>{visual?'正文对比':'版式对比'}</Btn>}
      <Btn small icon="FileDown" onClick={()=>exportReport()}>导出高亮报告</Btn>
      {available&&<Btn small icon="FileDiff" title="导出提取文本的统一差异文件" disabled={truncated||!diff.changes.length} onClick={()=>exp('patch',report)}>导出 .diff</Btn>}
    </div>
    {visual?<VisualCompare left={a} right={b} onExport={exportReport}/>:<>
      {(a.truncated||b.truncated)&&<Msg tone="warning">部分内容超过提取上限，本次对比和报告仅包含已提取的内容。</Msg>}
      {available?<LineDiff left={a.text} right={b.text} result={diff} labels={[a.label,b.label]}/>:
        <Msg tone="warning">{errors.join('。')}{canVisual?'。可以切换到版式对比。':'。可核对原件或导出文件指纹。'}</Msg>}
      <small>{scope}</small>
    </>}
  </div>
}
