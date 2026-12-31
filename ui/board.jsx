import React,{useState,useEffect,useMemo,useRef,useCallback,createContext,useContext} from 'react'
import {ReactFlow,Background,Handle,Position,ReactFlowProvider,useReactFlow,useNodesState,getNodesBounds,getViewportForBounds,MiniMap,BaseEdge} from '@xyflow/react'
import {toPng} from 'html-to-image'
import '@xyflow/react/dist/style.css'
import {arrange} from './graph.mjs'
import {Btn,Badge,Icon,Check,Tabs,Field,Select,PathPicker,ColorInput,FileIcon,Modal,Msg,Search,Blank,Loader,uid,cx,basename,day,md,useFields,useApp,useLoad,themeColors} from './kit'
import {GroupEditor} from './versions'
const Graph=createContext(null)
import {Backlinks} from './knowledge-body'
const display={topic:'主题',card:'便笺',file:'文件引用',link:'联系线',url:'网页',doc:'知识页',memo:'文件备注',folder:'文件夹',root:'项目'}
function Entry({data:d,selected}){
  const {fold,refStatus}=useContext(Graph)
  const root=d.type==='root',status=d.ref&&refStatus[d.path]
  const detail=status?.missing?'引用失效':status?.mtime&&d.mtime&&status.mtime!==d.mtime?'原文件有更新':
    d.readOnly?'来自上级项目':d.group&&d.group.final===d.path?'定稿 · 共 '+d.group.versions.length+' 版':d.body||(
    d.type==='folder'?d.amount+' 项':d.type==='file'?d.ref?'文件引用':md(new Date(d.file.mtime).toLocaleDateString('sv-SE')):display[d.type])
  return <div className={cx('graph-node',d.type,selected&&'chosen',d.hit&&'hit')} style={{'--branch':d.color}} title={d.name+(d.body?'\n'+d.body:'')}>
    <Handle type="target" position={Position.Left}/>
    <div className="node-symbol">{d.type==='file'||d.type==='folder'?<FileIcon path={d.path} dir={d.dir} size={18}/>:<Icon name={({root:'Layers3',topic:'Hash',card:'StickyNote',url:'Link2',doc:'BookOpenText'})[d.type]} size={18}/>}</div>
    <div className="grow"><b className="truncate">{d.display||d.name}</b><small className={cx('truncate',status?.missing&&'red')}>{detail}</small></div>
    {d.tasks>0&&<Badge tone="amber">{d.tasks}</Badge>}
    {d.amount>0&&!root&&<button type="button" className="node-fold nodrag" aria-label={d.collapsed?'展开 '+d.name:'折叠 '+d.name} title={d.collapsed?'展开':'折叠'} onClick={e=>{e.stopPropagation();fold(d.id)}}>{d.collapsed?d.amount:<Icon name="Minus" size={12}/>}</button>}
    <Handle type="source" position={Position.Right}/>
    <Handle type="source" id="left-out" position={Position.Left} isConnectable={false} style={{opacity:0,pointerEvents:'none'}}/>
    <Handle type="target" id="right-in" position={Position.Right} isConnectable={false} style={{opacity:0,pointerEvents:'none'}}/>
    <Handle type="target" id="outer" position={Position.Right} isConnectable={false} style={{opacity:0,pointerEvents:'none'}}/>
  </div>
}
const nodeTypes={entry:Entry}
function OutsideEdge({sourceX:x,sourceY:y,targetX:tx,targetY:ty,id,label,style,markerEnd,labelStyle,labelBgStyle}){
  const side=Math.max(x,tx)+48
  const sign=ty>=y?1:-1,r=Math.min(Math.abs(ty-y)/2,16)
  const path='M '+x+' '+y+' H '+(side-r)+' Q '+side+' '+y+' '+side+' '+(y+r*sign)+' V '+(ty-r*sign)+' Q '+side+' '+ty+' '+(side-r)+' '+ty+' H '+tx
  return <BaseEdge id={id} path={path} labelX={side} labelY={(y+ty)/2} markerEnd={markerEnd} label={label} style={style} labelStyle={labelStyle} labelBgStyle={labelBgStyle} labelBgBorderRadius={4}/>
}
const edgeTypes={outside:OutsideEdge}
export function NodeEditor({p,row,anchor='root',type='topic',path,from,to,choices=[]}){
  const {save,close,remove,get,db,busy}=useApp()
  const kind=type==='link'?'link':type==='memo'?'memo':'node'
  const nodes=get('node',p.id)
  const {d,bind,put,choice}=useFields({id:uid(),project:p.id,type,kind,name:type==='memo'?basename(path):'',color:type==='card'?'#b06a2c':type==='link'?'#6e5693':themeColors[nodes.length%themeColors.length],anchor,path,from,to,body:'',order:nodes.length+1,...row})
  async function submit(){
    let name=d.name.trim()
    if(type==='file'&&!d.path)throw Error('请先选一个文件')
    if(type==='file'&&!name)name=basename(d.path)
    if(type==='doc')name=get('note').find(n=>n.id===d.doc)?.name
    if(!name)throw Error('请填写标题或选择要引用的记录')
    await save({...d,name},(row?'编辑':'添加')+display[type])
    close()
  }
  return <Modal title={(row?'编辑':'添加')+display[type]} onSubmit={submit} footer={<>
    {row&&<Btn kind="ghost red" icon="Trash2" onClick={()=>remove(row,close)}>移除</Btn>}<div className="grow"/><Btn onClick={close}>取消</Btn><Btn kind="primary" type="submit" disabled={busy}>保存</Btn></>}>
    <div className="flow">
      {type==='file'&&<Field label="引用原文件" hint="只记录工作区内的路径，文件保留在原处。"><PathPicker value={d.path} onChange={v=>{put('path',v);put('name',basename(v))}}/></Field>}
      {type==='doc'?<Field label="知识库页面"><Select {...choice('doc')} placeholder="选择页面" options={get('note').map(n=>[n.id,n.name])} required/></Field>:
        type!=='memo'&&<Field label={type==='link'?'关系名称':'标题'} required={type!=='file'} {...bind('name')} placeholder={type==='link'?'例如，依据、复核、回复':''}/>}
      {type==='url'&&<Field label="网址" type="url" required placeholder="https://" {...bind('url')}/>}
      {type==='link'&&<div className="form-grid"><Field label="起点"><Select {...choice('from')} options={choices}/></Field><Field label="终点"><Select {...choice('to')} options={choices}/></Field></div>}
      {type!=='link'&&<Field label="备注"><textarea rows={4} {...bind('body')} placeholder="记录结论、原因或下一步…"/></Field>}
      {kind==='node'&&<div className="form-grid"><Field label="挂在节点下"><Select {...choice('anchor')} options={choices.filter(c=>c[0]!==d.id)}/></Field><Field label="顺序" type="number" {...bind('order',true)}/></div>}
      <div className="row spread"><ColorInput {...choice('color')}/>{kind==='node'&&<Check {...choice('shared')}>子项目可见</Check>}</div>
    </div>
  </Modal>
}
function ProjectDock({p,onClose}){
  const {get,save,edit,call,msg}=useApp()
  const tasks=get('task',p.id).filter(t=>!t.done).slice(0,6)
  const reviews=get('review',p.id).sort((a,b)=>String(b.date).localeCompare(String(a.date))).slice(0,3)
  const people=get('person',p.id).slice(0,6)
  async function copy(label,text){
    if(!text)return
    await call('clipboard',{text})
    msg('已复制'+label)
  }
  return <aside className="board-dock flow">
    <div className="row spread"><b>项目概览</b><Btn small kind="ghost" icon="X" title="收起侧栏" onClick={onClose}/></div>
    <div className="dock-card flow">
      <div className="dock-kv">
        {[['编号',p.code],['委托方',p.client],['负责人',p.owner],['地点',p.address],['截止日',p.due]].filter(([,v])=>v).map(([k,v])=>
          <button key={k} type="button" className="dock-kv-row" title="点击复制" onClick={()=>copy(k,v)}><small>{k}</small><span className="truncate">{v}</span></button>)}
      </div>
      <div className="row spread"><small>阶段 · {p.stage}</small><small className="mono">{p.progress}%</small></div>
    </div>
    <div className="dock-card flow">
      <div className="row spread"><b>项目待办 <Badge>{tasks.length}</Badge></b><Btn small kind="ghost" icon="Plus" title="新建待办" onClick={()=>edit('task',{project:p.id})}/></div>
      {!tasks.length?<small>无未完成待办</small>:tasks.map(t=><div key={t.id} className="row gap6">
        <input type="checkbox" checked={false} onChange={()=>save({...t,done:true,progress:100,doneDate:day()},'完成待办')}/>
        <button type="button" className="dock-link truncate grow" onClick={()=>edit('task',t)}>{t.name}</button>
        <small className="mono">{t.due?md(t.due):''}</small>
      </div>)}
    </div>
    <div className="dock-card flow">
      <div className="row spread"><b>最近评审</b><Btn small kind="ghost" icon="Plus" title="登记评审" onClick={()=>edit('review',{project:p.id})}/></div>
      {!reviews.length?<small>暂无评审记录</small>:reviews.map(r=><button key={r.id} type="button" className="dock-review" onClick={()=>edit('review',r)}>
        <div className="row spread"><span className="truncate">{r.name}</span><Badge tone={r.result==='通过'?'green':'amber'}>{r.result}</Badge></div>
        <small>{r.date}</small>
      </button>)}
    </div>
    {people.length>0&&<div className="dock-card flow">
      <b>相关人员</b>
      <div className="row wrap gap5">{people.map(v=><Btn key={v.id} small kind="ghost" onClick={()=>edit('person',v)}>{v.name}</Btn>)}</div>
    </div>}
  </aside>
}
function BoardInner({p}){
  const {db,get,one,call,save,apply,show,edit,commit,msg,ask,go,view,preview,exp,refresh,tick}=useApp()
  const flow=useReactFlow()
  const [nodes,setNodes,onChange]=useNodesState([])
  const [selected,select]=useState(view.node||''),[q,query]=useState(''),[focus,setFocus]=useState(''),[numbering,number]=useState(true),[allVersions,versions]=useState(false)
  const [balanced,setBalanced]=useState(false),[dock,setDock]=useState(false),[outline,setOutline]=useState(false),[wheel,setWheel]=useState(false)
  const [folded,setFold]=useState(new Set()),[hidden,setHidden]=useState(new Set()),[map,toggleMap]=useState(false),[addMenu,menu]=useState(false),[moreMenu,setMoreMenu]=useState(false),[stamp,reset]=useState(0)
  const panel=useRef(),search=useRef(),initial=useRef(true)
  const {data,error,loading}=useLoad(()=>call('scan',{folders:p.roots,recursive:true}),[p.id,p.roots.join('|'),tick,stamp])
  const manual=get('node',p.id)
  const refs=manual.filter(r=>r.type==='file'&&r.path).map(r=>r.path)
  const {data:refStatus}=useLoad(async()=>Object.fromEntries((await call('stats',{paths:refs})).map(f=>[f.path,f])),[refs.join('|'),tick,stamp],{})
  const graph=useMemo(()=>arrange({project:p,files:data?.files||[],rows:db.rows,folded,query:q.trim(),focus,numbering,showAll:allVersions,balanced,hidden}),[p,data,db.rows,folded,q,focus,numbering,allVersions,balanced,hidden])
  const choices=useMemo(()=>[...graph.all.values()].map(d=>[d.id,d.path||d.name]),[graph])
  const outlineItems=useMemo(()=>graph.nodes.filter(n=>['folder','topic','card'].includes(n.data.type)),[graph.nodes])
  const fit=useCallback(()=>flow.fitView({padding:.24,maxZoom:1.1,duration:200}),[flow])
  useEffect(()=>{
    const t=setInterval(()=>{if(document.visibilityState==='visible'&&!document.querySelector('.shade'))reset(n=>n+1)},30000)
    return ()=>clearInterval(t)
  },[])
  useEffect(()=>{
    setNodes(graph.nodes.map(n=>({...n,selected:n.id===selected})))
    if(data&&initial.current){initial.current=false;const t=setTimeout(fit,120);return ()=>clearTimeout(t)}
  },[graph,selected])
  useEffect(()=>{if(data){const t=setTimeout(fit,90);return ()=>clearTimeout(t)}},[focus,q,folded,allVersions,balanced,hidden.size,graph.nodes.length])
  const active=graph.all.get(selected)
  function fold(id){setFold(old=>{const next=new Set(old);if(next.has(id))next.delete(id);else next.add(id);return next})}
  function hideNode(id){if(!id||id==='root')return;setHidden(old=>new Set([...old,id]));select('');msg('已隐藏节点，按 Shift+H 可恢复')}
  function focusNodeView(node){
    select(node.id)
    flow.setCenter(node.position.x+107,node.position.y+28,{zoom:1,duration:220})
  }
  function launch(type,opts={}){menu(false);setWheel(false);show(<NodeEditor p={p} anchor={active?.id||'root'} choices={choices} type={type} {...opts}/>)}
  function editEntry(d){
    setWheel(false)
    if(d.readOnly)return go('project',{pid:p.parent,tab:'board'})
    if(d.ref)launch(d.type,{row:d.ref})
    else if(d.id==='root')edit('project',p)
    else launch('memo',{path:d.path,row:d.memo})
  }
  async function openEntry(d){
    setWheel(false)
    if(!d)return
    if(d.dir){setFocus(d.id);select('');return}
    if(d.type==='file')return preview(d.path)
    if(d.type==='url')return call('url',{url:d.url})
    if(d.type==='doc')return go('notes',{id:d.doc})
    if(d.type==='root')return go('project',{pid:p.id,tab:'overview'})
    editEntry(d)
  }
  async function makeNewVersion(path){
    setWheel(false)
    const r=await call('saveVersion',{project:p.id,path})
    apply(r.snapshot);reset(n=>n+1)
    msg('已存为新版本 · '+basename(r.path))
  }
  async function paste(){
    setWheel(false)
    const path=await call('paste')
    await save({kind:'node',id:uid(),project:p.id,name:'截图 '+new Date().toLocaleTimeString('zh-CN'),type:'file',anchor:active?.id||'root',path,color:p.color},'添加截图')
  }
  useEffect(()=>{
    function key(e){
      if(document.querySelector('.shade')||e.target.matches('input,textarea,select,[contenteditable]'))return
      if(e.key==='Escape'&&wheel){e.preventDefault();setWheel(false);return}
      if(e.ctrlKey&&e.key.toLowerCase()==='f'){e.preventDefault();search.current.querySelector('input').focus()}
      if(e.ctrlKey&&e.key.toLowerCase()==='v'){e.preventDefault();paste()}
      if(!e.ctrlKey&&!e.altKey&&e.key.toLowerCase()==='q'){e.preventDefault();setOutline(v=>!v);return}
      if(!e.ctrlKey&&!e.altKey&&e.key.toLowerCase()==='a'){e.preventDefault();setWheel(v=>!v);return}
      if(e.shiftKey&&e.key.toLowerCase()==='h'){e.preventDefault();setHidden(new Set());msg('已显示全部隐藏节点');return}
      if(!active)return
      if(e.key===' '){e.preventDefault();openEntry(active)}
      if(e.key.toLowerCase()==='e'&&!e.ctrlKey)editEntry(active)
      if(e.key.toLowerCase()==='h'&&!e.ctrlKey&&!e.shiftKey){e.preventDefault();hideNode(active.id)}
      if(e.key==='Tab'){e.preventDefault();launch('topic',{anchor:e.shiftKey?active.up:active.id})}
    }
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  },[active,graph,wheel])
  async function dropNode(event,node){
    const hit=flow.getIntersectingNodes(node).find(n=>n.id!==node.id&&n.data.type==='topic'&&!n.data.readOnly)
    const d=node.data
    if(hit&&d.type==='file'&&d.path){
      await save({id:uid(),kind:'node',project:p.id,type:'file',name:basename(d.path),path:d.path,anchor:hit.id,color:hit.data.color},'引用到主题')
      msg('已添加引用，原文件保留在原处')
      return
    }
    const position=get('layout',p.id).find(r=>r.target===node.id)
    await save({id:uid(),kind:'layout',name:d.name,project:p.id,target:node.id,...position,x:Math.round(node.position.x),y:Math.round(node.position.y)},'调整画布位置',{silent:true})
  }
  async function resetLayout(){
    const positions=get('layout',p.id)
    setFocus('');query('');select('');setHidden(new Set())
    if(positions.length)await commit(positions.map(r=>({id:r.id,heads:r._heads,data:null})),'恢复自动排布')
    setTimeout(fit,100)
  }
  async function image(){
    const bound=getNodesBounds(flow.getNodes())
    const w=Math.ceil(bound.width+250),h=Math.ceil(bound.height+160)
    if(w*h>42000000||Math.max(w,h)>16000)throw Error('画布过大，请折叠部分目录后重试')
    const view=getViewportForBounds(bound,w,h,.01,1,.08)
    const png=await toPng(panel.current.querySelector('.react-flow__viewport'),{backgroundColor:getComputedStyle(document.body).getPropertyValue('--bg').trim()||'#fff',
      width:w,height:h,pixelRatio:Math.min(2,Math.sqrt(42000000/(w*h))),skipFonts:true,style:{width:w+'px',height:h+'px',transform:'translate('+view.x+'px,'+view.y+'px) scale('+view.zoom+')'}})
    await exp('image',{project:p.id,png})
  }
  const foldAll=()=>setFold(new Set([...graph.all.values()].filter(d=>d.up==='root'&&d.amount).map(d=>d.id)))
  if(error)return <Blank title="读取目录失败" hint={error}><Btn onClick={refresh}>刷新</Btn></Blank>
  if(!data&&loading)return <Loader text="正在绘制项目画布…"/>
  return <div className="board" ref={panel}>
    <div className="board-tools row gap6">
      <Btn small kind={dock?'soft':'ghost'} icon="PanelLeft" title="项目概览侧栏" onClick={()=>setDock(!dock)}>概览</Btn>
      <Btn small kind={outline?'soft':'ghost'} icon="ListTree" title="画布大纲（Q）" onClick={()=>setOutline(!outline)}>目录</Btn>
      <div ref={search}><Search value={q} onChange={query} placeholder="查找节点  Ctrl F"/></div>
      <Btn small icon="Hash" onClick={()=>launch('topic')}>主题</Btn><Btn small icon="StickyNote" onClick={()=>launch('card')}>便笺</Btn>
      <div className="anchor"><Btn small icon="Plus" onClick={()=>menu(!addMenu)}>引用</Btn>{addMenu&&<div className="dropdown">
        {[['file','工作区文件','Paperclip'],['doc','知识库页面','BookOpen'],['url','网页链接','Link2']].map(([id,l,i])=><Btn key={id} icon={i} kind="ghost" onClick={()=>launch(id)}>{l}</Btn>)}
        <Btn icon="Clipboard" kind="ghost" onClick={()=>{menu(false);paste()}}>粘贴截图</Btn>
      </div>}</div>
      <div className="grow"/>
      {hidden.size>0&&<Btn small kind="soft" icon="Eye" title="恢复隐藏节点（Shift+H）" onClick={()=>setHidden(new Set())}>恢复隐藏 {hidden.size}</Btn>}
      <Btn small kind={balanced?'soft':'ghost'} icon="GitFork" title="左右分开 / 单侧展开" onClick={()=>setBalanced(!balanced)}>左右分开</Btn>
      <Btn small kind={allVersions?'soft':'ghost'} icon="Layers" title="展开全部版本" onClick={()=>versions(!allVersions)}>全部版本</Btn>
      <Btn small kind="ghost" icon="ImageDown" title="导出画布 PNG" onClick={image}/>
      <div className="anchor"><Btn small kind={moreMenu?'soft':'ghost'} icon="Ellipsis" title="更多画布操作" onClick={()=>{setMoreMenu(!moreMenu);menu(false)}}/>{moreMenu&&<div className="dropdown right">
        <Btn small icon="ListOrdered" kind="ghost" onClick={()=>{number(!numbering);setMoreMenu(false)}}>{numbering?'隐藏主题编号':'显示主题编号'}</Btn>
        <Btn small icon={folded.size?'UnfoldVertical':'FoldVertical'} kind="ghost" onClick={()=>{folded.size?setFold(new Set()):foldAll();setMoreMenu(false)}}>{folded.size?'展开全部分支':'折叠一级分支'}</Btn>
        <Btn small icon="Network" kind="ghost" onClick={()=>{resetLayout();setMoreMenu(false)}}>恢复自动排布</Btn>
        <Btn small icon="RefreshCw" kind="ghost" onClick={()=>{reset(stamp+1);setMoreMenu(false)}}>重新读取目录</Btn>
      </div>}</div>
    </div>
    {(data?.issues.length>0||graph.more||data?.truncated)&&<Msg tone="warning">{data.issues[0]?.message||'当前目录较大，已分段显示。搜索或双击目录聚焦查看。'}{data.truncated&&' 文件扫描达到 30000 项，完整列表请按文件夹浏览。'}</Msg>}
    <div className="board-wrap">
      {dock&&<ProjectDock p={p} onClose={()=>setDock(false)}/>}
      <div className="board-stage">
        {focus&&<div className="floating top"><Btn small icon="ArrowLeft" onClick={()=>setFocus('')}>全图</Btn><span className="muted">{graph.all.get(focus)?.path}</span></div>}
        {outline&&<div className="board-outline panel flow">
          <div className="row spread"><b>画布目录</b><Btn small kind="ghost" icon="X" onClick={()=>setOutline(false)}/></div>
          {!outlineItems.length?<small>当前画布没有文件夹或主题</small>:<div className="outline-list">{outlineItems.map(n=><button key={n.id} type="button" className={cx('outline-item row gap6',selected===n.id&&'active')} onClick={()=>focusNodeView(n)}>
            <span className="dot" style={{background:n.data.color}}/><span className="truncate">{n.data.display||n.data.name}</span>
          </button>)}</div>}
        </div>}
        <Graph.Provider value={{fold,refStatus:refStatus||{}}}>
          <ReactFlow nodes={nodes} edges={graph.edges} onNodesChange={onChange} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onNodeDragStop={dropNode}
            onNodeClick={(_,n)=>{select(n.id);menu(false);setMoreMenu(false);setWheel(false)}} onNodeDoubleClick={(_,n)=>openEntry(n.data)}
            onPaneClick={()=>{select('');menu(false);setMoreMenu(false);setWheel(false)}} onConnect={({source,target})=>launch('link',{from:source,to:target})}
            onEdgeClick={(_,e)=>{if(!e.id.startsWith('auto:'))launch('link',{row:one(e.id)})}}
            minZoom={.08} maxZoom={2.2} zoomOnDoubleClick={false} deleteKeyCode={null} fitView fitViewOptions={{padding:.24,maxZoom:1.1}}
            proOptions={{hideAttribution:true}}>
            <Background color="var(--dot)" gap={22} size={1}/>
            {map&&<MiniMap pannable zoomable nodeColor={n=>n.data.color} position="bottom-right"/>}
          </ReactFlow>
        </Graph.Provider>
        {wheel&&<div className="quick-wheel panel flow" role="menu">
          <div className="row spread"><b>{active?'快捷操作 · '+active.name:'画布快捷操作'}</b><kbd>A / Esc</kbd></div>
          <div className="wheel-grid">
            {active?<>
              <Btn small icon={active.dir?'Scan':'Eye'} onClick={()=>openEntry(active)}>{active.dir?'聚焦目录':active.type==='file'?'预览文件':'打开'}</Btn>
              {!active.readOnly&&<Btn small icon="Pencil" onClick={()=>editEntry(active)}>{active.ref||active.id==='root'?'编辑':'写备注'}</Btn>}
              <Btn small icon="Hash" onClick={()=>launch('topic')}>加子主题</Btn>
              <Btn small icon="StickyNote" onClick={()=>launch('card')}>加便笺</Btn>
              {active.path&&!active.dir&&<Btn small icon="CopyPlus" onClick={()=>makeNewVersion(active.path)}>存新版本</Btn>}
              {active.path&&<Btn small icon="ListPlus" onClick={()=>{setWheel(false);edit('task',{project:p.id,path:active.path})}}>建待办</Btn>}
              {active.id!=='root'&&<Btn small icon="EyeOff" onClick={()=>{setWheel(false);hideNode(active.id)}}>隐藏节点</Btn>}
            </>:<>
              <Btn small icon="Hash" onClick={()=>launch('topic')}>新建主题</Btn>
              <Btn small icon="StickyNote" onClick={()=>launch('card')}>新建便笺</Btn>
              <Btn small icon="Paperclip" onClick={()=>launch('file')}>引用文件</Btn>
              <Btn small icon="Clipboard" onClick={paste}>粘贴截图</Btn>
              <Btn small icon="GitFork" onClick={()=>{setBalanced(!balanced);setWheel(false)}}>{balanced?'单侧展开':'左右分开'}</Btn>
              <Btn small icon="ListTree" onClick={()=>{setOutline(!outline);setWheel(false)}}>打开目录</Btn>
            </>}
          </div>
        </div>}
        {active&&<div className="floating selection row gap5">
          <b className="truncate">{active.name}</b>
          {active.type==='topic'&&<Backlinks compact target={active.ref}/>}
          {active.type==='card'&&!active.readOnly&&<Btn small icon="BookPlus" onClick={()=>edit('note',{name:active.name,project:p.id,body:active.body||'',_card:active.ref})}>转为知识页</Btn>}
          {active.type==='doc'&&one(active.doc)&&<Btn small icon="BookOpen" onClick={()=>edit('note',one(active.doc))}>编辑知识页</Btn>}
          <Btn icon={active.dir?'Scan':'Eye'} small kind="ghost" onClick={()=>openEntry(active)}>{active.dir?'聚焦':active.type==='file'?'预览':'查看'}</Btn>
          {!active.readOnly&&<Btn small icon="Pencil" kind="ghost" onClick={()=>editEntry(active)}>{active.ref||active.id==='root'?'编辑':'备注'}</Btn>}
          {active.path&&<><Btn small icon="ListPlus" kind="ghost" onClick={()=>edit('task',{project:p.id,path:active.path})}>待办</Btn>
            {!active.dir&&<><Btn small icon="CopyPlus" kind="ghost" title="复制一份并加入版本组" onClick={()=>makeNewVersion(active.path)}>新版本</Btn>
              <Btn small icon="Layers3" kind="ghost" onClick={()=>show(<GroupEditor p={p} row={active.group} paths={[active.path]}/>)}>版本</Btn></>}
            <Btn small icon="FolderOpen" kind="ghost" title="在资源管理器中显示" onClick={()=>call('open',{path:active.path,reveal:true})}/></>}
          {active.id!=='root'&&<Btn small icon="EyeOff" kind="ghost" title="隐藏节点（H）" onClick={()=>hideNode(active.id)}/>}
          <Btn small icon="X" kind="ghost" title="取消选择" onClick={()=>select('')}/>
        </div>}
        <div className="floating zoom row gap5"><Btn small kind="ghost" icon="Minus" title="缩小" onClick={()=>flow.zoomOut()}/><Btn small kind="ghost" icon="Scan" title="适合窗口" onClick={fit}/><Btn small kind="ghost" icon="Plus" title="放大" onClick={()=>flow.zoomIn()}/><Btn small kind={map?'soft':'ghost'} icon="Map" title="导航图" onClick={()=>toggleMap(!map)}/></div>
        {!active&&!map&&<div className="board-tip">{q?graph.nodes.filter(n=>n.data.hit).length+' 个匹配节点':'拖到主题引用 · Q 目录 · A 快捷盘 · H 隐藏 · 空格预览'}</div>}
      </div>
    </div>
  </div>
}
export function Board({p}){return <ReactFlowProvider><BoardInner p={p}/></ReactFlowProvider>}
