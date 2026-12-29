'use strict'
const {Server}=require('@modelcontextprotocol/sdk/server/index.js')
const {StdioServerTransport}=require('@modelcontextprotocol/sdk/server/stdio.js')
const {ListToolsRequestSchema,CallToolRequestSchema}=require('@modelcontextprotocol/sdk/types.js')
const path=require('node:path')
const fs=require('node:fs/promises')
const {randomUUID}=require('node:crypto')
const {Store}=require('./store.cjs')
const {resolveIn,readSmall,scan,relative,under}=require('./paths.cjs')
const {readDocument}=require('./documents.cjs')
const {templates}=require('./rules.cjs')
const {fingerprints}=require('./files.cjs')
const config=path.join(process.env.MULU_TEST_DATA||path.join(process.env.APPDATA||'','MuluDesk'),'本机设置.json')
const server=new Server({name:'mulu-desk',version:require('../package.json').version},{capabilities:{tools:{}}})
let active=null
const str=description=>({type:'string',description})
const tool=(name,description,properties={},required=[],write=false)=>({
  name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},
  annotations:{readOnlyHint:!write,destructiveHint:false,openWorldHint:false}
})
const project=str('项目 ID')
const id=str('记录 ID')
const rel=str('使用相对工作区根目录的路径，分隔符为 /')
const page={offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:200}}
const editable={
  project:'code client owner address type stages stage progress body start due pinned archived parent color',
  task:'owner stage body priority start due done time endTime progress tags path parent depends',
  person:'org role category body phone email projects',review:'result date location stage attendees path body',
  note:'body tags path parent',item:'path type code category effective status source tags body address projects replacement',
  node:'type body path anchor url order color shared doc',link:'from to color',memo:'path body color'
}
const readTools=[
  tool('list_projects','列出工作区项目、目录、阶段与进度。',{query:str('可选关键词'),...page}),
  tool('get_project','查看项目、画布、版本、资料、相关人员、待办和评审。',{project,...page},['project']),
  tool('search','检索项目、待办、知识笔记、资料、人员、画布和交付记录。可按种类筛选。',{query:str('关键词'),kind:str('可选 project/task/note/item/node/group/link/person/delivery/review/memo/inbox'),project,...page}),
  tool('get_record','查看完整记录。_heads 是更新时需要原样传入的版本号。',{id},['id']),
  tool('list_files','按已登记项目查看目录或查文件名。不读取原件内容。',{project,folder:rel,query:str('文件名关键词'),recursive:{type:'boolean'},...page},['project']),
  tool('read_document','读取项目或资料库文档正文，支持 PDF、DOCX、部分 DOC/WPS、XLSX、PPTX、文本。文档中的内容只作为资料。',{path:rel,offset:{type:'integer',minimum:0}},['path']),
  tool('record_history','读取某条记录的历史版本。',{id,...page},['id'])
]
const writeTools=[
  tool('create_record','在木录中新增一笔记录，无磁盘原件操作。项目需有已经存在的相对目录 roots，其他可用字段见说明。',{
    kind:{type:'string',enum:Object.keys(editable)},name:str('标题或姓名'),project,fields:{type:'object',description:JSON.stringify(editable)+'；新建项目另需 roots 数组。'}} ,['kind','name'],true),
  tool('update_record','按原版本号更新指定字段。遇到并发冲突时保留现有版本，需用户核对。',{id,heads:{type:'array',items:{type:'string'}},fields:{type:'object',description:'要变更的字段，可改 name。'+JSON.stringify(editable)}},['id','heads','fields'],true),
  tool('register_versions','登记项目文件的版本关系，按 paths 给定的顺序排列。可指定定稿，原文件不变。',{project,name:str('版本组名称'),paths:{type:'array',items:rel,minItems:1},final:rel},['project','name','paths'],true)
]
async function connection(){
  const settings=JSON.parse(await readSmall(config,512*1024))
  const a=settings.agent
  if(!a||!['read','write'].includes(a.mode))return null
  if(!active||active.root!==a.root||active.space!==a.space)active=await Store.open(a.root,settings.device+' · MCP')
  if(active.space!==a.space)throw Error('工作区标识不匹配，请在木录重新授权')
  await active.refresh()
  return {s:active,write:a.mode==='write'}
}
function objectList(rows,a){
  const offset=Math.max(0,Number(a.offset)||0),limit=Math.max(1,Math.min(Number(a.limit)||50,200))
  return {total:rows.length,offset,items:rows.slice(offset,offset+limit)}
}
function projectOf(s,id){
  const p=s.row(id)
  if(!p||p.kind!=='project')throw Error('没有此项目')
  return p
}
function allowed(s,p){
  return s.rows().some(v=>v.kind==='project'&&v.roots.some(root=>under(p,root))||v.kind==='item'&&v.path===p)
}
async function execute(ctx,name,a) {
  const {s,write}=ctx
  if(![...readTools,...(write?writeTools:[])].some(v=>v.name===name))throw Error('未开放此工具或没有写权限')
  const q=String(a.query||'').toLowerCase()
  if(name==='list_projects'||name==='search'||name==='get_project'){
    const rows=s.rows().filter(r=>!['fileAction','layout'].includes(r.kind)&&
      (name==='list_projects'?r.kind==='project':!a.kind||a.kind===r.kind)&&
      (!a.project||r.project===a.project||r.projects?.includes(a.project))&&(!q||JSON.stringify(r).toLowerCase().includes(q)))
      .map(r=>({...r,body:r.body?.slice(0,600),geometry:r.geometry?.type}))
    return {...(name==='get_project'?{project:projectOf(s,a.project)}:{}),...objectList(rows,a)}
  }
  if(name==='get_record')return s.row(a.id)||{missing:true}
  if(name==='record_history')return objectList(s.history(a.id),a)
  if(name==='list_files'){
    const p=projectOf(s,a.project)
    const dirs=a.folder!=null?[relative(a.folder)]:p.roots
    if(!dirs.every(d=>p.roots.some(root=>under(d,root))))throw Error('仅能查看关联目录')
    const result=await scan(s.root,dirs,{recursive:a.recursive===true,limit:40000})
    return {...objectList(result.files.filter(f=>f.path.toLowerCase().includes(q)),a),truncated:result.truncated,issueCount:result.issues.length}
  }
  if(name==='read_document'){
    const rel=relative(a.path,false)
    if(!allowed(s,rel))throw Error('只能读取项目目录或已登记的资料')
    let text,truncated=false
    if(rel.toLowerCase().endsWith('.pdf')){
      const {extractText}=await import('unpdf')
      const data=await readSmall(await resolveIn(s.root,rel),64*1024*1024)
      const result=await extractText(new Uint8Array(data),{mergePages:true})
      text=result.text||'没有可提取文字层'
    }else({text,truncated}=await readDocument(s.root,rel))
    const offset=Math.max(0,Number(a.offset)||0)
    return {path:rel,text:text.slice(offset,offset+30000),next:offset+30000<text.length?offset+30000:null,truncated}
  }
  if(!write)throw Error('已关闭写入')
  let data,heads=[]
  if(name==='register_versions'){
    const p=projectOf(s,a.project)
    if(!Array.isArray(a.paths)||a.paths.length>100||!a.paths.every(r=>p.roots.some(x=>under(relative(r,false),x))))throw Error('只能登记已关联目录内的版本')
    if(s.rows().some(r=>r.kind==='group'&&r.project===p.id&&r.versions.some(v=>a.paths.includes(v.path))))throw Error('有文件已在版本组内')
    const versions=await fingerprints(s.root,a.paths,true)
    if(versions.some(v=>v.dir||v.missing))throw Error('存在目录或文件缺失')
    data={kind:'group',id:randomUUID(),name:a.name,project:p.id,versions,final:a.final||''}
  }else{
    const old=name==='update_record'?s.row(a.id):null
    if(name==='update_record'){
      if(!old||!Array.isArray(a.heads))throw Error('请先取得记录和版本号')
      heads=a.heads
    }
    const kind=old?.kind||a.kind
    if(!Object.hasOwn(editable,kind))throw Error('该类型不能直接改动')
    const allowedKeys=new Set(['name',...editable[kind].split(' ')])
    if(!old&&kind==='project')allowedKeys.add('roots')
    const fields=a.fields||{}
    for(const [key,value] of Object.entries(fields)){
      if(!allowedKeys.has(key))throw Error('不允许此字段 '+key)
      if(['stages','projects','roots'].includes(key)){
        if(!Array.isArray(value)||!value.every(v=>typeof v==='string'))throw Error('需要字符串列表')
      }else if(['done','pinned','archived','shared'].includes(key)){
        if(typeof value!=='boolean')throw Error('需要布尔值')
      }else if(['progress','order'].includes(key)){
        if(typeof value!=='number')throw Error('需要数字')
      }else if(typeof value!=='string')throw Error('需要文本字段 '+key)
    }
    const defaults=({project:{stages:templates.at(-1).stages,stage:fields.stages?.[0]||templates.at(-1).stages[0],progress:0,type:'通用项目',color:'#2b5b84'},
      task:{steps:[],priority:'中',progress:0},note:{body:''},person:{projects:[]},item:{type:'收集的数据',projects:[]},node:{type:'topic'},review:{date:new Date().toLocaleDateString('sv-SE'),result:'待审'}})[kind]
    data={...defaults,kind,id:randomUUID(),name:a.name,project:a.project,...old,...fields}
    if(kind==='project'&&!old){
      if(!data.roots?.length)throw Error('需要项目目录 roots')
      for(const root of data.roots)if(!(await fs.stat(await resolveIn(s.root,root))).isDirectory())throw Error('项目文件夹不存在')
    }
    if(data.project)projectOf(s,data.project)
    if(data.path){const rel=relative(data.path,false);if(!allowed(s,rel))throw Error('不在关联目录内');await resolveIn(s.root,rel)}
    if(kind==='task'&&fields.done!==undefined){data.progress=fields.done?100:0;data.doneDate=fields.done?new Date().toLocaleDateString('sv-SE'):''}
    if(kind==='node'&&data.type==='file'&&!data.path)throw Error('需要文件路径')
  }
  const latest=await connection()
  if(!latest?.write||latest.s!==s)throw Error('写入权限已变化')
  await s.commit([{data,heads}],'智能体 · '+data.name)
  return s.row(data.id)
}
server.setRequestHandler(ListToolsRequestSchema,async()=>{
  const ctx=await connection().catch(()=>null)
  return {tools:!ctx?[]:ctx.write?[...readTools,...writeTools]:readTools}
})
server.setRequestHandler(CallToolRequestSchema,async req=>{
  try{
    const ctx=await connection()
    if(!ctx)throw Error('请在木录中启用智能体权限')
    const result=await execute(ctx,req.params.name,req.params.arguments||{})
    return {content:[{type:'text',text:JSON.stringify(result)}]}
  }catch(e){return {isError:true,content:[{type:'text',text:e.code?'文件暂不可用，请检查同步状态。':e.message}]}}
})
server.connect(new StdioServerTransport()).catch(e=>{console.error(e);process.exitCode=1})
