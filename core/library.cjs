'use strict'
// 资料库：类型、分类、字段与规范编号识别。界面、主进程和 MCP 共用。
const basename=s=>String(s||'').split('/').at(-1)
const ext=s=>basename(s).includes('.')?basename(s).split('.').at(-1).toLowerCase():''
const CONFIG_ID='library-settings'
const DEFAULT_FOLDER='资料库'
const STATUSES=['待核实','现行','废止','被替代','未实施']
const FIELD_KINDS=[['text','文字'],['number','数字'],['date','日期'],['select','单选']]
// basic 决定详情里显示哪些通用字段。
const DEFAULT_TYPES=[
  {id:'lt-standard',name:'规范标准',icon:'Scale',aliases:['政策法规','技术规定'],basic:['code','status','source','effective','replacement'],
    dateLabel:'实施日期',sourceLabel:'发布单位',categories:['国家标准','行业标准','地方标准','团体标准','企业标准','技术规定','政策法规'],fields:[],view:'list'},
  {id:'lt-template',name:'报告模板',icon:'FileText',aliases:['模板'],basic:['source'],sourceLabel:'来源',categories:['报告','表格','合同','会议纪要'],fields:[],view:'list'},
  {id:'lt-data',name:'收集的数据',icon:'Database',aliases:['数据资料'],basic:['source','effective','geometry'],dateLabel:'采集日期',sourceLabel:'来源',
    categories:['统计表','GIS 数据','监测数据','调查数据'],fields:[],view:'list'},
  {id:'lt-image',name:'影像资料',icon:'Image',aliases:['图片照片'],basic:['source','effective','geometry'],dateLabel:'拍摄 / 采集日期',sourceLabel:'来源',
    categories:['航拍','卫星影像','现场照片'],fields:[],view:'tiles'},
  {id:'lt-place',name:'地点与案例',icon:'MapPin',aliases:[],basic:['address','geometry','source','effective'],dateLabel:'考察日期',sourceLabel:'来源',
    categories:['现场考察点','对标案例','历史遗存'],fields:[],view:'list'}
].map((t,i)=>({...t,builtin:true,order:i}))
const BASIC_LABELS={code:'编号',status:'有效状态',source:'来源',effective:'日期',replacement:'替代资料',address:'地址',geometry:'位置'}
const clip=s=>String(s||'').trim()
// 分类路径用「/」分层，最多四级。
function categoryPath(s){return clip(s).split(/\s*[\/／>›]\s*/).map(clip).filter(Boolean).slice(0,4).join('/')}
function normalizeType(t){
  const fields=Array.isArray(t.fields)?t.fields.filter(f=>clip(f?.name)).map(f=>({name:clip(f.name).slice(0,40),kind:FIELD_KINDS.some(([k])=>k===f.kind)?f.kind:'text',
    options:f.kind==='select'?[...new Set((Array.isArray(f.options)?f.options:String(f.options||'').split(/[、,，\n]/)).map(clip).filter(Boolean))]:undefined})):[]
  const categories=[...new Set((Array.isArray(t.categories)?t.categories:[]).map(categoryPath).filter(Boolean))]
  return {...t,name:clip(t.name),aliases:Array.isArray(t.aliases)?t.aliases:[],basic:Array.isArray(t.basic)?t.basic:['source','effective'],categories,fields,view:t.view==='tiles'?'tiles':'list'}
}
// 内置类型可被同 id 的 libtype 记录覆盖或隐藏，用户类型按 order 排在后面。
function libraryTypes(rows=[]){
  const saved=new Map(rows.filter(r=>r.kind==='libtype').map(r=>[r.id,r]))
  const list=DEFAULT_TYPES.map(t=>saved.has(t.id)?{...t,...saved.get(t.id),builtin:true,aliases:t.aliases}:t)
  for(const r of saved.values())if(!DEFAULT_TYPES.some(t=>t.id===r.id))list.push({...r,builtin:false})
  const types=list.filter(t=>!t.hidden).map(normalizeType).sort((a,b)=>(a.order??99)-(b.order??99))
  const known=name=>types.some(t=>t.name===name||t.aliases.includes(name))
  for(const r of rows)if(r.kind==='item'&&clip(r.type)&&!known(r.type)){
    types.push(normalizeType({id:'implicit:'+r.type,name:r.type,implicit:true,basic:['code','status','source','effective','replacement','geometry'],categories:[],fields:[],order:999}))
  }
  return types
}
function typeOf(item,types){
  const n=clip(item?.type)
  return types.find(t=>t.name===n)||types.find(t=>t.aliases.includes(n))||null
}
// 分类树：类型预设分类加上实际资料用到的分类。
function categoryTree(type,items=[]){
  const paths=new Set(type?.categories||[])
  for(const r of items)if(r.category)paths.add(categoryPath(r.category))
  const root=[]
  for(const p of [...paths].filter(Boolean)){
    let level=root,acc=''
    for(const name of p.split('/')){
      acc=acc?acc+'/'+name:name
      let node=level.find(n=>n.name===name)
      if(!node){node={name,path:acc,children:[]};level.push(node)}
      level=node.children
    }
  }
  return root
}
const inCategory=(item,cat)=>!cat||categoryPath(item.category)===cat||categoryPath(item.category).startsWith(cat+'/')
const libraryConfig=rows=>({folder:DEFAULT_FOLDER,importMode:'move',...(rows.find(r=>r.kind==='library'&&r.id===CONFIG_ID)||{})})
// 规范标准编号：国标 GB、GB/T（GBT、GB-T、GB_T）、地方标准 DB33/T、团体标准 T/CECS、企业标准 Q/XXX、行业标准 JGJ/T 等，年份两位或四位。
const INDUSTRY='GBJ|GB|JGJ|JTG|JTJ|CJJ|CECS|JG|CJ|DL|SL|HJ|JT|TD|CH|NY|LY|DZ|HY|QX|YD|TB|SH|SY|HG|JB|JC|YB|YS|WS|GA|MT|AQ|WB|DA|GY|LD|MH|SJ|SN|XF'
const SEP='\\s*[\\/_\\-]?\\s*'
const CODE=new RegExp('(?<![A-Za-z])(?:(T)'+SEP+'([A-Z]{2,10})|(Q)\\s*[\\/_\\-]\\s*([A-Z0-9]{2,12})|(DB\\d{2,6})(?:'+SEP+'(T|Z))?|('+INDUSTRY+')(?:'+SEP+'(T|Z)(?![A-Za-z]))?)'+
  SEP+'(\\d{1,6}(?:\\.\\d{1,4})*)\\s*[-—–－_:：]\\s*(\\d{4}|\\d{2})(?!\\d)')
function standardCode(text){
  const s=String(text||'').normalize('NFKC')
  let m=s.match(CODE)
  if(!m){
    // 文件名里的小写写法（gb50016-2014、db33t 1234-21），只接受国标、地方和行业前缀，避免把英文单词当成团体标准
    const u=s.toUpperCase().match(CODE)
    if(u&&(u[5]||u[7])){m=u;m[0]=s.slice(u.index,u.index+u[0].length)}
  }
  if(!m)return null
  const [raw,t,org,q,qorg,db,dbk,ind,indk,num,year]=m
  let code,category
  if(t){code='T/'+org+' '+num;category='团体标准'}
  else if(q){code='Q/'+qorg+' '+num;category='企业标准'}
  else if(db){code=db+(dbk?'/'+dbk:'')+' '+num;category='地方标准'}
  else {code=ind+(indk?'/'+indk:'')+' '+num;category=/^GBJ?$/.test(ind)?'国家标准':ind==='CECS'?'团体标准':'行业标准'}
  return {raw,code:(code+'-'+year).toUpperCase(),category}
}
const IMAGE=/^(jpe?g|png|webp|bmp|gif|heic|heif|tiff?|ecw|img)$/i
const DATA=/^(csv|tsv|xlsx?|xlsm|shp|dbf|prj|geojson|json|kml|kmz|gpkg|gpx|dxf|dwg|las|laz|nc|h5|hdf)$/i
function deprecated(name){return /已废止|已作废|作废|废止/.test(name)?'废止':/被替代|已替代/.test(name)?'被替代':''}
// 根据文件名和所在目录猜类型和分类，types 用于识别「资料库/类型/分类」目录结构和自定义类型。
function libraryGuess(path,types=DEFAULT_TYPES){
  const full=String(path||'')
  const file=basename(full),e=ext(full)
  let name=(file.replace(/\.[^.]*$/,'')||file).normalize('NFKC')
  const status=deprecated(name)
  const std=standardCode(name)
  const folders=full.split('/').slice(0,-1)
  let type='',category=''
  for(let i=0;i<folders.length;i++){
    const t=types.find(t=>t.name===folders[i]||t.aliases?.includes(folders[i]))
    if(t){type=t.name;category=categoryPath(folders.slice(i+1,i+5).join('/'));break}
  }
  if(std){
    name=name.replace(std.raw,' ')
    if(!type){type='规范标准';category=std.category}
    else if(type==='规范标准'&&!category)category=std.category
  }
  if(!type){
    if(/模板|模版|范本|样板|样表/.test(name)){type='报告模板';category=/合同|协议/.test(name)?'合同':/纪要|会议/.test(name)?'会议纪要':/^(xlsx?|csv)$/.test(e)||/表/.test(name)?'表格':'报告'}
    else if(IMAGE.test(e)){type='影像资料';category=/航拍|无人机|uav|dji_|正射|倾斜/i.test(full)?'航拍':/卫星|遥感|sentinel|landsat|modis|gf-?\d|zy-?\d|^tiff?$/i.test(full+' '+e)?'卫星影像':'现场照片'}
    else if(/条例|办法|通知|意见|决定|政策|法规|法律|纲要|(?<![方做算语写用说])法(?=$|[\s（(_\-])/.test(name)){type='规范标准';category='政策法规'}
    else if(/规定|规程|细则|导则|指南|技术要求|规范|标准|手册|指引/.test(name)){type='规范标准';category='技术规定'}
    else {type='收集的数据';category=/^(shp|dbf|prj|geojson|kml|kmz|gpkg|gpx|dxf|dwg|las|laz)$/.test(e)?'GIS 数据':/^(csv|tsv|xlsx?|xlsm)$/.test(e)?'统计表':''}
  }
  name=name.replace(/[（(【\[]\s*(?:已废止|已作废|作废|废止|被替代|已替代)\s*[）)】\]]/g,' ').replace(/(?:已废止|已作废|被替代|已替代)/g,' ')
    .replace(/^[\s\-_·.、:：]+|[\s\-_·.、:：]+$/g,'').replace(/\s{2,}/g,' ')
  return {name:name||std?.code||file.replace(/\.[^.]*$/,'')||file,path:full,type,category,code:std?.code||'',status:status||(std?'待核实':'')}
}
module.exports={CONFIG_ID,DEFAULT_FOLDER,DEFAULT_TYPES,STATUSES,FIELD_KINDS,BASIC_LABELS,libraryTypes,typeOf,categoryTree,categoryPath,inCategory,libraryConfig,standardCode,libraryGuess}
