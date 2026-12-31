import {build} from 'esbuild'
import fs from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createCanvas} from '@napi-rs/canvas'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
process.chdir(root)
const out=path.join(root,'build')
await fs.mkdir(out,{recursive:true})
for(const f of await fs.readdir(out,{withFileTypes:true}))if(f.isFile()&&/^([a-zA-Z0-9._-]+-[A-Z0-9]{8}|app)\.(js|css)$/.test(f.name))await fs.unlink(path.join(out,f.name))
const common={bundle:true,logLevel:'warning',legalComments:'eof'}
const render=await build({...common,entryPoints:['ui/app.jsx','ui/workbook-worker.mjs'],outdir:out,splitting:true,format:'esm',platform:'browser',target:'chrome135',minify:true,
  jsx:'automatic',loader:{'.png':'dataurl','.svg':'dataurl','.gif':'dataurl'},define:{'process.env.NODE_ENV':'"production"','global':'globalThis'},metafile:true})
const main=await build({...common,entryPoints:['core/main.cjs','core/preload.cjs','core/mcp.cjs'],platform:'node',format:'cjs',target:'node22',external:['electron'],outdir:out,outExtension:{'.js':'.cjs'},metafile:true})
await fs.copyFile('ui/index.html',path.join(out,'index.html'))
await fs.copyFile('core/office.ps1',path.join(out,'office.ps1'))
const cloudCreds=path.join(root,'cloud-credentials.json'),outCreds=path.join(out,'cloud-credentials.json')
try{await fs.copyFile(cloudCreds,outCreds)}catch(e){if(e.code==='ENOENT')await fs.unlink(outCreds).catch(()=>{});else throw e}
const pdf=path.join(root,'node_modules','pdfjs-dist')
for(const dir of ['standard_fonts','cmaps']){
  await fs.mkdir(path.join(out,dir),{recursive:true})
  for(const n of await fs.readdir(path.join(pdf,dir)))await fs.copyFile(path.join(pdf,dir,n),path.join(out,dir,n))
}
await fs.mkdir(path.join(out,'wasm'),{recursive:true})
for(const n of await fs.readdir(path.join(pdf,'wasm')))if(/^(LICENSE|.*_nowasm_fallback\.js$)/.test(n))
  await fs.copyFile(path.join(pdf,'wasm',n),path.join(out,'wasm',n))
await fs.copyFile(path.join(pdf,'build','pdf.worker.min.mjs'),path.join(out,'pdf.worker.min.mjs'))
const icons=[]
for(const size of [16,24,32,48,64,128,256]){
  const canvas=createCanvas(size,size),ctx=canvas.getContext('2d')
  ctx.scale(size/256,size/256)
  ctx.beginPath();ctx.roundRect(6,6,244,244,56)
  const g=ctx.createLinearGradient(0,0,240,240);g.addColorStop(0,'#5d6ce0');g.addColorStop(1,'#424fc7')
  ctx.fillStyle=g;ctx.fill()
  ctx.lineJoin='round';ctx.lineCap='round';ctx.strokeStyle='#ffffff';ctx.lineWidth=16
  ctx.beginPath();ctx.moveTo(61,80);ctx.lineTo(61,172);ctx.quadraticCurveTo(61,184,74,184);ctx.lineTo(154,184);ctx.stroke()
  ctx.beginPath();ctx.moveTo(61,129);ctx.lineTo(167,129);ctx.stroke()
  ctx.fillStyle='#dce0ff';ctx.beginPath();ctx.roundRect(43,53,85,42,12);ctx.fill()
  ctx.fillStyle='#ffffff';ctx.beginPath();ctx.roundRect(117,110,88,38,10);ctx.fill()
  ctx.fillStyle='#ffd580';ctx.beginPath();ctx.roundRect(117,165,71,38,10);ctx.fill()
  icons.push([size,canvas.toBuffer('image/png')])
}
await fs.writeFile(path.join(out,'logo.png'),icons.at(-1)[1])
const header=Buffer.alloc(6+icons.length*16)
header.writeUInt16LE(1,2);header.writeUInt16LE(icons.length,4)
let offset=header.length
icons.forEach(([sz,b],i)=>{
  const start=6+16*i
  header[start]=header[start+1]=sz%256
  header.writeUInt16LE(1,start+4);header.writeUInt16LE(32,start+6)
  header.writeUInt32LE(b.length,start+8);header.writeUInt32LE(offset,start+12);offset+=b.length
})
await fs.writeFile(path.join(out,'app.ico'),Buffer.concat([header,...icons.map(i=>i[1])]))
await fs.writeFile(path.join(root,'tools','modules.json'),JSON.stringify(Object.keys({...main.metafile.inputs,...render.metafile.inputs})))
console.log('已生成木录桌面程序资源',Object.keys(render.metafile.outputs).length,'个前端文件')
