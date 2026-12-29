import {booleanIntersects} from '@turf/boolean-intersects'
import {circle} from '@turf/circle'
import {distance} from '@turf/distance'
import {area} from '@turf/area'
import {length} from '@turf/length'
import proj4 from 'proj4'
function coordinate(pair){
  if(!Number.isFinite(pair[0])||!Number.isFinite(pair[1])||Math.abs(pair[0])>180||Math.abs(pair[1])>90)throw Error('经纬度超界，请核实坐标系或同名 PRJ 文件')
  return pair.slice(0,2)
}
export function point(text) {
  const ns=typeof text==='string'?text.trim().split(/[,，\s]+/).map(Number):text
  if(ns.length===2)return {type:'Point',coordinates:coordinate(ns)}
  if(ns.length!==4)throw Error('请按经度、纬度顺序填写 2 项，范围填写西、南、东、北 4 项')
  const [w,s,e,n]=ns
  coordinate([w,s]);coordinate([e,n])
  if(w===e&&s===n)return point([w,s])
  if(w>=e||s>=n)throw Error('范围要求西小于东，南小于北')
  return {type:'Polygon',coordinates:[[[w,s],[e,s],[e,n],[w,n],[w,s]]]}
}
export function geometryBox(geo){
  let w=Infinity,s=Infinity,e=-Infinity,n=-Infinity,count=0
  function visit(coords){
    if(!Array.isArray(coords))return
    if(typeof coords[0]==='number'){
      const [x,y]=coordinate(coords)
      w=Math.min(w,x);s=Math.min(s,y);e=Math.max(e,x);n=Math.max(n,y);count++
    }else for(const child of coords)visit(child)
  }
  function collect(g){
    if(!g)return
    if(g.type==='FeatureCollection')g.features.forEach(collect)
    else if(g.type==='GeometryCollection')g.geometries.forEach(collect)
    else if(g.type==='Feature')collect(g.geometry)
    else visit(g.coordinates)
  }
  collect(geo)
  return count?[w,s,e,n]:null
}
const neighborhoods=new WeakMap()
export function intersects(project,data){
  if(!project||!data)return false
  try{
    if(project.type==='Point'&&data.type==='Point')return distance(project,data,{units:'meters'})<=500
    if(project.type==='Point'&&!neighborhoods.has(project))neighborhoods.set(project,circle(project,.5,{units:'kilometers',steps:128}))
    return booleanIntersects(neighborhoods.get(project)||project,data)
  }catch{return false}
}
export function details(g){
  if(!g)return ''
  if(g.type==='Point')return g.coordinates.slice(0,2).map(x=>x.toFixed(5)).join(', ')
  if(g.type.includes('Polygon'))return (area(g)/1000000).toFixed(3)+' km²'
  if(g.type.includes('Line'))return length(g).toFixed(3)+' km'
  if(g.type==='FeatureCollection')return g.features.length+' 个要素'
  return '已定位'
}
function projectPoint(code,coord){
  if([4326,4490].includes(code))return coordinate(coord)
  if(code===3857)return coordinate(proj4('EPSG:3857','EPSG:4326',coord))
  let def
  if((code>=32601&&code<=32660)||(code>=32701&&code<=32760)){
    def='+proj=utm +zone='+code%100+(code>=32700?' +south':'')+' +datum=WGS84 +units=m +no_defs'
  }else if(code>=4491&&code<=4554){
    let zone,central,extra=0
    if(code<4502){zone=code-4491+13;central=zone*6-3;extra=zone*1e6}
    else if(code<4513){central=75+(code-4502)*6}
    else if(code<4534){zone=code-4513+25;central=zone*3;extra=zone*1e6}
    else central=75+(code-4534)*3
    def='+proj=tmerc +lat_0=0 +lon_0='+central+' +k=1 +x_0='+(500000+extra)+' +y_0=0 +ellps=GRS80 +units=m +no_defs'
  }else throw Error('暂不识别该影像坐标系，请手动录入 WGS 84 位置')
  return coordinate(proj4(def,'EPSG:4326',coord))
}
export async function raster(path,call){
  const {GeoTIFF}=await import('geotiff')
  const [meta]=await call('stats',{paths:[path]})
  if(meta.missing)throw Error('影像缺失或尚未同步')
  const source={fileSize:meta.size,close(){},async fetch(slices){
    return Promise.all(slices.map(async s=>{
      if(s.length>16*1024*1024)throw Error('单个影像数据块过大，暂不能预览')
      const bytes=await call('chunk',{path,start:s.offset,length:Math.max(1,s.length)})
      return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)
    }))
  }}
  const tif=await GeoTIFF.fromSource(source)
  const image=await tif.getImage()
  const keys=image.getGeoKeys()||{}
  const code=keys.ProjectedCSTypeGeoKey||keys.GeographicTypeGeoKey
  let geometry,error
  try{
    const [w,s,e,n]=image.getBoundingBox()
    const corners=[[w,s],[e,s],[e,n],[w,n],[w,s]].map(c=>projectPoint(code,c))
    geometry={type:'Polygon',coordinates:[corners]}
  }catch(e){error=e.message}
  return {image,geometry,error,code,width:image.getWidth(),height:image.getHeight(),samples:image.getSamplesPerPixel(),bytes:meta.size}
}
export async function rasterCanvas(info){
  const {width,height,samples,image}=info
  if(width*height>60000000||width*height*samples>110000000||info.bytes>256*1024*1024)throw Error('影像较大，为避免占满内存只读取元数据及覆盖范围')
  const factor=Math.max(1,width/1400,height/1050)
  const w=Math.max(1,Math.round(width/factor)),h=Math.max(1,Math.round(height/factor))
  const bands=await image.readRasters({width:w,height:h,samples:samples>=3?[0,1,2]:[0]})
  const c=document.createElement('canvas');c.width=w;c.height=h
  const ctx=c.getContext('2d'),pixels=ctx.createImageData(w,h)
  const nodata=image.getGDALNoData()
  const ranges=bands.map(band=>{
    const sample=[]
    for(let i=0;i<band.length;i+=Math.max(1,Math.floor(band.length/50000)))if(Number.isFinite(band[i])&&band[i]!==nodata)sample.push(band[i])
    sample.sort((a,b)=>a-b)
    return [sample[Math.floor(sample.length*.02)]??0,sample[Math.floor(sample.length*.98)]??255]
  })
  for(let i=0;i<w*h;i++){
    for(let j=0;j<3;j++){
      const k=bands.length===1?0:j,[lo,hi]=ranges[k]
      pixels.data[i*4+j]=Math.round((bands[k][i]-lo)*255/(hi-lo||1))
    }
    pixels.data[i*4+3]=bands[0][i]===nodata?0:255
  }
  ctx.putImageData(pixels,0,0)
  return c.toDataURL()
}
export async function readGeometry(path,call,boundsOnly=false){
  const ext=path.split('.').at(-1).toLowerCase()
  let geo
  if(/^(tif|tiff)$/.test(ext)){
    const info=await raster(path,call)
    if(!info.geometry)throw Error(info.error||'影像缺少位置')
    geo=info.geometry
  }else if(/^(jpe?g|png)$/.test(ext)){
    const {gps}=await import('exifr')
    const data=await gps(await call('chunk',{path,start:0,length:2048*1024})).catch(()=>null)
    if(!data)throw Error('照片没有可读的 GPS 坐标')
    geo=point([data.longitude,data.latitude])
  }else{
    const bytes=await call('binary',{path,limit:50*1024*1024})
    const decode=b=>{try{return new TextDecoder('utf-8',{fatal:true}).decode(b)}catch{return new TextDecoder('gb18030').decode(b)}}
    if(ext==='shp'){
      const shp=(await import('shpjs')).default
      const args={shp:bytes}
      for(const suffix of ['dbf','prj','cpg']){
        const other=await call('binary',{path:path.slice(0,-3)+suffix}).catch(()=>null)
        if(other)args[suffix]=other
      }
      geo=await shp(args)
    }else if(['kml','kmz'].includes(ext)){
      const {kml}=await import('@tmcw/togeojson')
      let xml
      if(ext==='kmz'){
        const {unzipSync}=await import('fflate')
        let found=false
        const entries=unzipSync(bytes,{filter:f=>{
          if(found||!f.name.toLowerCase().endsWith('.kml')||f.originalSize>30000000)return false
          found=true;return true
        }})
        const first=Object.values(entries)[0]
        if(!first)throw Error('KMZ 内没有可读取的 KML')
        xml=decode(first)
      }else xml=decode(bytes)
      const doc=new DOMParser().parseFromString(xml,'application/xml')
      if(doc.querySelector('parsererror'))throw Error('KML 格式不正确')
      geo=kml(doc)
    }else geo=JSON.parse(decode(bytes))
  }
  const box=geometryBox(geo)
  if(!box)throw Error('未找到空间范围，请核实坐标系与文件格式')
  if(boundsOnly&&box[0]!==box[2]&&box[1]!==box[3])return point(box)
  if(boundsOnly&&box[0]===box[2]&&box[1]===box[3])return point(box.slice(0,2))
  if(geo.type==='FeatureCollection'&&geo.features.length===1&&!geo.features[0].properties)return geo.features[0].geometry
  return geo
}
