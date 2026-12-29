import {unzipSync} from 'fflate'
import {SaxesParser} from 'saxes'
import SSF from 'ssf'

// Read only local OOXML parts. Relationships never resolve to the file system or network.
// Sheets are opened lazily. Neither a worksheet's declared dimensions nor a merge allocates cells.
const MiB=1024*1024,MAX_ROW=1048576,MAX_COL=16384
const truth=v=>v==='true'||v==='1'
const within=(v,min,max,fallback)=>Number.isFinite(+v)&&+v>=min&&+v<=max?+v:fallback
const index=(v,max)=>Number.isInteger(+v)&&+v>0&&+v<=max?+v:0
const plain=s=>s.replace(/_x([0-9a-f]{4})_/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)))
const local=name=>name.slice(name.indexOf(':')+1)
const ownId=a=>a['r:id']||a[Object.keys(a).find(k=>k.endsWith(':id'))]

export function colName(n){
  let s=''
  for(;n>0;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s
  return s
}
export const cellKey=(r,c)=>(r-1)*MAX_COL+c
export const address=(r,c)=>colName(c)+r
export function parseAddress(value){
  const m=/^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/i.exec(value)
  if(!m)return null
  let c=0
  for(const x of m[1].toUpperCase())c=c*26+x.charCodeAt(0)-64
  return c<=MAX_COL&&+m[2]<=MAX_ROW?{r:+m[2],c}:null
}
function range(ref){
  const [first,last]=String(ref).split(':')
  const a=parseAddress(first),b=parseAddress(last)
  if(a&&b&&a.r<=b.r&&a.c<=b.c)return {r1:a.r,c1:a.c,r2:b.r,c2:b.c}
}
function parse(bytes,open,close,text){
  if(!bytes)return
  const p=new SaxesParser({xmlns:false,position:false}),stack=[]
  p.on('doctype',()=>{throw Error('工作簿包含不支持的 XML 声明')})
  p.on('opentag',tag=>{
    if(stack.length>100)throw Error('工作簿的 XML 嵌套太深')
    const name=local(tag.name)
    open(name,tag.attributes,stack.at(-1))
    stack.push(name)
  })
  p.on('closetag',()=>{
    const name=stack.pop()
    close?.(name,stack.at(-1))
  })
  if(text){
    const emit=value=>text(value,stack.at(-1),stack.at(-2))
    p.on('text',emit)
    p.on('cdata',emit)
  }
  const encoding=bytes[0]===255&&bytes[1]===254?'utf-16le':bytes[0]===254&&bytes[1]===255?'utf-16be':'utf-8'
  const decoder=new TextDecoder(encoding,{fatal:true})
  for(let i=0;i<bytes.length;i+=65536)p.write(decoder.decode(bytes.subarray(i,i+65536),{stream:true}))
  p.write(decoder.decode()).close()
}
function parts(bytes,filter,limit){
  let count=0,total=0
  try{
    return unzipSync(bytes,{filter:f=>{
      if(++count>25000)throw Error('工作簿包含过多文件')
      if(!filter(f.name))return false
      total+=Math.max(f.size,f.originalSize)
      if(!Number.isSafeInteger(total)||total>limit)throw Error('工作簿解压后超过 '+limit/MiB+' MB 的预览上限')
      return true
    }})
  }catch(e){
    if(e.message?.startsWith('工作簿'))throw e
    throw Error('无法打开工作簿，请检查文件是否加密或损坏')
  }
}
const defaults=['FFFFFF','000000','EEECE1','1F497D','4F81BD','C0504D','9BBB59','8064A2','4BACC6','F79646','0000FF','800080']
const indexed=('000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF '+
  '800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF '+
  '000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 '+
  '3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333').split(' ')
function themeColors(bytes){
  const colors=defaults.slice()
  const keys=['lt1','dk1','lt2','dk2','accent1','accent2','accent3','accent4','accent5','accent6','hlink','folHlink']
  parse(bytes,(tag,attrs,parent)=>{
    const i=keys.indexOf(parent)
    if(i>=0&&(tag==='srgbClr'||tag==='sysClr')){
      const v=attrs.lastClr||attrs.val
      if(/^[a-f0-9]{6}$/i.test(v))colors[i]=v
    }
  })
  return colors
}
// Excel tints modify HSL luminance, not the three sRGB components independently.
function tintColor(hex,tint){
  const rgb=hex.match(/../g).map(v=>parseInt(v,16)/255)
  const l=(Math.max(...rgb)+Math.min(...rgb))/2
  const next=tint<0?l*(1+tint):l+(1-l)*tint
  const ratio=l===1||l===0?0:Math.min(next,1-next)/Math.min(l,1-l)
  return rgb.map(v=>Math.round(255*(next+(v-l)*ratio)).toString(16).padStart(2,'0')).join('')
}
function color(a,palette){
  const hex=a.rgb?.slice(-6)??palette.theme[+a.theme]??palette.indexed[+a.indexed]
  if(!/^[0-9a-f]{6}$/i.test(hex))return undefined
  const tint=within(a.tint,-1,1,0)
  return '#'+(tint?tintColor(hex,tint):hex).toUpperCase()
}
function fontPart(font,tag,a,palette){
  if(tag==='name'||tag==='rFont')font.name=a.val?.slice(0,120)
  else if(tag==='sz')font.size=within(a.val,1,409,11)
  else if(tag==='color')font.color=color(a,palette)
  else if(tag==='b'||tag==='i'||tag==='strike')font[tag]=a.val==null||truth(a.val)
  else if(tag==='u')font.u=a.val!=='none'&&a.val!=='0'
  else if(tag==='vertAlign')font.vert=a.val
}
function borderCSS(style,hex){
  const width=/^(thick|double)/.test(style)?3:style.startsWith('medium')?2:1
  const line=style==='double'?'double':/dash/i.test(style)?'dashed':/dotted|hair/.test(style)?'dotted':'solid'
  return width+'px '+line+' '+(hex||'#000000')
}
// Excel accepts unquoted Chinese dates, units and currency signs. SSF expects those
// characters as quoted literals. Keep already quoted strings, escapes and directives intact.
function localizedFormat(code){
  return code.replace(/"[^"]*"|\[[^\]]*\]|[\\_*].|[^\x00-\x7f]+/g,v=>v.charCodeAt(0)>127?'"'+v+'"':v)
}
function parseStyles(bytes,palette){
  const formats=new Map(),fonts=[],fills=[],borders=[],xfs=[]
  const deferred=[]
  function setColor(target,key,a,style){
    const apply=()=>{target[key]=style?borderCSS(style,color(a,palette)):color(a,palette)}
    if(a.indexed!=null)deferred.push(apply)
    else apply()
  }
  let font,fill,border,edge,xf,customPalette=0,count=0
  parse(bytes,(tag,a,parent)=>{
    if(++count>550000)throw Error('工作簿样式过多')
    if(tag==='rgbColor'&&parent==='indexedColors'&&customPalette<64)palette.indexed[customPalette++]=a.rgb?.slice(-6)
    if(tag==='numFmt'&&parent==='numFmts'&&a.formatCode?.length<=255)formats.set(+a.numFmtId,localizedFormat(a.formatCode))
    if(tag==='font'&&parent==='fonts'){font={};fonts.push(font)}
    else if(font&&tag==='color')setColor(font,'color',a)
    else if(font)fontPart(font,tag,a,palette)
    if(tag==='fill'&&parent==='fills'){fill={};fills.push(fill)}
    else if(fill){
      if(tag==='patternFill')fill.pattern=a.patternType
      if(tag==='gradientFill')fill.gradient=true
      if(tag==='fgColor')setColor(fill,'fg',a)
      if(tag==='bgColor')setColor(fill,'bg',a)
    }
    if(tag==='border'&&parent==='borders'){border={};borders.push(border)}
    else if(border&&['top','left','right','bottom'].includes(tag)&&a.style){
      edge={key:tag,style:a.style}
      border[tag]=borderCSS(a.style)
    }else if(edge&&tag==='color')setColor(border,edge.key,a,edge.style)
    if(tag==='xf'&&parent==='cellXfs'){
      xf={...a}
      xfs.push(xf)
    }else if(xf&&tag==='alignment'){
      xf.align={horizontal:a.horizontal,vertical:a.vertical,wrap:truth(a.wrapText),
        indent:within(a.indent,0,250,0),rotate:within(a.textRotation,0,255,0),shrink:truth(a.shrinkToFit)}
    }
  },tag=>{
    if(tag==='font')font=null
    if(tag==='fill')fill=null
    if(tag==='border')border=null
    if(tag===edge?.key)edge=null
    if(tag==='xf')xf=null
  })
  // The custom indexed-color palette is commonly stored after all cell styles.
  for(const apply of deferred)apply()
  if(!xfs.length)xfs.push({})
  return xfs.map(x=>{
    const fill=fills[+x.fillId||0]
    return {
      font:fonts[+x.fontId||0]||{},fill:fill?.pattern==='none'?undefined:fill?.fg||fill?.bg,
      border:borders[+x.borderId||0]||{},align:x.align||{},
      complexFill:!!(fill?.gradient||fill?.pattern&&!['solid','none'].includes(fill.pattern)),
      format:formats.get(+x.numFmtId)??(+x.numFmtId||0)
    }
  })
}
function readStrings(bytes,palette){
  const values=[]
  let str='',runs,run
  parse(bytes,(tag,a,parent)=>{
    if(tag==='si'){str='';runs=null}
    if(tag==='r'&&parent==='si'){run={font:{},text:''};(runs??=[]).push(run)}
    if(run&&parent==='rPr')fontPart(run.font,tag,a,palette)
  },tag=>{
    if(tag==='r'){if(run)run.text=plain(run.text);run=null}
    if(tag==='si'){
      if(values.length>=750000)throw Error('工作簿共享文本过多')
      values.push(runs?{text:plain(str),runs}:plain(str))
    }
  },(text,tag,parent)=>{
    if(tag!=='t'||(parent!=='r'&&parent!=='si'))return
    str+=text
    if(run)run.text+=text
    if(str.length>65536)throw Error('单元格文字过长')
  })
  return values
}
const colors={black:'#000000',blue:'#0000FF',cyan:'#00FFFF',green:'#008000',magenta:'#FF00FF',red:'#FF0000',white:'#FFFFFF',yellow:'#FFFF00'}
function numberText(cell,format,date1904,extras){
  if(cell.raw==='')return ''
  const n=Number(cell.raw)
  if(!Number.isFinite(n))return cell.raw
  if(typeof format==='string'){
    const parts=format.split(';')
    const section=parts[n<0?1:n===0?2:0]??parts[0]
    const color=section.match(/^\[(black|blue|cyan|green|magenta|red|white|yellow)\]/i)?.[1]
    if(color)cell.color=colors[color.toLowerCase()]
  }
  try{return SSF.format(format,n,{date1904,dateNF:'yyyy/m/d'})}
  catch{extras.add('特殊数字格式');return cell.raw}
}
function finishCell(cell,book,extras){
  const {shared,styles,date1904}=book
  if(cell.type==='n'||cell.type==='s'||cell.type==='b')cell.raw=cell.raw.trim()
  if(cell.formula!=null&&cell.raw===''&&!(cell.type==='str'&&cell.hasValue)){
    cell.uncached=true
    cell.text=cell.formula
  }else if(cell.type==='s'){
    const value=cell.raw!==''?shared[+cell.raw]:null
    if(typeof value==='string')cell.text=value
    else if(value){cell.text=value.text;cell.runs=value.runs}
    else cell.text='[共享文本缺失]'
    cell.raw=cell.text
  }else if(cell.type==='b')cell.text=truth(cell.raw)?'TRUE':'FALSE'
  else if(cell.type==='n')cell.text=numberText(cell,styles[cell.style]?.format??0,date1904,extras)
  else cell.text=cell.raw=plain(cell.raw)
  if(cell.hasValue)delete cell.hasValue
}

function worksheet(xml,book){
  const cells=new Map(),cols=new Map(),rows=new Map(),merges=[]
  const sheet={cells,cols,rows,merges,width:64,height:20,nRows:1,nCols:1,uncached:0,grid:true,extras:[],truncated:false,hasValues:false}
  const extras=new Set(),limit=new Error('预览截断')
  let row=0,col=0,cell,run,expanded=0,columnCount=0
  try{
    parse(xml,(tag,a,parent)=>{
      if(tag==='sheetFormatPr'){
        sheet.width=within(+a.defaultColWidth*7,2,1800,64)
        sheet.height=within(+a.defaultRowHeight*4/3,2,600,20)
      }else if(tag==='sheetView'&&a.showGridLines!=null)sheet.grid=truth(a.showGridLines)
      else if(tag==='pane'&&parent==='sheetView'&&['frozen','frozenSplit'].includes(a.state)){
        sheet.frozenRows=index(a.ySplit,MAX_ROW)
        sheet.frozenCols=index(a.xSplit,MAX_COL)
      }
      else if(tag==='col'&&parent==='cols'){
        const start=index(a.min,MAX_COL),end=index(a.max,MAX_COL)
        if(!start||!end||end<start)return
        columnCount+=end-start+1
        if(columnCount>100000)throw limit
        const colData={width:Math.round(within(+a.width*7,0,1800,sheet.width)),hidden:truth(a.hidden)||a.width==='0',style:+a.style||0}
        for(let i=start;i<=end;i++)cols.set(i,colData)
      }else if(tag==='row'&&parent==='sheetData'){
        row=a.r?index(a.r,MAX_ROW):index(row+1,MAX_ROW)
        col=0
        if(!row)return
        if(a.ht!=null||a.hidden!=null||a.s!=null){
          if(rows.size>=300000)throw limit
          rows.set(row,{height:within(+a.ht*4/3,0,600,sheet.height),hidden:truth(a.hidden)||a.ht==='0',style:+a.s||0})
        }
      }else if(tag==='c'&&parent==='row'){
        const pos=a.r?parseAddress(a.r):{r:row,c:col+1}
        if(!pos?.r||pos.c>MAX_COL)return
        col=pos.c
        const style=a.s==null?rows.get(pos.r)?.style||cols.get(col)?.style||0:+a.s
        cell={r:pos.r,c:col,style:book.styles[style]?style:0,type:a.t||'n',raw:''}
      }else if(cell){
        if(tag==='f'&&parent==='c'){
          cell.formula='='
          if(a.t==='shared'&&a.si!=null)cell.sharedFormula=String(a.si).slice(0,20)
        }
        if(tag==='v'&&parent==='c'&&cell.type==='str')cell.hasValue=true
        if(tag==='r'&&parent==='is'){run={font:{},text:''};(cell.runs??=[]).push(run)}
        if(run&&parent==='rPr')fontPart(run.font,tag,a,book.palette)
      }else if(tag==='mergeCell'){
        const span=range(a.ref)
        if(span){
          if(merges.length>=30000)throw limit
          merges.push(span)
          sheet.nRows=Math.max(sheet.nRows,span.r2)
          sheet.nCols=Math.max(sheet.nCols,span.c2)
        }
      }else if(tag==='drawing'||tag==='picture'||tag==='legacyDrawing'||tag==='legacyDrawingHF')extras.add('图片或图表')
      else if(tag==='oleObject'||tag==='control')extras.add('嵌入对象')
      else if(tag==='conditionalFormatting')extras.add('条件格式')
      else if(tag==='tablePart')extras.add('表格主题')
    },tag=>{
      if(tag==='r'&&run){run.text=plain(run.text);run=null}
      if(tag!=='c'||!cell)return
      if(cell.formula==='=')cell.formula=cell.sharedFormula!=null?'[共享公式 '+cell.sharedFormula+']':'[公式]'
      if(book.styles[cell.style]?.complexFill)extras.add('渐变或图案填充')
      finishCell(cell,book,extras)
      expanded+=cell.text.length
      if(expanded>24*MiB||cells.size>=300000)throw limit
      if(cell.text||cell.formula)sheet.hasValues=true
      if(cell.uncached)sheet.uncached++
      cells.set(cellKey(cell.r,cell.c),cell)
      sheet.nRows=Math.max(sheet.nRows,cell.r)
      sheet.nCols=Math.max(sheet.nCols,cell.c)
      cell=null
    },(value,tag,parent)=>{
      if(!cell)return
      if(tag==='v'&&parent==='c')cell.raw+=value
      else if(tag==='f'&&parent==='c')cell.formula+=value
      else if(tag==='t'&&(parent==='is'||(parent==='r'&&run))){
        cell.raw+=value
        if(run)run.text+=value
      }
      if(cell.raw.length>65536||cell.formula?.length>65536)throw limit
    })
  }catch(e){
    if(e!==limit)throw e
    sheet.truncated=true
  }
  sheet.extras=Array.from(extras)
  return sheet
}

// Structured-cloning hundreds of thousands of nested cell objects stalls the window.
// Keep large sheets in columns and reconstruct only requested cells after transfer.
const types=['n','s','inlineStr','b','str','e','d']
export function packSheet(sheet){
  const n=sheet.cells.size
  if(n<10000)return {sheet,transfer:[]}
  const key=new Float64Array(n),style=new Uint32Array(n),flags=new Uint8Array(n)
  const text=[],raw=[],formula=[],extra=new Map()
  let i=0,ordered=true
  for(const [k,cell] of sheet.cells){
    if(k<=key[i-1])ordered=false
    key[i]=k
    style[i]=cell.style
    flags[i]=(types.indexOf(cell.type)&7)|(cell.uncached?8:0)
    text.push(cell.text)
    raw.push(cell.raw===cell.text?null:cell.raw)
    formula.push(cell.formula??null)
    if(cell.runs||cell.color||cell.sharedFormula!=null||!types.includes(cell.type)){
      const more={type:cell.type}
      for(const name of ['runs','color','sharedFormula'])if(cell[name]!=null)more[name]=cell[name]
      extra.set(i,more)
    }
    i++
  }
  const columns={key,style,flags,text,raw,formula,extra,ordered}
  return {sheet:{...sheet,cells:null,columns},transfer:[key.buffer,style.buffer,flags.buffer]}
}
export function unpackSheet(sheet){
  if(!sheet.columns)return sheet
  const {key,style,flags,text,raw,formula,extra,ordered}=sheet.columns
  const n=key.length,lookup=ordered?null:new Map()
  if(lookup)for(let i=0;i<n;i++)lookup.set(key[i],i)
  function read(i){
    const k=key[i]-1
    const cell={r:Math.floor(k/MAX_COL)+1,c:k%MAX_COL+1,style:style[i],type:types[flags[i]&7],text:text[i],raw:raw[i]??text[i]}
    if(formula[i]!=null)cell.formula=formula[i]
    if(flags[i]&8)cell.uncached=true
    if(extra.size&&extra.has(i))Object.assign(cell,extra.get(i))
    return cell
  }
  const cells={
    size:n,
    get(k){
      if(lookup)return lookup.has(k)?read(lookup.get(k)):undefined
      let lo=0,hi=n
      while(lo<hi){const mid=(lo+hi)>>>1;if(key[mid]<k)lo=mid+1;else hi=mid}
      if(key[lo]===k)return read(lo)
    },
    *values(){for(let i=0;i<n;i++)yield read(i)}
  }
  return {...sheet,cells}
}
export function openWorkbook(bytes){
  if(!bytes?.byteLength||bytes.byteLength>128*MiB)throw Error('工作簿为空或超过 128 MB')
  const files=[],sheets=[],links=new Map()
  const metadata=parts(bytes,name=>{
    if(/^xl\/worksheets\/[^/\\]+\.xml$/i.test(name))files.push(name)
    return /^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|styles\.xml|sharedStrings\.xml|theme\/theme1\.xml)$/.test(name)
  },64*MiB)
  if(!files.length)throw Error('没有找到可预览的工作表')
  if(files.length>1024)throw Error('工作表数量超过 1024 张')
  files.sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))
  const worksheetFiles=new Set(files)
  let date1904=false,active=0
  parse(metadata['xl/_rels/workbook.xml.rels'],(tag,a)=>{
    if(tag!=='Relationship'||a.TargetMode==='External')return
    const target=a.Target?.startsWith('/')?a.Target.slice(1):'xl/'+a.Target?.replace(/^\.\//,'')
    if(worksheetFiles.has(target))links.set(a.Id,target)
  })
  parse(metadata['xl/workbook.xml'],(tag,a)=>{
    if(tag==='workbookPr')date1904=truth(a.date1904)
    if(tag==='workbookView')active=+a.activeTab||0
    if(tag!=='sheet')return
    const file=links.get(ownId(a))||(!metadata['xl/_rels/workbook.xml.rels']&&files[sheets.length])
    if(!file||sheets.length>=1024)return
    sheets.push({file,name:a.name?.slice(0,120)||'工作表 '+(sheets.length+1),hidden:['hidden','veryHidden'].includes(a.state)})
  })
  if(!sheets.length&&!metadata['xl/workbook.xml'])files.forEach((file,i)=>sheets.push({file,name:'工作表 '+(i+1),hidden:false}))
  if(!sheets.length)throw Error('未找到本地工作表的数据文件')
  if(!sheets[active]||sheets[active].hidden)active=Math.max(0,sheets.findIndex(s=>!s.hidden))
  const palette={theme:defaults.slice(),indexed:indexed.slice()}
  let styles,simplified=false
  // A broken theme or style table must not prevent access to an otherwise valid worksheet.
  try{palette.theme=themeColors(metadata['xl/theme/theme1.xml'])}catch{simplified=true}
  try{styles=parseStyles(metadata['xl/styles.xml'],palette)}catch{styles=parseStyles(null,palette);simplified=true}
  const shared=readStrings(metadata['xl/sharedStrings.xml'],palette)
  function load(i){
    if(!sheets[i])throw Error('工作表不存在')
    const {file}=sheets[i]
    const entry=parts(bytes,name=>name===file,96*MiB)
    return {...worksheet(entry[file],{shared,styles,date1904,palette}),simplified}
  }
  return {sheets,active,styles,load,simplified}
}

const oneLine=s=>String(s).replaceAll('\\','\\\\').replaceAll('\t','\\t').replaceAll('\r','\\r').replaceAll('\n','\\n')
function describeStyle({font:f,fill,border:b,align:a,format}){
  return [f.name,f.size&&f.size+' 磅',f.b&&'粗体',f.i&&'斜体',f.u&&'下划线',f.strike&&'删除线',f.color&&'文字 '+f.color,
    fill&&'填充 '+fill,...Object.entries(b).map(([side,value])=>({left:'左',right:'右',top:'上',bottom:'下'})[side]+'边框 '+value),
    a.horizontal,a.vertical,a.wrap&&'换行',a.indent&&'缩进 '+a.indent,a.rotate&&'旋转 '+a.rotate,a.shrink&&'缩小字体',format&&'数字格式 '+format
  ].filter(Boolean).join('，')||'默认'
}
// History text includes cached display, underlying value, formula and formatting independently.
export function extractWorkbookChanges(bytes,maxLength=2000000){
  const book=openWorkbook(bytes)
  const lines=[],stop=new Error('对比截断')
  let count=0,truncated=book.simplified
  function add(line){
    count+=line.length+1
    if(count>maxLength)throw stop
    lines.push(line)
  }
  try{
    book.styles.forEach((style,i)=>add('样式 '+i+'　'+oneLine(describeStyle(style))))
    for(const [i,tab] of book.sheets.entries()){
      const s=book.load(i),prefix=oneLine(tab.name)+'!'
      add('工作表 '+oneLine(tab.name)+(tab.hidden?'（隐藏）':'')+'　默认列宽 '+s.width.toFixed(1)+'　默认行高 '+s.height.toFixed(1))
      if(s.frozenRows||s.frozenCols)add(prefix+'冻结 '+s.frozenRows+' 行 '+s.frozenCols+' 列')
      if(s.extras.length)add(prefix+'未解析 '+s.extras.join('、'))
      for(const [c,v] of s.cols)if(c<=s.nCols)add(prefix+colName(c)+' 列宽 '+v.width+(v.hidden?'（隐藏）':'')+(v.style?'　样式 '+v.style:''))
      for(const [r,v] of s.rows)add(prefix+r+' 行高 '+v.height.toFixed(1)+(v.hidden?'（隐藏）':'')+(v.style?'　样式 '+v.style:''))
      for(const m of s.merges)add(prefix+address(m.r1,m.c1)+':'+address(m.r2,m.c2)+' 合并')
      for(const cell of s.cells.values()){
        const fields=[prefix+address(cell.r,cell.c),oneLine(cell.text)]
        if(cell.raw!==cell.text&&cell.raw!=='')fields.push('原值 '+oneLine(cell.raw))
        if(cell.formula!=null)fields.push('公式 '+oneLine(cell.formula)+(cell.uncached?'（无缓存结果）':''))
        if(cell.style)fields.push('样式 '+cell.style)
        if(cell.runs)fields.push('分段格式 '+oneLine(JSON.stringify(cell.runs)))
        add(fields.join('\t'))
      }
      truncated||=s.truncated
    }
  }catch(e){if(e!==stop)throw e;truncated=true}
  return {text:lines.join('\n'),truncated}
}
