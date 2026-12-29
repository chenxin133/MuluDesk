import React,{useState,useMemo} from 'react'
import {useApp,Btn,Badge,Icon,Modal,Search,Tabs,ProjectSelect,Blank,PageTitle,Progress,Avatar,PathLink,Actions,onKeyActivate,day,md,time,uid,cx,match,byDate,taskLate} from './kit'

const weekNames=['日','一','二','三','四','五','六']
const dateOf=s=>new Date(s+'T12:00:00')
const shift=(s,n)=>{const d=dateOf(s);d.setDate(d.getDate()+n);return d.toLocaleDateString('sv-SE')}
const diffDays=(a,b)=>Math.round((dateOf(b)-dateOf(a))/86400000)

// Chinese lunar calendar via built-in Intl (no external dependency)
const lunarFmt=new Intl.DateTimeFormat('zh-CN-u-ca-chinese',{month:'long',day:'numeric'})
const lunarDayNames=['','初一','初二','初三','初四','初五','初六','初七','初八','初九','初十',
  '十一','十二','十三','十四','十五','十六','十七','十八','十九','二十',
  '廿一','廿二','廿三','廿四','廿五','廿六','廿七','廿八','廿九','三十']
const lunarMonthMap={'一月':'正月','十一月':'冬月','十二月':'腊月','闰一月':'闰正月','闰十一月':'闰冬月','闰十二月':'闰腊月'}
const lunarCache=new Map()
function lunarInfo(dateStr){
  if(lunarCache.has(dateStr))return lunarCache.get(dateStr)
  const parts=lunarFmt.formatToParts(dateOf(dateStr))
  const rawM=parts.find(p=>p.type==='month')?.value||''
  const rawD=Number(parts.find(p=>p.type==='day')?.value||1)
  const month=lunarMonthMap[rawM]||rawM
  const dayText=lunarDayNames[rawD]||String(rawD)
  const info={month,day:dayText,full:month+dayText,short:rawD===1?month:dayText}
  lunarCache.set(dateStr,info)
  return info
}

// Chinese statutory holidays & makeup workdays (2025-2027)
const holidaySpans=[
  {name:'元旦',start:'2025-01-01',end:'2025-01-01',days:1,label:'1月1日·放1天',dayMark:{'2025-01-01':'元旦'}},
  {name:'春节',start:'2025-01-28',end:'2025-02-04',days:8,label:'1月28日–2月4日·放8天',dayMark:{'2025-01-28':'除夕','2025-01-29':'春节'}},
  {name:'清明节',start:'2025-04-04',end:'2025-04-06',days:3,label:'4月4日–6日·放3天',dayMark:{'2025-04-04':'清明'}},
  {name:'劳动节',start:'2025-05-01',end:'2025-05-05',days:5,label:'5月1日–5日·放5天',dayMark:{'2025-05-01':'劳动节'}},
  {name:'端午节',start:'2025-05-31',end:'2025-06-02',days:3,label:'5月31日–6月2日·放3天',dayMark:{'2025-05-31':'端午'}},
  {name:'国庆中秋',start:'2025-10-01',end:'2025-10-08',days:8,label:'10月1日–8日·放8天',dayMark:{'2025-10-01':'国庆','2025-10-06':'中秋'}},
  {name:'元旦',start:'2026-01-01',end:'2026-01-03',days:3,label:'1月1日–3日·放3天',dayMark:{'2026-01-01':'元旦'}},
  {name:'春节',start:'2026-02-15',end:'2026-02-23',days:9,label:'2月15日–23日·放9天',dayMark:{'2026-02-16':'除夕','2026-02-17':'春节'}},
  {name:'清明节',start:'2026-04-04',end:'2026-04-06',days:3,label:'4月4日–6日·放3天',dayMark:{'2026-04-05':'清明'}},
  {name:'劳动节',start:'2026-05-01',end:'2026-05-05',days:5,label:'5月1日–5日·放5天',dayMark:{'2026-05-01':'劳动节'}},
  {name:'端午节',start:'2026-06-19',end:'2026-06-21',days:3,label:'6月19日–21日·放3天',dayMark:{'2026-06-19':'端午'}},
  {name:'中秋节',start:'2026-09-25',end:'2026-09-27',days:3,label:'9月25日–27日·放3天',dayMark:{'2026-09-25':'中秋'}},
  {name:'国庆节',start:'2026-10-01',end:'2026-10-07',days:7,label:'10月1日–7日·放7天',dayMark:{'2026-10-01':'国庆'}},
  {name:'元旦',start:'2027-01-01',end:'2027-01-03',days:3,label:'1月1日–3日·放3天',dayMark:{'2027-01-01':'元旦'}},
  {name:'春节',start:'2027-02-06',end:'2027-02-12',days:7,label:'2月6日–12日·放7天',dayMark:{'2027-02-05':'除夕','2027-02-06':'春节'}},
  {name:'清明节',start:'2027-04-04',end:'2027-04-06',days:3,label:'4月4日–6日·放3天',dayMark:{'2027-04-05':'清明'}},
  {name:'劳动节',start:'2027-05-01',end:'2027-05-05',days:5,label:'5月1日–5日·放5天',dayMark:{'2027-05-01':'劳动节'}},
  {name:'端午节',start:'2027-06-09',end:'2027-06-11',days:3,label:'6月9日–11日·放3天',dayMark:{'2027-06-09':'端午'}},
  {name:'中秋节',start:'2027-09-15',end:'2027-09-17',days:3,label:'9月15日–17日·放3天',dayMark:{'2027-09-15':'中秋'}},
  {name:'国庆节',start:'2027-10-01',end:'2027-10-07',days:7,label:'10月1日–7日·放7天',dayMark:{'2027-10-01':'国庆'}}
]
const holidayDates=new Set()
const festivalLabel={}
for(const h of holidaySpans){
  let cur=h.start
  while(cur<=h.end){holidayDates.add(cur);cur=shift(cur,1)}
  Object.assign(festivalLabel,h.dayMark||{})
}
const makeupWorkdays=new Set([
  '2025-01-26','2025-02-08','2025-04-27','2025-09-28','2025-10-11',
  '2026-01-04','2026-02-14','2026-02-28','2026-05-09','2026-09-20','2026-10-10'
])

function nextHoliday(today){
  for(const h of holidaySpans){
    if(today>=h.start&&today<=h.end)return {inHoliday:true,days:0,name:h.name,label:h.label}
    if(h.start>today)return {inHoliday:false,days:diffDays(today,h.start),name:h.name,label:h.label}
  }
  return null
}

function greeting(device){
  const h=new Date().getHours()
  const base=h<6?'夜深了':h<12?'上午好':h<14?'中午好':h<18?'下午好':'晚上好'
  const raw=String(device||'').split(' · ')[0].trim()
  if(!raw||/^(PC|DESKTOP|LAPTOP|WIN|USER|HOST)[-_]/i.test(raw)||/^[A-Z0-9_-]{8,}$/.test(raw)||raw.length<2)return base
  return base
}

function cnDateShort(s,includeYear=false){
  const d=dateOf(s)
  return (includeYear?d.getFullYear()+'年':'')+(d.getMonth()+1)+'月'+d.getDate()+'日'
}

function monthRangeTitle(cells,expand,anchor){
  if(expand){
    const d=dateOf(anchor)
    return d.getFullYear()+'年'+(d.getMonth()+1)+'月'
  }
  const a=dateOf(cells[0]),b=dateOf(cells[cells.length-1])
  const ay=a.getFullYear(),am=a.getMonth()+1,by=b.getFullYear(),bm=b.getMonth()+1
  if(ay===by&&am===bm)return `${ay}年${am}月`
  if(ay===by)return `${ay}年${am}月–${bm}月`
  return `${ay}年${am}月–${by}年${bm}月`
}

function ScratchpadModal(){
  const {get,save,remove,msg}=useApp()
  const [text,setText]=useState('')
  const today=day()
  const scratches=get('scratch').sort(byDate)
  async function add(e){
    e.preventDefault()
    if(!text.trim())return
    const body=text.trim()
    await save({kind:'scratch',id:uid(),name:body.split('\n')[0].slice(0,40),body},'随手记')
    setText('')
  }
  async function promoteToTask(s){
    await save({kind:'task',id:uid(),name:s.name,body:s.body,priority:'中',progress:0,start:today,due:today,steps:[]},'随手记转待办')
    msg('已转为待办')
  }
  async function promoteToNote(s){
    await save({kind:'note',id:uid(),name:s.name,body:s.body},'随手记存为知识页')
    msg('已存入知识库')
  }
  return <Modal title="随手记" subtitle="同步保存在本地工作区，可随时转为待办或知识页" footer={false} width={540}>
    <div className="flow">
      <form className="flow gap8" onSubmit={add}>
        <textarea autoFocus rows={3} value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.ctrlKey&&e.key==='Enter')add(e)}} placeholder="记下电话要点、临时灵感或待确认事项…"/>
        <div className="row spread">
          <small>按 Ctrl+Enter 快速保存</small>
          <Btn small kind="primary" type="submit" disabled={!text.trim()}>记一笔</Btn>
        </div>
      </form>
      {!scratches.length?<small className="muted">还没有随手记。</small>:
        <div className="wb-scratch-list">{scratches.map(s=><div key={s.id} className="wb-scratch">
          <div className="pre">{s.body}</div>
          <div className="row spread"><small>{time(s._at)}</small><Actions>
            <Btn small kind="ghost" icon="ListPlus" title="转为待办" onClick={()=>promoteToTask(s)}/>
            <Btn small kind="ghost" icon="BookOpenText" title="存为知识页" onClick={()=>promoteToNote(s)}/>
            <Btn small kind="ghost red" icon="Trash2" title="移除" onClick={()=>remove(s)}/>
          </Actions></div>
        </div>)}</div>}
    </div>
  </Modal>
}

function MiniCalendar({projects,tasks,reviews,selected,onSelect,onOpenCal,onOpenProject,holiday}){
  const [expand,setExpand]=useState(false)
  const [anchor,setAnchor]=useState(day())
  const today=day()
  const baseDate=dateOf(anchor)
  const mondayOffset=(baseDate.getDay()+6)%7
  const weekStart=shift(anchor,-mondayOffset)
  const monthStart=anchor.slice(0,7)+'-01'
  const monthGridStart=shift(monthStart,-((dateOf(monthStart).getDay()+6)%7))
  const cells=expand?Array.from({length:42},(_,i)=>shift(monthGridStart,i)):Array.from({length:7},(_,i)=>shift(weekStart,i))
  function step(delta){
    if(expand){
      const d=dateOf(monthStart);d.setMonth(d.getMonth()+delta);setAnchor(d.toLocaleDateString('sv-SE'))
    }else setAnchor(shift(anchor,delta*7))
  }
  const dotsFor=d=>({
    hasDue:projects.some(p=>!p.archived&&p.due===d),
    hasRev:reviews.some(r=>r.date===d),
    hasTask:tasks.some(t=>!t.done&&t.due===d)
  })
  const selDate=dateOf(selected)
  const selLunar=lunarInfo(selected)
  const selPrefix=selected===today?'今天':cnDateShort(selected)
  const dayProjects=projects.filter(p=>!p.archived&&p.due===selected)
  const dayReviews=reviews.filter(r=>r.date===selected)
  const dayTasks=tasks.filter(t=>t.due===selected)
  const in30=shift(today,30)
  const upcomingDue=projects.filter(p=>!p.archived&&p.due&&p.due>=today&&p.due<=in30).sort((a,b)=>a.due.localeCompare(b.due))

  return <div className="tray">
    <div className="tray-head">
      <button type="button" className="tray-title" onClick={()=>setExpand(v=>!v)}>
        <Icon name="Calendar" size={14} color="var(--teal)"/>
        <span>{monthRangeTitle(cells,expand,anchor)}</span>
        <Icon name={expand?'ChevronUp':'ChevronDown'} size={13} color="var(--subtle)"/>
      </button>
      <div className="row gap5">
        <Btn small kind="ghost" icon="ChevronLeft" title={expand?'上个月':'上一周'} onClick={()=>step(-1)}/>
        <Btn small kind="ghost" onClick={()=>{setAnchor(today);onSelect(today)}}>今天</Btn>
        <Btn small kind="ghost" icon="ChevronRight" title={expand?'下个月':'下一周'} onClick={()=>step(1)}/>
        <Btn small kind="ghost" icon={expand?'ChevronUp':'ChevronDown'} title={expand?'收起到本周':'展开整月'} onClick={()=>setExpand(v=>!v)}/>
      </div>
    </div>
    <div className="tray-card">
      {holiday&&<div className="wb-holiday-bar row spread gap8">
        <span className="row gap6"><Icon name="Sparkles" size={13} color="var(--warn)"/><b>{holiday.inHoliday?`${holiday.name}假期中`:`距${holiday.name} ${holiday.days} 天`}</b></span>
        <small>{holiday.label}</small>
      </div>}
      <div className="wb-cal-head">{['一','二','三','四','五','六','日'].map((w,i)=><span key={w} style={i>=5?{color:'color-mix(in srgb,var(--danger) 70%,var(--muted))'}:undefined}>{w}</span>)}</div>
      <div className="wb-cal-grid">{cells.map(d=>{
        const {hasDue,hasRev,hasTask}=dotsFor(d)
        const out=expand&&d.slice(0,7)!==anchor.slice(0,7)
        const isHoliday=holidayDates.has(d)
        const isWorkday=makeupWorkdays.has(d)
        const lunar=lunarInfo(d)
        const sub=festivalLabel[d]||lunar.short
        return <button key={d} type="button" className={cx('wb-day',isHoliday&&'holiday',isWorkday&&'workday',d===today&&'is-today',d===selected&&'picked',out&&'out')} onClick={()=>onSelect(d)}>
          {isHoliday&&<span className="cal-flag">休</span>}
          {isWorkday&&<span className="cal-flag">班</span>}
          <span className="day-num">{Number(d.slice(8))}</span>
          <span className="lunar truncate">{sub}</span>
          {(hasDue||hasRev||hasTask)&&<span className="wb-dots">
            {hasDue&&<i className="d-due" title="项目截止"/>}
            {hasRev&&<i className="d-rev" title="评审"/>}
            {hasTask&&<i className="d-task" title="待办"/>}
          </span>}
        </button>
      })}</div>
      <div className="wb-cal-foot">
        <div className="row spread">
          <small style={{color:'var(--strong)',fontWeight:500}}>{selPrefix} 周{weekNames[selDate.getDay()]} <span className="muted" style={{fontWeight:400,marginLeft:4}}>农历{selLunar.full}</span></small>
          <button type="button" className="text-btn" onClick={onOpenCal}>去日历 &gt;</button>
        </div>
        {(dayProjects.length+dayReviews.length+dayTasks.length)>0&&<div className="flow gap5">
          {dayProjects.map(p=><button key={p.id} type="button" className="wb-agenda-row" onClick={()=>onOpenProject(p.id)}><span className="wb-tag due">截止</span><span className="truncate grow">{p.name}</span></button>)}
          {dayReviews.map(r=><div key={r.id} className="wb-agenda-row"><span className="wb-tag rev">评审</span><span className="truncate grow">{r.name}</span><Badge>{r.result}</Badge></div>)}
          {dayTasks.map(t=><div key={t.id} className="wb-agenda-row"><span className="wb-tag task">待办</span><span className={cx('truncate grow',t.done&&'wb-strike')}>{t.time?t.time+' ':''}{t.name}</span></div>)}
        </div>}
        <div className="row gap6" style={{paddingTop:4,borderTop:'1px solid var(--line)'}}>
          <Icon name="CalendarClock" size={13} color="var(--teal)"/>
          <small style={{color:'var(--strong)',fontWeight:500}}>近期日程</small>
          <small className="truncate grow">
            {upcomingDue.length?`30 天内有 ${upcomingDue.length} 个项目截止（最近：${upcomingDue[0].name} ${md(upcomingDue[0].due)}）`:'30 天内没有项目截止'}
          </small>
        </div>
      </div>
    </div>
  </div>
}

function WeeklyDonut({done,todo,overdue,rangeText}){
  const total=done+todo+overdue
  const pct=total?Math.round((done/total)*100):0
  const r=36,c=2*Math.PI*r
  const seg=n=>total?(n/total)*c:0
  const doneLen=seg(done),todoLen=seg(todo),overLen=seg(overdue)
  return <div className="tray">
    <div className="tray-head">
      <div className="tray-title">
        <Icon name="PieChart" size={14} color="var(--teal)"/>
        <span>本周待办</span>
        <small style={{fontWeight:400,marginLeft:4}}>{rangeText}</small>
      </div>
    </div>
    <div className="tray-card">
      <div className="wb-donut-wrap">
        <div className="wb-donut">
          <svg viewBox="0 0 96 96" aria-hidden>
            <circle cx="48" cy="48" r={r} fill="none" stroke="var(--soft)" strokeWidth="10"/>
            {doneLen>0&&<circle cx="48" cy="48" r={r} fill="none" stroke="var(--green-fill)" strokeWidth="10" strokeDasharray={`${doneLen} ${c}`} strokeDashoffset={0} strokeLinecap="butt"/>}
            {todoLen>0&&<circle cx="48" cy="48" r={r} fill="none" stroke="color-mix(in srgb,var(--teal) 26%,var(--soft))" strokeWidth="10" strokeDasharray={`${todoLen} ${c}`} strokeDashoffset={-doneLen} strokeLinecap="butt"/>}
            {overLen>0&&<circle cx="48" cy="48" r={r} fill="none" stroke="var(--danger)" strokeWidth="10" strokeDasharray={`${overLen} ${c}`} strokeDashoffset={-(doneLen+todoLen)} strokeLinecap="butt"/>}
          </svg>
          <div className="wb-donut-center">
            <strong>{total?pct+'%':'—'}</strong>
            <small>已完成</small>
          </div>
        </div>
        <div className="wb-donut-stats">
          <div className="wb-donut-row"><span><i className="wb-dot-sm" style={{background:'var(--green-fill)'}}/>已完成</span><b>{done}</b></div>
          <div className="wb-donut-row"><span><i className="wb-dot-sm" style={{background:'var(--teal)'}}/>待完成</span><b>{todo}</b></div>
          <div className="wb-donut-row"><span><i className="wb-dot-sm" style={{background:'var(--danger)'}}/>已逾期</span><b>{overdue}</b></div>
        </div>
      </div>
    </div>
  </div>
}

export function Workbench(){
  const {db,projects,get,one,go,edit,save,show,preview}=useApp()
  const [quickTask,setQuickTask]=useState('')
  const [quickPid,setQuickPid]=useState('')
  const [selectedDay,setSelectedDay]=useState(day())
  const [todoTab,setTodoTab]=useState('today')
  const [projTab,setProjTab]=useState('active')

  const today=day()
  const now=dateOf(today)
  const monOffset=(now.getDay()+6)%7
  const weekStart=shift(today,-monOffset)
  const weekEnd=shift(weekStart,6)
  const in14=shift(today,14)
  const todayLunar=lunarInfo(today)
  const holiday=nextHoliday(today)

  const activeProjects=projects.filter(p=>!p.archived)
  const allTasks=get('task')
  const reviews=get('review')
  const openTasks=allTasks.filter(t=>!t.done&&(!t.project||activeProjects.some(p=>p.id===t.project)))
  const overdue=openTasks.filter(taskLate)
  const dueToday=openTasks.filter(t=>t.due===today)
  const weekOpenTasks=openTasks.filter(t=>t.due&&t.due>=weekStart&&t.due<=weekEnd)
  const doneThisWeek=allTasks.filter(t=>t.done&&((t.doneDate&&t.doneDate>=weekStart&&t.doneDate<=weekEnd)||(t.due&&t.due>=weekStart&&t.due<=weekEnd)))
  const weekOverdue=overdue.filter(t=>t.due&&t.due>=weekStart&&t.due<today)
  const weekPending=weekOpenTasks.filter(t=>!taskLate(t))

  const inboxOpen=get('inbox').filter(r=>!r.filed)
  const scratches=get('scratch')

  const isAttentionProject=p=>{
    if(p.due&&p.due<=in14)return true
    if(overdue.some(t=>t.project===p.id))return true
    if(reviews.some(r=>r.project===p.id&&['待审','需复审','未通过'].includes(r.result)))return true
    return false
  }
  const attentionProjects=useMemo(()=>activeProjects.filter(isAttentionProject),[activeProjects,overdue,reviews,in14])
  const dueIn14Projects=activeProjects.filter(p=>p.due&&p.due>=today&&p.due<=in14)
  const dueIn14Tasks=openTasks.filter(t=>t.due&&t.due>=today&&t.due<=in14)
  const dueIn14Count=dueIn14Projects.length+dueIn14Tasks.length

  const visibleTasks=useMemo(()=>{
    const base=todoTab==='today'?dueToday:todoTab==='week'?weekOpenTasks:openTasks
    return [...base].sort((a,b)=>Number(taskLate(b))-Number(taskLate(a))||String(a.due||'9999').localeCompare(String(b.due||'9999'))||({高:0,中:1,低:2}[a.priority]-{高:0,中:1,低:2}[b.priority])).slice(0,8)
  },[todoTab,dueToday,weekOpenTasks,openTasks])

  const visibleProjects=useMemo(()=>{
    if(projTab==='attention')return attentionProjects
    if(projTab==='recent')return [...activeProjects].sort((a,b)=>String(b._at||'').localeCompare(String(a._at||'')))
    return [...activeProjects].sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||String(b._at||'').localeCompare(String(a._at||'')))
  },[projTab,activeProjects,attentionProjects])

  const weekRangeText=cnDateShort(weekStart,false)+' – '+cnDateShort(weekEnd,weekStart.slice(0,4)!==weekEnd.slice(0,4))

  async function addQuickTask(e){
    e.preventDefault()
    if(!quickTask.trim())return
    await save({kind:'task',id:uid(),name:quickTask.trim(),project:quickPid,priority:'中',progress:0,start:today,due:today,owner:'',steps:[]},'快速新增待办')
    setQuickTask('')
  }
  const toggleTask=t=>save({...t,done:!t.done,progress:!t.done?100:0,doneDate:!t.done?today:''},!t.done?'完成待办':'重新打开')

  const openAttention=()=>{if(attentionProjects.length)setProjTab('attention');else go('tasks')}

  return <div className="page flow wb-page">
    <div className="page-title wb-hero row spread wrap">
      <div>
        <h1>{greeting(db.device)}</h1>
        <div className="muted sub">{now.getMonth()+1}月{now.getDate()}日 周{weekNames[now.getDay()]}  农历{todayLunar.full}</div>
      </div>
      <div className="row gap8 wrap">
        <Btn onClick={()=>go('desk')}><Icon name="Inbox" size={14} color="var(--green)"/>案头{inboxOpen.length>0&&<span className="counter">{inboxOpen.length}</span>}</Btn>
        <Btn onClick={()=>show(<ScratchpadModal/>)}><Icon name="StickyNote" size={14} color="var(--warn)"/>随手记{scratches.length>0&&<span className="counter">{scratches.length}</span>}</Btn>
        <Btn icon="Plus" kind="primary" onClick={()=>edit('project')}>新建项目</Btn>
      </div>
    </div>

    <div className="wb-kpi-grid">
      <div className="tray wb-kpi" role="button" tabIndex={0} onClick={()=>go('projects')} onKeyDown={onKeyActivate(()=>go('projects'))}>
        <div className="tray-head">
          <div className="tray-title"><Icon name="BarChart3" size={14} color="var(--teal)"/><span>进行中项目</span></div>
        </div>
        <div className="tray-card wb-kpi-body">
          <div>
            <div className="wb-kpi-num"><b>{activeProjects.length}</b><span>个</span></div>
            <div className="wb-kpi-sub">其中 {attentionProjects.length} 个需要关注</div>
          </div>
        </div>
      </div>

      <div className="tray wb-kpi" role="button" tabIndex={0} onClick={openAttention} onKeyDown={onKeyActivate(openAttention)}>
        <div className="tray-head">
          <div className="tray-title"><Icon name="TriangleAlert" size={14} color="var(--warn)"/><span>需要关注</span></div>
        </div>
        <div className="tray-card wb-kpi-body">
          <div>
            <div className="wb-kpi-num"><b>{attentionProjects.length}</b><span>个</span></div>
            <div className="wb-kpi-sub">两周内 {dueIn14Count} 项到期</div>
          </div>
        </div>
      </div>

      <div className="tray wb-kpi" role="button" tabIndex={0} onClick={()=>go('tasks')} onKeyDown={onKeyActivate(()=>go('tasks'))}>
        <div className="tray-head">
          <div className="tray-title"><Icon name="CircleCheck" size={14} color="var(--green)"/><span>待办</span></div>
        </div>
        <div className="tray-card wb-kpi-body">
          <div>
            <div className="wb-kpi-num"><b>{openTasks.length}</b><span>项</span></div>
            <div className="wb-kpi-sub">今天 {dueToday.length} · 逾期 {overdue.length} · 本周完成 {doneThisWeek.length}</div>
          </div>
        </div>
      </div>
    </div>

    <div className="wb-grid">
      <div className="flow">
        <div className="tray">
          <div className="tray-head">
            <div className="tray-title"><Icon name="ListTodo" size={14} color="var(--green)"/><span>待办</span></div>
            <div className="row gap8">
              <div className="pill-tabs" role="tablist">
                <button type="button" role="tab" aria-selected={todoTab==='today'} className={cx(todoTab==='today'&&'active')} onClick={()=>setTodoTab('today')}>今天 {dueToday.length}</button>
                <button type="button" role="tab" aria-selected={todoTab==='week'} className={cx(todoTab==='week'&&'active')} onClick={()=>setTodoTab('week')}>本周 {weekOpenTasks.length}</button>
                <button type="button" role="tab" aria-selected={todoTab==='all'} className={cx(todoTab==='all'&&'active')} onClick={()=>setTodoTab('all')}>全部 {openTasks.length}</button>
              </div>
              <button type="button" className="text-btn" onClick={()=>go('tasks')}>待办页 →</button>
            </div>
          </div>
          <div className="tray-card flush">
            {!visibleTasks.length?<div className="wb-todo-empty">
              <span className="em-icon"><Icon name="Check" size={15}/></span>
              <span>{todoTab==='today'?'今天没有要做的待办':todoTab==='week'?'本周没有待办':'当前没有未完成的待办'}</span>
            </div>:<div className="wb-todo-list">{visibleTasks.map(t=>{
              const p=one(t.project),late=taskLate(t)
              return <div key={t.id} className="wb-task-row row gap8">
                <label className="check-hit"><input type="checkbox" checked={!!t.done} onChange={()=>toggleTask(t)}/></label>
                <button type="button" className="grow wb-task-title" onClick={()=>edit('task',t)}>
                  <b className="truncate">{t.name}</b>
                  <small>{p?.name||'个人待办'}{t.owner?' · '+t.owner:''}</small>
                </button>
                {t.path&&<Btn small kind="ghost" icon="Eye" title="预览关联文件" onClick={()=>preview(t.path)}/>}
                {t.priority==='高'&&<Badge tone="red">高</Badge>}
                <span className={cx('wb-due mono',late&&'red')}>{t.due?md(t.due):'无日期'}</span>
              </div>
            })}</div>}
            <form className="wb-inline-add" onSubmit={addQuickTask}>
              <Icon name="Plus" size={14} color="var(--subtle)"/>
              <input value={quickTask} onChange={e=>setQuickTask(e.target.value)} placeholder="添加今天的待办，回车保存"/>
              <ProjectSelect value={quickPid} onChange={setQuickPid} placeholder="不属于项目"/>
            </form>
          </div>
        </div>

        <div className="tray">
          <div className="tray-head">
            <div className="tray-title"><Icon name="Folder" size={14} color="var(--warn)"/><span>项目</span></div>
            <div className="row gap8">
              <div className="pill-tabs" role="tablist">
                <button type="button" role="tab" aria-selected={projTab==='attention'} className={cx(projTab==='attention'&&'active')} onClick={()=>setProjTab('attention')}>需要关注 {attentionProjects.length}</button>
                <button type="button" role="tab" aria-selected={projTab==='active'} className={cx(projTab==='active'&&'active')} onClick={()=>setProjTab('active')}>进行中 {activeProjects.length}</button>
                <button type="button" role="tab" aria-selected={projTab==='recent'} className={cx(projTab==='recent'&&'active')} onClick={()=>setProjTab('recent')}>最近更新</button>
              </div>
              <button type="button" className="text-btn" onClick={()=>go('projects')}>全部 →</button>
            </div>
          </div>
          <div className="tray-card flush">
            {!activeProjects.length?<Blank icon="Folder" title="建立你的第一个项目" hint="关联同步目录里的文件夹，木录会根据原有结构绘制导图。"><Btn icon="Plus" kind="primary" onClick={()=>edit('project')}>新建项目</Btn></Blank>:
              !visibleProjects.length?<div className="wb-todo-empty amber">
                <span className="em-icon"><Icon name="Folder" size={15}/></span>
                <span>{projTab==='attention'?'暂无需要关注的项目':'没有进行中的项目'}</span>
              </div>:<div className="wb-proj-list">{visibleProjects.map(p=>{
                const n=allTasks.filter(t=>t.project===p.id&&!t.done).length
                return <article key={p.id} className="project-card compact" style={{'--project':p.color}} role="button" tabIndex={0} onClick={()=>go('project',{pid:p.id})} onKeyDown={onKeyActivate(()=>go('project',{pid:p.id}))}>
                  <div className="row gap8"><span className="folder-logo" aria-hidden/><span className="code grow truncate">{p.code||p.type}</span>{p.pinned&&<Icon name="Pin" size={13} color="var(--teal)"/>}</div>
                  <h3 className="truncate" title={p.name}>{p.name}</h3>
                  <div className="muted truncate">{p.client||p.type}</div>
                  <div className="row project-state"><span>{p.stage}</span><strong>{p.progress}%</strong></div>
                  <Progress value={p.progress} color={p.color} show={false}/>
                  <div className="row footer-line"><Avatar name={p.owner} color={p.color}/><span className="grow truncate">{p.owner||'未分配'}</span><span className="row gap5"><Icon name="ListChecks" size={13}/>{n}</span><span className="row gap5"><Icon name="CalendarDays" size={13}/>{md(p.due)}</span></div>
                </article>
              })}</div>}
          </div>
        </div>
      </div>

      <div className="flow">
        <MiniCalendar projects={projects} tasks={allTasks} reviews={reviews} selected={selectedDay} onSelect={setSelectedDay} onOpenCal={()=>go('tasks')} onOpenProject={pid=>go('project',{pid})} holiday={holiday}/>
        <WeeklyDonut done={doneThisWeek.length} todo={weekPending.length} overdue={weekOverdue.length} rangeText={weekRangeText}/>
      </div>
    </div>
  </div>
}

export function ReviewsOverview(){
  const {get,one,projects,edit,go}=useApp()
  const [q,query]=useState('')
  const [pid,setPid]=useState('')
  const [result,setResult]=useState('')
  const all=get('review').sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')))
  const list=all.filter(r=>(!pid||r.project===pid)&&(!result||r.result===result)&&match(r,q))
  const countOf=s=>all.filter(r=>r.result===s).length
  return <div className="page flow">
    <PageTitle title="审查总览" hint={'共 '+all.length+' 次评审 · 待审 '+countOf('待审')+' · 修改后通过 '+countOf('修改后通过')+' · 通过 '+countOf('通过')}>
      <Btn icon="Plus" kind="primary" onClick={()=>edit('review',{project:pid||projects[0]?.id})}>登记评审</Btn>
    </PageTitle>
    <div className="row wrap gap8">
      <Search value={q} onChange={query} placeholder="搜索评审名称、参会人、意见…"/>
      <ProjectSelect value={pid} onChange={setPid}/>
      <Tabs value={result} onChange={setResult} items={[['','全部'],['待审','待审'],['修改后通过','修改后通过'],['通过','通过'],['未通过','未通过'],['需复审','需复审']]}/>
    </div>
    {!list.length?<Blank icon="ClipboardCheck" title="暂无评审记录" hint="在各项目或此处登记初审、专家评审、验收记录，后续问题可直接转待办。"/>:
      <div className="panel">{list.map(r=>{
        const p=one(r.project)
        return <div key={r.id} className="resource-row">
          <div className="grow flow gap5">
            <div className="row wrap gap8">
              <b className="truncate">{r.name}</b>
              <Badge tone={r.result==='通过'?'green':r.result==='未通过'?'red':'amber'}>{r.result||'待审'}</Badge>
              {p&&<button type="button" className="text-btn" onClick={()=>go('project',{pid:p.id,tab:'overview'})}>{p.name}</button>}
              <small className="mono">{r.date}{r.stage?' · '+r.stage:''}{r.location?' · '+r.location:''}</small>
            </div>
            {r.attendees&&<small>参会　{r.attendees}</small>}
            {r.body&&<div className="pre muted">{r.body}</div>}
            <PathLink path={r.path}/>
          </div>
          <Actions>
            <Btn small kind="ghost" icon="ListPlus" onClick={()=>edit('task',{name:'跟进'+r.name,project:r.project,body:r.body,path:r.path})}>转待办</Btn>
            <Btn small icon="Pencil" onClick={()=>edit('review',r)}>编辑</Btn>
          </Actions>
        </div>
      })}</div>}
  </div>
}
