const {test,before}=require('node:test')
const assert=require('node:assert/strict')
const {fixture,pack}=require('./workbook-fixture.cjs')
let openWorkbook,extractWorkbookChanges,address,parseAddress,cellKey
before(async()=>{
  ;({openWorkbook,extractWorkbookChanges,address,parseAddress,cellKey}=await import('../ui/workbook-model.mjs'))
})
test('Excel 多页按关系排序，保留单元格、样式、合并、富文本和尺寸',()=>{
  const book=openWorkbook(fixture())
  assert.deepEqual(book.sheets.map(v=>[v.name,v.hidden]),[['进度摘要',false],['样点明细',false],['归档',true]])
  const summary=book.load(0)
  const get=(r,c)=>summary.cells.get(cellKey(r,c))
  assert.equal(get(1,1).text,'农田样点核查进度')
  assert.equal(get(5,1).text,'现场核验')
  assert.equal(get(5,1).runs[0].font.color,'#206B52')
  assert.equal(get(5,1).runs[0].font.b,true)
  assert.equal(summary.cols.get(1).width,147)
  assert.equal(summary.rows.get(1).height,48)
  assert.equal(summary.frozenRows,2)
  assert.equal(summary.frozenCols,1)
  assert.deepEqual(summary.merges,[{r1:1,c1:1,r2:1,c2:6}])
  const title=book.styles[get(1,1).style]
  assert.equal(title.fill,'#206B52')
  assert.equal(title.font.b,true)
  assert.equal(title.font.size,16)
  assert.equal(title.font.color,'#FFFFFF')
  assert.equal(title.align.horizontal,'center')
  assert.equal(book.styles[get(2,1).style].border.bottom,'1px solid #82AC98')
})
test('Excel 数字、日期系统、百分比、布尔、公式缓存和缺失缓存',()=>{
  const summary=openWorkbook(fixture()).load(0)
  const get=(r,c)=>summary.cells.get(cellKey(r,c))
  assert.equal(get(3,6).text,'2026-12-25')
  assert.equal(openWorkbook(fixture({date1904:true})).load(0).cells.get(cellKey(3,6)).text,'2030-12-26')
  assert.equal(get(3,5).text,'84.00%')
  assert.equal(get(3,5).formula,'=B3/D3')
  assert.equal(get(5,3).text,'TRUE')
  assert.equal(get(5,4).text,'(3,456.72)')
  assert.equal(get(5,4).color,'#FF0000')
  assert.equal(get(5,2).text,'=SUM(B3:B4)')
  assert.equal(get(5,2).uncached,true)
  assert.equal(summary.uncached,1)
})
test('Excel 极远单元格不扩展矩形，隐藏行列与地址边界正确',()=>{
  const sheet=openWorkbook(fixture()).load(1)
  assert.equal(sheet.nCols,16384)
  assert.equal(sheet.nRows,1048576)
  assert.equal(sheet.cells.size,4)
  assert.equal(sheet.cells.get(cellKey(sheet.nRows,sheet.nCols)).text,'5423')
  assert.equal(sheet.cols.get(4).hidden,true)
  assert.equal(sheet.rows.get(2).hidden,true)
  assert.equal(address(1048576,16384),'XFD1048576')
  assert.deepEqual(parseAddress('$xfd$1048576'),{r:1048576,c:16384})
  for(const bad of ['XFE1','A1048577','A0','A-1','A999999999','B1:C5'])assert.equal(parseAddress(bad),null)
})
test('Excel 历史内容包含格式、合并、公式、原值和坐标，显式反馈截断',()=>{
  const before=extractWorkbookChanges(fixture())
  const after=extractWorkbookChanges(fixture({formula:'SUM(B3:C3)',shade:'FEDCBA'}))
  assert.equal(before.truncated,false)
  assert.match(before.text,/进度摘要!A1:F1 合并/)
  assert.ok(before.text.includes('进度摘要!D3\t100\t公式 =B3+C3'))
  assert.ok(after.text.includes('进度摘要!D3\t100\t公式 =SUM(B3:C3)'))
  assert.ok(after.text.includes('填充 #FEDCBA'))
  assert.ok(after.text.includes('进度摘要!E3\t84.00%\t原值 0.84'))
  assert.ok(after.text.includes('样点明细!XFD1048576'))
  assert.equal(extractWorkbookChanges(fixture(),120).truncated,true)
})
test('极简文件保留正文，命名空间前缀、空单元格、内联文本均可读',()=>{
  const bytes=pack({'xl/worksheets/sheet1.xml':'<x:worksheet xmlns:x="urn:test"><x:sheetData><x:row><x:c t="s"><x:v>0</x:v></x:c><x:c/><x:c t="inlineStr"><x:is><x:t>甲 &amp; 乙</x:t></x:is></x:c></x:row></x:sheetData></x:worksheet>',
    'xl/sharedStrings.xml':'<sst><si><t>测试样点</t></si></sst>'})
  assert.deepEqual([...openWorkbook(bytes).load(0).cells.values()].map(c=>c.text),['测试样点','','甲 & 乙'])
})
test('工作簿不读取外部关系，不执行公式、宏或文档类型声明',()=>{
  const bytes=pack({'xl/workbook.xml':'<workbook xmlns:r="urn:test"><sheets><sheet r:id="idx" name="外部工作表"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="idx" TargetMode="External" Target="https://invalid.example/mock.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml':'<worksheet/>'})
  assert.throws(()=>openWorkbook(bytes),/未找到本地/)
  const macro=pack({'xl/worksheets/sheet1.xml':'<worksheet><sheetData><row><c><f>WEBSERVICE("https://invalid.example/mock.xml")</f></c></row></sheetData></worksheet>',
    'xl/vbaProject.bin':'not a macro','xl/externalLinks/externalLink1.xml':'<broken'})
  const v=openWorkbook(macro).load(0).cells.get(1)
  assert.equal(v.uncached,true)
  assert.equal(v.text,'=WEBSERVICE("https://invalid.example/mock.xml")')
  assert.throws(()=>openWorkbook(fixture({detail:'<!DOCTYPE a><worksheet/>'})).load(1),/不支持的 XML/)
  assert.throws(()=>openWorkbook(new Uint8Array([0,1,2])),/无法打开/)
})
test('损坏的样式表不阻塞值预览，并标识对比范围不完整',()=>{
  const bytes=pack({'xl/worksheets/sheet1.xml':'<worksheet><sheetData><row><c s="1"><v>12.5</v></c></row></sheetData></worksheet>',
    'xl/styles.xml':'<styleSheet><broken>'})
  const sheet=openWorkbook(bytes).load(0)
  assert.equal(sheet.simplified,true)
  assert.equal(sheet.cells.get(1).text,'12.5')
  assert.equal(extractWorkbookChanges(bytes).truncated,true)
})
test('公式缓存为空白、零和空字符串时正确区分，不把空白转换为数值零',()=>{
  const xml='<worksheet><sheetData><row><c><f>1+1</f><v> </v></c><c><f>1-1</f><v>0</v></c>'+
    '<c t="str"><f>IF(1,"","x")</f><v/></c></row></sheetData></worksheet>'
  const s=openWorkbook(pack({'xl/worksheets/sheet1.xml':xml})).load(0)
  assert.equal(s.uncached,1)
  assert.deepEqual([...s.cells.values()].map(c=>c.text),['=1+1','0',''])
  assert.equal(s.cells.get(1).uncached,true)
  assert.equal(s.cells.get(2).uncached,undefined)
})
test('中文时间、货币单位、自定义色板与特殊样式提示',()=>{
  const bytes=pack({
    'xl/styles.xml':'<styleSheet><numFmts><numFmt numFmtId="165" formatCode="yyyy年mm月dd日"/><numFmt numFmtId="166" formatCode="¥#,##0.00元"/></numFmts>'+
      '<fonts><font><color indexed="1"/></font></fonts><fills><fill><gradientFill type="linear"/></fill></fills>'+
      '<cellXfs><xf numFmtId="165"/><xf numFmtId="166"/></cellXfs><colors><indexedColors><rgbColor rgb="FF111111"/><rgbColor rgb="FF37716A"/></indexedColors></colors></styleSheet>',
    'xl/worksheets/sheet1.xml':'<worksheet><sheetData><row><c><v>46381</v></c><c s="1"><v>17000.2</v></c></row></sheetData><conditionalFormatting/><drawing/><oleObjects><oleObject/></oleObjects></worksheet>'
  })
  const book=openWorkbook(bytes),s=book.load(0)
  assert.equal(book.styles[0].font.color,'#37716A')
  assert.equal(s.cells.get(1).text,'2026年12月25日')
  assert.equal(s.cells.get(2).text,'¥17,000.20元')
  assert.deepEqual(s.extras,['渐变或图案填充','条件格式','图片或图表','嵌入对象'])
  assert.ok(extractWorkbookChanges(bytes).text.includes('未解析 渐变或图案填充、条件格式、图片或图表、嵌入对象'))
})
test('大表跨 Worker 传输保留极远单元格、非顺序地址、富文本、公式和显示值',async()=>{
  const {packSheet,unpackSheet}=await import('../ui/workbook-model.mjs')
  const original=openWorkbook(fixture()).load(0)
  for(let i=10;i<=10011;i++)original.cells.set(cellKey(i,1),{r:i,c:1,text:String(i),raw:String(i),style:0,type:'n'})
  original.cells.set(cellKey(1048576,16384),{r:1048576,c:16384,text:'末尾',raw:'末尾',style:0,type:'s'})
  for(const ordered of [true,false]){
    if(!ordered)original.cells=new Map([...original.cells].reverse())
    const packet=packSheet(original)
    assert.equal(packet.sheet.columns.ordered,ordered)
    const restored=unpackSheet(structuredClone(packet.sheet,{transfer:packet.transfer}))
    assert.equal(restored.cells.size,original.cells.size)
    for(const k of [1,cellKey(5,1),cellKey(3,5),cellKey(5,2),cellKey(5,4),cellKey(10011,1),cellKey(1048576,16384)]){
      assert.deepEqual(restored.cells.get(k),original.cells.get(k))
    }
    assert.equal(restored.cells.get(2),undefined)
    assert.deepEqual([...restored.cells.values()].map(c=>c.text),[...original.cells.values()].map(c=>c.text))
  }
})
