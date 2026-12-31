'use strict'
const {app,BrowserWindow,Menu,dialog,ipcMain,shell,session,safeStorage,nativeImage,nativeTheme,Notification,clipboard}=require('electron')
const path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os')
const {randomUUID}=require('node:crypto')
const {pathToFileURL}=require('node:url')
const {Store,probe}=require('./store.cjs')
const {demo,day}=require('./demo.cjs')
const {resolveIn,inside,relative,join,base,scan,exists,readSmall,publish,under,part,ignored,digest,batch}=require('./paths.cjs')
const {fingerprints,ensureDirectories,importOrLink,makeFile,moveBatch,undoMove,snippet,copyInto,saveVersion}=require('./files.cjs')
const {ledger,report,journalReport,deliver,backup}=require('./export.cjs')
const {readDocument,documentBytes,fillTemplate}=require('./documents.cjs')
const knowledge=require('./knowledge-store.cjs')
const {vault}=require('./obsidian.cjs')
const revisions=require('./revisions.cjs')
const {RevisionMonitor}=require('./revision-monitor.cjs')
const {toPdf}=require('./office.cjs')
const {libraryConfig,libraryTypes,typeOf}=require('./library.cjs')
const {createCloud}=require('./cloud/index.cjs')
const profile=process.env.MULU_TEST_DATA||path.join(app.getPath('appData'),'MuluDesk')
app.setPath('userData',profile)
app.setName('木录')
app.setAppUserModelId('org.muludesk.desktop')
const appFile=path.join(__dirname,'index.html')
const configPath=path.join(profile,'本机设置.json'),sampleRoot=path.join(profile,'体验空间')
let win,store,monitor,cloud,prefs={},initialMessage=''
function announce(s,update){
  if(store===s&&win&&!win.isDestroyed())win.webContents.send('file-revision',{space:s.space,...update})
}
function startMonitor(){
  monitor?.close()
  const s=store
  monitor=prefs.autoHistory===false?null:new RevisionMonitor(s,event=>announce(s,event))
}
async function track(s,rel,label,strict=false){
  if(prefs.autoHistory===false||!rel)return
  const before=s.stamp
  try{
    await revisions.capture(s,rel,{auto:true,label,source:'operation',repair:strict})
    if(s.stamp!==before&&store===s){monitor?.sync();announce(s,{path:rel})}
  }catch(e){
    if(strict)throw e
    announce(s,{path:rel,error:e.message})
  }
}
async function trackMany(s,paths,label){
  if(prefs.autoHistory===false||!paths.length)return paths
  if(paths.length===1){if(revisions.isDocument(paths[0]))await track(s,paths[0],label);return paths}
  try{
    const result=await revisions.captureBatch(s,paths,{label})
    if(result.recorded&&store===s){monitor?.sync();announce(s,{path:paths[0]})}
    if(result.errors.length)announce(s,{path:result.errors[0].path,error:result.errors[0].error+'（共 '+result.errors.length+' 份未记录）'})
  }catch(e){announce(s,{path:label,error:e.message})}
  return paths
}
async function bytesFor(s,a,limit=128*1024*1024){
  if(a.ref)return revisions.revisionBytes(s,a.ref,limit)
  return readSmall(await resolveIn(s.root,a.path,{allowRoot:false}),limit)
}
const extensionFor=(s,a)=>path.extname(a.ref?revisions.reference(s,a.ref).path:a.path).toLowerCase()
const device=()=>prefs.device||os.hostname()
const current=()=>({...store.snapshot(),demo:store.root===sampleRoot,notice:initialMessage,
  settings:{autoHistory:prefs.autoHistory!==false,theme:prefs.theme||'auto',name:device(),recent:prefs.recent||[],agent:prefs.agent?.space===store.space?prefs.agent.mode:'off',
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
    const restored=request.restored?cloud?.lastRestored():null
    const root=restored||known?.root||await chooseFolder('选择网盘在本机的资料根目录')
    if(!root)return null
    const info=await probe(root)
    if(!restored&&known&&info.space!==known.space)throw Error('该路径的工作区标识与之前不一致，请先检查网盘同步状态')
    if(info.newSpace){
      if(path.parse(info.root).root===info.root)throw Error('请选一个专用的资料文件夹，不要选整个磁盘')
      if(!await confirm('创建工作区','在此目录新建木录工作区？',info.root+'\n\n会建立「_木录数据」，以明文 JSON 保存项目、备注和历史。网盘会按你的设置同步这些记录。\n\n如果别的电脑已创建，请取消并等该文件夹完整同步后再打开。','新建工作区'))return null
    }
    s=await Store.open(info.root,device(),info.newSpace)
    prefs.recent=[{root:s.root,space:s.space},...(prefs.recent||[]).filter(r=>r.root!==s.root)].slice(0,8)
  }
  await monitor?.flush()
  if(store.space!==s.space)prefs.agent=null
  prefs.last=s.root;prefs.space=s.space
  await savePrefs()
  store=s;initialMessage='';startMonitor()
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
  if(a.type==='original'){
    const entry=revisions.reference(s,a.ref),ext=path.extname(entry.path).slice(1)
    if(!ext||!/^[a-z0-9]{1,16}$/i.test(ext))throw Error('无法确定原件扩展名')
    const out=await outputFile('导出历史原件',path.basename(entry.path,'.'+ext)+'_'+a.ref.rev.slice(0,8),ext)
    if(!out)return null
    await revisions.exportRevision(s,a.ref,out)
    return {path:out,snapshot:current()}
  }
  const [title,fileName,ext]=({
    reportDiff:['导出高亮差异',a.name,'html'],
    patch:['导出文本差异',a.name,'diff'],
    fileLog:['导出文件版本记录',base(a.path||'文件')+'_版本记录','csv'],
    printed:['另存打印版式',a.name,'pdf'],
    ledger:['导出项目台账','项目台账_'+day(),'csv'],
    report:['导出项目过程记录',(p?.name||'')+'_过程记录','md'],
    journal:['导出项目动态小结',(p?.name||'')+'_项目动态','md'],
    noteWord:['导出 Word 文档',s.row(a.id)?.name,'docx'],
    notePdf:['导出 PDF 文档',s.row(a.id)?.name,'pdf'],
    noteZip:['导出 Markdown 和附件',s.row(a.id)?.name,'zip'],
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
    if(a.type==='fileLog'){
      const h=await revisions.timeline(s,a.path)
      content=csv([['版本','修订号','上一修订','记录时间','设备','操作','说明','原件路径','字节数','SHA-256','恢复来源'],...h.versions.map(v=>
        ['V'+v.number,v.rev,v.parents.join('、'),v.at,v.device,v.label,v.note,v.path,v.missing?'':v.size,v.missing?'':v.hash,v.restoredFrom])])
    }
    if(a.type==='reportDiff'||a.type==='patch'){
      const {reportHTML,textPatch}=require('./comparison.cjs')
      content=a.type==='patch'?textPatch(a):reportHTML(a)
    }
    if(a.type==='printed'){
      if(!(a.bytes instanceof Uint8Array)||a.bytes.length>128*1024*1024||Buffer.from(a.bytes.subarray(0,5)).toString()!=='%PDF-')throw Error('打印版式无效')
      content=a.bytes
    }
    if(a.type==='ledger')content=ledger(all)
    if(a.type==='report')content=report(all,a.project)
    if(a.type==='journal')content=journalReport(all,a.project,s.snapshot().log)
    if(['noteWord','notePdf','noteZip'].includes(a.type))content=await require('./knowledge-export.cjs').exportNote(s,a.id,a.type,{BrowserWindow,nativeImage})
    if(a.type==='note')content=s.row(a.id)?.body
    if(a.type==='contacts')content=csv([['姓名','单位','职务','分类','电话','邮件','备注'],...all.filter(r=>r.kind==='person').map(r=>[r.name,r.org,r.role,r.category,r.phone,r.email,r.body])])
    if(a.type==='library'){
      const types=libraryTypes(all),name=id=>s.row(id)?.name||''
      const extra=[...new Set(all.filter(r=>r.kind==='item').flatMap(r=>Object.keys(r.fields||{})))]
      content=csv([['名称','类型','分类','编号','状态','替代为','发布单位或来源','实施/采集日期','标签','地址','关联项目','路径','备注',...extra],
        ...all.filter(r=>r.kind==='item').map(r=>[r.name,typeOf(r,types)?.name||r.type,r.category,r.code,r.status,name(r.replacement),r.source,r.effective,r.tags,r.address,
          (r.projects||[]).map(name).filter(Boolean).join('、'),r.path,r.body,...extra.map(k=>r.fields?.[k])])])
    }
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
  const directory=a.mode==='attachment'?'知识库附件/'+randomUUID():relative(a.directory||'')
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
  const copy=a.mode==='copy'||a.mode==='attachment'
  const copyCount=files.filter(f=>copy||!inside(s.root,f)).length
  if(copyCount&&!await confirm('导入文件','将 '+copyCount+' 份文件复制到工作区？','目标目录：'+path.join(s.root,directory)+'\n\n保留源文件，同名不覆盖。网盘可能会同步这些文件。','复制'))return []
  const result=await importOrLink(s.root,files,directory,copy)
  if(copyCount)await trackMany(s,result,'导入文件')
  return result
}
// 资料库导入分两步：先列出候选（只给界面令牌，不暴露任意路径操作），确认后再移动或复制进资料库文件夹。
let picked={files:new Map(),dirs:[]}
async function libraryPick(s,a){
  let files=a.files
  if(!files){
    const result=await dialog.showOpenDialog(win,{title:a.mode==='folder'?'选择要收进资料库的文件夹':'选择要收进资料库的文件',defaultPath:s.root,
      properties:a.mode==='folder'?['openDirectory']:['openFile','multiSelections']})
    if(result.canceled)return []
    files=result.filePaths
  }
  picked={files:new Map(),dirs:[]}
  const out=[],queue=(files||[]).map(f=>({abs:f,hint:path.basename(f)}))
  while(queue.length&&out.length<3000){
    const {abs,hint}=queue.shift()
    let st
    try{st=await fs.lstat(abs)}catch{continue}
    if(st.isSymbolicLink()||ignored(path.basename(abs)))continue
    if(st.isDirectory()){
      if(!inside(s.root,abs))picked.dirs.push(abs)
      for(const name of (await fs.readdir(abs)).sort())queue.push({abs:path.join(abs,name),hint:hint+'/'+name})
      continue
    }
    if(!st.isFile())continue
    const real=await fs.realpath(abs)
    let rel=''
    if(inside(s.root,real)){
      try{rel=relative(path.relative(s.root,real),false)}catch{continue}
    }
    const token=randomUUID()
    picked.files.set(token,{abs:real,rel,size:st.size})
    out.push({token,name:path.basename(abs),hint:hint.replaceAll('\\','/'),rel,external:!rel,size:st.size})
  }
  if(a.hash!==false)await batch(out,4,async f=>{try{f.hash=await digest(picked.files.get(f.token).abs)}catch{}})
  return out
}
async function libraryPlace(s,a){
  const placed=[],errors=[],move=a.mode==='move'
  for(const {token,dir} of a.items||[]){
    const p=picked.files.get(token)
    if(!p){errors.push('选择已过期，请重新导入');continue}
    if(p.rel){placed.push({token,path:p.rel});continue}
    const name=path.basename(p.abs)
    try{
      const folder=relative(dir,false)
      await ensureDirectories(s.root,[folder])
      const dot=name.lastIndexOf('.'),stemName=dot>0?name.slice(0,dot):name,suffix=dot>0?name.slice(dot):''
      let rel,dest
      for(let n=1;n<1000;n++){
        rel=join(folder,n===1?name:stemName+' ('+n+')'+suffix)
        dest=await resolveIn(s.root,rel,{missing:true,allowRoot:false})
        if(!await exists(dest))break
        dest=null
      }
      if(!dest)throw Error('没有可用的文件名')
      const st=await fs.stat(p.abs)
      if(st.size!==p.size)throw Error('选择后文件已变化')
      if(move){
        try{await fs.rename(p.abs,dest)}
        catch(e){
          if(e.code!=='EXDEV')throw e
          await fs.copyFile(p.abs,dest,fs.constants.COPYFILE_EXCL)
          if((await fs.stat(dest)).size!==st.size){await fs.unlink(dest).catch(()=>{});throw Error('复制不完整，原文件未动')}
          await fs.unlink(p.abs)
        }
      }else await fs.copyFile(p.abs,dest,fs.constants.COPYFILE_EXCL)
      picked.files.set(token,{...p,abs:dest,rel})
      placed.push({token,path:rel})
    }catch(e){errors.push(name+'：'+(e.code==='EBUSY'||e.code==='EPERM'?'文件正被其他程序占用':e.message))}
  }
  // 移动整个文件夹后，删掉已经空了的原文件夹（只删空目录）。
  if(move)for(const d of [...picked.dirs].reverse())await fs.rmdir(d).catch(()=>{})
  await trackMany(s,placed.map(f=>f.path),'收进资料库')
  return {placed,errors}
}
async function libraryTrash(s,a){
  const folder=libraryConfig(s.rows()).folder
  let n=0
  for(const p of a.paths||[]){
    if(!under(p,folder)||p.toLowerCase()===folder.toLowerCase())continue
    if(s.rows().some(r=>r.kind==='item'&&r.path===p&&!(a.ids||[]).includes(r.id)))continue
    if(revisions.isDocument(p))await track(s,p,'移到回收站前保留')
    try{await shell.trashItem(await resolveIn(s.root,p,{allowRoot:false}));n++}catch{}
  }
  return n
}
async function saveChanges(s,a) {
  for(const c of a.changes){
    const d=c.data
    if(d?.kind==='fileRevision'||s.row(c.id||d?.id)?.kind==='fileRevision'){
      const existing=s.heads(d?.id).some(h=>JSON.stringify(s.versions.get(d?.id)?.get(h)?.data)===JSON.stringify(d))
      if(!a.resolve||!existing||s.heads(d.id).length<2)throw Error('请从文件历史管理原件版本')
      await revisions.checkedBlob(s,d)
    }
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
  for(const {data} of a.changes)if(data?.kind==='group'&&!a.restore&&!a.resolve)
    await trackMany(s,data.versions.map(v=>v.path),'登记文件版本')
  return current()
}
async function dispatch(action,a) {
  const s=store
  if(action==='boot')return current()
  if(action==='space')return openSpace(a)
  if(a.space!==s.space)throw Error('工作区已切换，请刷新')
  switch(action){
    case 'snapshot':await s.refresh(!!a.full);return !a.full&&s.stamp===a.stamp?null:current()
    case 'cloud':return cloud.handle(a,{space:s.space,chooseFolder,confirm})
    case 'history':return {versions:s.history(a.id),heads:s.heads(a.id)}
    case 'save':return saveChanges(s,a)
    case 'vault':return vault(s,a,{prefs,savePrefs,chooseFolder,profile,confirm,shell,track:(p,label)=>track(s,p,label,true)})
    case 'noteBin':await s.refresh();return knowledge.bin(s)
    case 'noteRestore':await knowledge.undelete(s,a.id);return current()
    case 'noteImport':{
      const picked=await dialog.showOpenDialog(win,a.folder?{title:'选择 Obsidian 仓库或 Markdown 文件夹',properties:['openDirectory']}:
        {title:'导入 Markdown 文件',properties:['openFile','multiSelections'],filters:[{name:'Markdown',extensions:['md','markdown']}]})
      if(picked.canceled||!picked.filePaths.length)return null
      const result=await knowledge.importPages(s,a.folder?{folder:picked.filePaths[0]}:{files:picked.filePaths},confirm)
      return result&&{...result,snapshot:current()}
    }
    case 'fileHistory':return revisions.timeline(s,a.path)
    case 'recordMany':{
      if(!Array.isArray(a.paths)||!a.paths.length||a.paths.length>30000)throw Error('请选择 1 至 30000 份文件')
      const result=await revisions.captureBatch(s,a.paths,{manual:true})
      monitor?.sync()
      return {snapshot:current(),...result}
    }
    case 'recordFile':
    case 'restoreFile':
    case 'watchFile':{
      if(action==='recordFile')await revisions.capture(s,a.path,{note:a.note,source:'manual',label:'手动保存版本'})
      if(action==='restoreFile')await revisions.restore(s,a)
      if(action==='watchFile')await revisions.setTracking(s,a.path,!!a.tracking)
      monitor?.sync()
      return {snapshot:current(),history:await revisions.timeline(s,a.path)}
    }
    case 'wordChanges':return require('./word-changes.cjs').wordChanges(await bytesFor(s,a))
    case 'officePdf':return toPdf(await bytesFor(s,a),extensionFor(s,a))
    case 'scan':return scan(s.root,a.folders||[''],{recursive:!!a.recursive,dirsOnly:a.dirsOnly,limit:Math.min(a.limit||30000,150000)})
    case 'stats':return fingerprints(s.root,a.paths,a.full)
    case 'choose':return importFiles(s,a)
    case 'drop':return a.mode==='library'?libraryPick(s,{files:a.files,hash:true}):importFiles(s,a,true)
    case 'libraryPick':return libraryPick(s,a)
    case 'libraryPlace':return libraryPlace(s,a)
    case 'libraryTrash':return libraryTrash(s,a)
    case 'copy':return trackMany(s,await copyInto(s.root,await Promise.all(a.paths.map(p=>resolveIn(s.root,p))),a.directory),'复制文件')
    case 'mkdir':await ensureDirectories(s.root,a.paths);return true
    case 'newFile':{
      if(!/\.(txt|md|csv)$/i.test(a.path))throw Error('请使用 txt、md 或 csv 扩展名')
      const created=await makeFile(s.root,a.path,String(a.body||''))
      await track(s,created,'新建文件')
      return created
    }
    case 'paste':{
      const img=clipboard.readImage()
      if(img.isEmpty())throw Error('剪贴板中没有图片')
      const dir=a.note?'知识库附件':'画布附件'
      await ensureDirectories(s.root,[dir])
      return makeFile(s.root,dir+'/'+randomUUID()+'.png',img.toPNG())
    }
    case 'template':{
      const item=s.row(a.item),p=s.row(a.project)
      if(item?.kind!=='item'||p?.kind!=='project'||!a.name.toLowerCase().endsWith('.docx'))throw Error('需要项目及 DOCX 模板')
      const raw=await readSmall(await resolveIn(s.root,item.path),32*1024*1024)
      const fields={...p.custom,'项目名称':p.name,'项目编号':p.code,'委托单位':p.client,'项目地点':p.address,'负责人':p.owner,'阶段':p.stage,'开始日期':p.start,'截止日期':p.due,'日期':day()}
      const created=await makeFile(s.root,join(p.roots[0],part(a.name)),fillTemplate(raw,fields))
      await track(s,created,'由模板生成')
      return created
    }
    case 'move':{
      await trackMany(s,a.moves.filter(m=>revisions.isDocument(m.from)).map(m=>m.from),'移动前保留')
      await moveBatch(s,a.moves,a.label||'移动文件');monitor?.sync();return current()
    }
    case 'undo':await undoMove(s,a.id);monitor?.sync();return current()
    case 'saveVersion':{
      const r=await saveVersion(s,a.project,a.path,a.note)
      await trackMany(s,[a.path,r.path],'存为版本副本')
      return {path:r.path,snapshot:current()}
    }
    case 'doc':return a.ref?documentBytes(await bytesFor(s,a,48*1024*1024),extensionFor(s,a)):readDocument(s.root,a.path)
    case 'binary':return bytesFor(s,a,Math.min(128*1024*1024,a.limit||80*1024*1024))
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
      if(revisions.isDocument(a.path)&&(await fs.stat(file)).isFile())await track(s,a.path,'打开编辑前保留')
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
      if(typeof a.autoHistory==='boolean'){prefs.autoHistory=a.autoHistory;startMonitor()}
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
  startMonitor()
  // 网盘备份使用独立的非持久 session：不触发 defaultSession 的离线拦截，同时继承 Windows 系统代理。
  const cloudSession=session.fromPartition('mulu-cloud',{cache:false})
  cloud=createCloud({
    profile,appDir:__dirname,safeStorage,shell,
    fetch:(...args)=>cloudSession.fetch(...args),
    getStore:()=>store,isDemo:()=>store?.root===sampleRoot,
    prefs:()=>prefs,savePrefs,
    send:(ch,data)=>{if(win&&!win.isDestroyed())win.webContents.send(ch,data)},
    notify:(title,body)=>{
      if(!Notification.isSupported())return
      const n=new Notification({title,body})
      n.on('click',()=>{win?.show();win?.focus();win?.webContents.send('nav',{page:'sync',tab:'backup'})})
      n.show()
    },
    version:app.getVersion(),device
  })
  await cloud.init()
  let closing=false
  app.on('before-quit',event=>{
    if(cloud?.busy()&&!closing){
      const choice=dialog.showMessageBoxSync(win,{type:'warning',message:'网盘备份或恢复正在进行',detail:'现在退出将中断当前传输，未完成的备份不会损坏云端已有快照。',buttons:['继续等待','中断并退出'],defaultId:0,cancelId:0})
      if(choice!==1){event.preventDefault();return}
      cloud.cancelAll()
    }else cloud?.cancelAll()
    if(!monitor||closing)return
    if(!monitor.timers.size&&!monitor.inFlight.size){monitor.close();return}
    event.preventDefault();closing=true
    monitor.flush().catch(()=>{}).finally(()=>{monitor.close();app.quit()})
  })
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
  win.webContents.on('will-prevent-unload',e=>{
    const choice=dialog.showMessageBoxSync(win,{type:'warning',message:'知识页仍有未保存的修改',detail:'可以返回编辑，按 Ctrl+S 保存。',buttons:['返回编辑','放弃未保存的修改'],defaultId:0,cancelId:0})
    if(choice===1)e.preventDefault()
    else if(closing){closing=false;startMonitor()}
  })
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
