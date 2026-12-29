'use strict'
const {openApp}=require('./launch.cjs')
const fs=require('node:fs/promises'),path=require('node:path')
const assert=require('node:assert/strict')
const {applyPatch}=require('diff')
const {fixture}=require('./workbook-fixture.cjs')
const {zipSync,strToU8}=require('fflate')
const {setTimeout:delay}=require('node:timers/promises')
const folder='03 模拟项目_Gamma'
const original='第一段不变\n项目核查样本为 108 个\n删除旧的说明\n</td><script>alert(1)</script>\n'
const revised='第一段不变\n项目核查样本为 128 个\n新加入一行\n</td><script>alert(1)</script>\n'
function word(n){
  const w='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const types='http://schemas.openxmlformats.org/package/2006/content-types'
  const doc='<w:document xmlns:w="'+w+'"><w:body><w:p><w:r><w:rPr><w:b/><w:color w:val="164E91"/></w:rPr><w:t>样区核查记录</w:t></w:r></w:p>'+
    '<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/></w:tblPr><w:tblGrid><w:gridCol w:w="2400"/></w:tblGrid><w:tr><w:tc><w:p><w:r><w:t>数量 '+n+'</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'+
    '<w:p><w:r><w:br w:type="page"/></w:r></w:p><w:p><w:r><w:t>第二页</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1080" w:bottom="1080" w:right="1080" w:left="1080"/></w:sectPr></w:body></w:document>'
  return zipSync({'[Content_Types].xml':strToU8('<Types xmlns="'+types+'"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels':strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml':strToU8(doc)})
}
async function pdf(app,amount){
  return Buffer.from(await app.evaluate(async({BrowserWindow},amount)=>{
    const win=new BrowserWindow({show:false,webPreferences:{nodeIntegration:false,sandbox:true}})
    try{
      const html='<meta charset="utf-8"><h1 style="color:#113952">核查报告</h1><p>已完成 '+amount+' 个样点。</p><div style="background:#227254;height:45px;width:'+amount+'px"></div><div style="break-before:page">附表</div>'
      await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html))
      return (await win.webContents.printToPDF({pageSize:'A4',printBackground:true})).toString('base64')
    }finally{win.close()}
  },amount),'base64')
}
const workbook=n=>fixture({detail:'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>'+n+'</v></c></row></sheetData></worksheet>'})
async function waitForFile(file){
  for(let n=0;n<80;n++){
    const buf=await fs.readFile(file).catch(()=>null)
    if(buf?.length)return buf
    await delay(80)
  }
  throw Error('没有生成导出文件 '+file)
}
;(async()=>{
  const {app,page,profile,shot,issues,resize}=await openApp({profile:'history-'+Date.now()})
  const dir=path.join(profile,'体验空间',folder)
  const file=name=>path.join(dir,name)
  const row=name=>page.locator('.file-table tr').filter({hasText:name}).first()
  const modal=()=>page.locator('.modal').last()
  const btn=(text,root=modal())=>root.getByRole('button',{name:text,exact:true})
  const start=async name=>{
    await row(name).getByTitle('文件历史',{exact:true}).click()
    await btn('保存首版').click()
    await modal().locator('.timeline-entry').first().waitFor()
  }
  async function update(name,body){
    await fs.writeFile(file(name)+'.next',body);await fs.rename(file(name)+'.next',file(name))
    await modal().locator('.timeline-entry').nth(1).waitFor()
    await modal().locator('.change-row .added').first().waitFor({timeout:18000})
  }
  const save=async(text,name)=>{
    const out=path.join(profile,name)
    await app.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath})},out)
    await btn(text).click()
    return waitForFile(out)
  }
  const close=()=>page.keyboard.press('Escape')
  try{
    await fs.mkdir(dir,{recursive:true})
    await fs.writeFile(file('01_核查.md'),original)
    await fs.writeFile(file('02_记录.docx'),word(10))
    await fs.writeFile(file('03_工作簿.xlsx'),workbook(34))
    await fs.writeFile(file('04_报告.pdf'),await pdf(app,108))
    const newPDF=await pdf(app,128)
    await page.locator('.project-card').filter({hasText:'云杉创客空间'}).click()
    await page.locator('.project-top .tabs button').filter({hasText:'文件'}).click()
    await start('01_核查.md');await update('01_核查.md',revised)
    assert.ok((await modal().locator('.change-row .added mark').allTextContents()).join('').includes('2'))
    await shot('file-history')
    await btn('下一处差异').click();await modal().locator('.change-row.active').first().waitFor()
    const html=(await save('导出高亮报告','差异.html')).toString()
    assert.ok(html.includes('<mark>2</mark>')&&html.includes('&lt;script&gt;')&&!html.includes('<script>'))
    const patch=await save('导出 .diff','版本.diff')
    assert.equal(applyPatch(original,patch.toString()),revised)
    const csv=await save('导出记录','记录.csv')
    assert.ok(csv.toString().includes('检测到文件修改')&&csv.toString().includes('V2'))
    await modal().locator('.timeline-entry').last().click()
    assert.equal((await save('导出原件','V1.md')).toString(),original)
    await btn('预览此版').click()
    await modal().locator('.markdown').filter({hasText:'108'}).waitFor()
    await close()
    await btn('恢复此版').click();await btn('确认恢复').click()
    await modal().locator('.timeline-entry').nth(2).waitFor()
    assert.equal(await fs.readFile(file('01_核查.md'),'utf8'),original)
    await modal().locator('[aria-label="版本说明"]').fill('保留验收版')
    await btn('保存版本').click()
    await modal().locator('.timeline-entry').nth(3).waitFor()
    assert.ok((await modal().locator('.timeline-entry').first().innerText()).includes('保留验收版'))
    await modal().getByLabel('基准版本',{exact:true}).selectOption({index:1})
    await modal().locator('.added mark').first().waitFor()
    await resize(1020,680)
    await page.evaluate(()=>document.documentElement.dataset.theme='dark')
    await shot('file-history-small')
    assert.ok(await modal().evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await btn('暂停自动记录').click();await btn('恢复自动记录').waitFor()
    await fs.writeFile(file('01_核查.md'),'未被监听的稿件')
    await delay(1100)
    assert.equal(await modal().locator('.timeline-entry').count(),5)
    await modal().getByTitle('重新核对磁盘文件').click()
    await btn('与工作文件比较').click()
    await modal().locator('.change-row .added').filter({hasText:'未被监听的稿件'}).first().waitFor()
    assert.equal(await modal().locator('.timeline-entry').count(),5)
    await btn('返回历史对比').click()
    await btn('恢复自动记录').click();await modal().locator('.timeline-entry').nth(5).waitFor()
    await close();await resize(1390,850)
    console.log('OK 自动保存、去重、原件、逐字差异、HTML、CSV、补丁、回退、说明与暂停')
    await start('02_记录.docx');await update('02_记录.docx',word(13))
    assert.ok((await modal().innerText()).includes('表 1 · 1 行 1 列'))
    await btn('预览此版').click()
    await modal().locator('.word-paper table td').filter({hasText:'数量 13'}).waitFor()
    assert.equal(await modal().locator('.word-paper section.docx').count(),2)
    await modal().getByPlaceholder('查找正文').fill('第二页')
    await modal().locator('mark.current').first().waitFor()
    await shot('word-history-preview');await close()
    if(process.argv.includes('--office')){
      await btn('版式对比').click();await btn('开始版式对比').click()
      await modal().locator('.page-pair canvas').waitFor({timeout:120000})
      await shot('word-page-changes')
    }
    await close()
    console.log('OK Word 文档、表格位置、历史排版、分页和查找')
    await start('03_工作簿.xlsx');await update('03_工作簿.xlsx',workbook(41))
    assert.ok((await modal().innerText()).includes('!A1'))
    await shot('workbook-history');await close()
    console.log('OK Excel 坐标及显示值对比')
    await start('04_报告.pdf');await update('04_报告.pdf',newPDF)
    await btn('版式对比').click()
    await modal().locator('.page-pair canvas').waitFor()
    assert.match(await modal().innerText(),/像素有差异/)
    await shot('pdf-history-visual')
    const visual=(await save('导出本页对照','页面.html')).toString()
    assert.ok(visual.includes('data:image/png;base64,')&&visual.includes('第 1 页'))
    await btn('下一页').click()
    await modal().getByText('本次渲染未检出明显变化').waitFor()
    await close()
    console.log('OK PDF 文字、逐页标记与离线对照报告')
    await fs.unlink(file('01_核查.md'))
    await page.locator('.sidebar .navitem').filter({hasText:'同步'}).click()
    await page.getByRole('tab',{name:'文件历史'}).click()
    const line=page.locator('.tracked-file').filter({hasText:'01_核查.md'})
    await line.getByText('原件缺失').waitFor()
    await line.click()
    await modal().locator('.timeline-entry').nth(1).click()
    await btn('恢复此版').click();await btn('确认恢复').click()
    await modal().locator('.timeline-entry').nth(7).waitFor()
    assert.equal(await fs.readFile(file('01_核查.md'),'utf8'),'未被监听的稿件')
    await close()
    assert.deepEqual(issues,[])
    console.log('OK 从历史找回已删除文件')
  }catch(e){
    await shot('history-fail')
    console.log((await page.locator('body').innerText()).slice(-880))
    throw e
  }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
