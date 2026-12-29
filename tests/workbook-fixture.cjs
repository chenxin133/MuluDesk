'use strict'
const {zipSync,strToU8}=require('fflate')
const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const types='application/vnd.openxmlformats-officedocument.spreadsheetml.'
const relations=items=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+items.map(([id,t,p])=>'<Relationship Id="'+id+'" Type="'+rel+'/'+t+'" Target="'+p+'"/>').join('')+'</Relationships>'
const pack=entries=>zipSync(Object.fromEntries(Object.entries(entries).map(([name,text])=>[name,strToU8(text)])))
function fixture({formula='B3+C3',shade='206B52',date1904=false,detail}={}){
  const xml={
    '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
      '<Default Extension="xml" ContentType="application/xml"/>'+
      [['workbook','sheet.main'],['styles','styles'],['sharedStrings','sharedStrings'],...[1,2,3].map(i=>['worksheets/sheet'+i,'worksheet'])].map(([file,t])=>'<Override PartName="/xl/'+file+'.xml" ContentType="'+types+t+'+xml"/>').join('')+'</Types>',
    '_rels/.rels':relations([['rId1','officeDocument','xl/workbook.xml']]),
    'xl/workbook.xml':'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><workbookPr date1904="'+Number(date1904)+'"/>'+
      '<bookViews><workbookView activeTab="0"/></bookViews><sheets>'+
      '<sheet name="进度摘要" sheetId="2" r:id="rId2"/><sheet name="样点明细" sheetId="1" r:id="rId1"/>'+
      '<sheet name="归档" sheetId="3" state="hidden" r:id="rId3"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':relations([['rId1','worksheet','worksheets/sheet1.xml'],['rId2','worksheet','/xl/worksheets/sheet2.xml'],['rId3','worksheet','worksheets/sheet3.xml'],
      ['rId4','styles','styles.xml'],['rId5','sharedStrings','sharedStrings.xml']]),
    'xl/sharedStrings.xml':'<sst xmlns="'+ns+'" count="2" uniqueCount="2"><si><t>农田样点核查进度</t></si>'+
      '<si><r><rPr><b/><color rgb="FF206B52"/></rPr><t>现场</t></r><r><t>核验</t></r><rPh sb="0" eb="2"><t>不显示的注音</t></rPh></si></sst>',
    'xl/styles.xml':'<styleSheet xmlns="'+ns+'">'+
      '<numFmts count="2"><numFmt numFmtId="165" formatCode="yyyy-mm-dd"/><numFmt numFmtId="166" formatCode="#,##0.00;[Red](#,##0.00)"/></numFmts>'+
      '<fonts count="3"><font><name val="Calibri"/><sz val="11"/></font><font><name val="微软雅黑"/><b/><sz val="16"/><color rgb="FFFFFFFF"/></font>'+
      '<font><b/><color rgb="FF214B42"/><sz val="11"/></font></fonts>'+
      '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'+
      '<fill><patternFill patternType="solid"><fgColor rgb="FF'+shade+'"/></patternFill></fill>'+
      '<fill><patternFill patternType="solid"><fgColor rgb="FFE1EFE9"/></patternFill></fill></fills>'+
      '<borders count="2"><border/><border><bottom style="thin"><color rgb="FF82AC98"/></bottom></border></borders>'+
      '<cellStyleXfs count="1"><xf fontId="0" fillId="0" borderId="0" numFmtId="0"/></cellStyleXfs>'+
      '<cellXfs count="6">'+[[0,0,0,0],[1,2,0,0],[2,3,1,0],[0,0,0,165],[0,0,0,10],[0,0,0,166]].map(([font,fill,border,fmt])=>
        '<xf xfId="0" fontId="'+font+'" fillId="'+fill+'" borderId="'+border+'" numFmtId="'+fmt+'" applyAlignment="1"><alignment vertical="center"'+(fill?' horizontal="center"':'')+'/></xf>').join('')+
      '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
    'xl/worksheets/sheet2.xml':'<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="2" topLeftCell="B3" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18" defaultColWidth="13"/>'+
      '<cols><col min="1" max="1" width="21" customWidth="1"/><col min="2" max="6" width="17" customWidth="1"/></cols>'+
      '<sheetData><row r="1" ht="36" customHeight="1"><c r="A1" s="1" t="s"><v>0</v></c></row>'+
      '<row r="2" ht="25" customHeight="1">'+['区域','已核验','待核验','合计','完成率','采集日期'].map((v,i)=>'<c r="'+String.fromCharCode(65+i)+'2" s="2" t="inlineStr"><is><t>'+v+'</t></is></c>').join('')+'</row>'+
      '<row r="3"><c r="A3" t="inlineStr"><is><t>东部片区</t></is></c><c r="B3"><v>84</v></c><c r="C3"><v>16</v></c>'+
      '<c r="D3"><f>'+formula+'</f><v>100</v></c><c r="E3" s="4"><f>B3/D3</f><v>0.84</v></c><c r="F3" s="3"><v>46381</v></c></row>'+
      '<row r="4"><c r="A4" t="inlineStr"><is><t>西部片区</t></is></c><c r="B4"><v>60</v></c><c r="C4"><v>20</v></c>'+
      '<c r="D4"><f>SUM(B4:C4)</f><v>80</v></c><c r="E4" s="4"><f>B4/D4</f><v>0.75</v></c><c r="F4" s="3"><v>46382</v></c></row>'+
      '<row r="5"><c r="A5" t="s"><v>1</v></c><c r="B5"><f>SUM(B3:B4)</f><v/></c><c r="C5" t="b"><v>1</v></c><c r="D5" s="5"><v>-3456.72</v></c></row>'+
      '</sheetData><mergeCells count="1"><mergeCell ref="A1:F1"/></mergeCells></worksheet>',
    'xl/worksheets/sheet1.xml':detail||'<worksheet xmlns="'+ns+'"><cols><col min="3" max="4" hidden="1" width="12"/></cols><sheetData>'+
      '<row r="1"><c r="A1" t="inlineStr"><is><t>样点编号</t></is></c></row><row r="2" hidden="1"><c r="A2"><v>8234</v></c></row>'+
      '<row r="5000"><c r="K5000" t="inlineStr"><is><t>远端样点</t></is></c></row>'+
      '<row r="1048576"><c r="XFD1048576"><v>5423</v></c></row></sheetData></worksheet>',
    'xl/worksheets/sheet3.xml':'<worksheet xmlns="'+ns+'"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>旧记录</t></is></c></row></sheetData></worksheet>'
  }
  return pack(xml)
}
module.exports={fixture,pack}
