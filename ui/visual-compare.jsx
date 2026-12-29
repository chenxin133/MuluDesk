import React,{useEffect,useRef,useState} from 'react'
import {Btn,Msg,Loader,useApp,ext} from './kit'
import {openPdf} from './pdf-viewer'
const WIDTH=1060,HEIGHT=1550
async function pageCanvas(doc,index,register){
  if(index>doc.numPages)return null
  const page=await doc.getPage(index),unit=page.getViewport({scale:1})
  const viewport=page.getViewport({scale:Math.min(WIDTH/unit.width,HEIGHT/unit.height,3)})
  const canvas=document.createElement('canvas')
  canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height)
  canvas.getContext('2d',{willReadFrequently:true})
  const task=page.render({canvas,viewport,background:'#fff'})
  register(task)
  try{await task.promise}finally{page.cleanup()}
  return {canvas,w:unit.width,h:unit.height}
}
// Red outlines show the old locations and green outlines the new ones.
// Compare aligned rasterizations. A coarse grid keeps text legible inside changed areas.
function annotate(before,after,mark=true){
  const width=Math.max(before?.canvas.width||0,after?.canvas.width||0)
  const height=Math.max(before?.canvas.height||0,after?.canvas.height||0)
  const canvas=document.createElement('canvas'),gap=18
  canvas.width=2*width+gap;canvas.height=height
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,height)
  ctx.fillStyle='#e2e7ec';ctx.fillRect(width,0,gap,height)
  for(const [i,item] of [before,after].entries())if(item)ctx.drawImage(item.canvas,i*(width+gap),0)
  const left=ctx.getImageData(0,0,width,height).data,right=ctx.getImageData(width+gap,0,width,height).data
  const cell=18,cols=Math.ceil(width/cell),rows=Math.ceil(height/cell)
  const blocks=new Uint16Array(cols*rows)
  let different=0
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=(y*width+x)*4
    if(Math.max(Math.abs(left[i]-right[i]),Math.abs(left[i+1]-right[i+1]),Math.abs(left[i+2]-right[i+2]))>30){
      different++;blocks[Math.floor(y/cell)*cols+Math.floor(x/cell)]++
    }
  }
  if(mark){
    for(let j=0;j<rows;j++)for(let k=0;k<cols;k++)if(blocks[j*cols+k]){
      let end=k
      while(end+1<cols&&blocks[j*cols+end+1])end++
      for(const side of [0,1]){
        const x=side*(width+gap)+k*cell,y=j*cell,w=Math.min(width-k*cell,cell*(end-k+1))
        ctx.fillStyle=side?'#02ab5340':'#fa39533d';ctx.fillRect(x,y,w,cell)
        ctx.strokeStyle=side?'#07864d':'#ce263d';ctx.lineWidth=1;ctx.strokeRect(x+.5,y+.5,w-1,cell-1)
      }
      k=end
    }
  }
  if(!before||!after){
    ctx.fillStyle='#f2f4f7'
    ctx.fillRect(!before?0:width+gap,0,width,height)
    ctx.fillStyle='#535d6b';ctx.font='26px sans-serif';ctx.textAlign='center'
    ctx.fillText('此版本无该页',(!before?0:width+gap)+width/2,height/2)
  }
  const note=!before?'新增页':!after?'删除页':(Math.abs(before.w-after.w)>1||Math.abs(before.h-after.h)>1?'纸张大小不同 · ':'')+
    (different?different.toLocaleString()+' 个像素有差异':'本次渲染未检出明显变化')
  return {canvas,note}
}
export function VisualCompare({left,right,onExport}){
  const {call}=useApp()
  const [docs,ready]=useState(null),[error,fail]=useState(''),[index,setIndex]=useState(1),[mark,toggle]=useState(true)
  const [note,setNote]=useState(''),[big,enlarge]=useState(false)
  const host=useRef(),final=useRef()
  const local=ext(left.path)!=='pdf'||ext(right.path)!=='pdf'
  useEffect(()=>{
    let done=false
    const docs=[]
    async function load(){
      for(const v of [left,right]){
        const bytes=await call(ext(v.path)==='pdf'?'binary':'officePdf',{path:v.path,ref:v.ref,limit:128*1024*1024})
        if(done)return
        const doc=await openPdf(bytes)
        if(done){await doc.loadingTask.destroy();return}
        docs.push(doc)
      }
      ready(docs)
    }
    load().catch(e=>{if(!done)fail(e.message)})
    return ()=>{done=true;for(const d of docs)d.loadingTask.destroy().catch(()=>{})}
  },[])
  useEffect(()=>{
    if(!docs)return
    let stopped=false
    const jobs=[]
    final.current=null;setNote('')
    const register=job=>{if(stopped)job.cancel();else jobs.push(job)}
    Promise.all(docs.map(d=>pageCanvas(d,index,register))).then(pair=>{
      if(stopped)return
      const {canvas,note}=annotate(pair[0],pair[1],mark)
      host.current.replaceChildren(canvas);host.current.scrollTop=0
      final.current=canvas;setNote(note)
    }).catch(e=>{if(!stopped)fail(e.message)})
    return ()=>{stopped=true;for(const job of jobs)job.cancel()}
  },[docs,index,mark])
  if(error)return <Msg tone="warning">{error}</Msg>
  if(!docs)return <Loader text={local?'正在用本机 Office 生成两版打印页面…':'正在打开两版 PDF…'}/>
  const max=Math.max(docs[0].numPages,docs[1].numPages)
  const caption='第 '+index+' 页 · '+note+(mark?' · 红色标出基准页变化区域，绿色标出对比页变化区域':' · 未标色')
  return <div className="visual-compare">
    <div className="row wrap gap5">
      <Btn small title="上一页" icon="ChevronLeft" disabled={index===1} onClick={()=>setIndex(index-1)}/>
      <input aria-label="对比页码" type="number" min={1} max={max} value={index} onChange={e=>setIndex(Math.max(1,Math.min(max,Math.floor(Number(e.target.value))||1)))}/><small>/ {max}</small>
      <Btn small title="下一页" icon="ChevronRight" disabled={index>=max} onClick={()=>setIndex(index+1)}/>
      <Btn small kind={mark?'soft':''} icon="Highlighter" onClick={()=>toggle(!mark)}>{mark?'隐藏标记':'显示标记'}</Btn>
      <Btn small icon={big?'Minimize2':'Maximize2'} onClick={()=>enlarge(!big)}>{big?'适应宽度':'放大'}</Btn>
      <small className="grow">{note||'正在渲染…'}</small>
      <Btn small icon="Download" disabled={!note} onClick={()=>onExport({caption,png:final.current.toDataURL('image/png')})}>导出本页对照</Btn>
    </div>
    <div className="page-labels"><b>基准版本 · {docs[0].numPages} 页</b><b>对比版本 · {docs[1].numPages} 页</b></div>
    <div className={'page-pair'+(big?' enlarged':'')} ref={host}/>
    <small>按相同页码对照渲染结果。文字重排或扫描位置偏移也会标色，红色和绿色分别表示两版有变化的区域。</small>
  </div>
}
