'use strict'
const {openApp}=require('./launch.cjs')
const fs=require('node:fs/promises'),path=require('node:path')
const assert=require('node:assert/strict')
const stress=process.argv.includes('--stress')

async function sample(app){
  // Generate a real multi-page PDF, including a phrase split across styles.
  return Buffer.from(await app.evaluate(async({BrowserWindow})=>{
    const sample=new BrowserWindow({show:false,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true}})
    const html='<!DOCTYPE html><meta charset="utf-8"><style>body{margin:0;font:19px Microsoft YaHei}h1{color:#1459b8}section{break-after:page;padding:40px}</style>'+
      Array.from({length:11},(_,i)=>'<section><h1>检测报告 · 第 '+(i+1)+' 页</h1><p>Station '+(i+1)+'</p>'+
        (i%3===0?'<p>地面<b style="color:#245599">样点</b>调查</p>':'')+'</section>').join('')
      +'<section><div style="height:200px;background:#176a80"></div></section>'
    try{
      await sample.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html))
      return (await sample.webContents.printToPDF({pageSize:'A4',printBackground:true})).toString('base64')
    }finally{sample.destroy()}
  }),'base64')
}

// The optional stress run exercises a scroll track much longer than Chromium
// can represent in CSS pixels. Generate the PDF locally, with no binary fixture.
function longDocument(){
  const count=28001,span=125,groups=Math.ceil(count/span),first=8+groups
  const objects=[null]
  const put=(id,body)=>{objects[id]=id+' 0 obj\n'+body+'\nendobj\n'}
  const ref=i=>(first+i*2)+' 0 R'
  const book=(id,name,n,links)=>put(id,'<< /Title ('+name+') /Parent 4 0 R /Dest ['+ref(n-1)+' /Fit] '+links+' >>')
  put(1,'<< /Type /Catalog /Pages 2 0 R /Outlines 4 0 R >>')
  put(2,'<< /Type /Pages /Count '+count+' /Kids ['+Array.from({length:groups},(_,k)=>(8+k)+' 0 R').join(' ')+'] >>')
  put(3,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  put(4,'<< /Type /Outlines /First 5 0 R /Last 7 0 R /Count 3 >>')
  book(5,'First',1,'/Next 6 0 R')
  book(6,'Middle',12345,'/Prev 5 0 R /Next 7 0 R')
  book(7,'Last',count,'/Prev 6 0 R')
  for(let k=0;k<groups;k++){
    const begin=k*span,n=Math.min(count-begin,span)
    const kids=Array.from({length:n},(_,i)=>ref(begin+i)).join(' ')
    put(8+k,'<< /Type /Pages /Parent 2 0 R /Count '+n+' /Kids ['+kids+'] >>')
  }
  for(let i=0;i<count;i++){
    const id=first+i*2,group=8+Math.floor(i/span)
    const [w,h]=i%7===1?[842,595]:i%7===3?[690,1110]:[595,842]
    const stream='BT /F1 18 Tf 42 '+(h-62)+' Td (Long report page '+(i+1)+') Tj ET\n'
    put(id,'<< /Type /Page /Parent '+group+' 0 R /Resources << /Font << /F1 3 0 R >> >> /MediaBox [0 0 '+w+' '+h+'] /Contents '+(id+1)+' 0 R >>')
    put(id+1,'<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream')
  }
  const header='%PDF-1.7\n%\xe2\xe3\xcf\xd3\n'
  let offset=header.length,xref='xref\n0 '+objects.length+'\n0000000000 65535 f \n'
  for(const object of objects.slice(1)){
    xref+=String(offset).padStart(10,'0')+' 00000 n \n'
    offset+=object.length
  }
  return Buffer.from(header+objects.join('')+xref+'trailer\n<< /Size '+objects.length+' /Root 1 0 R >>\nstartxref\n'+offset+'\n%%EOF\n','latin1')
}

async function checkLong(page,shot,open){
  await open('超限.pdf')
  await page.getByText('文件超过本次读取上限 128 MB',{exact:false}).waitFor()
  await page.keyboard.press('Escape')
  await open('超长文档.pdf')
  const pdf=page.locator('.pdf-reader'),input=pdf.locator('.pdf-page-input')
  const zoom=pdf.getByLabel('PDF 缩放')
  async function at(n,angle=0){
    await page.waitForFunction(({n,angle})=>{
      const reader=document.querySelector('.pdf-reader')
      const sheet=reader?.querySelector('.pdf-sheet[data-page="'+n+'"]')
      const layer=sheet?.querySelector('.textLayer[data-main-rotation="'+angle+'"]')
      if(!layer?.textContent.includes('Long report page '+n))return false
      const port=reader.querySelector('.pdf-scroll').getBoundingClientRect()
      const rect=sheet.getBoundingClientRect()
      const mode=reader.querySelector('select').value
      return reader.querySelector('.pdf-page-input').value===String(n)
        &&Math.abs(rect.top-port.top-14)<12
        &&(mode!=='page'||rect.bottom<=port.bottom)
        &&(mode!=='400'||rect.width>port.width)
    },{n,angle},{timeout:20000})
    assert.ok(await pdf.locator('canvas').count()<=6)
  }
  await at(1)
  await pdf.getByTitle('文档目录',{exact:true}).click()
  await pdf.getByTitle('Middle',{exact:true}).click()
  await at(12345)
  await pdf.getByTitle('Last',{exact:true}).click()
  await at(28001)
  await pdf.getByTitle('文档目录',{exact:true}).click()
  await zoom.selectOption('400')
  await at(28001)
  for(const n of [1200,19278,28000,28001,12345]){
    await input.fill(String(n));await input.press('Enter');await at(n)
  }
  await zoom.selectOption('page')
  await at(12345)
  for(const angle of [90,180,270,0]){
    await pdf.getByTitle('顺时针旋转 90°',{exact:true}).click()
    await at(12345,angle)
  }
  await zoom.selectOption('width')
  await pdf.getByLabel('搜索 PDF 全文').fill('Long report page 28001')
  await pdf.locator('.pdf-sheet[data-page="28001"] .pdf-match-active').first().waitFor({timeout:180000})
  assert.equal(await input.inputValue(),'28001')
  await shot('pdf-stress-28001')
  console.log('OK PDF · 28001 页混排、目录、400% 跨段跳页、整页旋转、检索末页、128 MiB 超限提示')
}

;(async()=>{
  const {page,profile,app,issues,shot,resize}=await openApp({profile:'pdf-viewer-'+Date.now()})
  const folder=path.join(profile,'体验空间','03 模拟项目_Gamma')
  let oversize
  try{
    const name='01_多页图文.pdf'
    const file=path.join(folder,name)
    const data=await sample(app)
    await fs.writeFile(file,data,{flag:'wx'})
    if(stress){
      await fs.writeFile(path.join(folder,'超长文档.pdf'),longDocument(),{flag:'wx'})
      const handle=await fs.open(path.join(folder,'超限.pdf'),'wx')
      oversize=path.join(folder,'超限.pdf')
      try{await handle.truncate(128*1024*1024+1)}finally{await handle.close()}
    }
    await page.locator('.project-card').filter({hasText:'云杉创客空间'}).click()
    await page.locator('.project-top .tabs button').filter({hasText:'文件'}).click()
    const open=filename=>page.locator('.file-table tr').filter({hasText:filename}).first().getByTitle('预览',{exact:true}).click()
    await open(name)
    const pdf=page.locator('.pdf-reader')
    const sheet=n=>pdf.locator('.pdf-sheet[data-page="'+n+'"]')
    const active=n=>sheet(n).locator('mark.pdf-match-active').first()
    const input=pdf.getByLabel('页码',{exact:true})
    const search=pdf.getByLabel('搜索 PDF 全文')
    await pdf.getByText('复制本页文字',{exact:true}).waitFor()
    await sheet(1).locator('.textLayer span').first().waitFor()
    assert.equal(await input.getAttribute('max'),'12')
    assert.ok(await pdf.locator('canvas').count()<6)
    const selection=await sheet(1).locator('.textLayer').evaluate(text=>{
      const range=document.createRange()
      range.selectNodeContents(text)
      const selection=getSelection()
      selection.removeAllRanges();selection.addRange(range)
      const result=selection.toString()
      selection.removeAllRanges()
      return result
    })
    assert.match(selection,/检测报告/)
    assert.match(selection.replace(/\s/g,''),/地面样点调查/)
    const width=await sheet(1).locator('canvas').evaluate(c=>c.width)
    await pdf.getByTitle('放大',{exact:true}).click()
    await page.waitForFunction(w=>document.querySelector('.pdf-sheet[data-page="1"] canvas')?.width>w,width)
    await pdf.getByLabel('PDF 缩放').selectOption('width')
    await page.keyboard.press('Control+f')
    assert.ok(await search.evaluate(e=>document.activeElement===e))
    await search.fill('地面样点调查')
    await pdf.getByText('1/4',{exact:true}).waitFor()
    await active(1).waitFor()
    assert.equal((await sheet(1).locator('mark.pdf-match-active').allTextContents()).join(''),'地面样点调查')
    await search.press('Enter')
    await active(4).waitFor()
    assert.equal(await input.inputValue(),'4')
    await shot('pdf-search')
    await pdf.getByTitle('顺时针旋转 90°').click()
    await sheet(4).locator('.textLayer[data-main-rotation="90"] mark.pdf-match-active').first().waitFor()
    assert.ok(await sheet(4).evaluate(e=>e.clientWidth>e.clientHeight))
    await pdf.getByLabel('PDF 缩放').selectOption('page')
    await resize(1020,680)
    await page.waitForFunction(()=>{
      const panel=document.querySelector('.pdf-scroll')?.getBoundingClientRect()
      const sheet=document.querySelector('.pdf-sheet[data-page="4"]')?.getBoundingClientRect()
      return sheet&&panel&&sheet.top>=panel.top&&sheet.bottom<=panel.bottom&&sheet.left>=panel.left&&sheet.right<=panel.right
    })
    await active(4).waitFor()
    assert.equal(await input.inputValue(),'4')
    await shot('pdf-rotated')
    await input.fill('12');await input.press('Enter')
    await sheet(12).locator('canvas').waitFor()
    await pdf.getByText('无文字层',{exact:true}).waitFor()
    assert.ok(await pdf.getByText('无文字层',{exact:true}).isDisabled())
    assert.equal(await sheet(1).count(),0)
    await pdf.getByTitle('上一页',{exact:true}).click()
    assert.equal(await input.inputValue(),'11')
    await search.fill('station 10')
    await active(10).waitFor()
    await search.fill('无匹配词组')
    await pdf.getByText('未找到',{exact:true}).waitFor()
    assert.equal(await pdf.locator('mark').count(),0)
    await search.press('Escape')
    assert.equal(await search.inputValue(),'')
    await page.keyboard.press('Escape')
    await pdf.waitFor({state:'detached'})
    assert.deepEqual(await fs.readFile(file),data)
    assert.deepEqual(issues,[])
    console.log('OK PDF · 中文选择、缩放、跨样式查找、跨页定位、旋转、适宽适页、小窗口、无文字层、卸载远页、原件不变')
    if(stress){
      await resize(1350,850)
      await checkLong(page,shot,open)
      assert.deepEqual(issues,[])
    }
  }catch(e){
    await shot('pdf-viewer-failure').catch(()=>{})
    throw e
  }finally{
    await app.close()
    if(oversize)await fs.unlink(oversize)
  }
})().catch(e=>{console.error(e);process.exitCode=1})
