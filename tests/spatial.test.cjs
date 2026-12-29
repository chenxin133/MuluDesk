const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path')
const {snippet,fingerprints}=require('../core/files.cjs')
const esbuild=require('esbuild')
let geo
test.before(async()=>{
  const mod=await esbuild.build({entryPoints:[path.resolve(__dirname,'../ui/spatial.js')],write:false,bundle:true,platform:'node',format:'cjs',target:'node22',packages:'external'})
  const instance=new module.constructor('test-spatial',module)
  instance.paths=module.paths
  instance._compile(mod.outputFiles[0].text,'spatial-compiled.cjs')
  geo=instance.exports
})
test('地理检索对点位使用 500 米，按面查找不只比较外包框',()=>{
  const center=geo.point('120.0，30')
  assert.equal(geo.intersects(center,geo.point([120.004,30])),true)
  assert.equal(geo.intersects(center,geo.point([120.006,30])),false)
  const triangle={type:'Polygon',coordinates:[[[120,30],[121,30],[120,31],[120,30]]]}
  assert.equal(geo.intersects(triangle,geo.point([120.2,30.5])),true)
  assert.equal(geo.intersects(triangle,geo.point([120.9,30.8])),false)
  assert.equal(geo.intersects(triangle,geo.point([120.7,30.2,121.5,30.9])),true)
  assert.equal(geo.intersects(center,geo.point([120.001,30.001,120.003,30.005])),true)
  assert.throws(()=>geo.point('398234.24 3500456.1'),/超界/)
  assert.throws(()=>geo.point([125,30,120,35]),/西/)
})
test('GeoTIFF 只按需读取元数据与像元，正确取回范围',async t=>{
  const {writeArrayBuffer}=await import('geotiff')
  const bytes=Buffer.from(writeArrayBuffer(new Uint8Array(32*12).map((_,i)=>i%100),{width:32,height:12,GeographicTypeGeoKey:4326,GTModelTypeGeoKey:2,GTRasterTypeGeoKey:1,ModelTiepoint:[0,0,0,120,30,0],ModelPixelScale:[.01,.01,0]}))
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'mulu-geo-'))
  t.after(async()=>{if(path.dirname(tmp)===os.tmpdir()&&path.basename(tmp).startsWith('mulu-geo-'))await fs.rm(tmp,{recursive:true,force:true})})
  await fs.writeFile(path.join(tmp,'位置.tif'),bytes)
  const call=async(action,a)=>action==='chunk'?snippet(tmp,a.path,a.start,a.length):fingerprints(tmp,a.paths)
  const r=await geo.raster('位置.tif',call)
  assert.equal(r.width,32);assert.equal(r.height,12);assert.equal(r.samples,1);assert.equal(r.code,4326)
  assert.deepEqual(geo.geometryBox(r.geometry).map(n=>n.toFixed(2)),['120.00','29.88','120.32','30.00'])
  assert.equal((await r.image.readRasters({samples:[0]}))[0][21],21)
})
test('画布节点的折叠、定稿、搜索、主题编号和相邻列绕线',async()=>{
  const {arrange}=await import('../ui/graph.mjs')
  const p={id:'a',name:'试用',roots:['数据']}
  const files=[{name:'文件夹',dir:true,path:'数据/文件夹'},{name:'稿1',path:'数据/文件夹/稿1'},{name:'稿2',path:'数据/文件夹/稿2'}]
  const rows=[{kind:'node',id:'t',name:'专题',type:'topic',project:p.id},{kind:'node',id:'c',name:'便笺',type:'card',project:p.id,anchor:'t'},
    {kind:'group',id:'v',name:'版本',project:p.id,versions:[{path:files[1].path},{path:files[2].path}],final:files[2].path},
    {kind:'link',id:'e',from:'c',to:'f:'+files[2].path,project:p.id}]
  const opts={project:p,files,rows,folded:new Set(),query:'',focus:'',numbering:true,showAll:false}
  const normal=arrange(opts)
  assert.equal(normal.nodes.length,5)
  assert.equal(normal.edges.find(e=>e.id==='e').type,'outside')
  assert.equal(normal.nodes.find(v=>v.id==='t').data.display,'1  专题')
  assert.equal(arrange({...opts,showAll:true}).nodes.length,6)
  assert.equal(arrange({...opts,folded:new Set(['t'])}).nodes.length,4)
  assert.equal(arrange({...opts,query:'稿1'}).nodes.length,3)
  assert.equal(arrange({...opts,hidden:new Set(['t'])}).nodes.length,3)
  const bal=arrange({...opts,balanced:true})
  assert.ok(bal.nodes.some(n=>n.position.x<0)&&bal.nodes.some(n=>n.position.x>0))
})
