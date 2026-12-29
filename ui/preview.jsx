import React,{useState,useEffect,useRef,useMemo} from 'react'
import {useApp,Btn,Icon,Badge,Modal,Msg,Blank,Loader,PathLink,useLoad,basename,ext,cx,size,time} from './kit'
import {Markdown} from './resources'
import {MapPanel} from './map'
import {readGeometry,raster,rasterCanvas} from './spatial'
import {Pdf,pdfTextFromBytes} from './pdf-viewer'
import {Word} from './word'
import {Workbook} from './workbook'
import './document-preview.css'
export async function pdfText(path,call){
  return pdfTextFromBytes(await call('binary',{path,limit:128*1024*1024}))
}
function PlainDocument({path,reference}){
  const {call}=useApp()
  const {data,loading,error}=useLoad(()=>call('doc',{path,ref:reference}),[path,reference?.rev])
  if(loading)return <Loader/>
  if(error)return <Msg tone="warning">{error}</Msg>
  return <div className="flow">{data.truncated&&<Msg tone="warning">正文仅显示前 200 万字符。</Msg>}
    {ext(path)==='md'?<Markdown text={data.text}/>:<pre className="plain">{data.text||'没有提取到文字内容'}</pre>}
  </div>
}
function PrintLayout({path,reference}){
  const {call,exp}=useApp()
  const {data,loading,error}=useLoad(()=>call('officePdf',{path,ref:reference}),[path,reference?.rev])
  if(loading)return <Loader text="本机 Office 正在生成打印版式，请稍候…"/>
  if(error)return <Msg tone="warning">{error}</Msg>
  return <div className="print-layout"><div className="row spread">
    <small>本机 Office 输出 · 采用原件的打印设置</small>
    <Btn small icon="Download" onClick={()=>exp('printed',{name:basename(path).replace(/\.[^.]+$/,'')+'_打印版',bytes:data})}>导出 PDF</Btn>
  </div><Pdf path={path} bytes={data}/></div>
}
function Formatted({path,reference,type}){
  const {call}=useApp()
  const {data,loading,error}=useLoad(()=>call('binary',{path,ref:reference,limit:128*1024*1024}),[path,reference?.rev])
  if(loading)return <Loader/>
  if(error)return <Msg tone="warning">{error}</Msg>
  if(type==='pdf')return <Pdf path={path} bytes={data}/>
  if(type.startsWith('xls'))return <Workbook path={path} bytes={data}/>
  return <Word bytes={data} fallback={<PlainDocument path={path} reference={reference}/>}/>
}
const officePattern=/^(doc[xm]?|xlsx?|xlsm|ppt[xm]?|wps)$/
const printPattern=/^(docx?|xlsx?|pptx?)$/
function Office({path,reference,type}){
  const {ask}=useApp()
  const rich=/^(doc[xm]|xls[xm])$/.test(type)
  const [mode,setMode]=useState(rich?'rich':'text')
  const printed=printPattern.test(type)
  function print(){
    if(mode==='print')return
    ask({title:'使用本机 Office 生成打印版式？',body:'木录会将临时副本交给本机 Office，以只读方式生成 PDF。请仅对来源可信的文件使用，处理完成后会清理副本。',action:'生成原版式',onConfirm:()=>setMode('print')})
  }
  return <div className="office-view">
    <div className="doc-tabs row wrap gap6">
      {rich&&<Btn small icon={type.startsWith('xls')?'Table2':'FileText'} kind={mode==='rich'?'soft':'ghost'} onClick={()=>setMode('rich')}>{type.startsWith('xls')?'工作表':'文档排版'}</Btn>}
      {printed&&<Btn small icon="Printer" kind={mode==='print'?'soft':'ghost'} onClick={print}>Office 原版式</Btn>}
      <Btn small icon="AlignLeft" kind={mode==='text'?'soft':'ghost'} onClick={()=>setMode('text')}>正文</Btn>
      <span className="grow"/>
      {mode!=='print'&&<small>{!printed?'内置预览不执行宏，完整格式请在原应用中查看':rich?(type.startsWith('xls')?'使用文件保存的公式结果，图表可切换至原版式':'内置排版，分页以 Office 原版式为准'):'查看完整格式可使用本机 Office 原版式'}</small>}
    </div>
    {mode==='print'?<PrintLayout path={path} reference={reference}/>:mode==='rich'?<Formatted path={path} reference={reference} type={type}/>:<PlainDocument path={path} reference={reference}/>}
  </div>
}
function Model({path,format}){
  const {call}=useApp()
  const ref=useRef()
  const [error,fail]=useState('')
  useEffect(()=>{
    let stopped=false,cleanup
    async function render(){
      const THREE=await import('three')
      const {OrbitControls}=await import('three/addons/controls/OrbitControls.js')
      const bytes=await call('binary',{path,limit:52*1024*1024})
      const buf=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)
      let model
      const manager=new THREE.LoadingManager()
      manager.setURLModifier(url=>url.startsWith('data:')||url.startsWith('blob:')?url:'data:,')
      if(format==='stl'){
        const {STLLoader}=await import('three/addons/loaders/STLLoader.js')
        model=new THREE.Mesh(new STLLoader(manager).parse(buf),new THREE.MeshStandardMaterial({color:0x639c98,roughness:.68,side:THREE.DoubleSide}))
      }else if(format==='obj'){
        const {OBJLoader}=await import('three/addons/loaders/OBJLoader.js')
        model=new OBJLoader(manager).parse(new TextDecoder().decode(bytes))
      }else{
        const {FBXLoader}=await import('three/addons/loaders/FBXLoader.js')
        model=new FBXLoader(manager).parse(buf,'')
      }
      if(stopped)return
      const host=ref.current
      const scene=new THREE.Scene(),bounds=new THREE.Box3().setFromObject(model)
      const span=bounds.getSize(new THREE.Vector3()).length()
      if(!Number.isFinite(span)||span===0)throw Error('没有可显示的模型几何')
      model.position.sub(bounds.getCenter(new THREE.Vector3()))
      const camera=new THREE.PerspectiveCamera(42,host.clientWidth/host.clientHeight,span/2000,span*50)
      camera.position.set(span*.85,span*.6,span*1.2);camera.lookAt(0,0,0)
      const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true})
      renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));renderer.setSize(host.clientWidth,host.clientHeight)
      host.appendChild(renderer.domElement)
      const controls=new OrbitControls(camera,renderer.domElement)
      const light=new THREE.DirectionalLight(0xffffff,2.2);light.position.set(2,4,3)
      scene.add(model,light,new THREE.HemisphereLight(0xffffff,0xbac4cf,1.8))
      const draw=()=>renderer.render(scene,camera)
      controls.addEventListener('change',draw);draw()
      cleanup=()=>{
        controls.dispose();renderer.dispose()
        model.traverse(n=>{n.geometry?.dispose();for(const m of [].concat(n.material||[])){m.map?.dispose();m.dispose()}})
        renderer.domElement.remove()
      }
    }
    render().catch(e=>{if(!stopped)fail(e.message)})
    return ()=>{stopped=true;cleanup?.()}
  },[path])
  return error?<Msg tone="warning">模型预览失败 · {error}</Msg>:<><div className="model-view" ref={ref}/><small>拖动旋转，滚动缩放。仅加载模型内的数据。</small></>
}
async function dxfData(bytes){
  const Parser=(await import('dxf-parser')).default
  const parsed=new Parser().parseSync(new TextDecoder().decode(bytes))
  const pts=[],shapes=[]
  for(const e of parsed.entities.slice(0,25000)){
    if(e.vertices?.length){
      const vs=e.vertices.filter(v=>Number.isFinite(v.x)&&Number.isFinite(v.y))
      pts.push(...vs.slice(0,5000))
      shapes.push({type:'line',points:vs.map(p=>p.x+','+(-p.y)).join(' '),closed:e.shape})
    }else if(e.type==='CIRCLE'){
      pts.push({x:e.center.x-e.radius,y:e.center.y-e.radius},{x:e.center.x+e.radius,y:e.center.y+e.radius})
      shapes.push({type:'circle',x:e.center.x,y:-e.center.y,r:e.radius})
    }
  }
  if(!pts.length)throw Error('未找到可预览的 DXF 线段或圆')
  const [x0,x1,y0,y1]=pts.reduce(([a,b,c,d],p)=>[Math.min(a,p.x),Math.max(b,p.x),Math.min(c,-p.y),Math.max(d,-p.y)],[Infinity,-Infinity,Infinity,-Infinity])
  const dd=Math.max(x1-x0,y1-y0,1)*.05
  return {shapes,box:[x0-dd,y0-dd,x1-x0+dd*2,y1-y0+dd*2].join(' ')}
}
function PreviewBody({path,format:e,reference}){
  const {call}=useApp()
  const [zoom,z]=useState(1)
  const {data:d,loading,error}=useLoad(async()=>{
    if(/^(jpg|jpeg|webp|bmp|gif|png|mp4|webm|ogg|wav|mp3|m4a)$/.test(e)){
      const mime=({jpg:'image/jpeg',mp4:'video/mp4',webm:'video/webm',ogg:'audio/ogg',wav:'audio/wav',mp3:'audio/mpeg',m4a:'audio/mp4'})[e]||'image/'+e
      const url=URL.createObjectURL(new Blob([await call('binary',{path,ref:reference,limit:128*1024*1024})],{type:mime}))
      return {url,mime}
    }
    if(e==='psd'){
      const psdLib=await import('ag-psd')
      const readPsd=psdLib.readPsd||psdLib.default?.readPsd
      if(typeof readPsd!=='function')throw Error('无法加载 PSD 解码库')
      const bytes=await call('binary',{path})
      const header=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
      if(header.getUint32(14)*header.getUint32(18)>48000000)throw Error('PSD 分辨率过大')
      const psd=readPsd(bytes,{skipLayerImageData:true,skipThumbnail:true})
      if(!psd.canvas)throw Error('没有合并预览层')
      return {url:psd.canvas.toDataURL(),mime:'image/png'}
    }
    if(['shp','geojson','kml','kmz'].includes(e))return {geometry:await readGeometry(path,call)}
    if(['tif','tiff'].includes(e)){
      const info=await raster(path,call)
      let image='',reason=''
      try{image=await rasterCanvas(info)}catch(err){reason=err.message}
      return {raster:info,image,reason}
    }
    if(e==='dxf')return {dxf:await dxfData(await call('binary',{path,limit:24*1024*1024}))}
    if(e==='dwg')return {thumb:await call('thumb',{path})}
    return call('doc',{path})
  },[path])
  useEffect(()=>()=>{if(d?.url?.startsWith('blob:'))URL.revokeObjectURL(d.url)},[d])
  if(loading)return <Loader/>
  if(error)return <Blank title="无法内嵌预览" hint={error} icon="FileQuestion"/>
  if(d.mime?.startsWith('video'))return <video controls src={d.url}/>
  if(d.mime?.startsWith('audio'))return <audio controls src={d.url}/>
  if(d.url)return <><div className="row"><Btn small icon="Minus" onClick={()=>z(Math.max(.2,zoom-.2))}/><Btn small onClick={()=>z(1)}>适应窗口</Btn><Btn small icon="Plus" onClick={()=>z(zoom+.2)}/></div><div className="preview-image"><img src={d.url} style={{width:zoom*100+'%'}}/></div></>
  if(d.geometry)return <div className="geo-preview"><MapPanel layers={[{id:'file',geometry:d.geometry,name:basename(path)}]}/></div>
  if(d.dxf)return <><small>简图预览 · 仅线段、多段线和圆，最多处理 25000 个实体。</small><svg className="dxf" viewBox={d.dxf.box}>{d.dxf.shapes.map((s,i)=>s.type==='circle'?<circle key={i} cx={s.x} cy={s.y} r={s.r} vectorEffect="non-scaling-stroke"/>:<polyline vectorEffect="non-scaling-stroke" key={i} points={s.points}/>)}</svg></>
  if(d.raster)return <div className="flow"><b>{d.raster.width} × {d.raster.height} · {d.raster.samples} 波段 · {d.raster.code?'EPSG '+d.raster.code:'未识别投影'}</b>
    {d.image?<><small>前 {d.raster.samples>=3?'3 个波段按 RGB':'1 个波段按灰度'} 展示，使用 2%–98% 分位拉伸，仅供浏览。</small><img className="raster-image" src={d.image}/></>:<Msg>{d.reason}</Msg>}
    {d.raster.geometry&&<div className="geo-preview"><MapPanel layers={[{id:'raster',name:'覆盖范围',geometry:d.raster.geometry}]}/></div>}
  </div>
  if(e==='dwg')return d.thumb?<><small>显示 Windows 提供的缩略图，查看完整图纸请使用系统程序。</small><img src={d.thumb}/></>:<Msg>系统没有提供 DWG 缩略图，可使用已安装的 CAD 软件打开。</Msg>
  if(e==='md')return <Markdown text={d.text}/>
  return <div className="flow">
    {d.truncated&&<Msg tone="warning">预览超过 200 万字符，已截断。</Msg>}<pre className="plain">{d.text||'没有提取到文字内容'}</pre></div>
}
export function Preview({path,revision}){
  const {call,exp,fileHistory,db}=useApp()
  const e=ext(path),historical=!!revision,office=officePattern.test(e)
  const [expand,setExpand]=useState(false),[reload,refresh]=useState(0)
  const working=historical?null:db.rows.find(r=>r.kind==='fileRevision'&&r.path===path)
  const stamp=(revision?.rev||working?._heads?.[0]||'')+':'+reload
  const {data}=useLoad(()=>historical?[revision]:call('stats',{paths:[path]}),[path,stamp])
  const type=office||e==='pdf'?' reading-preview':''
  return <Modal title={(historical?'V'+revision.number+' · ':'')+basename(path)} subtitle={historical?'历史原件 · '+time(revision.at,true)+' · '+revision.device:path}
    width={expand?'99vw':type?1240:1020} className={'file-preview'+type+(expand?' expanded':'')}
    footer={<><span className="muted grow">{size(data?.[0]?.size)} · {time(data?.[0]?.mtime,true)}</span>
      <Btn icon={expand?'Minimize2':'Maximize2'} title={expand?'还原窗口':'展开预览'} onClick={()=>setExpand(!expand)}/>
      {historical?<Btn icon="Download" kind="primary" onClick={()=>exp('original',{ref:{id:revision.id,rev:revision.rev}})}>导出原件</Btn>:<>
        <Btn icon="RefreshCw" title="刷新文件" onClick={()=>refresh(i=>i+1)}/>
        <Btn icon="History" onClick={()=>fileHistory(path)}>文件历史</Btn>
        <Btn icon="FolderOpen" onClick={()=>call('open',{path,reveal:true})}>所在目录</Btn>
        <Btn icon="ExternalLink" kind="primary" onClick={()=>call('open',{path})}>系统打开</Btn></>}
    </>}>
    <React.Fragment key={stamp}>
      {e==='pdf'?<Formatted path={path} reference={revision} type={e}/>:office?<Office path={path} reference={revision} type={e}/>:
        historical&&!/^(png|jpe?g|webp|bmp|gif)$/.test(e)?<PlainDocument path={path} reference={revision}/>:['obj','stl','fbx'].includes(e)?<Model path={path} format={e}/>:<PreviewBody path={path} format={e} reference={revision}/>}
    </React.Fragment>
  </Modal>
}
