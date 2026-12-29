import React,{useState,useRef,useEffect,useMemo,useLayoutEffect} from 'react'
import {Btn,Search,Icon,Msg,Loader,cx,useApp} from './kit'
import {address,colName,cellKey,parseAddress,unpackSheet} from './workbook-model.mjs'
import './workbook.css'

const createWorker=()=>new Worker(new URL('./workbook-worker.js',document.baseURI),{type:'module'})

// Comparisons may read many sheets. Give them their own short-lived worker so a large history
// request never blocks the active preview or transfers ownership of its input buffer.
export function workbookChanges(bytes,signal){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(signal.reason);return}
    const task=createWorker()
    const done=(error,result)=>{
      task.terminate()
      signal?.removeEventListener('abort',abort)
      if(error)reject(error)
      else resolve(result)
    }
    const abort=()=>done(signal.reason||new DOMException('已取消工作簿对比','AbortError'))
    signal?.addEventListener('abort',abort,{once:true})
    task.onmessage=({data})=>done(data.error?Error(data.error):null,{text:data.text,truncated:data.truncated})
    task.onerror=e=>{e.preventDefault();done(Error('无法加载工作簿对比工具'))}
    task.onmessageerror=()=>done(Error('未能读取工作簿对比结果'))
    try{task.postMessage({type:'changes',bytes})}catch(e){done(e)}
  })
}

// A prefix sum per axis makes sparse sheets cheap. The browser only sees the viewport's cells.
// Compress the scrollbar (not cell dimensions) when the full grid exceeds Chromium's CSS extent.
function axis(count,dims,key,normal){
  const offsets=new Float64Array(count+1)
  const min=key==='width'?14:8
  offsets.fill(Math.max(min,normal),1)
  for(const [i,d] of dims)if(i<=count)offsets[i]=d.hidden?0:Math.max(min,d[key]??normal)
  for(let i=1;i<=count;i++)offsets[i]+=offsets[i-1]
  return offsets
}
function firstAfter(values,n){
  let low=0,high=values.length
  while(low<high){
    const mid=(low+high)>>>1
    if(values[mid]>n)high=mid
    else low=mid+1
  }
  return low
}
function projection(offsets,zoom,scroll,viewport,header,freeze){
  const total=Math.round(offsets.at(-1)*zoom)
  const length=Math.min(total,12000000)
  const available=Math.max(1,viewport-header)
  const ratio=length>available?(total-available)/(length-available):1
  const start=scroll*ratio
  const at=i=>Math.round(offsets[i]*zoom)
  // Leave room for scrollable cells even when a workbook was saved on a much larger display.
  const frozen=freeze>0&&at(freeze)<available*.7?freeze:0
  const pinned=at(frozen),items=[]
  for(let i=1;i<=frozen;){
    if(at(i)>at(i-1)){items.push(i);i++}
    else i=firstAfter(offsets,offsets[i])
  }
  for(let i=firstAfter(offsets,offsets[frozen]+start/zoom);i<offsets.length&&at(i-1)<start+available;){
    if(at(i)>at(i-1)){items.push(i);i++}
    else i=firstAfter(offsets,offsets[i])
  }
  const intoView=(a,b)=>{
    const x=at(a-1),y=at(b)
    if(a<=frozen)return scroll
    if(x<start+pinned||y-x>available-pinned)return Math.floor((x-pinned)/ratio)
    if(y>start+available)return Math.ceil((y-available)/ratio)
    return scroll
  }
  return {items,frozen,first:firstAfter(offsets,offsets[frozen]+start/zoom),length:length+header,
    pos:i=>at(i-1)+header+Math.round(i<=frozen?scroll:scroll-start),size:(i,j=i)=>at(j)-at(i-1),intoView}
}
function fontCSS(f,z){
  const family=f.name?.replace(/["'\\();]/g,'')
  return {
    fontFamily:family?'"'+family+'", Calibri, "Microsoft YaHei", sans-serif':undefined,
    fontSize:f.size?f.size*z*4/3:undefined,fontWeight:f.b==null?undefined:f.b?700:400,
    fontStyle:f.i==null?undefined:f.i?'italic':'normal',color:f.color,
    textDecoration:[f.u&&'underline',f.strike&&'line-through'].filter(Boolean).join(' ')||undefined,
    verticalAlign:f.vert==='superscript'?'super':f.vert==='subscript'?'sub':undefined
  }
}
function cellStyles(style,cell,border,z,width,grid){
  const {align:a,font:f,fill}=style
  const numeric=cell&&['n','d'].includes(cell.type)&&!cell.uncached
  const fallback=numeric?'right':cell?.type==='b'||cell?.type==='e'?'center':'left'
  const textAlign=({left:'left',right:'right',center:'center',centerContinuous:'center',justify:'justify',distributed:'justify'})[a.horizontal]||fallback
  const edge=grid&&!fill?'1px solid #d9dce0':undefined
  const rotate=a.rotate>90?90-a.rotate:a.rotate
  const size=(f.size||11)*4/3
  let approx=0
  if(a.shrink&&cell?.text)for(const ch of cell.text){
    approx+=(ch.charCodeAt(0)>255?1:.54)*size
    if(approx>width*size/6)break
  }
  return {
    box:{
      backgroundColor:fill||'#fff',borderTop:border.top,borderLeft:border.left,
      borderBottom:border.bottom||edge,borderRight:border.right||edge,
      alignItems:({top:'flex-start',center:'center',bottom:'flex-end'})[a.vertical]||'flex-end',
      paddingInline:Math.max(1,Math.round(3*z)),textAlign
    },
    content:{
      ...fontCSS(f,z),fontSize:a.shrink&&approx*z>width-6?Math.max(6,size*(width-6)/approx):size*z,
      color:cell?.color||f.color||'#000',textIndent:a.indent?a.indent*1.5+'em':undefined,
      whiteSpace:a.wrap?'pre-wrap':'pre',writingMode:a.rotate===255?'vertical-rl':undefined,
      transform:rotate&&a.rotate!==255?'rotate('+(-rotate)+'deg)':undefined
    }
  }
}
function spanAt(s,r,c){
  return s.merges.find(m=>m.r1<=r&&m.r2>=r&&m.c1<=c&&m.c2>=c)||{r1:r,r2:r,c1:c,c2:c}
}
const single=(r,c)=>({r1:r,r2:r,c1:c,c2:c})
const overlaps=(a,b)=>a.r1<=b.r2&&b.r1<=a.r2&&a.c1<=b.c2&&b.c1<=a.c2
const rangeOf=(a,b)=>({r1:Math.min(a.r1,b.r1),r2:Math.max(a.r2,b.r2),c1:Math.min(a.c1,b.c1),c2:Math.max(a.c2,b.c2)})
const isVisible=(a,i)=>i>0&&i<a.length&&a[i]>a[i-1]
function cellsInView(sheet,x,y){
  const covered=new Set(),visible=[]
  const rect={r1:y.items[0],r2:y.items.at(-1),c1:x.items[0],c2:x.items.at(-1)}
  for(const m of sheet.merges){
    if(!overlaps(rect,m)||(m.r1>y.frozen&&m.r2<y.first)||(m.c1>x.frozen&&m.c2<x.first))continue
    const row=firstAfter(y.items,m.r1-1),col=firstAfter(x.items,m.c1-1)
    if(!(y.items[row]<=m.r2&&x.items[col]<=m.c2)||covered.has(cellKey(y.items[row],x.items[col])))continue
    for(let a=row;y.items[a]<=m.r2;a++)for(let b=col;x.items[b]<=m.c2;b++)covered.add(cellKey(y.items[a],x.items[b]))
    visible.push(m)
  }
  for(const r of y.items)for(const c of x.items)if(!covered.has(cellKey(r,c)))visible.push(single(r,c))
  return visible
}
function getStyle(s,styles,r,c){
  const id=s.cells.get(cellKey(r,c))?.style??(s.rows.get(r)?.style||s.cols.get(c)?.style||0)
  return styles[id]||styles[0]
}
function Sheet({sheet:s,name,styles,zoom,macro}){
  const {call,msg}=useApp()
  const grid=useRef(),finder=useRef()
  const [viewport,resize]=useState({left:0,top:0,w:800,h:320})
  const [query,change]=useState(''),[needle,search]=useState(''),[match,pick]=useState(0)
  const [where,enter]=useState('')
  const [freeze,pin]=useState(true)
  const rows=useMemo(()=>axis(Math.max(45,s.nRows),s.rows,'height',s.height),[s])
  const cols=useMemo(()=>axis(Math.max(20,s.nCols),s.cols,'width',s.width),[s])
  const [point,setPoint]=useState(()=>spanAt(s,firstAfter(rows,0),firstAfter(cols,0)))
  const [anchor,setAnchor]=useState(null)
  const selection=anchor?rangeOf(anchor,point):point
  const cell=s.cells.get(cellKey(point.r1,point.c1))
  const coord=address(point.r1,point.c1)
  const multi=anchor&&point!==anchor
  const headWidth=Math.max(42,String(s.nRows).length*8+14),headHeight=24
  const x=projection(cols,zoom,viewport.left,viewport.w,headWidth,freeze&&s.frozenCols)
  const y=projection(rows,zoom,viewport.top,viewport.h,headHeight,freeze&&s.frozenRows)
  function measure(){
    const g=grid.current
    if(g)resize({left:g.scrollLeft,top:g.scrollTop,w:g.clientWidth,h:g.clientHeight})
  }
  useLayoutEffect(()=>{
    const observer=new ResizeObserver(measure)
    observer.observe(grid.current);measure()
    return ()=>observer.disconnect()
  },[])
  function select(r,c,extend=false,focus=true){
    if(!isVisible(rows,r)||!isVisible(cols,c))return false
    const m=spanAt(s,r,c)
    setAnchor(extend?anchor||point:null)
    setPoint(m)
    enter(address(m.r1,m.c1))
    grid.current.scrollTo(x.intoView(m.c1,m.c2),y.intoView(m.r1,m.r2))
    if(focus)grid.current.focus({preventScroll:true})
    return true
  }
  useLayoutEffect(()=>{enter(coord)},[coord])
  useLayoutEffect(()=>{
    grid.current.scrollTo(x.intoView(point.c1,point.c2),y.intoView(point.r1,point.r2))
    measure()
  },[zoom,freeze])
  useEffect(()=>{
    const timer=setTimeout(()=>search(query.trim().toLowerCase()),150)
    return ()=>clearTimeout(timer)
  },[query])
  const hits=useMemo(()=>{
    const list=[]
    if(needle)for(const c of s.cells.values()){
      if(!isVisible(rows,c.r)||!isVisible(cols,c.c))continue
      if(c.text.toLowerCase().includes(needle)||c.formula?.toLowerCase().includes(needle))list.push(c)
      if(list.length>=10000)break
    }
    return list
  },[s,needle,rows,cols])
  const hitSet=useMemo(()=>new Set(hits.map(c=>cellKey(c.r,c.c))),[hits])
  function jump(i){
    if(!hits.length)return
    const j=(i+hits.length)%hits.length
    pick(j);select(hits[j].r,hits[j].c,false,false)
  }
  useEffect(()=>{jump(0)},[hits])
  async function copy(){
    let text=cell?.text||''
    if(multi){
      const {r1,r2,c1,c2}=selection
      if((r2-r1+1)*(c2-c1+1)>50000){msg('每次最多复制 5 万个单元格','bad');return}
      const lines=[]
      for(let r=r1;r<=r2;r++){
        if(!isVisible(rows,r))continue
        const values=[]
        for(let c=c1;c<=c2;c++)if(isVisible(cols,c)){
          const value=s.cells.get(cellKey(r,c))?.text||''
          values.push(/[\t"\n\r]/.test(value)?'"'+value.replaceAll('"','""')+'"':value)
        }
        lines.push(values.join('\t'))
      }
      text=lines.join('\r\n')
    }
    if(!text)return
    await call('clipboard',{text});msg(multi?'已复制所选区域':'已复制 '+coord)
  }
  function navigate(e){
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='c'){e.preventDefault();copy();return}
    const delta={ArrowLeft:[0,-1],ArrowRight:[0,1],ArrowUp:[-1,0],ArrowDown:[1,0]}[e.key]
    if(!delta)return
    e.preventDefault()
    const [dr,dc]=delta
    let r=(dr>0?point.r2:point.r1)+dr,c=(dc>0?point.c2:point.c1)+dc
    while(dr&&r>0&&r<rows.length&&!isVisible(rows,r))r+=dr
    while(dc&&c>0&&c<cols.length&&!isVisible(cols,c))c+=dc
    select(r,c,e.shiftKey)
  }
  function goTo(){
    const p=parseAddress(where.trim())
    if(!p||!select(p.r,p.c)){enter(coord);msg('请输入当前工作表内可见的单元格地址，例如 B3','bad')}
  }
  function renderCell(m){
    const {r1:r,c1:c,r2,c2}=m
    const id=cellKey(r,c),v=s.cells.get(id),style=getStyle(s,styles,r,c)
    // A merged heading crossing a frozen boundary must yield to newly visible cells.
    const extent=(axis,start,end)=>start<=axis.frozen&&end>axis.frozen?
      Math.max(axis.size(start,axis.frozen),axis.pos(end)+axis.size(end)-axis.pos(start)):axis.size(start,end)
    const w=extent(x,c,c2),h=extent(y,r,r2)
    const borders=r2===r&&c2===c?style.border:{...style.border,
      bottom:style.border.bottom||getStyle(s,styles,r2,c).border.bottom,
      right:style.border.right||getStyle(s,styles,r,c2).border.right}
    const {box,content}=cellStyles(style,v,borders,zoom,w,s.grid)
    const active=point.r1===r&&point.c1===c
    return <div className={cx('wb-cell',active?'current':multi&&overlaps(selection,m)&&'selected',hitSet.has(id)&&'found',v?.uncached&&'uncached')}
      key={id} role="gridcell" aria-selected={!!overlaps(selection,m)} aria-rowindex={r} aria-colindex={c}
      aria-rowspan={r2-r+1} aria-colspan={c2-c+1} data-cell={address(r,c)}
      style={{...box,top:y.pos(r),left:x.pos(c),width:w,height:h,zIndex:(c<=x.frozen?1:0)+(r<=y.frozen?2:0)}}
      title={v?.uncached?'文件未保存计算结果，显示公式 '+v.formula:v?.formula||v?.text}
      onClick={e=>select(y.items.find(i=>i>=r),x.items.find(i=>i>=c),e.shiftKey)}>
      {v&&<span className="wb-value" style={content}>{v.runs?.length?v.runs.map((run,i)=><span key={i} style={fontCSS(run.font,zoom)}>{run.text}</span>):v.text}</span>}
    </div>
  }
  const visibleCells=useMemo(()=>cellsInView(s,x,y).map(renderCell),[s,styles,zoom,viewport,point,anchor,hitSet,freeze])
  const unsupported=s.extras.length?s.extras.join('、')+'未渲染，请'+(macro?'用原应用查看':'切换至 Office 原版式'):''
  const rangeLabel=multi?address(selection.r1,selection.c1)+':'+address(selection.r2,selection.c2):coord
  return <div className="wb-sheet" onKeyDown={e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){e.preventDefault();finder.current?.querySelector('input')?.select()}
  }}>
    <div className="wb-tools row gap6">
      <input className="wb-position" aria-label="定位单元格" title="输入地址并按回车键定位" value={where} maxLength={14} spellCheck={false}
        onChange={e=>enter(e.target.value)} onFocus={e=>e.target.select()} onBlur={()=>enter(coord)}
        onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();goTo()}}}/>
      <div className="wb-formula row gap6 grow">
        <Icon name="FunctionSquare" size={15}/>
        <input readOnly aria-label="单元格内容或公式" value={cell?.formula||cell?.raw||''}
          onFocus={e=>e.target.select()} title={cell?.formula||cell?.raw||''}/>
        {cell?.formula&&<small className={cx('wb-result',cell.uncached&&'wb-warn')} title={cell.uncached?'文件未保存计算结果，预览中不计算公式':'显示文件上次保存的计算结果，预览中不重新计算'}>
          {cell.uncached?'无缓存结果':'缓存值 '+(cell.text||'（空）')}
        </small>}
      </div>
      <Btn icon="Copy" small title={'复制 '+rangeLabel+'（Ctrl+C）'} disabled={!multi&&!cell?.text} onClick={copy}/>
      <div ref={finder} className="row gap5 wb-find">
        <Search value={query} onChange={change} aria-label="查找表内文字或公式" placeholder="查找表内文字或公式" onKeyDown={e=>{
          if(e.key==='Enter'){e.preventDefault();jump(match+(e.shiftKey?-1:1))}
        }}/>
        {needle&&<>
          <small aria-live="polite">{hits.length?(match+1)+' / '+hits.length+(hits.length===10000?'+':''):'未找到'}</small>
          <Btn small icon="ChevronUp" title="上一个匹配" disabled={!hits.length} onClick={()=>jump(match-1)}/>
          <Btn small icon="ChevronDown" title="下一个匹配" disabled={!hits.length} onClick={()=>jump(match+1)}/>
        </>}
      </div>
    </div>
    {!s.hasValues&&unsupported&&<Msg tone="warning">未找到有内容的单元格。{unsupported}。</Msg>}
    <div ref={grid} className="wb-grid" role="grid" aria-label={name} aria-readonly="true" aria-rowcount={rows.length-1} aria-colcount={cols.length-1}
      tabIndex={0} onScroll={measure} onKeyDown={navigate}>
      <div className="wb-surface" style={{width:x.length,height:y.length}}>
        {visibleCells}
        {x.items.map(c=><div key={'c'+c} className={cx('wb-head wb-col',c>=selection.c1&&c<=selection.c2&&'active')}
          role="columnheader" style={{left:x.pos(c),width:x.size(c),top:viewport.top,height:headHeight,zIndex:c<=x.frozen?5:4}}>{colName(c)}</div>)}
        {y.items.map(r=><div key={'r'+r} className={cx('wb-head wb-row',r>=selection.r1&&r<=selection.r2&&'active')}
          role="rowheader" style={{top:y.pos(r),height:y.size(r),left:viewport.left,width:headWidth,zIndex:r<=y.frozen?5:4}}>{r}</div>)}
        <div className="wb-head wb-corner" style={{left:viewport.left,top:viewport.top,width:headWidth,height:headHeight}}><Icon name="Grid2x2" size={13}/></div>
      </div>
    </div>
    <div className="wb-status row gap8 wrap">
      <small>{s.nRows.toLocaleString()} 行 × {s.nCols.toLocaleString()} 列</small>
      {!!(s.frozenCols||s.frozenRows)&&<button type="button" aria-pressed={freeze} className="text-btn"
        onClick={()=>pin(!freeze)} title={freeze?'取消冻结窗格':'恢复冻结窗格'}>{freeze?'取消冻结':'恢复冻结'}</button>}
      {multi?<small>已选 {rangeLabel}</small>:<small className="wb-tip">按住 Shift 点击可选取区域</small>}
      {s.simplified&&<small className="wb-warn">样式信息异常，已简化显示</small>}
      {!!s.uncached&&<small className="wb-warn">{s.uncached} 个公式无缓存，显示公式原文</small>}
      {s.hasValues&&unsupported&&<small className="wb-warn">{unsupported}</small>}
      {s.truncated&&<small className="wb-warn">表格过大，已截断</small>}
    </div>
  </div>
}

export function Workbook({path,bytes}){
  const worker=useRef(),requested=useRef(),tabs=useRef()
  const [book,open]=useState(null),[index,choose]=useState(0),[sheet,load]=useState(null)
  const [error,fail]=useState(''),[zoom,scale]=useState(100),[hidden,reveal]=useState(false)
  function select(i){
    requested.current=i
    choose(i);load(null);fail('')
    worker.current.postMessage({type:'sheet',index:i})
  }
  useEffect(()=>{
    open(null);load(null);fail('');reveal(false)
    if(!bytes)return
    const task=createWorker()
    worker.current=task
    task.onmessage=({data})=>{
      if(data.type==='sheet'&&data.index!==requested.current)return
      if(data.error){fail(data.error);return}
      if(data.type==='open'){
        open(data)
        reveal(data.sheets[data.active].hidden)
        select(data.active)
      }else load(unpackSheet(data.sheet))
    }
    task.onerror=e=>{e.preventDefault();fail('未能加载工作表解析器，请重新打开预览')}
    task.postMessage({type:'open',bytes})
    return ()=>task.terminate()
  },[bytes,path])
  useEffect(()=>{tabs.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({block:'nearest',inline:'nearest'})},[index,book])
  const hiddenCount=book?.sheets.filter(v=>v.hidden).length||0
  return <div className="wb-view">
    {error?<Msg tone="warning">工作表预览失败 · {error}。可尝试切换预览方式或用系统程序打开。</Msg>:
      !sheet?<div className="wb-wait"><Loader text={book?'正在读取工作表…':'正在载入工作簿…'}/></div>:
      <Sheet key={index} sheet={sheet} name={book.sheets[index].name} styles={book.styles} zoom={zoom/100} macro={/\.xlsm$/i.test(path)}/>}
    {book&&<div className="wb-strip row gap6">
      <div ref={tabs} className="wb-tabs" role="tablist" aria-label="工作表">
        {book.sheets.map((tab,i)=>(!tab.hidden||hidden)&&<button key={i} type="button" role="tab" aria-selected={i===index}
          title={tab.name+(tab.hidden?'（隐藏）':'')} onClick={()=>{if(index!==i||error)select(i)}}>
          {tab.hidden&&<Icon name="EyeOff" size={13}/>}{tab.name}
        </button>)}
      </div>
      {hiddenCount>0&&hiddenCount<book.sheets.length&&<Btn small kind="ghost" icon={hidden?'EyeOff':'Eye'}
        title={hidden?'收起隐藏工作表':'查看 '+hiddenCount+' 张隐藏工作表'} onClick={()=>{
          if(hidden&&book.sheets[index].hidden)select(book.active)
          reveal(!hidden)
        }}>{hidden?'收起隐藏表':hiddenCount+' 张隐藏表'}</Btn>}
      <div className="wb-zoom row gap5">
        <Btn small kind="ghost" icon="Minus" title="缩小工作表" disabled={zoom<=50} onClick={()=>scale(zoom-10)}/>
        <button type="button" title="重置工作表缩放" onClick={()=>scale(100)}>{zoom}%</button>
        <Btn small kind="ghost" icon="Plus" title="放大工作表" disabled={zoom>=200} onClick={()=>scale(zoom+10)}/>
      </div>
    </div>}
  </div>
}
