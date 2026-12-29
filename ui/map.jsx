import React,{useState,useEffect,useRef,useMemo} from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {feature} from 'topojson-client'
import land from 'world-atlas/land-50m.json'
import {readGeometry,geometryBox,details,point,intersects,raster,rasterCanvas} from './spatial'
import {useApp,useLoad,day,uid,Btn,Badge,Modal,Field,Check,Tabs,Select,PageTitle,Icon,Search,ProjectSelect,Msg,PathLink,Blank,Loader,basename,cx} from './kit'
const landGeo=feature(land,land.objects.land)
const svg={color:'#c5cfd1',fillColor:'#f2efe8',fillOpacity:1,weight:.7,interactive:false}
function geoOptions(color){
  return {pointToLayer:(_,latlng)=>L.circleMarker(latlng,{radius:7,color:'white',fillColor:color,weight:2,fillOpacity:1}),
    style:{color,weight:2.8,fillColor:color,fillOpacity:.14}}
}
const textNode=text=>{const n=document.createElement('span');n.textContent=text;return n}
function grid(map,group){
  group.clearLayers()
  const b=map.getBounds()
  const span=b.getEast()-b.getWest()
  const step=[.00001,.00005,.0001,.0005,.001,.005,.01,.05,.1,.5,1,2,5,10,20,45,90].find(n=>span/n<=9)||90
  const options={color:'#7c9099',opacity:.2,weight:1,dashArray:'3 4',interactive:false}
  const left=Math.max(-180,b.getWest()),right=Math.min(180,b.getEast()),bottom=Math.max(-85,b.getSouth()),top=Math.min(85,b.getNorth())
  for(let x=Math.ceil(left/step)*step;x<right;x+=step)L.polyline([[bottom,x],[top,x]],options).addTo(group)
  for(let y=Math.ceil(bottom/step)*step;y<top;y+=step)L.polyline([[y,left],[y,right]],options).addTo(group)
}
export function MapPanel({layers,draw,onDraw,fitId,select,onPoint,children}){
  const ref=useRef(null),engine=useRef(null),click=useRef(null)
  const [coords,set]=useState('')
  click.current=e=>{const pos=[+e.latlng.lng.toFixed(7),+e.latlng.lat.toFixed(7)];if(draw)onDraw?.(pos);else onPoint?.(pos)}
  useEffect(()=>{
    const m=L.map(ref.current,{preferCanvas:true,attributionControl:false,minZoom:1,maxZoom:21,worldCopyJump:false,zoomSnap:.25,doubleClickZoom:false}).setView([31,107],4)
    L.geoJSON(landGeo,{style:svg,interactive:false}).addTo(m)
    const lines=L.layerGroup().addTo(m)
    const redraw=()=>grid(m,lines)
    m.on('zoomend moveend',redraw);redraw()
    L.control.scale({imperial:false,position:'bottomleft'}).addTo(m)
    m.on('mousemove',e=>set(e.latlng.lng.toFixed(5)+'°, '+e.latlng.lat.toFixed(5)+'°'))
    m.on('click',e=>click.current(e))
    const data=L.layerGroup().addTo(m)
    engine.current={m,data}
    const observer=new ResizeObserver(()=>m.invalidateSize())
    observer.observe(ref.current)
    return ()=>{observer.disconnect();m.remove();engine.current=null}
  },[])
  useEffect(()=>{
    const {m,data}=engine.current
    data.clearLayers()
    const bounds=L.latLngBounds([])
    for(const r of layers){
      if(!r.geometry)continue
      try{
        if(r.overlay){
          const [w,s,e,n]=geometryBox(r.geometry)
          L.imageOverlay(r.overlay,[[s,w],[n,e]],{opacity:.84}).addTo(data)
        }
        const layer=L.geoJSON(r.geometry,{...geoOptions(r.color||'#2b5b84'),onEachFeature:(f,child)=>{
          const fields=Object.entries(f.properties||{}).slice(0,25)
          const title=f.properties?.name||r.name
          if(title&&r.labels!==false)child.bindTooltip(textNode(String(title).slice(0,60)),{permanent:!!r.permanent,direction:'top',className:'map-label'})
          if(fields.length)child.bindPopup(textNode(fields.map(([k,v])=>k+' · '+String(v).slice(0,200)).join('\n')))
          child.on('click',()=>{if(!draw)select?.(r.id)})
        }}).addTo(data)
        if(!fitId||r.id===fitId)bounds.extend(layer.getBounds())
      }catch{}
    }
    if(!draw&&bounds.isValid())m.fitBounds(bounds,{padding:[45,45],maxZoom:15})
  },[layers,fitId,draw])
  return <div className={cx('map-panel',draw&&'drawing')}><div ref={ref} className="map-surface"/>
    <div className="coordinates">离线示意 · Natural Earth　{coords||'WGS 84'}</div>{children}</div>
}
function geometry(type,points){
  if(!points.length)return null
  if(type==='Point'||points.length===1)return point(points.at(-1))
  if(type==='Polygon'&&points.length>=3)return {type,coordinates:[[...points,points[0]]]}
  return {type:'LineString',coordinates:points}
}
export function GeoMap({pid}){
  const {projects,get,one,preview,view,call,save,go,prompt,ask,msg,edit,tick}=useApp()
  const [id,choose]=useState(pid||''),[selected,select]=useState(view.item||pid||''),[drawing,draw]=useState('')
  const [points,mark]=useState([]),[include,includeSet]=useState(true),[near,nearSet]=useState(false)
  const [extra,load]=useState([]),[busy,work]=useState(''),[stage,filter]=useState('')
  const p=one(id)
  const scope=projects.filter(t=>(!id||t.id===id)&&(!stage||t.stage===stage))
  const items=get('item').filter(t=>t.geometry&&(!near||intersects(p?.geometry,t.geometry)))
  const base=scope.filter(t=>t.geometry).map(t=>({...t,permanent:true}))
  const layers=[...base,...(include?items.map(t=>({...t,color:'#af7040'})):[]),...extra]
  const pending=geometry(drawing,points)
  if(drawing&&pending)layers.push({id:'drawing',name:'绘制中',geometry:pending,color:'#cc5e41'})
  const current=layers.find(t=>t.id===selected)
  const {data}=useLoad(async()=>p?(await call('scan',{folders:p.roots,recursive:true})).files.filter(t=>/\.(geojson|shp|kml|kmz|tiff?)$/i.test(t.name)):[],[id,tick],[])
  async function add(path){
    if(!path)[path]=await call('choose',{mode:'link',single:true})
    if(!path)return
    work('正在读取 '+basename(path))
    try{
      let geo,overlay,error
      if(/\.tiff?$/i.test(path)){
        const info=await raster(path,call)
        geo=info.geometry
        if(!geo)throw Error(info.error||'无法获取覆盖范围')
        try{overlay=await rasterCanvas(info)}catch(e){error=e.message}
      }else geo=await readGeometry(path,call)
      const row={id:uid(),path,name:basename(path),color:'#6b60c1',geometry:geo,overlay,transient:true}
      load(l=>[...l.filter(q=>q.path!==path),row]);select(row.id)
      if(error)msg(error)
    }finally{work('')}
  }
  async function attach(g){
    if(!p||!g)return
    if(g.type==='Feature')g=g.geometry
    if(g?.type==='FeatureCollection'&&g.features.length===1)g=g.features[0].geometry
    if(JSON.stringify(g).length>1500000)throw Error('几何过大，请先简化后再设为项目位置')
    await save({...p,geometry:g},'设置项目位置')
    draw('');mark([]);select(id)
  }
  function start(type){draw(type);mark([]);select('')}
  function enterCoords(){prompt({title:'填写 WGS 84 坐标',text:'经度,纬度 或 西,南,东,北',hint:'范围支持逗号或空格分隔。',onDone:v=>attach(point(v))})}
  const canSave=points.length>=(drawing==='Point'?1:drawing==='Polygon'?3:2)
  return <div className="map-screen">
    {!pid&&<div className="row spread wrap map-header"><h2>项目地图</h2><div className="row"><ProjectSelect value={id} onChange={v=>{choose(v);select(v);nearSet(false);start('');filter('')}}/><Select value={stage} onChange={filter} options={[...new Set(projects.map(p=>p.stage))]} placeholder="所有阶段"/></div></div>}
    <div className="row map-tools wrap gap6"><Btn small icon="Layers" onClick={()=>add()}>叠加文件</Btn>
      {p&&<><Btn small icon="Crosshair" onClick={enterCoords}>输入坐标</Btn>
        {[['Point','标点','MapPin'],['LineString','画线','Route'],['Polygon','画范围','Pentagon']].map(([k,l,i])=><Btn key={k} small kind={drawing===k?'soft':''} icon={i} onClick={()=>start(k)}>{l}</Btn>)}</>}
      <span className="grow"/><Check value={include} onChange={includeSet}>资料图层</Check>
      {p?.geometry&&<Check value={near} onChange={nearSet}>仅范围内</Check>}<Btn icon="Scan" title="显示全部" small onClick={()=>select('')}/>
    </div>
    <div className="map-main">
      <MapPanel layers={layers} fitId={selected} draw={drawing} onDraw={pt=>mark(prev=>drawing==='Point'?[pt]:[...prev,pt])} select={select}>
        {drawing&&<div className="draw-tools row"><span>点击地图添加坐标 · {points.length} 点</span><Btn small onClick={()=>mark(points.slice(0,-1))}>撤回</Btn><Btn small onClick={()=>start('')}>取消</Btn><Btn small kind="primary" disabled={!canSave} onClick={()=>attach(pending)}>保存到项目</Btn></div>}
      </MapPanel>
      <div className="map-side flow">
        {busy&&<Loader text={busy}/>}
        {current&&<div className="panel pad flow"><b>{current.name}</b><small>{details(current.geometry)}</small>
          {current.kind==='project'&&<Btn small onClick={()=>go('project',{pid:current.id,tab:'board'})}>进入项目</Btn>}
          {p&&current.id!==p.id&&<Btn small icon="Locate" onClick={()=>attach(current.geometry)}>作为项目位置</Btn>}
          {current.transient&&<><Btn small icon="Library" onClick={()=>edit('item',{name:current.name,type:current.overlay?'影像资料':'数据资料',geometry:point(geometryBox(current.geometry)),path:current.path,projects:id?[id]:[]})}>登记资料范围</Btn>
            <Btn small kind="ghost" onClick={()=>{load(extra.filter(r=>r.id!==selected));select('')}}>移除临时图层</Btn></>}
          {current.path&&<PathLink path={current.path}/>}
        </div>}
        <b>地图内容 · {layers.length}</b>
        {layers.filter(r=>r.id!=='drawing').map(r=><button key={r.id} className={cx('row map-entry',r.id===selected&&'selected')} onClick={()=>select(r.id)}><span className="dot" style={{background:r.color}}/><span className="truncate grow">{r.name}</span></button>)}
        {!!data?.length&&<><b>项目空间文件</b>{data.map(f=><Btn kind="ghost" key={f.path} small icon="Plus" onClick={()=>add(f.path)}><span className="truncate">{f.name}</span></Btn>)}</>}
        <small>离线海岸线仅作示意，可叠加 GeoJSON、KML、KMZ、SHP 与 GeoTIFF。定位用于检索，精度依赖原始坐标系。</small>
      </div>
    </div>
  </div>
}
