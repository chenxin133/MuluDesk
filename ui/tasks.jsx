import React,{useState,useMemo,useEffect,useRef} from 'react'
import {useApp,useFields,useLoad,uid,day,md,time,cx,match,split,taskLate,Btn,Badge,Field,Select,Check,Modal,Blank,PageTitle,Icon,Actions,PathLink,PathPicker,PersonSelect,ProjectSelect,Search,Tabs,Msg,Progress,Loader,Avatar} from './kit'
const ms=86400000
const dateOf=v=>new Date(v+'T12:00:00')
const shift=(s,n)=>{const d=dateOf(s);d.setDate(d.getDate()+n);return d.toLocaleDateString('sv-SE')}
const days=(a,b)=>Math.round((dateOf(b)-dateOf(a))/ms)
function EditorFooter({row,onSaveName='保存'}){
  const {remove,close,busy,history}=useApp()
  return <>{row.id&&<><Btn kind="ghost red" icon="Trash2" onClick={()=>remove(row,close)}>移除</Btn><Btn kind="ghost" icon="History" onClick={()=>history(row.id)}>历史</Btn></>}<span className="grow"/><Btn onClick={close}>取消</Btn><Btn type="submit" kind="primary" disabled={busy}>{onSaveName}</Btn></>
}
export function TaskEditor({row={}}){
  const {save,one,get,close}=useApp()
  const {d,put,bind,choice}=useFields({kind:'task',id:uid(),name:'',priority:'中',progress:0,start:day(),due:day(),owner:'',steps:[],...row})
  const [step,addStep]=useState('')
  const p=one(d.project)
  const list=get('task',d.project).filter(r=>r.id!==d.id)
  async function submit(){
    for(const key of ['depends','parent']){
      const seen=new Set([d.id]);let id=d[key]
      while(id){if(seen.has(id))throw Error('任务关系不能循环');seen.add(id);id=one(id)?.[key]}
    }
    const steps=step.trim()?[...d.steps,{name:step.trim(),done:false}]:d.steps
    if(d.time&&d.endTime&&d.endTime<d.time)throw Error('结束时间早于开始时间')
    const done=d.progress===100
    await save({...d,done,steps,doneDate:done?(row.doneDate||day()):'',remind:d.time&&d.due?d.remind:'',endTime:d.time?d.endTime:''},row.id?'编辑待办':'添加待办')
    close()
  }
  return <Modal title={row.id?'编辑待办':'新建待办'} width={690} onSubmit={submit} footer={<EditorFooter row={row}/>}>
    <div className="form-grid">
      <Field label="要做什么" span required {...bind('name')} placeholder="填写任务或需要补充的材料"/>
      <Field label="所属项目"><ProjectSelect value={d.project} onChange={v=>{put('project',v);put('stage','');put('depends','');put('parent','')}} placeholder="个人待办"/></Field>
      <Field label="负责人"><PersonSelect {...choice('owner')}/></Field>
      <Field label="开始日期" type="date" {...bind('start')}/><Field label="截止日期" type="date" {...bind('due')}/>
      <Field label="当天时间（可选）"><div className="row gap5"><input type="time" {...bind('time')}/><span>至</span><input type="time" {...bind('endTime')}/></div></Field>
      <Field label="到点提醒" hint="运行木录时，在截止日期当天按设定时间提醒。"><Select {...choice('remind')} disabled={!d.time||!d.due} placeholder="不提醒" options={[['0','准时'],['5','提前 5 分钟'],['15','提前 15 分钟'],['30','提前 30 分钟'],['60','提前 1 小时']]}/></Field>
      <Field label="优先级"><Select {...choice('priority')} options={['高','中','低']}/></Field>
      <Field label="进度（%）" type="number" min="0" max="100" {...bind('progress',true)}/>
      <Field label="阶段"><Select placeholder="无" options={p?.stages||[]} {...choice('stage')}/></Field>
      <Field label="标签" placeholder="用顿号分隔" {...bind('tags')}/>
      <Field label="上级任务"><Select placeholder="无" options={list.map(r=>[r.id,r.name])} {...choice('parent')}/></Field>
      <Field label="前置任务"><Select placeholder="无" options={list.map(r=>[r.id,r.name])} {...choice('depends')}/></Field>
      {d.depends&&<><Field label="衔接方式"><Select value={d.relation||'FS'} onChange={v=>put('relation',v)} options={[['FS','前项完成后开始'],['SS','同时开始或更晚'],['FF','同时完成或更晚']]}/></Field><Field label="间隔天数（负数可提前）" type="number" {...bind('lag',true)}/></>}
      <div className="field span"><span>关联文件或目录</span><div className="row"><div className="grow"><PathPicker value={d.path} onChange={v=>{put('path',v);put('directory',false)}}/></div><PathPicker dir value={undefined} allowEmpty={false} placeholder="关联文件夹" onChange={v=>{put('path',v);put('directory',true)}}/></div></div>
      {d.directory&&<Field span label="待收材料文件名关键词" hint="匹配名称仅提示已找到，不自动确认完成。" {...bind('expected')}/>}
      <div className="field span"><span>检查步骤</span>
        {d.steps.map((s,i)=><div key={i} className="row"><Check value={s.done} onChange={v=>put('steps',d.steps.map((x,j)=>i===j?{...x,done:v}:x))}>{s.name}</Check><Btn small icon="X" kind="ghost" onClick={()=>put('steps',d.steps.filter((_,j)=>j!==i))}/></div>)}
        <div className="row"><input value={step} onChange={e=>addStep(e.target.value)} placeholder="添加一项检查"/><Btn icon="Plus" onClick={()=>{if(step.trim()){put('steps',[...d.steps,{name:step.trim(),done:false}]);addStep('')}}}>添加</Btn></div>
      </div>
      <Field label="补充说明" span><textarea rows={3} {...bind('body')}/></Field>
    </div>
  </Modal>
}
export function ReviewEditor({row={}}){
  const {one,save,close,get}=useApp()
  const initP=one(row.project)
  const {d,put,choice,bind}=useFields({kind:'review',id:uid(),name:'',date:day(),stage:initP?.stage||'',result:'待审',attendees:'',...row})
  const p=one(d.project)
  async function submit(){await save(d,row.id?'编辑评审':'登记评审');close()}
  return <Modal title={row.id?'编辑评审记录':'登记评审'} width={640} onSubmit={submit} footer={<EditorFooter row={row}/>}>
    <div className="form-grid"><Field label="评审名称" required {...bind('name')}/><Field label="所属项目"><ProjectSelect value={d.project||''} onChange={v=>{put('project',v);put('stage',one(v)?.stage||'')}} placeholder="未指定项目"/></Field>
      <Field label="阶段"><Select {...choice('stage')} placeholder="无" options={p?.stages||[]}/></Field>
      <Field label="日期" type="date" required {...bind('date')}/><Field label="评审结果"><Select {...choice('result')} options={['待审','通过','修改后通过','未通过','需复审']}/></Field>
      <Field label="地点" {...bind('location')}/><Field label="附件" span><PathPicker {...choice('path')}/></Field>
      <Field label="参会人员与角色" span><textarea rows={2} {...bind('attendees')} placeholder="例如，陈工（专家组长）、李工（汇报）"/></Field>
      <div className="span row wrap">{get('person').map(r=><Btn key={r.id} small icon="UserPlus" onClick={()=>put('attendees',[d.attendees,r.name+(r.role?'（'+r.role+'）':'')].filter(Boolean).join('、'))}>{r.name}</Btn>)}</div>
      <Field label="评审意见与回复" span><textarea rows={6} {...bind('body')}/></Field>
    </div>
  </Modal>
}
export function Reviews({pid}){
  const {get,edit}=useApp()
  const rows=get('review',pid).sort((a,b)=>b.date.localeCompare(a.date))
  return <div className="panel pad flow"><div className="row spread"><h3>评审记录 <Badge>{rows.length}</Badge></h3><Btn icon="Plus" small onClick={()=>edit('review',{project:pid})}>登记评审</Btn></div>
    {rows.length?rows.map(r=><div key={r.id} className="review-line"><div className="row"><b>{r.name}</b><Badge tone={r.result==='通过'?'green':'amber'}>{r.result}</Badge><span className="grow muted">{r.stage} · {r.date} · {r.location}</span>
      <Btn small kind="ghost" icon="ListPlus" onClick={()=>edit('task',{name:'跟进'+r.name,project:pid,body:r.body,path:r.path})}>转待办</Btn>
      <Btn small kind="ghost" icon="Pencil" onClick={()=>edit('review',r)}>编辑</Btn></div><small>参会　{r.attendees||'未记录'}</small><p className="pre">{r.body}</p><PathLink path={r.path}/></div>):<small>登记评审日期、参加人员、意见和结果，也可以把后续问题转为待办。</small>}
  </div>
}
function clash(r,one){
  const prior=one(r.depends)
  if(!prior)return ''
  const before=r.relation==='SS'?prior.start:prior.due
  const next=r.relation==='FF'?r.due:r.start
  if(!before||!next)return ''
  return next<shift(before,Number(r.lag||0))?'排期早于前置要求 · '+prior.name:''
}
export function Timeline({items}){
  const {one,get,edit,save,go}=useApp()
  const [zoom,set]=useState('week')
  const scale={day:39,week:15,month:5}[zoom]
  const step={day:1,week:7,month:30}[zoom]
  const dates=items.flatMap(t=>[t.start,t.due]).filter(Boolean).sort()
  const start=shift(dates[0]||day(),-2),end=shift(dates.at(-1)||day(30),5)
  const length=Math.min(10000,Math.max(days(start,end),Math.ceil(600/scale)))
  const ticks=Array.from({length:Math.ceil(length/step)},(_,i)=>shift(start,i*step))
  const issues=items.filter(t=>clash(t,one))
  const drag=useRef(null)
  function grab(e,t,what){
    e.preventDefault();e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current={x:e.clientX,t,what,el:e.currentTarget.closest('.bar')}
  }
  function change(e,endDrag=false){
    if(!drag.current)return
    const {x,t,what,el}=drag.current,delta=Math.round((e.clientX-x)/scale)
    el.style.transform='translateX('+(delta*scale)+'px)'
    if(!endDrag)return
    el.style.transform='';drag.current=null
    if(!delta){edit(t.kind,t);return}
    const start=shift(t.start||t.due,what==='right'?0:delta)
    const due=shift(t.due||t.start,what==='left'?0:delta)
    if(due>=start)save({...t,start,due},'调整排期')
  }
  return <div className="flow">
    <div className="row spread"><small>拖动条形调整日期，拖动两端改变工期。点击可编辑。</small>
      <Tabs value={zoom} onChange={set} items={[['day','日'],['week','周'],['month','月']]}/></div>
    {!!issues.length&&<Msg tone="warning">{issues.length} 项排期冲突 · {issues.map(t=>t.name).join('、')}</Msg>}
    <div className="panel timeline"><div style={{minWidth:length*scale+220}}>
      <div className="time-row"><b>项目 / 任务</b><div className="track">{ticks.map((d,i)=><small key={d} style={{left:i*step*scale}}>{zoom==='day'?d.slice(8):zoom==='month'?d.slice(0,7):md(d)}</small>)}</div></div>
      {items.map(r=>{
        const first=r.start||r.due,last=r.due||first
        const issue=clash(r,one),project=r.kind==='project'
        const current=project?r:one(r.project)
        const late=!r.done&&last<day()&&r.progress<100
        return <div className="time-row" key={r.id}>
          <button className={cx('time-name truncate',project?'is-project':'is-task',issue&&'red')} title={r.name+(issue?' · '+issue:'')} onClick={()=>project?go('project',{pid:r.id}):edit('task',r)}>{project?'◆ ':r.parent?'↳ ':''}{r.name}</button>
          <div className="track" style={{backgroundSize:step*scale+'px 100%'}}>{first?<div className="bar" title={first+' 至 '+last+' · '+(r.progress||0)+'% '+issue}
            onPointerDown={e=>grab(e,r,'all')} onPointerMove={e=>change(e)} onPointerUp={e=>change(e,true)} onPointerCancel={()=>{drag.current=null}}
            style={{left:days(start,first)*scale,width:Math.max(12,(days(first,last)+1)*scale),'--bar':issue?'#ca5249':late?'#ce903e':current?.color||'#118575'}}>
            <div style={{width:(r.progress||0)+'%'}}/><i onPointerDown={e=>grab(e,r,'left')}/><i onPointerDown={e=>grab(e,r,'right')}/><span>{r.progress||0}%</span></div>:<small>未排期</small>}
            {project&&get('review',r.id).map(v=><span key={v.id} className="milestone" title={v.name+' · '+v.date} style={{left:days(start,v.date)*scale}}>◆</span>)}
            {day()>=start&&day()<=end&&<div className="today" style={{left:days(start,day())*scale}}/>}
          </div>
        </div>
      })}
    </div></div>
  </div>
}
function Month({items,pid}){
  const {save,edit}=useApp()
  const [month,set]=useState(day().slice(0,7)+'-01')
  const first=shift(month,-((dateOf(month).getDay()+6)%7))
  const next=n=>{const d=dateOf(month);d.setMonth(d.getMonth()+n);set(d.toLocaleDateString('sv-SE'))}
  return <div className="panel calendar"><div className="row"><Btn icon="ChevronLeft" small title="上个月" onClick={()=>next(-1)}/><b>{month.slice(0,7)}</b><Btn icon="ChevronRight" small title="下个月" onClick={()=>next(1)}/><Btn small kind="ghost" onClick={()=>set(day().slice(0,7)+'-01')}>今天</Btn><span className="grow"/><small>显示截止日，拖到其他日期可调整。双击空白处新建。</small></div>
    <div className="month">{Array.from('一二三四五六日').map(v=><b key={v}>周{v}</b>)}
      {Array.from({length:42},(_,i)=>shift(first,i)).map(date=><div key={date} className={cx('date-box',date===day()&&'now',date.slice(0,7)!==month.slice(0,7)&&'outside')}
        onDragOver={e=>e.preventDefault()} onDrop={e=>{const t=items.find(x=>x.id===e.dataTransfer.getData('mulu/task'));if(t)save({...t,due:date,start:t.start?shift(date,-days(t.start,t.due)):date},'调整日程')}}
        onDoubleClick={()=>edit('task',{due:date,start:date,project:pid})}>
        <span>{Number(date.slice(8))}</span>
        {items.filter(t=>t.due===date).map(t=><button key={t.id} title={t.name} draggable onDragStart={e=>e.dataTransfer.setData('mulu/task',t.id)}
          onDoubleClick={e=>e.stopPropagation()} className={cx('event truncate',t.done&&'done',taskLate(t)&&'red')} onClick={()=>edit('task',t)}>{t.time} {t.name}</button>)}
      </div>)}
    </div>
  </div>
}
function Expected({t}){
  const {call,tick}=useApp()
  const {data}=useLoad(()=>call('scan',{folders:[t.path],recursive:true}),[t.path,tick])
  const file=data?.files.find(f=>!f.dir&&f.name.includes(t.expected))
  return file?<PathLink path={file.path}/>:<Badge tone="amber">{data?'未找到 '+t.expected:'匹配中'}</Badge>
}
export function Tasks({pid}){
  const {edit,one,get,exp,save,view}=useApp()
  const [mode,switchTo]=useState('list'),[filter,set]=useState('open'),[q,query]=useState(''),[project,choose]=useState(pid||'')
  const all=get('task',project).filter(r=>match(r,q)).sort((a,b)=>String(a.due||'9999').localeCompare(b.due||'9999')||String(a.time).localeCompare(b.time))
  const items=all.filter(r=>filter==='all'||(filter==='done'?r.done:filter==='today'?r.due===day()&&!r.done:filter==='late'?taskLate(r):!r.done))
  const actions=<><Btn icon="FileDown" onClick={()=>exp('tasks',{project})}>导出清单</Btn><Btn kind="primary" icon="Plus" onClick={()=>edit('task',{project})}>新建待办</Btn></>
  return <div className={pid?'inner flow':'page flow'}>
    {pid?<div className="row spread"><h3>任务安排</h3><div className="row">{actions}</div></div>:<PageTitle title="待办与日程" hint="按项目安排工作，关联文件、评审与交付。">{actions}</PageTitle>}
    <div className="row spread wrap"><Tabs style="tabs" value={filter} onChange={set} items={[['open','未完成',null,all.filter(r=>!r.done).length],['today','今天'],['late','逾期'],['done','已完成'],['all','全部']]}/>
      <Tabs value={mode} onChange={switchTo} items={[['list','列表','List'],['month','月历','CalendarDays'],['gantt','甘特图','ChartGantt']]}/></div>
    <div className="row wrap"><Search value={q} onChange={query} placeholder="按标题、负责人、标签搜索"/>{!pid&&<ProjectSelect value={project} onChange={choose}/>}</div>
    {mode==='month'?<Month items={items} pid={project}/>:mode==='gantt'?<Timeline items={pid?[one(pid),...items]:items}/>:!items.length?<Blank title="当前没有匹配的待办" icon="ListChecks"/>:
      <div className="panel">{items.map(t=><div key={t.id} className={cx('task-line',t.done&&'done')}>
        <div className="row gap12"><Check value={t.done} onChange={done=>save({...t,done,progress:done?100:0,doneDate:done?day():''},done?'完成待办':'重新打开待办')}/>
          <button className="grow task-name" onClick={()=>edit('task',t)}><b>{t.parent?'↳ ':''}{t.name}</b><small>{[one(t.project)?.name||'个人待办',t.stage,t.tags,t.parent?'上级 · '+one(t.parent)?.name:null].filter(Boolean).join(' · ')}</small></button>
          {clash(t,one)&&<Badge tone="red">排期冲突</Badge>}{t.priority==='高'&&<Badge tone="red">高优先级</Badge>}
          <Progress value={t.progress||0}/><div className="person-tag"><Avatar name={t.owner}/>{t.owner||'未分配'}</div>
          <span className={cx('due',taskLate(t)&&'red')}>{t.due||'未排期'} {t.time}</span><Btn icon="Pencil" title="编辑待办" kind="ghost" small onClick={()=>edit('task',t)}/>
        </div>
        {(t.path||t.steps?.length>0)&&<div className="row wrap task-more"><PathLink path={t.path} dir={t.directory}/>{t.directory&&t.expected&&<Expected t={t}/>}
          {t.steps?.map((s,i)=><Check key={i} value={s.done} onChange={done=>save({...t,steps:t.steps.map((v,j)=>j===i?{...v,done}:v)},'更新检查项')}>{s.name}</Check>)}</div>}
      </div>)}</div>}
  </div>
}
