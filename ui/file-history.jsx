import React,{useState,useMemo,useEffect} from 'react'
import {useApp,useLoad,basename,ext,size,time,Btn,Check,Msg,Loader,Icon,cx,Modal,Badge,Select,Blank,Search,FileIcon,matchText,inFolder} from './kit'
import {Difference} from './diff-view'
import {Preview} from './preview'
import './revisions.css'

const timeFull=v=>new Date(v).toLocaleString('sv-SE')
const action=v=>v.label?.split(' · '+basename(v.path))[0]||'保存文件版本'
const ref=v=>({rev:v.rev,id:v.id})
const version=v=>({...v,label:'V'+v.number+' · '+timeFull(v.at)})
const previewable=p=>/^(doc[xm]?|xls[xm]?|ppt[xm]?|wps|pdf|txt|csv|tsv|md|json|xml|log|ini|cfg|rtf|js|ts|py|css|html|rst|sql|kml|geojson|png|jpe?g|gif|webp|bmp)$/.test(ext(p))
function TimelineEntry({v,selected,choose,current}){
  return <button className={cx('timeline-entry',selected&&'selected')} type="button" onClick={choose}>
    <div className="row gap6"><b>V{v.number}</b><span className="truncate grow" title={v.label}>{action(v)}</span>
      {current&&<Badge tone="green">最新</Badge>}</div>
    <small>{timeFull(v.at)}</small>
    <small className="truncate">{v.device} · {v.missing?'文件缺失':size(v.size)}</small>
    {v.note&&<span className="entry-note" title={v.note}>{v.note}</span>}
  </button>
}
export function FileHistory({path}){
  const {call,show,ask,apply,exp,busy,msg,db,close}=useApp()
  const [tick,bump]=useState(0),[target,select]=useState(''),[baseline,selectBase]=useState(''),[note,setNote]=useState('')
  const [inspectDisk,showDisk]=useState(false)
  const head=db.rows.find(r=>r.kind==='fileRevision'&&r.path===path)?._heads.join()
  const {data:d,loading,error}=useLoad(()=>call('fileHistory',{path}),[path,head,tick])
  const list=d?.versions||[],selected=list.find(v=>v.rev===target)||list[0]
  const valid=list.filter(v=>!v.missing)
  const prior=valid.find(v=>selected?.parents.includes(v.rev))||valid.find(v=>v.number<selected?.number)
  const earlier=valid.find(v=>v.rev===baseline&&v.rev!==selected?.rev)||prior
  const haveFile=d&&!d.disk.missing&&!d.disk.error
  const canSave=haveFile&&!busy&&d.heads.length<=1
  const auto=db.settings.autoHistory
  const changed=!!(list.length&&haveFile&&(list[0].missing||d.disk.hash!==list[0]?.hash))
  const comparingDisk=inspectDisk&&haveFile&&selected&&!selected.missing
  const choose=v=>{select(v.rev);selectBase('');showDisk(false)}
  async function run(op,args={}){
    const result=await call(op,{path,...args})
    apply(result.snapshot);select('');selectBase('');setNote('');showDisk(false);bump(n=>n+1)
    const count=result.history.versions.length
    msg(op==='restoreFile'?'已恢复，之前的内容仍在历史中':op==='watchFile'?(args.tracking?'已启用自动记录':'已暂停自动记录'):count===list.length?'内容未变化，已保留现有版本':'已保存 V'+count)
  }
  function restore(){
    const replacing=!d.disk.missing
    ask({title:replacing?'恢复到 V'+selected.number+'？':'从 V'+selected.number+' 找回原件？',
      body:<div className="flow"><b>{path}</b><p>{replacing?'当前文件将替换为所选版本。恢复前会先记录尚未保存到历史的内容，之后仍可恢复回来。':'将在原路径重新创建文件。'}</p>
        <p>请先关闭正在编辑此文件的程序。网盘可能同步此次变更。</p></div>,action:'确认恢复',danger:true,
      onConfirm:()=>run('restoreFile',{...ref(selected),head:d.heads[0],expectedHash:d.disk.hash})})
  }
  const paused=!!d&&!d.tracking&&list.length>0
  const submit=()=>{if(canSave)return run('recordFile',{note})}
  return <Modal title={'文件历史 · '+basename(path)} subtitle={path} className="file-history" width={1270} onSubmit={submit}
    footer={<>
      <Btn icon="RefreshCw" title="重新核对磁盘文件" onClick={()=>bump(n=>n+1)}/>
      {!!list.length&&<Btn icon="FileSpreadsheet" onClick={()=>exp('fileLog',{path})}>导出记录</Btn>}
      <span className="grow"/>
      {selected&&!selected.missing&&<>
        {previewable(selected.path)&&<Btn icon="Eye" onClick={()=>show(<Preview path={selected.path} revision={selected}/>)}>预览此版</Btn>}
        <Btn icon="Download" onClick={()=>exp('original',{ref:ref(selected)})}>导出原件</Btn>
        <Btn kind="primary" icon="RotateCcw" disabled={busy||!!d.disk.error||d.heads.length!==1||d.disk.hash===selected.hash} onClick={restore}>恢复此版</Btn>
      </>}
      {!list.length&&<Btn onClick={close}>关闭</Btn>}
    </>}>
    {loading?<Loader text="正在核对磁盘内容与版本记录…"/>:error?<Msg tone="warning">{error}</Msg>:<>
      <div className="working-copy row wrap gap8">
        <div className="row gap6">
          <Icon name="FileClock" size={18}/>
          <b>{d.disk.error?'无法读取':d.disk.missing?'原件缺失':'工作文件'}</b>
          {haveFile&&<small>{size(d.disk.size)} · {timeFull(d.disk.mtime)}</small>}
          {haveFile&&!!list.length&&<Badge tone={changed?'amber':'green'}>{changed?'有新修改':'已记录'}</Badge>}
        </div>
        <span className="grow"/>
        <input aria-label="版本说明" placeholder="版本说明（可选）" maxLength={1000} value={note} onChange={e=>setNote(e.target.value)} disabled={!haveFile}/>
        <Btn kind="primary" icon="GitCommitHorizontal" type="submit" disabled={!canSave}>{list.length?'保存版本':'保存首版'}</Btn>
        {!!list.length&&auto&&<Btn icon={paused?'Play':'Pause'} disabled={busy||d.heads.length>1||paused&&!haveFile}
          onClick={()=>run('watchFile',{tracking:paused})}>{paused?'恢复自动记录':'暂停自动记录'}</Btn>}
      </div>
      {d.disk.error&&<Msg tone="warning">{d.disk.error}</Msg>}
      {d.heads.length>1&&<Msg tone="warning">存在多个离线分支。可分别预览、比较或导出原件，恢复前请先在同步中心处理冲突。</Msg>}
      {!auto&&<Msg>本机已关闭自动记录，可以在这里手动保存版本。</Msg>}
      {!list.length?<Blank icon="FileClock" title="此文件还没有历史版本" hint="保存首版后即可按时间回溯。原件快照保存在工作区的「_木录数据/文件版本」，网盘会按你的设置同步。">
        {auto&&<small>启用后，木录运行期间会记录检测到的稳定保存内容。</small>}
      </Blank>:<div className="revision-grid">
        <div className="timeline"><div className="timeline-top row spread"><b>时间线 · {list.length}</b><small>{paused||!auto?'自动记录暂停':'自动记录中'}</small></div>
          {list.map((v,i)=><TimelineEntry key={v.rev} v={v} selected={v===selected} choose={()=>choose(v)} current={d.heads.includes(v.rev)}/>)}
        </div>
        <div className="revision-content">
          <div className="row wrap gap6">
            {earlier&&!selected.missing&&!comparingDisk&&<>
              <small>基准</small><Select aria-label="基准版本" value={earlier.rev} onChange={selectBase} options={valid.filter(v=>v.rev!==selected.rev).map(v=>[v.rev,version(v).label])}/>
              <Icon name="ArrowRight" size={15}/>
            </>}
            <b>V{selected.number} · {action(selected)}</b><span className="grow"/>
            {!comparingDisk&&prior&&earlier?.rev!==prior.rev&&<Btn small kind="ghost" onClick={()=>selectBase('')}>与上一版比较</Btn>}
            {haveFile&&!selected.missing&&(comparingDisk||d.disk.hash!==selected.hash)&&<Btn small icon="GitCompare" kind={comparingDisk?'soft':'ghost'} onClick={()=>showDisk(!comparingDisk)}>{comparingDisk?'返回历史对比':'与工作文件比较'}</Btn>}
          </div>
          {selected.note&&<p className="revision-note">{selected.note}</p>}
          {selected.missing?<Msg tone="warning">记录时原路径下没有文件。请在左侧选择有原件的版本来预览或恢复。</Msg>:
            comparingDisk?<Difference key={selected.rev+d.disk.hash+tick} name={basename(path)+'_V'+selected.number+'-工作文件'}
              left={version(selected)} right={{path,label:'工作文件',hash:d.disk.hash}}/>:
            earlier?<Difference key={earlier.rev+selected.rev} name={basename(path)+'_V'+earlier.number+'-V'+selected.number}
              left={version(earlier)} right={version(selected)}/>:
              <div className="first-version flow">
                <h3>已保存原件</h3><p>{selected.path}</p><small>{timeFull(selected.at)} · {selected.device} · {size(selected.size)}</small>
                <code>SHA-256　{selected.hash}</code>
                <p>有新版本后，这里会自动高亮与上一版的差异。</p>
              </div>}
        </div>
      </div>}
    </>}
  </Modal>
}
export function TrackedFiles({project,query='',compact=false}){
  const {db,call,fileHistory}=useApp()
  const [filter,setFilter]=useState(''),[limit,showMore]=useState(compact?4:60)
  const list=useMemo(()=>db.rows.filter(r=>r.kind==='fileRevision'&&(!project||project.roots.some(folder=>inFolder(r.path,folder)))&&
    matchText(r.path+' '+(r.note||'')+' '+r._device,query||filter)).sort((a,b)=>b._at.localeCompare(a._at)),[db.rows,project,query,filter])
  useEffect(()=>showMore(compact?4:60),[filter,query,compact])
  async function pick(){const [path]=await call('choose',{mode:'link',single:true});if(path)fileHistory(path)}
  return <div className="tracked-files panel">
    <div className="row wrap gap8 tracked-head"><Icon name="FileClock"/><b>文件历史</b><Badge>{list.length}</Badge>
      <small>{db.settings.autoHistory?'自动记录已开启':'本机仅手动保存'}</small><span className="grow"/>
      {!compact&&<Search value={filter} onChange={setFilter} placeholder="搜索文件路径或说明"/>}
      <Btn icon="FilePlus2" small onClick={pick}>选择文件</Btn>
    </div>
    {!list.length&&<p className="muted tracked-empty">{filter||query?'没有匹配的文件。':'选择文件保存首版后，即使文件同名覆盖或被删除，也可在这里找回已记录的内容。'}</p>}
    {list.slice(0,limit).map(v=><button type="button" className="tracked-file" key={v.id} onClick={()=>fileHistory(v.path)}>
      <FileIcon path={v.path}/><div className="grow"><b className="truncate">{v.name}</b><small className="truncate">{v.path}</small></div>
      {v.missing?<Badge tone="red">原件缺失</Badge>:!v.tracking?<Badge>已暂停</Badge>:<small>{size(v.size)}</small>}
      <small>{time(v._at,true)}</small><Icon name="ChevronRight" size={15}/>
    </button>)}
    {list.length>limit&&<Btn kind="ghost" small onClick={()=>showMore(limit+60)}>查看更多（剩余 {list.length-limit}）</Btn>}
  </div>
}
