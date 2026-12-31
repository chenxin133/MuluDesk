import React,{useState,useEffect,useMemo,useRef} from 'react'
import {useApp,Btn,Badge,PageTitle,Blank,Msg,Icon,Search,Tabs,Modal,Field,Check,Select,ColorInput,PersonSelect,ProjectSelect,Progress,Avatar,Actions,onKeyActivate,day,md,uid,cx,match,byDate,split,join,useFields,templates,themeColors,time,basename} from './kit'
import {Timeline,Tasks,Reviews} from './tasks'
import {Files} from './files'
import {Board} from './board'
import {Versions} from './versions'
import {Resources} from './resources'
import {GeoMap} from './map'
const empty={name:'',body:'',client:'',owner:'',progress:0,code:'',due:'',address:'',pinned:false,archived:false}
import {Backlinks} from './knowledge-body'
export function ProjectEditor({row={},parent,clone,initialRoots}){
  const {call,save,close,go,projects,one,get,busy,db,msg}=useApp()
  const types=[...get('template'),...templates]
  const [mode,changeMode]=useState(row.id||initialRoots?.length?'bind':'new')
  const [custom,setCustom]=useState(Object.entries((clone||row).custom||{}))
  const [folder,setFolder]=useState('')
  const [createTree,tree]=useState(true)
  const [templateName,template]=useState('')
  const initial=types.find(t=>t.name===(clone||row).type)||templates[0]
  const [sub,setSub]=useState(initial.folders.join('\n'))
  const {d,put,set,bind,choice}=useFields(()=>({...empty,id:uid(),kind:'project',start:day(),type:initial.name,stages:(clone?.stages||initial.stages),stage:(clone?.stages||initial.stages)[0],roots:initialRoots||[],color:clone?.color||parent?.color||themeColors[projects.length%themeColors.length],
    ...(initialRoots?.length?{name:basename(initialRoots[0])}:{}),
    ...(clone?{name:clone.name+'（副本）',client:clone.client,owner:clone.owner,address:clone.address,body:clone.body,progress:0}:{}),
    ...(parent?{parent:parent.id,client:parent.client,owner:parent.owner,address:parent.address,geometry:parent.geometry}:{}),...row}))
  const [stageText,stageChange]=useState(d.stages.join('、'))
  const stages=split(stageText)
  const folders=sub.split(/\r?\n/).map(p=>p.trim().replaceAll('\\','/')).filter(Boolean)
  function switchType(name){
    const t=types.find(t=>t.name===name)
    if(!t)return
    set(o=>({...o,type:t.name,stages:t.stages,stage:t.stages[0]}));stageChange(t.stages.join('、'));setSub(t.folders.join('\n'))
  }
  async function add(){
    const [r]=await call('choose',{mode:'folder'})
    if(r!=null&&!d.roots.includes(r))put('roots',[...d.roots,r])
  }
  async function submit(){
    if(!d.name.trim())throw Error('请填写项目名称')
    if(!stages.length||new Set(stages).size!==stages.length)throw Error('项目阶段不能为空或重复')
    if(d.start&&d.due&&d.start>d.due)throw Error('截止日期早于开始日期')
    const checked=new Set([d.id]);let key=d.parent
    while(key){if(checked.has(key))throw Error('上级项目之间不能循环引用');checked.add(key);key=one(key)?.parent}
    let roots=d.roots
    if(mode==='new'){
      const rel=(folder||d.name).trim().replaceAll('\\','/')
      if(!rel||rel.startsWith('/'))throw Error('请输入相对于同步目录的文件夹名')
      roots=[rel]
      const [st]=await call('stats',{paths:roots})
      if(!st.missing)throw Error('目录已存在。请选择「关联已有目录」或换名，避免误建文件夹')
      await call('mkdir',{paths:[rel,...(createTree?folders.map(x=>join(rel,x)):[])]})
    }
    if(!roots.length)throw Error('请至少关联一个目录')
    const fields=Object.fromEntries(custom.filter(([name])=>name.trim()).map(([name,v])=>[name.trim(),v]))
    const data={...d,name:d.name.trim(),stage:stages.includes(d.stage)?d.stage:stages[0],stages,roots,custom:fields}
    const changes=[{data}]
    if(clone&&!row.id){
      const idMap=new Map([['root','root']])
      const topics=get('node',clone.id).filter(n=>['topic','card','url','doc'].includes(n.type))
      for(const n of topics)idMap.set(n.id,uid())
      for(const n of topics)changes.push({data:{...n,id:idMap.get(n.id),project:d.id,anchor:idMap.get(n.anchor)||'root'}})
    }
    if(templateName.trim()){
      if(types.some(t=>t.name===templateName.trim()))throw Error('模板已存在，请更换名称')
      changes.push({data:{id:uid(),kind:'template',name:templateName.trim(),stages,folders}})
    }
    await save(changes.map(x=>x.data),row.id?'编辑项目':clone?'复制项目':'新建项目')
    close()
    if(!row.id)go('project',{pid:d.id,tab:'board'})
  }
  return <Modal title={row.id?'编辑项目':clone?'复制项目':parent?'新建子项目':'新建项目'} subtitle={'工作区 · '+db.root} width={720} onSubmit={submit}
    footer={<><Btn onClick={close}>取消</Btn><Btn kind="primary" type="submit" disabled={busy}>{row.id?'保存修改':'创建项目'}</Btn></>}>
    <div className="form-grid">
      <Field label="项目名称" required placeholder="例如，流域水环境监测" {...bind('name')}/>
      <Field label="项目编号" placeholder="可选" {...bind('code')}/>
      <Field label="项目类型"><Select value={d.type} onChange={switchType} options={[...new Set([d.type,...types.map(t=>t.name)])]}/></Field>
      <Field label="上级项目"><ProjectSelect {...choice('parent')} exclude={d.id} placeholder="独立项目"/></Field>
      <div className="field span"><span>项目目录</span>
        {!row.id&&<Tabs value={mode} onChange={changeMode} items={[['new','新建目录','FolderPlus'],['bind','关联已有目录','FolderOpen']]}/>}
        {mode==='new'?<>
          <input value={folder} onChange={e=>setFolder(e.target.value)} placeholder={d.name||'默认使用项目名称，可以输入相对子路径'}/>
          <Check value={createTree} onChange={tree}>按模板建立子目录</Check>
          {createTree&&<textarea rows={4} value={sub} onChange={e=>setSub(e.target.value)} placeholder="每行一个目录，使用 / 表示层级"/>}
        </>:<>
          {d.roots.map(r=><div key={r} className="row line-item"><Icon name="Folder"/><span className="grow truncate">{r||'工作区根目录'}</span><Btn kind="ghost" small icon="X" title="取消关联" onClick={()=>put('roots',d.roots.filter(v=>v!==r))}/></div>)}
          <div><Btn icon="FolderOpen" onClick={add}>选择工作区内的目录</Btn></div>
          <small>可关联多个目录。仅保存相对路径，不移动原文件。</small>
        </>}
      </div>
      <Field label="委托单位" {...bind('client')}/><Field label="负责人"><PersonSelect {...choice('owner')}/></Field>
      <Field label="阶段流程" span hint="用顿号分隔，可按实际工作修改"><input value={stageText} onChange={e=>stageChange(e.target.value)}/></Field>
      <Field label="当前阶段"><Select {...choice('stage')} options={stages}/></Field>
      <Field label="完成进度（%）" type="number" min={0} max={100} {...bind('progress',true)}/>
      <Field label="开始日期" type="date" {...bind('start')}/><Field label="截止日期" type="date" {...bind('due')}/>
      <Field label="项目地点" {...bind('address')}/><div className="field"><span>项目颜色</span><ColorInput {...choice('color')}/></div>
      <Field label="项目说明" span><textarea rows={2} {...bind('body')}/></Field>
      {custom.map(([name,value],i)=><div className="row span" key={i}><input placeholder="字段名称" value={name} onChange={e=>setCustom(custom.map((v,j)=>i===j?[e.target.value,value]:v))}/><input value={value} placeholder="内容" onChange={e=>setCustom(custom.map((v,j)=>i===j?[name,e.target.value]:v))}/><Btn icon="X" onClick={()=>setCustom(custom.filter((_,j)=>j!==i))}/></div>)}
      <div className="row span"><Btn small icon="Plus" onClick={()=>setCustom([...custom,['','']])}>自定义字段</Btn><Check {...choice('pinned')}>置顶</Check><Check {...choice('archived')}>已归档</Check></div>
      {mode==='new'&&<Field span label="将阶段与目录另存为模板" value={templateName} onChange={e=>template(e.target.value)} placeholder="可选，输入新模板名即可复用"/>}
    </div>
  </Modal>
}
function ProjectCard({p,compact=false}){
  const {go,save,edit,get,one}=useApp()
  const tasks=get('task',p.id),n=tasks.filter(t=>!t.done).length
  const late=p.due&&p.due<day()&&!p.archived&&p.progress<100
  return <article className={cx('project-card',compact&&'compact')} style={{'--project':p.color}} role="button" tabIndex={0} onKeyDown={onKeyActivate(()=>go('project',{pid:p.id}))}
    onClick={()=>go('project',{pid:p.id})} draggable={compact} onDragStart={e=>e.dataTransfer.setData('mulu/project',p.id)}>
    <div className="row gap8"><span className="folder-logo" aria-hidden/><span className="code grow truncate">{p.code||p.type}</span>
      <Actions><Btn small kind={cx('ghost',p.pinned&&'pinned')} title={p.pinned?'取消置顶':'置顶'} icon="Pin" onClick={()=>save({...p,pinned:!p.pinned},p.pinned?'取消置顶':'置顶项目')}/><Btn small kind="ghost" icon="SquarePen" title="编辑项目" onClick={()=>edit('project',p)}/></Actions></div>
    <h3 title={p.name} className="truncate">{p.name}</h3>
    <div className="muted truncate">{p.parent&&one(p.parent)?'子项目 · '+one(p.parent).name:p.client||p.type}</div>
    <div className="row project-state"><span>{p.archived?'已归档':p.stage}</span><strong>{p.progress}%</strong></div>
    <Progress value={p.progress} color={p.color} show={false}/>
    <div className="row footer-line"><Avatar name={p.owner} color={p.color}/><span className="grow truncate">{p.owner||'未分配'}</span><span className="row gap5"><Icon name="ListChecks" size={15}/>{n}</span><span className={cx('row gap5',late&&'red')}><Icon name="CalendarDays" size={14}/>{md(p.due)}</span></div>
  </article>
}
export function Projects(){
  const {projects,get,one,go,edit,save,exp,view,show,drop}=useApp()
  const [mode,setMode]=useState(view.mode||localStorage.getItem('projectMode')||'cards'),[q,query]=useState(''),[filter,setFilter]=useState('open'),[type,choose]=useState('')
  const [collapsed,fold]=useState([]),[dragging,setDragging]=useState(false)
  const active=projects.filter(p=>!p.archived)
  const visible=projects.filter(p=>filter==='pinned'?p.pinned:filter==='open'?!p.archived:filter==='archived'?p.archived:true)
    .filter(p=>match(p,q)&&(!type||type===p.type)).sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||String(a.due||'9999').localeCompare(String(b.due||'9999'))||a.name.localeCompare(b.name))
  const tasks=get('task').filter(t=>!t.done&&(!t.project||active.find(p=>p.id===t.project)))
  const grouped=Array.from(new Set(visible.flatMap(p=>p.stages)))
  const listRows=[]
  function populate(parent,depth=0){
    for(const p of visible.filter(x=>parent?x.parent===parent:!visible.some(y=>y.id===x.parent))){
      listRows.push([p,depth])
      if(!collapsed.includes(p.id)&&depth<12)populate(p.id,depth+1)
    }
  }
  populate('')
  async function onDropFolder(e){
    e.preventDefault();setDragging(false)
    if(!e.dataTransfer.files?.length)return
    const roots=await drop(e.dataTransfer.files,'','folder')
    if(roots?.length)show(<ProjectEditor initialRoots={roots}/>)
  }
  return <div className={cx('page',dragging&&'dropzone')} onDragOver={e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();setDragging(true)}}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget))setDragging(false)}} onDrop={onDropFolder}>
    <PageTitle title="项目总览" hint={'在办 '+active.length+' 项 · '+tasks.length+' 项待办 · '+get('group').filter(g=>g.final).length+' 份定稿 · 支持拖入工作区文件夹直接建项目'}>
      <Btn icon="FileDown" onClick={()=>exp('ledger')}>导出台账</Btn>
      <Btn icon="Plus" kind="primary" onClick={()=>edit('project')}>新建项目</Btn>
    </PageTitle>
    <div className="row spread wrap controls"><Tabs style="tabs" value={filter} onChange={setFilter} items={[['open','在办项目',null,active.length],['pinned','已置顶'],['archived','已归档'],['all','全部']]}/>
      <Tabs value={mode} onChange={v=>{setMode(v);localStorage.setItem('projectMode',v)}} items={[['cards','卡片','LayoutGrid'],['list','列表','List'],['kanban','看板','Columns3'],['timeline','时间轴','ChartGantt']]}/>
    </div>
    <div className="row gap8 filters"><Search value={q} onChange={query} placeholder="搜索名称、编号、单位…"/><Select value={type} onChange={choose} options={[...new Set(projects.map(p=>p.type))]} placeholder="所有类型"/><span className="grow"/><span className="muted">共 {visible.length} 个项目</span></div>
    {!visible.length?<Blank title={projects.length?'没有匹配的项目':'建立你的第一个项目'} hint={projects.length?'试试切换筛选条件':'关联同步目录里的文件夹，木录会根据原有结构绘制导图。'}><Btn icon="Plus" kind="primary" onClick={()=>edit('project')}>新建项目</Btn></Blank>:
      mode==='cards'?<div className="project-grid">{visible.map(p=><ProjectCard p={p} key={p.id}/>)}</div>:
      mode==='list'?<div className="panel table-wrap"><table><thead><tr>{['项目名称','委托单位','阶段','进度','负责人','截止日',''].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{listRows.map(([p,depth])=><tr key={p.id} onClick={()=>go('project',{pid:p.id})}><td style={{paddingLeft:16+depth*22}}><div className="row">{visible.some(x=>x.parent===p.id)&&<Btn icon={collapsed.includes(p.id)?'ChevronRight':'ChevronDown'} small kind="ghost" onClick={e=>{e.stopPropagation();fold(collapsed.includes(p.id)?collapsed.filter(x=>x!==p.id):[...collapsed,p.id])}}/>}<Icon name="Folder" color={p.color}/><div><b>{p.name}</b><small>{p.code}</small></div></div></td><td>{p.client||'—'}</td><td><Badge>{p.stage}</Badge></td><td><Progress value={p.progress} color={p.color}/></td><td>{p.owner}</td><td>{p.due||'—'}</td><td><Actions><Btn small kind="ghost" icon="Pencil" title="编辑" onClick={()=>edit('project',p)}/></Actions></td></tr>)}</tbody></table></div>:
      mode==='kanban'?<><p className="muted">将项目拖到本类型的其他阶段，可同步调整进度。</p><div className="kanban">{grouped.map(stage=>{
        const list=visible.filter(p=>p.stage===stage)
        return <div key={stage} className="column" onDragOver={e=>e.preventDefault()} onDrop={e=>{
          const p=one(e.dataTransfer.getData('mulu/project'))
          if(!p||p.stage===stage)return
          if(!p.stages.includes(stage))throw Error('该项目不包含此阶段，请先编辑阶段流程')
          save({...p,stage,progress:Math.round((p.stages.indexOf(stage)+1)*100/p.stages.length)},'调整阶段')
        }}><div className="row"><b>{stage}</b><Badge>{list.length}</Badge></div>{list.map(p=><ProjectCard compact key={p.id} p={p}/>)}</div>
      })}</div></>:<Timeline items={visible.flatMap(p=>[p,...get('task',p.id)])}/>}
  </div>
}
function Overview({p}){
  const {go,get,one,projects,show,edit,save,exp,remove,ask}=useApp()
  const related=projects.filter(r=>r.parent===p.id),items=get('item',p.id),people=get('person',p.id)
  const pairs=[['编号',p.code],['类型',p.type],['委托单位',p.client],['地点',p.address],['负责人',p.owner],['起止日期',[p.start,p.due].filter(Boolean).join(' 至 ')],...Object.entries(p.custom||{})]
  return <div className="inner flow"><div className="panel pad flow">
    <div className="row spread"><h3>项目详情</h3><div className="row wrap"><Btn small icon="FileDown" onClick={()=>exp('report',{project:p.id})}>导出过程记录</Btn><Btn small icon="Copy" onClick={()=>show(<ProjectEditor clone={p}/>)}>复制项目</Btn><Btn small icon="FolderPlus" onClick={()=>show(<ProjectEditor parent={p}/>)}>新建子项目</Btn><Btn small icon="Archive" onClick={()=>save({...p,archived:!p.archived},p.archived?'取消归档':'归档项目')}>{p.archived?'恢复在办':'归档项目'}</Btn></div></div>
    <div className="steps">{p.stages.map((stage,i)=><button key={stage} title="切换阶段并更新进度" className={cx(i<=p.stages.indexOf(p.stage)&&'active')} onClick={()=>save({...p,stage,progress:Math.round((i+1)*100/p.stages.length)},'更新阶段')}>{i+1}. {stage}</button>)}</div>
    <div className="details">{pairs.map(([k,v])=><div key={k}><small>{k}</small><div>{v||'—'}</div></div>)}</div>
    {p.body&&<p className="pre">{p.body}</p>}
    <Backlinks target={p}/>
    {get('note',p.id).length>0&&<div className="row wrap"><b>项目知识页</b>{get('note',p.id).map(n=><Btn key={n.id} small icon="BookOpen" onClick={()=>go('notes',{id:n.id})}>{n.name}</Btn>)}</div>}
    <div className="row wrap">{p.parent&&one(p.parent)&&<Btn small icon="CornerLeftUp" onClick={()=>go('project',{pid:p.parent})}>{one(p.parent).name}</Btn>}{related.map(r=><Btn key={r.id} small icon="CornerDownRight" onClick={()=>go('project',{pid:r.id})}>{r.name}</Btn>)}</div>
    <div className="row wrap"><b>项目成员</b>{people.map(v=><Btn key={v.id} small onClick={()=>edit('person',v)}>{v.name} · {v.role}</Btn>)}<Btn icon="UserPlus" kind="ghost" small onClick={()=>edit('person',{projects:[p.id]})}>添加成员</Btn></div>
    <div className="row wrap"><b>项目依据</b>{items.map(r=><Btn key={r.id} kind={['废止','被替代'].includes(r.status)?'danger':''} small onClick={()=>edit('item',r)}>{r.name} {r.status}</Btn>)}<Btn icon="Library" kind="ghost" small onClick={()=>go('library',{pid:p.id})}>管理依据</Btn></div>
  </div>
  <Reviews pid={p.id}/>
  <div className="row spread"><span className="muted">最后修改 · {time(p._at,true)} · {p._device}</span>
    <Btn small kind="ghost red" icon="Trash2" onClick={()=>remove(p,()=>go('home'))}>移除项目记录</Btn></div></div>
}
function Journal({p}){
  const {db,get,save,remove,exp}=useApp()
  const [title,setTitle]=useState(''),[body,setBody]=useState(''),[date,setDate]=useState(day())
  const journals=get('journal',p.id)
  const reviews=get('review',p.id)
  const deliveries=get('delivery',p.id)
  const ownedIds=useMemo(()=>new Set(db.rows.filter(r=>r.id===p.id||r.project===p.id).map(r=>r.id)),[db.rows,p.id])
  const events=useMemo(()=>{
    const list=[
      ...journals.map(r=>({id:r.id,date:r.date||String(r._at||'').slice(0,10),kind:'journal',badge:'动态',tone:'green',title:r.name,body:r.body,raw:r})),
      ...reviews.map(r=>({id:'rev:'+r.id,date:r.date||'',kind:'review',badge:'评审 · '+r.result,tone:r.result==='通过'?'green':'amber',title:r.name,body:[r.attendees,r.body].filter(Boolean).join('\n')})),
      ...deliveries.map(r=>({id:'del:'+r.id,date:r.date||'',kind:'delivery',badge:'对外交付',tone:'green',title:r.name+' → '+r.recipient,body:(r.files||[]).map(f=>f.path).join('、')})),
      ...db.log.filter(l=>l.ids?.some(k=>ownedIds.has(k))).slice(0,60).map(l=>({id:'log:'+l.id,date:String(l.at||'').slice(0,10),kind:'log',badge:'记录',tone:'',title:l.label,body:time(l.at,true)+' · '+l.device}))
    ]
    return list.sort((a,b)=>String(b.date).localeCompare(String(a.date)))
  },[journals,reviews,deliveries,db.log,ownedIds])
  async function submit(e){
    e.preventDefault()
    if(!title.trim())return
    await save({kind:'journal',id:uid(),project:p.id,name:title.trim(),body:body.trim(),date:date||day()},'记录项目动态')
    setTitle('');setBody('')
  }
  return <div className="inner flow">
    <div className="row spread wrap">
      <div><h3>项目动态</h3><small>按日期记录进展、评审、交付与主要变更，支持导出动态小结。</small></div>
      <Btn small icon="FileDown" onClick={()=>exp('journal',{project:p.id})}>导出动态小结</Btn>
    </div>
    <form className="panel pad flow" onSubmit={submit}>
      <div className="row wrap gap8">
        <input className="grow" value={title} onChange={e=>setTitle(e.target.value)} placeholder="记一笔项目动态或阶段说明…"/>
        <input type="date" style={{width:146}} value={date} onChange={e=>setDate(e.target.value)}/>
        <Btn small kind="primary" type="submit" disabled={!title.trim()}>记录</Btn>
      </div>
      <textarea rows={2} value={body} onChange={e=>setBody(e.target.value)} placeholder="补充背景、结论或下一步安排（可选）"/>
    </form>
    {!events.length?<Blank icon="Activity" title="暂无项目动态"/>:<div className="panel">{events.map(ev=><div key={ev.id} className="resource-row">
      <small className="mono" style={{minWidth:84}}>{ev.date||'—'}</small>
      <Badge tone={ev.tone}>{ev.badge}</Badge>
      <div className="grow"><b className="truncate">{ev.title}</b>{ev.body&&<small className="pre">{ev.body}</small>}</div>
      {ev.raw&&<Btn small kind="ghost red" icon="Trash2" title="移除动态" onClick={()=>remove(ev.raw)}/>}
    </div>)}</div>}
  </div>
}
export function Project({p}){
  const {view,go,edit,get,call,exp}=useApp()
  const tab=view.tab||'board'
  const count=get('task',p.id).filter(t=>!t.done).length
  return <div className="project-screen">
    <div className="project-top"><div className="row gap12">
      <span className="project-bullet" style={{background:p.color}}/><h2 className="truncate" title={p.name}>{p.name}</h2>
      <Badge>{p.stage} · {p.progress}%</Badge><span className="muted truncate">{p.code}</span><div className="grow"/>
      <Btn small icon="FolderOpen" onClick={()=>call('open',{path:p.roots[0]})}>打开目录</Btn><Btn small icon="Settings2" onClick={()=>edit('project',p)}>编辑项目</Btn>
    </div><Tabs style="tabs" value={tab} onChange={tab=>go('project',{pid:p.id,tab})} items={[['board','画布','Workflow'],['files','文件','FolderClosed'],['versions','版本与交付','Layers3'],['tasks','计划','CalendarCheck',count],['map','地图','Map'],['journal','动态','Activity'],['overview','详情与评审','ClipboardList']]}/></div>
    <div className="project-body" key={tab}>{tab==='overview'?<Overview p={p}/>:tab==='journal'?<Journal p={p}/>:tab==='board'?<Board p={p}/>:tab==='files'?<Files p={p}/>:tab==='versions'?<Versions p={p}/>:tab==='tasks'?<Tasks pid={p.id}/>:<GeoMap pid={p.id}/>}</div>
  </div>
}
