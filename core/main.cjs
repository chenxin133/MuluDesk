'use strict'
const {app,BrowserWindow,Menu,dialog,ipcMain,shell,session,nativeImage,nativeTheme,Notification,clipboard}=require('electron')
const path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os')
const {randomUUID}=require('node:crypto')
const {pathToFileURL}=require('node:url')
const {Store,probe}=require('./store.cjs')
const {demo,day}=require('./demo.cjs')
const {resolveIn,inside,relative,join,base,scan,exists,readSmall,publish,under,part}=require('./paths.cjs')
const {fingerprints,ensureDirectories,importOrLink,makeFile,moveBatch,undoMove,snippet,copyInto,saveVersion}=require('./files.cjs')
const {ledger,report,journalReport,deliver,backup}=require('./export.cjs')
const {readDocument,fillTemplate}=require('./documents.cjs')
const profile=process.env.MULU_TEST_DATA||path.join(app.getPath('appData'),'MuluDesk')
app.setPath('userData',profile)
app.setName('木录')
app.setAppUserModelId('org.muludesk.desktop')
const appFile=path.join(__dirname,'index.html')
const configPath=path.join(profile,'本机设置.json'),sampleRoot=path.join(profile,'体验空间')
let win,store,prefs={},initialMessage=''
const device=()=>prefs.device||os.hostname()
const current=()=>({...store.snapshot(),demo:store.root===sampleRoot,notice:initialMessage,
  settings:{theme:prefs.theme||'auto',name:device(),recent:prefs.recent||[],agent:prefs.agent?.space===store.space?prefs.agent.mode:'off',
  profile,agentCmd:process.execPath,agentScript:path.join(__dirname,'mcp.cjs'),version:app.getVersion()}})
const savePrefs=()=>publish(configPath,JSON.stringify(prefs,null,2),true)
async function setup(){
  await fs.mkdir(profile,{recursive:true})
  try{if(await exists(configPath))prefs=JSON.parse(await fs.readFile(configPath,'utf8'))}
  catch{initialMessage='本机设置无法读取。工作区数据仍保留在原目录。'}
  if(!prefs.device){prefs.device=os.hostname()+' · '+randomUUID().slice(0,4);await savePrefs()}
  if(prefs.last&&prefs.last!==sampleRoot){
    try{
      store=await Store.open(prefs.last,device())
      if(prefs.space&&store.space!==prefs.space) throw Error('目录中的工作区标识已变化')
    }catch(e){initialMessage='上次的资料目录暂时打不开，当前显示独立示例。'+e.message;store=null}
  }
  if(!store)store=await demo(sampleRoot,device())
}
async function confirm(title,message,detail,yes='确认'){
  const {response}=await dialog.showMessageBox(win,{title,type:'question',message,detail,buttons:[yes,'取消'],defaultId:1,cancelId:1,noLink:true})
  return response===0
}
async function chooseFolder(title,root) {
  const result=await dialog.showOpenDialog(win,{title,defaultPath:root,properties:['openDirectory','createDirectory']})
  return result.canceled?null:result.filePaths[0]
}
async function openSpace(request) {
  let s
  if(request.demo)s=await demo(sampleRoot,device())
  else{
    const known=prefs.recent?.find(x=>x.root===request.recent)
    const root=known?.root||await chooseFolder('选择网盘在本机的资料根目录')
    if(!root)return null
    const info=await probe(root)
    if(known&&info.space!==known.space)throw Error('该路径的工作区标识与之前不一致，请先检查网盘同步状态')
    if(info.newSpace){
      if(path.parse(info.root).root===info.root)throw Error('请选一个专用的资料文件夹，不要选整个磁盘')
      if(!await confirm('创建工作区','在此目录新建木录工作区？',info.root+'\n\n会建立「_木录数据」，以明文 JSON 保存项目、备注和历史。网盘会按你的设置同步这些记录。\n\n如果别的电脑已创建，请取消并等该文件夹完整同步后再打开。','新建工作区'))return null
    }
    s=await Store.open(info.root,device(),info.newSpace)
    prefs.recent=[{root:s.root,space:s.space},...(prefs.recent||[]).filter(r=>r.root!==s.root)].slice(0,8)
  }
  if(store.space!==s.space)prefs.agent=null
  prefs.last=s.root;prefs.space=s.space
  await savePrefs()
  store=s;initialMessage=''
  return current()
}
const safeName=s=>String(s).replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,100)
async function outputFile(title,name,ext){
  const result=await dialog.showSaveDialog(win,{title,defaultPath:safeName(name)+'.'+ext,filters:[{name:ext.toUpperCase(),extensions:[ext]}]})
  if(result.canceled)return null
  if(await exists(result.filePath))throw Error('为保护已有文件，请换一个文件名')
  return result.filePath
}
async function exported(s,a){
  const p=s.row(a.project)
  const [title,fileName,ext]=({
    ledger:['导出项目台账','项目台账_'+day(),'csv'],
    report:['导出项目过程记录',(p?.name||'')+'_过程记录','md'],
    journal:['导出项目动态小结',(p?.name||'')+'_项目动态','md'],
    note:['导出 Markdown 笔记',s.row(a.id)?.name,'md'],
    contacts:['导出通讯录','通讯录_'+day(),'csv'],
    library:['导出资料索引','资料索引_'+day(),'csv'],
    tasks:['导出待办清单','待办清单_'+day(),'csv'],
    deliver:['保存交付压缩包',a.name,'zip'],
    backup:['将备份保存到工作区以外','木录备份_'+day(),'zip'],
    image:['导出画布图片',p?.name+'_项目画布','png']
  })[a.type]||[]
  if(!ext)throw Error('未知的导出格式')
  const out=await outputFile(title,fileName,ext)
  if(!out)return null
  if(a.type==='deliver')await deliver(s,a,out)
  else if(a.type==='backup')await backup(s,out,a.includeFiles)
  else {
    let content
    const {csv}=require('./export.cjs')
    const all=s.rows()
    if(a.type==='ledger')content=ledger(all)
    if(a.type==='report')content=report(all,a.project)
    if(a.type==='journal')content=journalReport(all,a.project,s.snapshot().log)
    if(a.type==='note')content=s.row(a.id)?.body
    if(a.type==='contacts')content=csv([['姓名','单位','职务','分类','电话','邮件','备注'],...all.filter(r=>r.kind==='person').map(r=>[r.name,r.org,r.role,r.category,r.phone,r.email,r.body])])
    if(a.type==='library')content=csv([['名称','分类','类型','编号','状态','路径','实施日期','备注'],...all.filter(r=>r.kind==='item').map(r=>[r.name,r.category,r.type,r.code,r.status,r.path,r.effective,r.body])])
    if(a.type==='tasks')content=csv([['工作','项目','负责人','开始','截止','优先级','进度','状态','完成日期','关联文件'],...all.filter(r=>r.kind==='task'&&(!a.project||r.project===a.project)).map(r=>[r.name,s.row(r.project)?.name,r.owner,r.start,r.due,r.priority,r.progress,r.done?'已完成':'未完成',r.doneDate,r.path])])
    if(a.type==='image'){if(!a.png?.startsWith('data:image/png;base64,'))throw Error('图片格式无效');content=Buffer.from(a.png.split(',')[1],'base64')}
    await fs.writeFile(out,content,{flag:'wx'})
  }
  return {path:out,snapshot:current()}
}
async function importFiles(s,a,drop=false){
  let files=a.files
  if(!drop){
    const result=await dialog.showOpenDialog(win,{title:a.mode==='link'?'选择工作区内的文件':'选择文件，外部资料将复制到工作区',defaultPath:s.root,
      properties:a.mode==='folder'?['openDirectory']:['openFile',...(a.single?[]:['multiSelections'])]})
    if(result.canceled)return []
    files=result.filePaths
  }
  if(!files?.length)return []
  const directory=relative(a.directory||'')
  if(a.mode==='folder'){
    const out=[]
    for(const f of files){
      if(!inside(s.root,f))throw Error('项目目录需要放在同一同步根目录下，确保每台电脑都能找到')
      const rel=relative(path.relative(s.root,f))
      const abs=await resolveIn(s.root,rel)
      if(!(await fs.stat(abs)).isDirectory())throw Error('请拖入文件夹，不要拖入单个文件')
      if(!out.includes(rel))out.push(rel)
    }
    return out
  }
  if(a.mode==='link'&&files.some(f=>!inside(s.root,f)))throw Error('引用范围限于此工作区。可先使用「导入」复制到工作区')
  const copyCount=files.filter(f=>a.mode==='copy'||!inside(s.root,f)).length
  if(copyCount&&!await confirm('导入文件','将 '+copyCount+' 份文件复制到工作区？','目标目录：'+path.join(s.root,directory)+'\n\n保留源文件，同名不覆盖。网盘可能会同步这些文件。','复制'))return []
  return importOrLink(s.root,files,directory,a.mode==='copy')
}
async function saveChanges(s,a) {
  for(const c of a.changes){
    const d=c.data
    if(!d)continue
    const old=s.row(d.id)
    if(d.kind==='project'&&JSON.stringify(old?.roots)!==JSON.stringify(d.roots)){
      for(const r of d.roots)if(!old?.roots.includes(r)) {
        const abs=await resolveIn(s.root,r)
        if(!(await fs.stat(abs)).isDirectory())throw Error('项目关联的必须是目录')
      }
    }
    if(d.kind==='group'&&d.final&&!a.resolve&&!a.restore&&(old?.final!==d.final||a.certify)){
      const [f]=await fingerprints(s.root,[d.final],true)
      if(f.missing||f.dir)throw Error('定稿无法读取，请确认网盘已下载完整文件')
      d.versions=d.versions.map(v=>v.path===d.final?{...v,...f,certified:new Date().toISOString()}:v)
    }
    if(d.kind==='node'&&d.type==='file'&&d.path&&d.path!==old?.path){
      const [f]=await fingerprints(s.root,[d.path])
      if(!f.missing){d.size=f.size;d.mtime=f.mtime}
    }
  }
  await s.commit(a.changes,a.label,!!a.resolve)
  return current()
}
async function dispatch(action,a) {
  const s=store
  if(action==='boot')return current()
  if(action==='space')return openSpace(a)
  if(a.space!==s.space)throw Error('工作区已切换，请刷新')
  switch(action){
    case 'snapshot':await s.refresh(!!a.full);return !a.full&&s.stamp===a.stamp?null:current()
    case 'history':return {versions:s.history(a.id),heads:s.heads(a.id)}
    case 'save':return saveChanges(s,a)
    case 'scan':return scan(s.root,a.folders||[''],{recursive:!!a.recursive,dirsOnly:a.dirsOnly,limit:Math.min(a.limit||30000,150000)})
    case 'stats':return fingerprints(s.root,a.paths,a.full)
    case 'choose':return importFiles(s,a)
    case 'drop':return importFiles(s,a,true)
    case 'copy':return copyInto(s.root,await Promise.all(a.paths.map(p=>resolveIn(s.root,p))),a.directory)
    case 'mkdir':await ensureDirectories(s.root,a.paths);return true
    case 'newFile':{
      if(!/\.(txt|md|csv)$/i.test(a.path))throw Error('请使用 txt、md 或 csv 扩展名')
      return makeFile(s.root,a.path,String(a.body||''))
    }
    case 'paste':{
      const img=clipboard.readImage()
      if(img.isEmpty())throw Error('剪贴板中没有图片')
      await ensureDirectories(s.root,['画布附件'])
      return makeFile(s.root,'画布附件/'+randomUUID()+'.png',img.toPNG())
    }
    case 'template':{
      const item=s.row(a.item),p=s.row(a.project)
      if(item?.kind!=='item'||p?.kind!=='project'||!a.name.toLowerCase().endsWith('.docx'))throw Error('需要项目及 DOCX 模板')
      const raw=await readSmall(await resolveIn(s.root,item.path),32*1024*1024)
      const fields={...p.custom,'项目名称':p.name,'项目编号':p.code,'委托单位':p.client,'项目地点':p.address,'负责人':p.owner,'阶段':p.stage,'开始日期':p.start,'截止日期':p.due,'日期':day()}
      return makeFile(s.root,join(p.roots[0],part(a.name)),fillTemplate(raw,fields))
    }
    case 'move':await moveBatch(s,a.moves,a.label||'移动文件');return current()
    case 'undo':await undoMove(s,a.id);return current()
    case 'saveVersion':{const r=await saveVersion(s,a.project,a.path,a.note);return {path:r.path,snapshot:current()}}
    case 'doc':return readDocument(s.root,a.path)
    case 'binary':return readSmall(await resolveIn(s.root,a.path,{allowRoot:false}),Math.min(128*1024*1024,a.limit||80*1024*1024))
    case 'chunk':return snippet(s.root,a.path,a.start,a.length)
    case 'thumb':{
      const file=await resolveIn(s.root,a.path)
      if(!/\.(png|jpg|jpeg|gif|webp|bmp|tiff?|pdf|docx|pptx|xlsx|dwg|mp4|mov)$/i.test(file))return null
      try{return (await nativeImage.createThumbnailFromPath(file,{width:220,height:150})).toDataURL()}catch{return null}
    }
    case 'open':{
      const file=await resolveIn(s.root,a.path)
      if(a.reveal){shell.showItemInFolder(file);return true}
      if(!(await fs.stat(file)).isDirectory()&&!/\.(txt|md|pdf|docx?|xlsx?|pptx?|csv|jpg|jpeg|png|bmp|gif|tiff?|webp|dwg|dxf|wps|zip|7z|json|geojson|kml|kmz|shp|mp3|mp4|mov|mkv|wav|svg|psd|obj|stl|fbx|odt|ods|odp)$/i.test(file)){
        shell.showItemInFolder(file);return true
      }
      const error=await shell.openPath(file)
      if(error)throw Error(error)
      return true
    }
    case 'url':{
      const url=new URL(a.url)
      if(!['https:','http:'].includes(url.protocol))throw Error('仅支持网站链接')
      if(await confirm('访问外部网站','在默认浏览器打开？',url.href,'打开'))await shell.openExternal(url.href)
      return true
    }
    case 'clipboard':clipboard.writeText(String(a.text));return true
    case 'export':return exported(s,a)
    case 'settings':{
      if(a.theme){prefs.theme=a.theme;syncWindowChrome()}
      if(a.device?.trim()){prefs.device=a.device.trim().slice(0,60);s.device=prefs.device}
      if(['read','write','off'].includes(a.agent)){
        if(a.agent!=='off'&&!await confirm('连接本地智能体','允许本机启动的 MCP 客户端'+(a.agent==='write'?'读写工作区记录':'读取工作区')+'？','授权范围：'+s.root+'\n客户端可把读取到的内容交给其模型。只将配置提供给可信工具。','允许'))return current()
        prefs.agent={root:s.root,space:s.space,mode:a.agent}
      }
      await savePrefs()
      return current()
    }
    case 'remind':{
      const t=s.row(a.id)
      if(t?.kind==='task'&&Notification.isSupported()){
        const n=new Notification({title:'木录 · 待办提醒',body:t.name+'  '+(t.due||'')+' '+(t.time||'')})
        n.on('click',()=>{win.show();win.focus();win.webContents.send('nav',{page:'tasks',id:t.id})})
        n.show()
      }
      return true
    }
    case 'window':{
      if(!win||win.isDestroyed())return {maximized:false,focused:true}
      if(a.op==='minimize')win.minimize()
      else if(a.op==='maximize')win.isMaximized()?win.unmaximize():win.maximize()
      else if(a.op==='close')win.close()
      return {maximized:win.isMaximized(),focused:win.isFocused()}
    }
    default:throw Error('未识别的操作')
  }
}
const railColors={light:'#f3f4f6',sage:'#eef1ea',sakura:'#f6f0f2',dark:'#121316',dusk:'#10141e'}
function railColorFor(mode){
  const key=!mode||mode==='auto'?(nativeTheme.shouldUseDarkColors?'dark':'light'):mode
  return railColors[key]||railColors.light
}
function syncWindowChrome(){
  if(!win||win.isDestroyed())return
  try{win.setBackgroundColor(railColorFor(prefs.theme))}catch{}
}
async function launch(){
  await setup()
  session.defaultSession.setPermissionRequestHandler((_wc,_perm,cb)=>cb(false))
  session.defaultSession.setPermissionCheckHandler(()=>false)
  session.defaultSession.webRequest.onBeforeRequest((details,cb)=>{
    const url=details.url
    cb({cancel:/^(https?|wss?|ftp):/.test(url)})
  })
  Menu.setApplicationMenu(null)
  win=new BrowserWindow({width:1430,height:920,minWidth:1020,minHeight:680,show:false,backgroundColor:railColorFor(prefs.theme),
    titleBarStyle:'hidden',title:'木录',icon:path.join(__dirname,'logo.png'),
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,spellcheck:false,webviewTag:false}})
  const sendWinState=()=>{if(win&&!win.isDestroyed())win.webContents.send('win-state',{maximized:win.isMaximized(),focused:win.isFocused()})}
  win.on('maximize',sendWinState)
  win.on('unmaximize',sendWinState)
  win.on('focus',sendWinState)
  win.on('blur',sendWinState)
  nativeTheme.on('updated',()=>{if(!prefs.theme||prefs.theme==='auto')syncWindowChrome()})
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',e=>e.preventDefault())
  win.webContents.on('will-attach-webview',e=>e.preventDefault())
  ipcMain.handle('mulu',async(event,action,args)=>{
    try{
      if(event.sender!==win.webContents||event.senderFrame?.url!==pathToFileURL(appFile).href)throw Error('来源无效')
      return {value:await dispatch(action,args)}
    }catch(e){return {error:e.code==='ENOENT'?'未找到文件或目录，请检查网盘是否已同步。'+(e.path||''):e.code==='EEXIST'?'同名文件已存在，没有覆盖。':e.message}}
  })
  win.once('ready-to-show',()=>win.show())
  await win.loadFile(appFile)
}
if(!app.requestSingleInstanceLock())app.quit()
else {
  app.on('second-instance',()=>{if(win){win.restore();win.focus()}})
  app.whenReady().then(launch).catch(e=>{dialog.showErrorBox('木录启动失败',e.message);app.quit()})
  app.on('window-all-closed',()=>app.quit())
}
