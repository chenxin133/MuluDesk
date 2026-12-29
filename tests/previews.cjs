const fs=require('node:fs/promises'),path=require('node:path')
const {openApp}=require('./launch.cjs')
const {zipSync,strToU8}=require('fflate')
const {createCanvas}=require('@napi-rs/canvas')
const assert=require('node:assert/strict')
async function fixtures(dir,app){
  await fs.mkdir(dir,{recursive:true})
  const doc='<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>测试项目 {{项目名称}}</w:t></w:r></w:p></w:body></w:document>'
  const xlsx='<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1"><v>76</v></c></row></sheetData></worksheet>'
  const ppt='<p:sld><a:p><a:r><a:t>项目汇报</a:t></a:r></a:p></p:sld>'
  const pack=data=>zipSync(Object.fromEntries(Object.entries(data).map(([k,v])=>[k,strToU8(v)])))
  const kml='<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>样区位置</name><Point><coordinates>120.132,30.224,0</coordinates></Point></Placemark></Document></kml>'
  const pdf=await app.evaluate(async({BrowserWindow})=>Array.from(await BrowserWindow.getAllWindows()[0].webContents.printToPDF({pageSize:'A4',printBackground:true})))
  const {writeArrayBuffer}=await import('geotiff')
  const bytes=Buffer.from(writeArrayBuffer(new Uint8Array(256*200).map((_,i)=>Math.round((1+Math.sin(i/1783)+i%256/128)*62)),{width:256,height:200,GeographicTypeGeoKey:4326,GTModelTypeGeoKey:2,GTRasterTypeGeoKey:1,ModelTiepoint:[0,0,0,120.10,30.25,0],ModelPixelScale:[.0001,.0001,0]}))
  const shp=Buffer.alloc(128)
  shp.writeInt32BE(9994,0);shp.writeInt32BE(64,24);shp.writeInt32LE(1000,28);shp.writeInt32LE(1,32)
  for(const i of [36,52]){shp.writeDoubleLE(120.131,i);shp.writeDoubleLE(30.237,i+8)}
  shp.writeInt32BE(1,100);shp.writeInt32BE(10,104);shp.writeInt32LE(1,108);shp.writeDoubleLE(120.131,112);shp.writeDoubleLE(30.237,120)
  const c=createCanvas(220,136),ctx=c.getContext('2d')
  ctx.fillStyle='#187466';ctx.fillRect(0,0,220,136);ctx.fillStyle='#fff';ctx.font='22px Arial';ctx.fillText('MuluDesk',22,72)
  const ag=require('ag-psd')
  ag.initializeCanvas(createCanvas)
  const psd=ag.writePsdBuffer({width:c.width,height:c.height,canvas:c,children:[{name:'Test',canvas:c}]})
  const all={
    '01_测试模板.docx':pack({'[Content_Types].xml':'<Types/>','word/document.xml':doc}),
    '02_数据.xlsx':pack({'xl/worksheets/sheet1.xml':xlsx,'xl/sharedStrings.xml':'<sst><si><t>测试样点</t></si></sst>'}),
    '03_汇报.pptx':pack({'ppt/slides/slide1.xml':ppt}),
    '04_样图.png':c.toBuffer('image/png'),'05_导出.pdf':Buffer.from(pdf),
    '06_样区.kml':kml,'07_样区.kmz':pack({'doc.kml':kml}),'08_测点.shp':shp,
    '09_栅格.tif':bytes,'10_模型.obj':'o poly\nv 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 2 3\nf 1 3 4\nf 1 2 4\nf 2 3 4\n',
    '11_模型.stl':'solid test\nfacet normal 0 0 1\nouter loop\nvertex 1 0 0\nvertex 0 1 0\nvertex 0 0 0\nendloop\nendfacet\nendsolid test\n',
    '12_设计图.dxf':'0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0.0\n20\n0.0\n11\n5.0\n21\n3.0\n0\nENDSEC\n0\nEOF\n',
    '13_设计稿.psd':psd,'14_站点.geojson':JSON.stringify({type:'Point',coordinates:[120.112,30.154]}),
    '15_表格.csv':'第一列,第二列\n1,2\n','16_资料.md':'# 记录样本\n\n- 测试条目'
  }
  for(const [file,data] of Object.entries(all))await fs.writeFile(path.join(dir,file),data)
  const {extractText}=await import('unpdf')
  const result=await extractText(Uint8Array.from(pdf),{mergePages:true})
  console.log('PDF 文字',result.totalPages,result.text.slice(0,80))
  return Object.keys(all)
}
;(async()=>{
  const {app,page,profile,shot,issues,report}=await openApp({profile:'previews'})
  const failures=[],passed=[]
  try{
    const dir=path.join(profile,'体验空间','03 模拟项目_Gamma')
    const names=await fixtures(dir,app)
    await page.locator('.project-card').filter({hasText:'云杉创客空间'}).click()
    await page.locator('.project-top .tabs button').filter({hasText:'文件'}).click()
    const expected=['测试项目','测试样点','项目汇报','.preview-image img','.pdf-scroll canvas','.map-panel','.map-panel','.map-panel','.raster-image','.model-view canvas','.model-view canvas','.dxf polyline','.preview-image img','.map-panel','第一列','.markdown']
    for(const [i,n] of names.entries()){
      const item=page.locator('.file-table tr').filter({hasText:n}).first()
      await item.getByTitle('预览',{exact:true}).click()
      const modal=page.locator('.modal')
      try{
        const check=expected[i].startsWith('.')?modal.locator(expected[i]).first():modal.getByText(expected[i],{exact:false}).first()
        await check.waitFor({timeout:6500})
        if(i===4){
          await modal.getByText('复制本页文字').waitFor({timeout:7000})
          await shot('pdf')
          const metrics=await check.evaluate(canvas=>[canvas.width,canvas.height,canvas.getContext('2d').getImageData(10,10,1,1).data[3]])
          assert.ok(metrics[0]>100&&metrics[2]===255)
        }
        if(i===8){await shot('raster');assert.ok((await modal.innerText()).includes('EPSG 4326'))}
        if([5,6,7,13].includes(i))await modal.locator('.leaflet-overlay-pane canvas').first().waitFor()
        if(i===9)await shot('obj')
        console.log('OK',n);passed.push(n)
      }catch(e){
        const reason=(await modal.innerText()).slice(-350)
        console.log('FAILED',n,reason,e.message.slice(0,190))
        await shot('preview-fail-'+i)
        failures.push([n,reason])
      }
      await page.keyboard.press('Escape')
    }
    await fs.writeFile(path.join(report,'previews.json'),JSON.stringify({passed,failures,issues},null,2))
    assert.deepEqual(failures,[])
    assert.deepEqual(issues,[])
  }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
