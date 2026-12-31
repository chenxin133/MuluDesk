import React,{useState,useEffect,useCallback,useMemo,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {AppContext,useApp,Icon,Btn,Badge,Blank,Modal,Msg,Search,Tabs,Check,Prompt,Confirm,Loader,day,time,cx,match,matchText,byDate,basename,ext,uid,label,PathLink,Avatar,taskLate} from './kit'
import {Workbench,ReviewsOverview} from './workbench'
import {Projects,Project,ProjectEditor} from './projects'
import {Tasks,TaskEditor,ReviewEditor} from './tasks'
import {Resources,ItemEditor,People,PersonEditor,Desk} from './resources'
import {Notes} from './knowledge'
import {NoteEditor} from './note-editor'
import {History,Sync,Settings,Agent} from './settings'
import {GeoMap} from './map'
import {Preview} from './preview'
import {FileHistory} from './file-history'
import './style.css'

let space=''
async function api(action,args={}){
  const result=await window.mulu.call(action,{...args,space})
  if(result.error)throw Error(result.error)
  return result.value
}
const navGroups=[
  [
    ['home','工作台','LayoutGrid'],
    ['projects','项目','Folder'],
    ['tasks','待办','CircleCheck']
  ],
  [
    ['notes','知识库','FileText'],
    ['library','资料库','Archive'],
    ['people','通讯录','Users'],
    ['map','地图','Map']
  ],
  [
    ['reviews','审查','ClipboardCheck'],
    ['sync','同步','History'],
    ['agent','智能体','Sparkles']
  ]
]
const nav=navGroups.flat()
const pages=[...nav,['desk','案头','Inbox'],['settings','设置','Settings']]
const themeList=[['auto','跟随系统','Monitor'],['light','明亮','Sun'],['sage','护眼','Leaf'],['sakura','晨樱','Flower2'],['dark','深色','Moon'],['dusk','暮山','CloudMoon']]
const themeNames=Object.fromEntries(themeList.map(([k,v])=>[k,v]))
function resolveTheme(mode){
  if(!mode||mode==='auto')return window.matchMedia?.('(prefers-color-scheme: dark)').matches?'dark':'light'
  return mode
}

function GlobalSearch(){
  const {db,one,call,close,go,edit,preview}=useApp()
  const [q,query]=useState(''),[files,set]=useState([]),[loading,mark]=useState(false),[err,error]=useState('')
  const [mode,choose]=useState('all')
  useEffect(()=>{
    if(!q.trim()){set([]);return}
    let stop=false
    const timer=setTimeout(async()=>{
      mark(true);error('')
      try{
        const list=await call('scan',{folders:[''],recursive:true,limit:150000})
        if(!stop){set(list.files);if(list.truncated)error('仅检索前 150000 项文件和目录')}
      }catch(e){if(!stop)error(e.message)}
      finally{if(!stop)mark(false)}
    },320)
    return ()=>{stop=true;clearTimeout(timer)}
  },[!!q.trim()])
  const hits=db.rows.filter(r=>!['layout','fileAction','fileRevision'].includes(r.kind)&&!(r.kind==='template'&&r.usage)&&match(r,q)).sort(byDate).slice(0,q?60:8)
  const matches=files.filter(f=>matchText(f.path,q)).slice(0,100)
  function reveal(r){
    close()
    if(r.kind==='project')go('project',{pid:r.id})
    else if(r.kind==='note')go('notes',{id:r.id})
    else if(['task','item','person','review'].includes(r.kind))edit(r.kind,r)
    else if(r.project&&one(r.project))go('project',{pid:r.project,tab:['group','delivery'].includes(r.kind)?'versions':'board'})
    else if(r.kind==='inbox')go('desk')
    else if(r.path)preview(r.path)
  }
  return <Modal title="全局搜索" width={730} footer={false}><div className="flow">
    <Search autoFocus value={q} onChange={query} placeholder="多词空格分隔，!词排除（如：方案 报告 !草稿）…"/>
    <Tabs value={mode} onChange={choose} items={[['all','全部'],['rows','记录'],['files','文件']]}/>
    {!q&&<small>最近编辑</small>}
    {mode!=='files'&&hits.map(r=><button type="button" className="result row" key={r.id} onClick={()=>reveal(r)}><Badge>{label[r.kind]||r.kind}</Badge><b className="grow truncate">{r.name}</b><small>{one(r.project)?.name}</small></button>)}
    {mode!=='rows'&&q&&<>
      {loading&&<Loader/>}{err&&<Msg tone="warning">{err}</Msg>}
      {matches.map(f=><button type="button" className="result row" key={f.path} onClick={()=>{close();f.dir?call('open',{path:f.path}):preview(f.path)}}><Icon name={f.dir?'Folder':'FileText'}/><span className="truncate grow">{f.path}</span><small>{time(f.mtime)}</small></button>)}
    </>}
    {!loading&&q&&(!matches.length||mode==='rows')&&(!hits.length||mode==='files')&&<Blank title="没有匹配结果"/>}
  </div></Modal>
}
function WorkspaceDialog(){
  const {db,switchSpace}=useApp()
  return <Modal title="切换工作区" subtitle="选择网盘同步到本机的根目录，每台电脑的绝对路径可以不同。" footer={false} width={630}>
    <div className="flow"><Msg>第一台电脑只需创建一次。第二台电脑请先确认「_木录数据」已完整同步，再选择包含它的上一级目录。不要分别创建两个工作区。</Msg>
      <Btn icon="FolderOpen" kind="primary" onClick={()=>switchSpace({})}>选择本机同步目录</Btn>
      {!!db.settings.recent.length&&<h3>最近打开</h3>}{db.settings.recent.map(r=><button type="button" key={r.root} className="result row" onClick={()=>switchSpace({recent:r.root})}><Icon name="Folder"/><span className="grow truncate">{r.root}</span>{r.space===db.space&&<Badge tone="green">当前</Badge>}</button>)}
      <button type="button" className="result row" onClick={()=>switchSpace({demo:true})}><Icon name="FlaskConical"/><span className="grow">独立体验空间</span>{db.demo&&<Badge>当前</Badge>}</button>
    </div>
  </Modal>
}
function ReminderBell(){
  const {db,get,projects,save,go,edit}=useApp()
  const [open,setOpen]=useState(false)
  const boxRef=useRef(null)
  useEffect(()=>{
    if(!open)return
    const onDown=e=>{if(boxRef.current&&!boxRef.current.contains(e.target))setOpen(false)}
    const onKey=e=>{if(e.key==='Escape')setOpen(false)}
    document.addEventListener('pointerdown',onDown)
    window.addEventListener('keydown',onKey)
    return ()=>{document.removeEventListener('pointerdown',onDown);window.removeEventListener('keydown',onKey)}
  },[open])
  const today=day()
  const activeIds=new Set(projects.filter(p=>!p.archived).map(p=>p.id))
  const urgent=get('task').filter(t=>!t.done&&(!t.project||activeIds.has(t.project))&&(taskLate(t)||t.due===today))
  const pendingRev=get('review').filter(r=>['待审','需复审'].includes(r.result))
  const syncAlerts=db.conflicts.length+db.issues.length
  const total=urgent.length+pendingRev.length+syncAlerts
  return <div className="anchor" ref={boxRef}>
    <button type="button" className={cx('bell-btn row gap5',total>0&&'has-alert')} aria-label="提醒中心" aria-expanded={open} title="提醒中心" onClick={()=>setOpen(v=>!v)}>
      <Icon name="Bell" size={15}/>{total>0&&<span className="counter red">{total}</span>}
    </button>
    {open&&<div className="reminder-pop panel flow" role="dialog" aria-label="提醒中心">
      <div className="row spread"><b>提醒中心</b><Btn small kind="ghost" icon="X" title="关闭" onClick={()=>setOpen(false)}/></div>
      {syncAlerts>0&&<button type="button" className="result row" onClick={()=>{setOpen(false);go('sync')}}><Icon name="TriangleAlert" color="var(--danger)"/><span className="grow">有 {syncAlerts} 项同步异常或离线冲突待处理</span></button>}
      {urgent.length>0&&<div className="flow gap6"><small>逾期与今日待办（{urgent.length}）</small>{urgent.slice(0,6).map(t=><div key={t.id} className="row gap6">
        <label className="check-hit"><input type="checkbox" checked={false} onChange={()=>save({...t,done:true,progress:100,doneDate:today},'完成待办')}/></label>
        <button type="button" className="grow dock-link truncate" onClick={()=>{setOpen(false);edit('task',t)}}>{t.name}</button>
        <small className={cx('mono',taskLate(t)&&'red')}>{t.due===today?'今天':t.due.slice(5)}</small>
      </div>)}</div>}
      {pendingRev.length>0&&<div className="flow gap6"><small>待审评审（{pendingRev.length}）</small>{pendingRev.slice(0,4).map(r=><button key={r.id} type="button" className="result row" onClick={()=>{setOpen(false);edit('review',r)}}><span className="grow truncate">{r.name}</span><Badge tone="amber">{r.result}</Badge></button>)}</div>}
      {!total&&<small className="muted">当前没有需要立即处理的提醒。</small>}
    </div>}
  </div>
}
function Sidebar(){
  const {view,go,projects,db,get,workspace,edit,search,sidebarCollapsed,toggleSidebar,call,apply,msg}=useApp()
  const [themeOpen,setThemeOpen]=useState(false)
  const themeRef=useRef(null)
  useEffect(()=>{
    if(!themeOpen)return
    const onDown=e=>{if(themeRef.current&&!themeRef.current.contains(e.target))setThemeOpen(false)}
    const onKey=e=>{if(e.key==='Escape')setThemeOpen(false)}
    document.addEventListener('pointerdown',onDown);window.addEventListener('keydown',onKey)
    return ()=>{document.removeEventListener('pointerdown',onDown);window.removeEventListener('keydown',onKey)}
  },[themeOpen])
  const activeIds=new Set(projects.filter(p=>!p.archived).map(p=>p.id))
  const pending=get('task').filter(t=>!t.done&&(!t.project||activeIds.has(t.project))).length
  const pendingReviews=get('review').filter(r=>['待审','需复审'].includes(r.result)).length
  const pinned=projects.filter(p=>p.pinned&&!p.archived)
  const theme=db.settings.theme||'auto'
  const resolved=resolveTheme(theme)
  async function setTheme(next){
    setThemeOpen(false)
    apply(await call('settings',{theme:next}))
    msg('外观：'+(themeNames[next]||next))
  }
  const button=([key,name,icon])=>{
    const n=({tasks:pending,reviews:pendingReviews,sync:db.conflicts.length+db.issues.length})[key]
    return <button key={key} title={n?`${name}（${n}）`:name} aria-label={name} className={cx('navitem',view.page===key&&'active')} onClick={()=>go(key)}><Icon name={icon} size={16}/><span className="grow">{name}</span>{!!n&&<span className={cx('counter',key==='sync'&&'red')}>{n}</span>}</button>
  }
  return <aside className="sidebar">
    {sidebarCollapsed?<div className="brand-row">
      <button type="button" className="rail-logo" title="展开侧边栏（Ctrl+B）" aria-label="展开侧边栏" onClick={toggleSidebar}><img src="./logo.png" alt="木录"/></button>
      <Btn small kind="ghost" icon="Plus" title="新建项目（Ctrl+N）" onClick={()=>edit('project')}/>
    </div>:<div className="brand-row">
      <div className="brand"><img src="./logo.png" alt="木录"/><strong>木录</strong></div>
      <Btn small kind="ghost" icon="Plus" title="新建项目（Ctrl+N）" onClick={()=>edit('project')}/>
      <Btn small kind="ghost" icon="PanelLeftClose" title="收起侧边栏（Ctrl+B）" onClick={toggleSidebar}/>
    </div>}
    <button type="button" className="side-search row" title="搜索（Ctrl+K）" aria-label="搜索" onClick={search}><Icon name="Search" size={15}/><span className="grow">搜索</span><kbd>Ctrl K</kbd></button>
    <div className="nav-area">
      {navGroups.map((group,gi)=><React.Fragment key={gi}>{gi>0&&<div className="nav-sep"/>}{group.map(button)}</React.Fragment>)}
      {pinned.length>0&&<><div className="nav-sep"/>{pinned.map(p=><button className={cx('navitem pin',view.page==='project'&&p.id===view.pid&&'active')} key={p.id} title={p.name} aria-label={p.name} onClick={()=>go('project',{pid:p.id})}><span className="dot" style={{background:p.color}}/><span className="truncate">{p.name}</span></button>)}</>}
    </div>
    <button type="button" className="workspace row" title={db.demo?'体验空间（点击切换工作区）':db.root} aria-label="切换工作区" onClick={workspace}><span className="workspace-symbol"><Icon name={db.demo?'FlaskConical':'FolderSync'} size={13}/></span><span className="grow truncate">{db.demo?'体验空间':db.root.split(/[\\/]/).at(-1)}</span><Icon name="ChevronsUpDown" size={13}/></button>
    <div className="nav-bottom">
      <button type="button" title="设置" aria-label="设置" className={cx('settings-trigger',view.page==='settings'&&'active')} onClick={()=>go('settings')}><Icon name="Settings" size={15}/><span>设置</span></button>
      <div className="anchor" ref={themeRef}>
        {sidebarCollapsed?<Btn small kind="ghost" icon={resolved==='dark'?'Sun':'Moon'} title={'外观：'+(themeNames[theme]||theme)+'（点击切换）'} onClick={()=>setThemeOpen(v=>!v)}/>:
          <div className="theme-pill" role="group" aria-label="外观主题">
            <button type="button" className={cx(resolved==='light'&&theme!=='sage'&&theme!=='sakura'&&'on')} title="切换明暗主题" aria-label="切换明暗主题" onClick={()=>setTheme(resolved==='dark'?'light':'dark')}><Icon name={resolved==='dark'?'Moon':'Sun'} size={13}/></button>
            <button type="button" className={cx(themeOpen&&'on')} title={'选择外观（当前：'+(themeNames[theme]||theme)+'）'} aria-label="选择外观主题" aria-expanded={themeOpen} onClick={()=>setThemeOpen(v=>!v)}><Icon name="Palette" size={13}/></button>
          </div>}
        {themeOpen&&<div className={cx('dropdown up',!sidebarCollapsed&&'right')}>
          {themeList.map(([id,name,icon])=><Btn key={id} small kind="ghost" icon={icon} onClick={()=>setTheme(id)}><span className="grow">{name}</span>{theme===id&&<Icon name="Check" size={13} color="var(--teal)"/>}</Btn>)}
        </div>}
      </div>
    </div>
  </aside>
}
function WindowControls(){
  const [max,setMax]=useState(false)
  useEffect(()=>{
    const applyState=s=>{
      if(!s)return
      setMax(!!s.maximized)
      if(s.focused!=null)document.documentElement.classList.toggle('win-inactive',!s.focused)
    }
    api('window',{op:'state'}).then(applyState).catch(()=>{})
    return window.mulu.onWindowState?.(applyState)
  },[])
  const act=op=>api('window',{op}).then(s=>s&&setMax(!!s.maximized)).catch(()=>{})
  return <div className="win-controls">
    <button type="button" title="最小化" aria-label="最小化" onClick={()=>act('minimize')}>
      <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"><line x1="1.5" y1="6" x2="10.5" y2="6"/></svg>
    </button>
    <button type="button" title={max?'向下还原':'最大化'} aria-label={max?'向下还原':'最大化'} onClick={()=>act('maximize')}>
      {max?<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"><rect x="1.75" y="3.5" width="6.75" height="6.75" rx="1"/><path d="M3.75 3.5V2.25a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H8.5"/></svg>:
        <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2"><rect x="1.75" y="1.75" width="8.5" height="8.5" rx="1"/></svg>}
    </button>
    <button type="button" className="win-close" title="关闭" aria-label="关闭" onClick={()=>act('close')}>
      <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"><path d="M2.25 2.25l7.5 7.5M9.75 2.25l-7.5 7.5"/></svg>
    </button>
  </div>
}
function Workspace(){
  const {view,go,back,one,db,workspace,refresh,busy,notice,clearNotice,sidebarCollapsed,demoHidden,hideDemo}=useApp()
  const p=one(view.pid)
  const count=db.conflicts.length+db.issues.length
  let page
  switch(view.page){
    case 'project':page=p?.kind==='project'?<Project p={p}/>:<Blank title="此项目已移除"><Btn onClick={()=>go('projects')}>返回项目</Btn></Blank>;break
    case 'projects':page=<Projects/>;break
    case 'tasks':page=<Tasks/>;break
    case 'reviews':page=<ReviewsOverview/>;break
    case 'map':page=<GeoMap/>;break
    case 'library':page=<Resources/>;break
    case 'people':page=<People/>;break
    case 'notes':page=<Notes/>;break
    case 'desk':page=<Desk/>;break
    case 'sync':page=<Sync/>;break
    case 'settings':page=<Settings/>;break
    case 'agent':page=<Agent/>;break
    default:page=<Workbench/>
  }
  return <div className={cx('shell',sidebarCollapsed&&'collapsed')}><Sidebar/><div className="main-col">
    <div className="win-bar row gap6">
      {view.page==='project'&&<div className="win-nodrag row gap6"><Btn small icon="ArrowLeft" kind="ghost" title="后退" onClick={back}/><div className="row crumb"><button className="text-btn" onClick={()=>go('projects')}>项目</button><Icon name="ChevronRight" size={14}/><b className="truncate">{p?.name}</b></div></div>}
      <span className="grow"/>
      <div className="win-nodrag row gap6">
        {db.demo&&!demoHidden&&<span className="demo-pill row gap6"><Icon name="FlaskConical" size={12}/><span>示例空间</span><button type="button" className="demo-link" onClick={workspace}>接入网盘目录 →</button><button type="button" className="demo-x" title="隐藏示例提示" aria-label="隐藏示例提示" onClick={hideDemo}><Icon name="X" size={12}/></button></span>}
        {(busy||count>0)&&<button className={cx('sync-state row gap6',!!count&&'red')} onClick={()=>go('sync')} title="查看本地记录与同步状态"><Icon name={busy?'LoaderCircle':'TriangleAlert'} className={busy?'spin':''} size={14}/>{busy?'处理中':count+' 项待核对'}</button>}
        {view.page!=='home'&&<Btn small icon="RefreshCw" kind="ghost" title="重新读取网盘目录（F5）" onClick={()=>refresh(true)}/>}
        <ReminderBell/>
      </div>
      <span className="win-sep" aria-hidden="true"/>
      <WindowControls/>
    </div>
    <main>
      {notice&&<div className="notice row"><span className="grow">{notice}</span><Btn small kind="ghost" icon="X" title="关闭提示" onClick={clearNotice}/></div>}
      {!!count&&view.page!=='sync'&&<div className="notice row"><span className="grow">{db.issues.length?'同步记录不完整，暂时无法写入。':'同一条记录出现了多个离线版本，均已保留。'}</span><Btn small onClick={()=>go('sync')}>查看详情</Btn></div>}
      <section key={view.page+':'+(view.pid||'')} className="screen">{page}</section>
    </main>
  </div></div>
}
class ErrorBoundary extends React.Component{
  state={error:null}
  static getDerivedStateFromError(error){return {error}}
  render(){return this.state.error?<Blank title="此页面遇到问题" hint={this.state.error.message}><Btn onClick={()=>location.reload()}>重新打开工作区</Btn></Blank>:this.props.children}
}
function App(){
  const [db,setDb]=useState(null),[view,setView]=useState({page:'home'}),[stack,dialogs]=useState([])
  const [toast,notify]=useState(null),[busyCount,pending]=useState(0),[tick,reload]=useState(0),[notice,warn]=useState(''),[startup,fail]=useState('')
  const [sidebarCollapsed,setSidebarCollapsed]=useState(false),[demoHidden,setDemoHidden]=useState(false)
  const last=useRef(null),trail=useRef([]),recentPids=useRef([]),viewRef=useRef(view),timer=useRef(null),dialogRef=useRef([]),saveLock=useRef(false)
  const msg=useCallback((text,type='good')=>{clearTimeout(timer.current);notify({text,type});if(type!=='bad')timer.current=setTimeout(()=>notify(null),3200)},[])
  const show=useCallback(el=>dialogs(s=>[...s,{el,id:uid()}]),[])
  const close=useCallback(()=>dialogs(s=>s.slice(0,-1)),[])
  dialogRef.current=stack
  viewRef.current=view
  const apply=useCallback(s=>{if(s?.space){space=s.space;last.current=s;setDb(s);document.documentElement.dataset.theme=resolveTheme(s.settings.theme)}},[])
  async function call(action,args){
    const wait=['noteImport','noteRestore','save','move','undo','copy','newFile','export','space','settings','paste','mkdir','template','saveVersion','libraryPlace','libraryTrash','recordFile','recordMany','watchFile','restoreFile'].includes(action)
    if(wait)pending(n=>n+1)
    try{return await api(action,args)}finally{if(wait)pending(n=>n-1)}
  }
  function go(page,options={}){
    const next={page,...options}
    if(page==='project'&&options.pid)recentPids.current=[options.pid,...recentPids.current.filter(x=>x!==options.pid)].slice(0,12)
    if(JSON.stringify(next)!==JSON.stringify(viewRef.current)){trail.current=[...trail.current.slice(-39),viewRef.current];setView(next)}
  }
  function back(){setView(trail.current.pop()||{page:'home'})}
  const refresh=useCallback(async(full=false)=>{
    const current=last.current
    if(!current)return
    const result=await api('snapshot',{stamp:current.stamp,full:!!full})
    if(last.current!==current)return
    if(result)apply(result)
    if(full||result)reload(n=>n+1)
    if(full){warn('');msg('已重新读取本地目录')}
  },[])
  useEffect(()=>{
    api('boot').then(s=>{apply(s);warn(s.notice)}).catch(e=>fail(e.message))
    const onError=e=>{const message=e.reason?.message||e.error?.message||e.message||'操作未完成';msg(message,'bad');if(e.type==='unhandledrejection')e.preventDefault()}
    const keyboard=e=>{
      if(e.key==='Escape'&&dialogRef.current.length){e.preventDefault();close()}
      if(e.key==='F5'){e.preventDefault();refresh(true)}
      if(e.ctrlKey&&e.key.toLowerCase()==='k'){e.preventDefault();if(!dialogRef.current.length)show(<GlobalSearch/>)}
      if(e.ctrlKey&&e.key.toLowerCase()==='n'&&!dialogRef.current.length){e.preventDefault();show(<ProjectEditor/>)}
      if(e.ctrlKey&&e.key.toLowerCase()==='b'&&!dialogRef.current.length){e.preventDefault();setSidebarCollapsed(v=>!v)}
      if(e.ctrlKey&&e.key==='Tab'&&!dialogRef.current.length){
        e.preventDefault()
        const allProjs=(last.current?.rows||[]).filter(r=>r.kind==='project'&&!r.archived).map(r=>r.id)
        const order=[...new Set([...recentPids.current.filter(id=>allProjs.includes(id)),...allProjs])]
        if(!order.length)return
        const curPid=viewRef.current.page==='project'?viewRef.current.pid:''
        const nextPid=curPid?order[(order.indexOf(curPid)+1)%order.length]:order[0]
        go('project',{pid:nextPid})
      }
    }
    const refreshIfVisible=()=>{if(!document.hidden&&!saveLock.current)refresh(false).catch(e=>warn('无法刷新工作区，已保留当前页面。'+e.message))}
    const interval=setInterval(refreshIfVisible,12000)
    let revisionTimer
    const offRevision=window.mulu.onRevision(event=>{
      if(event.space!==space)return
      if(event.error)msg('版本未自动保存 · '+event.path+' · '+event.error,'bad')
      clearTimeout(revisionTimer)
      revisionTimer=setTimeout(()=>{if(event.space===space)refresh(false).catch(e=>warn(e.message))},180)
    })
    const unsubscribe=window.mulu.onNavigate(target=>setView(target))
    const mq=window.matchMedia?.('(prefers-color-scheme: dark)')
    const syncColorScheme=()=>{if(last.current?.settings?.theme==='auto')document.documentElement.dataset.theme=resolveTheme('auto')}
    mq?.addEventListener?.('change',syncColorScheme)
    window.addEventListener('unhandledrejection',onError);window.addEventListener('error',onError);window.addEventListener('keydown',keyboard);window.addEventListener('focus',refreshIfVisible)
    return ()=>{clearInterval(interval);clearTimeout(revisionTimer);offRevision();unsubscribe();mq?.removeEventListener?.('change',syncColorScheme);window.removeEventListener('unhandledrejection',onError);window.removeEventListener('error',onError);window.removeEventListener('keydown',keyboard);window.removeEventListener('focus',refreshIfVisible)}
  },[])
  useEffect(()=>{
    if(!db)return
    const check=()=>{
      const activeIds=new Set(db.rows.filter(r=>r.kind==='project'&&!r.archived).map(r=>r.id))
      for(const t of db.rows.filter(r=>r.kind==='task'&&(!r.project||activeIds.has(r.project))&&r.due&&r.time&&r.remind!=null&&r.remind!==''&&!r.done)){
        const at=Date.parse(t.due+'T'+t.time),diff=Date.now()-at+Number(t.remind)*60000
        const key='reminder:'+db.space+t.id+at+t.remind
        if(diff>=0&&diff<=3600000&&!localStorage.getItem(key)){
          localStorage.setItem(key,'1');api('remind',{id:t.id});msg('待办提醒 · '+t.name)
        }
      }
    }
    check();const t=setInterval(check,20000);return ()=>clearInterval(t)
  },[db])
  if(startup)return <Blank title="工作区打开失败" hint={startup}><Btn onClick={()=>location.reload()}>重试</Btn></Blank>
  if(!db)return <Loader text="正在打开木录…"/>
  const rows=db.rows
  const one=id=>rows.find(r=>r.id===id)
  const get=(kind,pid)=>rows.filter(r=>r.kind===kind&&!(kind==='template'&&r.usage)&&(!pid||r.project===pid||r.projects?.includes(pid)))
  const projects=get('project')
  const ask=opts=>show(<Confirm {...opts}/>)
  const prompt=opts=>show(<Prompt {...opts}/>)
  const workspace=()=>show(<WorkspaceDialog/>)
  const preview=path=>show(<Preview path={path}/>)
  const fileHistory=path=>show(<FileHistory path={path}/>)
  const history=id=>one(id)?.kind==='fileRevision'?fileHistory(one(id).path):show(<History id={id}/>)
  async function switchSpace(request){
    const s=await call('space',request)
    if(s){dialogs([]);trail.current=[];recentPids.current=[];apply(s);setView({page:'home'});warn('');reload(n=>n+1)}
  }
  async function commit(changes,label,opts={}){
    if(!changes.length){msg('没有新增内容');return}
    if(saveLock.current)throw Error('正在保存上一项修改，请稍后再试')
    saveLock.current=true
    try{
      const result=await call('save',{changes,label,resolve:opts.resolve,restore:opts.restore,certify:opts.certify})
      apply(result)
      if(!opts.silent)msg(label+' · 已保存')
      return result
    }finally{saveLock.current=false}
  }
  const save=(objects,label='更新记录',opts)=>commit((Array.isArray(objects)?objects:[objects]).map(data=>({data})),label,opts)
  function remove(row,after){
    const child=rows.filter(r=>r.project===row.id||r.parent===row.id||r.from===row.id||r.to===row.id||r.target===row.id)
    ask({title:'移除'+(label[row.kind]||'记录')+'？',body:<>将从工作区移除「{row.name}」。原文件保留，历史中可恢复。{row.kind==='project'&&child.length>0&&<p>仍有 {child.length} 条关联记录。若要保留完整的项目视图，建议使用归档。</p>}</>,action:'移除记录',danger:true,onConfirm:async()=>{
      const deletions=[row,...(row.kind==='node'?child.filter(r=>r.kind==='link'||r.kind==='layout'):[])]
      await commit(deletions.map(r=>({id:r.id,heads:r._heads,data:null})),'移除'+(label[row.kind]||'记录'))
      after?.()
    }})
  }
  function edit(kind,row={}){
    const Editor=({project:ProjectEditor,task:TaskEditor,review:ReviewEditor,item:ItemEditor,note:NoteEditor,person:PersonEditor})[kind]
    if(Editor)show(<Editor row={row}/>)
  }
  async function exp(type,opts={}){
    const result=await call('export',{type,...opts})
    if(result){apply(result.snapshot);msg('已保存到 '+result.path)}
    return result
  }
  async function drop(files,directory,mode){
    const r=await window.mulu.dropped(Array.from(files),directory,mode,space)
    if(r.error)throw Error(r.error)
    return r.value
  }
  const value={db,one,get,projects,view,go,back,show,close,busy:busyCount>0,call,msg,save,commit,remove,exp,edit,drop,ask,prompt,preview,history,fileHistory,workspace,switchSpace,
    apply,refresh,tick,search:()=>show(<GlobalSearch/>),notice,clearNotice:()=>warn(''),sidebarCollapsed,toggleSidebar:()=>setSidebarCollapsed(v=>!v),demoHidden,hideDemo:()=>setDemoHidden(true)}
  return <AppContext.Provider value={value}>
    <ErrorBoundary key={db.space}><Workspace/></ErrorBoundary>
    {stack.map(({id,el},i)=><div key={id} inert={i<stack.length-1} className="layer"><ErrorBoundary>{el}</ErrorBoundary></div>)}
    {toast&&<button className={cx('toast',toast.type)} onClick={()=>notify(null)}><Icon name={toast.type==='bad'?'CircleAlert':'CheckCheck'}/><span>{toast.text}</span><Icon name="X" size={15}/></button>}
  </AppContext.Provider>
}
createRoot(document.getElementById('app')).render(<App/>)
