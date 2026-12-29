import React,{useState,useEffect,useRef,useMemo} from 'react'
import {useApp,Btn,Icon,Badge,Modal,Msg,Blank,Loader,PathLink,useLoad,basename,ext,cx,size,time} from './kit'
import {Markdown} from './resources'
import {MapPanel} from './map'
import {readGeometry,raster,rasterCanvas} from './spatial'
async function getPDF(path,call){
  const lib=await import('pdfjs-dist/build/pdf.mjs')
  lib.GlobalWorkerOptions.workerSrc=new URL('./pdf.worker.min.mjs',document.baseURI).href
  const data=new Uint8Array(await call('binary',{path,limit:128*1024*1024}))
  return lib.getDocument({data,isEvalSupported:false,useSystemFonts:true,useWasm:false,enableXfa:false,
    cMapUrl:new URL('./cmaps/',document.baseURI).href,cMapPacked:true,
    standardFontDataUrl:new URL('./standard_fonts/',document.baseURI).href}).promise
}
export async function pdfText(path,call){
  const doc=await getPDF(path,call)
  try{
    const list=[]
    for(let i=1;i<=Math.min(150,doc.numPages);i++){
      const page=await doc.getPage(i),s=await page.getTextContent()
      list.push(s.items.map(it=>(it.str||'')+(it.hasEOL?'\n':'')).join(''))
    }
    return list.join('\n\n')
  }finally{await doc.loadingTask.destroy()}
}
function Pdf({path}){
  const {call}=useApp()
  const [doc,load]=useState(null),[index,turn]=useState(1),[error,fail]=useState(''),[scale,zoom]=useState(1),[txt,text]=useState('')
  const c=useRef()
  useEffect(()=>{
    let dead=false,pdf
    getPDF(path,call).then(d=>{pdf=d;if(dead)d.loadingTask.destroy().catch(()=>{});else load(d)},e=>fail(e.message))
    return ()=>{dead=true;pdf?.loadingTask.destroy().catch(()=>{})}
  },[path])
  useEffect(()=>{
    if(!doc||!c.current)return
    let stopped=false,render
    doc.getPage(index).then(async page=>{
      if(stopped)return
      const vp=page.getViewport({scale:1})
      const viewport=page.getViewport({scale:Math.min(2.5,Math.max(.15,950/vp.width))*scale})
      const canvas=c.current
      canvas.width=viewport.width;canvas.height=viewport.height
      render=page.render({canvas,viewport})
      await render.promise
      const data=await page.getTextContent()
      if(!stopped)text(data.items.map(it=>(it.str||'')+(it.hasEOL?'\n':'')).join(''))
    }).catch(e=>{if(!stopped)fail(e.message)})
    return ()=>{stopped=true;render?.cancel()}
  },[doc,index,scale])
  if(error)return <Msg tone="warning">{error}</Msg>
  return !doc?<Loader/>:<div className="pdf-view">
    <div className="row toolbar"><Btn icon="ChevronLeft" small title="上一页" disabled={index<=1} onClick={()=>turn(index-1)}/>
      <input type="number" aria-label="页码" min={1} max={doc.numPages} value={index} onChange={e=>turn(Math.max(1,Math.min(doc.numPages,Number(e.target.value))))}/>
      <span>/ {doc.numPages}</span><Btn icon="ChevronRight" title="下一页" small disabled={index>=doc.numPages} onClick={()=>turn(index+1)}/>
      <Btn icon="Minus" small title="缩小" onClick={()=>zoom(Math.max(.4,scale-.2))}/><Btn icon="Plus" small title="放大" onClick={()=>zoom(Math.min(2,scale+.2))}/>
      <Btn small icon="Copy" onClick={()=>call('clipboard',{text:txt})} disabled={!txt.trim()}>{txt.trim()?'复制本页文字':'无文字层'}</Btn>
    </div>
    <div className="pdf-scroll"><canvas ref={c}/></div>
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
function PreviewBody({path,format:e}){
  const {call}=useApp()
  const [zoom,z]=useState(1)
  const {data:d,loading,error}=useLoad(async()=>{
    if(/^(jpg|jpeg|webp|bmp|gif|png|mp4|webm|ogg|wav|mp3|m4a)$/.test(e)){
      const mime=({jpg:'image/jpeg',mp4:'video/mp4',webm:'video/webm',ogg:'audio/ogg',wav:'audio/wav',mp3:'audio/mpeg',m4a:'audio/mp4'})[e]||'image/'+e
      const url=URL.createObjectURL(new Blob([await call('binary',{path,limit:128*1024*1024})],{type:mime}))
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
  return <div className="flow">{/^(doc|docx|docm|wps|xlsx|xlsm|pptx|pptm)$/.test(e)&&<Msg>当前为正文提取，表格、图片和排版请在原应用中查看。</Msg>}
    {d.truncated&&<Msg tone="warning">预览超过 200 万字符，已截断。</Msg>}<pre className="plain">{d.text||'没有提取到文字内容'}</pre></div>
}
export function Preview({path}){
  const {call,close}=useApp()
  const e=ext(path)
  const {data}=useLoad(()=>call('stats',{paths:[path]}),[path])
  return <Modal title={basename(path)} subtitle={path} width={1020} className="file-preview"
    footer={<><span className="muted grow">{size(data?.[0]?.size)} · {time(data?.[0]?.mtime,true)}</span><Btn icon="FolderOpen" onClick={()=>call('open',{path,reveal:true})}>所在目录</Btn><Btn icon="ExternalLink" kind="primary" onClick={()=>call('open',{path})}>系统打开</Btn></>}>
    {e==='pdf'?<Pdf path={path}/>:['obj','stl','fbx'].includes(e)?<Model path={path} format={e}/>:<PreviewBody path={path} format={e}/>}
  </Modal>
}
