import React,{useState,useMemo,useEffect,useRef} from 'react'
import {marked} from 'marked'
import DOMPurify from 'dompurify'
import {useApp,useFields,useLoad,uid,day,time,cx,basename,dirname,ext,join,libraryGuess,split,match,byDate,Icon,Btn,Badge,Modal,Field,Check,Select,ProjectSelect,SelectProjects,PathPicker,PathLink,PageTitle,Search,Tabs,Blank,Actions,Avatar,Msg,Loader,FileIcon} from './kit'
import {Thumbnail} from './files'
import {readGeometry,intersects,geometryBox,point} from './spatial'
function buttons(row,app,saveName='保存'){
  const {close,busy,remove,history}=app
  return <>{row.id&&<><Btn icon="Trash2" kind="ghost red" onClick={()=>remove(row,close)}>移除</Btn><Btn icon="History" kind="ghost" onClick={()=>history(row.id)}>历史</Btn></>}<span className="grow"/><Btn onClick={close}>取消</Btn><Btn kind="primary" type="submit" disabled={busy}>{saveName}</Btn></>
}
export function Markdown({text}){
  const {call}=useApp()
  const html=useMemo(()=>DOMPurify.sanitize(marked.parse(text||'',{gfm:true,breaks:true}),{
    ALLOWED_TAGS:['h1','h2','h3','h4','h5','h6','div','p','hr','br','pre','code','span','blockquote','ol','ul','li','table','thead','tbody','th','tr','td','b','strong','em','i','a','del','s','details','summary','kbd','mark'],
    ALLOWED_ATTR:['href','title','colspan','rowspan'],ALLOW_DATA_ATTR:false
  }),[text])
  return <div className="markdown" onClick={e=>{const a=e.target.closest('a');if(a){e.preventDefault();const url=a.getAttribute('href')||'';if(/^https?:/i.test(url))call('url',{url})}}} dangerouslySetInnerHTML={{__html:html}}/>
}
const libraryTypes=['规范标准','报告模板','数据资料','影像资料','地点与案例','政策法规']
export function ItemEditor({row={}}){
  const app=useApp()
  const {call,save,close,get,msg}=app
  const {d,put,set,bind,choice}=useFields({id:uid(),kind:'item',projects:[],name:'',category:'',status:'',type:'规范标准',...row})
  const [coords,write]=useState(d.geometry?geometryBox(d.geometry)?.join(', ')||'':'')
  const [changed,change]=useState(false)
  async function locate(){
    if(!d.path)throw Error('请先关联文件')
    const geo=await readGeometry(d.path,call,true)
    const box=geometryBox(geo)
    if(!box)throw Error('未从文件中读取到位置，可手工输入坐标')
    put('geometry',geo);write(box.join(', '));change(false);msg('已提取空间位置')
  }
  async function submit(){
    if(d.path&&get('item').some(i=>i.path===d.path&&i.id!==d.id))throw Error('该文件已登记，可在原记录中关联多个项目')
    let geometry=d.geometry
    if(changed)geometry=coords.trim()?point(coords):null
    await save({...d,geometry},row.id?'编辑资料':'登记资料')
    close()
  }
  return <Modal title={row.id?'资料详情':'登记资料'} onSubmit={submit} width={700} footer={buttons(row,app)}>
    <div className="form-grid">
      <Field span label="原文件（可选）" hint="登记时仅引用工作区内文件，原件保留在原处。"><PathPicker value={d.path} onChange={path=>{if(!d.name&&path)set({...d,...libraryGuess(path)});else put('path',path)}}/></Field>
      <Field span required label="资料名称" {...bind('name')}/>
      <Field label="资料类型"><input list="resource-types" {...bind('type')} required/><datalist id="resource-types">{[...new Set([...libraryTypes,...get('item').map(r=>r.type)])].map(s=><option key={s}>{s}</option>)}</datalist></Field>
      <Field label="分类" {...bind('category')}/>
      <Field label="编号" {...bind('code')}/><Field label="有效状态"><Select {...choice('status')} placeholder="不适用" options={['待核实','现行','废止','被替代','未实施']}/></Field>
      <Field label="发布单位或来源" {...bind('source')}/><Field label="实施 / 采集日期" type="date" {...bind('effective')}/>
      {['被替代','废止'].includes(d.status)&&<Field span label="替代资料"><Select {...choice('replacement')} options={get('item').filter(v=>v.id!==d.id).map(v=>[v.id,v.name])} placeholder="未指定"/></Field>}
      <Field label="标签" {...bind('tags')}/><Field label="地址" {...bind('address')}/>
      <Field span label="位置（WGS 84）" hint="经度, 纬度　或　西, 南, 东, 北"><div className="row"><input value={coords} onChange={e=>{write(e.target.value);change(true)}} placeholder="120.12, 30.25"/><Btn small icon="LocateFixed" onClick={locate}>从文件提取</Btn></div></Field>
      <div className="field span"><span>关联到项目依据</span><SelectProjects {...choice('projects')}/></div>
      <Field span label="备注"><textarea rows={3} {...bind('body')}/></Field>
    </div>
  </Modal>
}
function ImportItems({paths,pid}){
  const {get,save,call,close,busy}=useApp()
  const [skip,skipSet]=useState([])
  const byPath=new Set(get('item').map(r=>r.path))
  const unique=[...new Set(paths)].filter(p=>!byPath.has(p))
  const [status,progress]=useState('')
  const [geo,setGeo]=useState(true),[dedup,setDedup]=useState(true)
  const [report,done]=useState('')
  async function submit(){
    if(report){close();return}
    const candidates=unique.filter(p=>!skip.includes(p))
    const rows=[],errors=[],seen=new Set(get('item').map(r=>r.hash).filter(Boolean))
    let repeated=0
    try{
      for(const [i,path] of candidates.entries()){
        progress('读取 '+(i+1)+' / '+candidates.length)
        const item={id:uid(),kind:'item',...libraryGuess(path),projects:pid?[pid]:[]}
        if(dedup){
          const [state]=await call('stats',{paths:[path],full:true})
          if(state.missing)throw Error(state.message)
          if(state.hash&&seen.has(state.hash)){repeated++;continue}
          item.hash=state.hash;seen.add(state.hash)
        }
        if(geo&&/\.(jpe?g|png|tiff?|shp|kml|kmz|geojson)$/i.test(path)){
          try{item.geometry=await readGeometry(path,call,true)}catch{errors.push(basename(path))}
        }
        rows.push(item)
      }
      if(rows.length)await save(rows,'导入资料')
      done('登记 '+rows.length+' 份，内容重复跳过 '+repeated+' 份。'+(errors.length?'以下文件未能识别位置，可手动补录：'+errors.join('、'):''))
    }finally{progress('')}
  }
  return <Modal title="核对资料" onSubmit={submit} width={650} footer={<><Btn onClick={close} disabled={!!status}>关闭</Btn><Btn kind="primary" type="submit" disabled={busy||!!status}>{report?'完成':status||'确认登记'}</Btn></>}>
    <div className="flow">{report?<Msg tone="ok">{report}</Msg>:<>
      <Msg>已按原路径排除 {paths.length-unique.length} 份。编号由文件名推测，标准有效性需人工核实。</Msg>
      <Check value={geo} onChange={setGeo}>尝试从影像、照片和空间文件提取位置</Check>
      <Check value={dedup} onChange={setDedup}>用内容校验值去重（可能下载网盘在线文件）</Check>
      {unique.map(p=><div key={p} className="row"><Check value={!skip.includes(p)} onChange={v=>skipSet(v?skip.filter(e=>e!==p):[...skip,p])}>{basename(p)}</Check><span className="grow"/><small>{libraryGuess(p).type}</small></div>)}
    </>}</div>
  </Modal>
}
export function Resources(){
  const {view,go,edit,one,get,save,call,drop,exp,show,prompt,msg}=useApp()
  const [q,query]=useState(''),[kind,type]=useState(''),[pid,project]=useState(view.pid||''),[mode,modeSet]=useState('list'),[status,statusSet]=useState(''),[range,rangeSet]=useState(false)
  const items=get('item').sort(byDate),p=one(pid)
  const chosen=items.filter(r=>match(r,q)&&(!kind||r.type===kind)&&(!status||r.status===status)&&(!range||intersects(p?.geometry,r.geometry)))
  async function add(files,folder=false){
    let paths=[]
    if(folder){
      const [r]=await call('choose',{mode:'folder'})
      if(r==null)return
      const result=await call('scan',{folders:[r],recursive:true})
      paths=result.files.filter(f=>!f.dir).map(f=>f.path)
    }else paths=files?await drop(files,'资料库','import'):await call('choose',{mode:'import',directory:'资料库'})
    if(paths.length)show(<ImportItems paths={paths} pid={pid}/>)
  }
  function template(item){
    if(!p)throw Error('请先在上方选择目标项目')
    prompt({title:'从模板生成项目文档',hint:'将写入 '+p.roots[0]+'，模板不变，重名不覆盖。',initial:p.name+'_'+basename(item.path),onDone:async name=>{
      const path=await call('template',{item:item.id,project:p.id,name});msg('已生成 '+path)
    }})
  }
  return <div className="page flow" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();add(e.dataTransfer.files)}}>
    <PageTitle title="资料库" hint="登记规范、模板、影像和地点。拖入文件即可批量识别。">
      <Btn icon="FileDown" onClick={()=>exp('library')}>导出索引</Btn><Btn icon="FolderOpen" onClick={()=>add(null,true)}>登记目录</Btn><Btn icon="Import" onClick={()=>add()}>导入文件</Btn><Btn icon="Plus" kind="primary" onClick={()=>edit('item',{projects:pid?[pid]:[]})}>新增资料</Btn>
    </PageTitle>
    <div className="row wrap gap8"><Search value={q} onChange={query} placeholder="名称、编号、来源或标签…"/>
      <Select value={kind} onChange={type} placeholder="全部类型" options={[...new Set(items.map(r=>r.type))]}/>
      <Select value={status} onChange={statusSet} placeholder="全部状态" options={['待核实','现行','废止','被替代','未实施']}/>
      <span className="grow"/><Tabs value={mode} onChange={modeSet} items={[['list','列表','List'],['tiles','缩略图','Grid2X2']]}/>
    </div>
    <div className="row wrap"><ProjectSelect value={pid} onChange={v=>{project(v);rangeSet(false)}} placeholder="选择项目以关联依据"/>
      {p&&<Check disabled={!p.geometry} value={range} onChange={rangeSet}>仅看项目范围内资料</Check>}{p&&!p.geometry&&<Btn small kind="ghost" onClick={()=>go('project',{pid,tab:'map'})}>设置项目位置</Btn>}
      <div className="grow"/><span className="muted">{chosen.length} 份资料</span></div>
    {p&&items.some(r=>r.projects?.includes(pid)&&['废止','被替代'].includes(r.status))&&<Msg tone="warning">当前项目引用了已废止或被替代的资料，请核对依据版本。</Msg>}
    {range&&<Msg>点位项目按周边 500 米查找，线、面按实际几何相交查找。无位置的资料不参与筛选。</Msg>}
    {!chosen.length?<Blank title="没有匹配的资料" icon="LibraryBig"/>:<div className={mode==='tiles'?'resource-grid':'panel'}>
      {chosen.map(r=>{
        const linked=r.projects?.includes(pid)
        return <article key={r.id} className={cx('resource-row',mode==='tiles'&&'tile')} onDoubleClick={()=>edit('item',r)}>
          {mode==='tiles'&&r.path?<Thumbnail path={r.path}/>:<FileIcon path={r.path||r.name} size={24}/>}
          <button className="record-title grow" onClick={()=>edit('item',r)}><b>{r.name}</b><small>{[r.code,r.type,r.category,r.effective,r.source].filter(Boolean).join(' · ')}</small></button>
          {r.status&&<Badge tone={r.status==='现行'?'green':['废止','被替代'].includes(r.status)?'red':'amber'}>{r.status}</Badge>}
          <Actions>{r.geometry&&<Btn small icon="MapPin" kind="ghost" title="查看位置" onClick={()=>go('map',{item:r.id})}/>}
            {r.path&&<PathLinkButton path={r.path}/>}
            {r.type==='报告模板'&&r.path&&/\.docx$/i.test(r.path)&&<Btn small title="使用此模板" icon="FilePlus2" onClick={()=>template(r)}/>}
            {p&&<Btn small kind={linked?'soft':''} icon={linked?'Check':'Plus'} onClick={()=>save({...r,projects:linked?r.projects.filter(x=>x!==pid):[...(r.projects||[]),pid]},linked?'移出依据':'关联项目依据')}>{linked?'已关联':'设为依据'}</Btn>}
          </Actions>
        </article>
      })}
    </div>}
  </div>
}
function PathLinkButton({path}){const {preview}=useApp();return <Btn icon="Eye" title="预览文件" small kind="ghost" onClick={()=>preview(path)}/>}
const noteTemplates={
  '会议纪要':'## 时间与参会人员\n\n## 议题\n\n## 决议\n\n## 后续安排\n\n| 待办 | 负责人 | 截止日期 |\n| --- | --- | --- |\n| | | |',
  '规范摘录':'## 资料与适用范围\n\n## 原文及位置\n\n> \n\n## 项目中的应用\n',
  '工作流程':'## 输入\n\n## 处理步骤\n\n1. \n\n## 质量检查\n\n## 成果\n',
  '现场记录':'## 时间地点\n\n## 现场情况\n\n## 资料清单\n\n## 待核实事项\n',
  '项目复盘':'## 目标与实际结果\n\n## 关键决策\n\n## 遇到的问题\n\n## 下次怎么做\n'
}
export function NoteEditor({row={}}){
  const app=useApp()
  const {get,save,close,one}=app
  const {d,set,bind,put,choice}=useFields({id:uid(),kind:'note',name:'',body:'',...row})
  const [mode,change]=useState('both')
  const [find,seek]=useState(''),[replace,to]=useState('')
  async function submit(){
    let v=d.parent,seen=new Set([d.id])
    while(v){if(seen.has(v))throw Error('页面不能循环嵌套');seen.add(v);v=one(v)?.parent}
    await save(d,row.id?'更新知识页':'新建知识页');close()
  }
  return <Modal title={row.id?'编辑知识页':'新建知识页'} width={1040} onSubmit={submit} footer={buttons(row,app)}>
    <div className="flow"><div className="form-grid">
      <Field label="标题" required {...bind('name')}/><Field label="所属项目"><ProjectSelect {...choice('project')} placeholder="通用知识"/></Field>
      <Field label="上级页面"><Select placeholder="顶层页面" {...choice('parent')} options={get('note').filter(x=>x.id!==d.id).map(x=>[x.id,x.name])}/></Field>
      <Field label="附件"><PathPicker {...choice('path')}/></Field>
    </div>
    <div className="row wrap"><Tabs value={mode} onChange={change} items={[['edit','编辑'],['both','分栏预览'],['preview','阅读']]}/>
      <Select value="" placeholder="追加模板" onChange={v=>{if(v)put('body',[d.body,noteTemplates[v]].filter(Boolean).join('\n\n'))}} options={Object.keys(noteTemplates)}/>
      <Select value="" placeholder="提及记录" onChange={v=>{if(v)put('body',d.body+' @'+one(v).name+' ')}} options={app.db.rows.filter(v=>['project','note','person','item'].includes(v.kind)&&v.id!==d.id).map(v=>[v.id,v.name])}/>
    </div>
    <div className="note-edit">{mode!=='preview'&&<textarea rows={14} {...bind('body')} placeholder="使用 Markdown 书写…"/>}
      {mode!=='edit'&&<div className="note-preview"><Markdown text={d.body}/></div>}</div>
    <div className="row"><input placeholder="查找" value={find} onChange={e=>seek(e.target.value)}/><input placeholder="替换为" value={replace} onChange={e=>to(e.target.value)}/><Btn small onClick={()=>find&&put('body',d.body.split(find).join(replace))}>全部替换</Btn><input placeholder="标签" {...bind('tags')}/></div>
    </div>
  </Modal>
}
export function Notes(){
  const {get,one,edit,exp,view,history,remove,go,save,msg}=useApp()
  const [q,query]=useState(''),[id,set]=useState(view.id||''),[pid,choose]=useState('')
  const readingRef=useRef(null)
  const list=get('note',pid).filter(r=>match(r,q)).sort(byDate)
  const selected=list.find(r=>r.id===id)||list[0]
  const headings=useMemo(()=>Array.from((selected?.body||'').matchAll(/^(#{1,3})\s+(.+)$/gm),m=>({level:m[1].length,text:m[2].trim()})),[selected?.body])
  const flat=[]
  function add(parent,depth){
    if(depth>30)return
    for(const r of list.filter(r=>parent?r.parent===parent:!list.find(x=>x.id===r.parent))){flat.push([r,depth]);add(r.id,depth+1)}
  }
  add('',0)
  function jumpHeading(index){
    const els=readingRef.current?.querySelectorAll('.markdown h1,.markdown h2,.markdown h3')
    els?.[index]?.scrollIntoView({behavior:'smooth',block:'start'})
  }
  return <div className="page flex-page"><PageTitle title="知识库" hint="技术笔记、过程记录和可复用的经验"><Btn icon="Plus" kind="primary" onClick={()=>edit('note',{project:pid})}>新建知识页</Btn></PageTitle>
    <div className="notes-layout panel"><div className="notes-nav flow"><Search value={q} onChange={query} placeholder="搜索标题和正文"/><ProjectSelect value={pid} onChange={choose}/>
      <div>{flat.map(([n,depth])=><button key={n.id} className={cx('navitem',selected?.id===n.id&&'active')} style={{paddingLeft:10+depth*12}} onClick={()=>set(n.id)}><Icon name="FileText" size={16}/><span className="truncate">{n.name}</span></button>)}</div>
    </div><div className="reading" ref={readingRef}>{!selected?<Blank icon="BookOpen" title="没有匹配的知识页"/>:<div className="flow">
      <div className="row spread wrap"><small>{one(selected.project)?.name||'通用知识'} · {time(selected._at,true)}</small>
        <Actions><Btn icon="History" small kind="ghost" onClick={()=>history(selected.id)}>历史</Btn><Btn icon="FileDown" title="导出 Markdown" small kind="ghost" onClick={()=>exp('note',{id:selected.id})}/>
          <Btn small icon="FilePlus" title="添加子页面" kind="ghost" onClick={()=>edit('note',{parent:selected.id,project:selected.project})}/><Btn small icon="Pencil" onClick={()=>edit('note',selected)}>编辑</Btn></Actions>
      </div>
      <h1>{selected.name}</h1><PathLink path={selected.path}/>
      {headings.length>1&&<div className="note-toc row wrap gap6"><small>大纲</small>{headings.map((h,i)=><button key={i} type="button" className="toc-chip" style={{paddingLeft:6+(h.level-1)*6}} onClick={()=>jumpHeading(i)}>{h.text}</button>)}</div>}
      <Markdown text={selected.body}/>
      {get('note').filter(n=>n.body.includes('@'+selected.name)).map(n=><Btn key={n.id} icon="AtSign" kind="ghost" onClick={()=>set(n.id)}>{n.name} 提到了此页</Btn>)}
    </div>}</div></div>
</div>
}
export function PersonEditor({row={}}){
  const app=useApp()
  const {save,get,close}=app
  const {d,bind,choice}=useFields({kind:'person',id:uid(),name:'',projects:[],category:'外部联系人',...row})
  const matches=get('person').filter(p=>p.id!==d.id&&((d.phone&&p.phone===d.phone)||(d.name&&d.name===p.name)))
  return <Modal title={row.id?'编辑联系人':'新建联系人'} width={640} footer={buttons(row,app)} onSubmit={async()=>{await save(d,row.id?'编辑联系人':'新增联系人');close()}}>
    <div className="form-grid"><Field label="姓名" required {...bind('name')}/><Field label="分类"><Select {...choice('category')} options={['内部人员','外部联系人','委托方','评审专家','合作单位']}/></Field>
      <Field label="单位" {...bind('org')}/><Field label="职务或角色" {...bind('role')}/><Field label="电话" {...bind('phone')}/><Field label="邮箱" type="email" {...bind('email')}/>
      {matches.length>0&&<div className="span"><Msg tone="warning">可能重复：{matches.map(p=>p.name+' '+(p.org||'')).join('、')}，请核对后保存。</Msg></div>}
      <div className="field span"><span>参与项目</span><SelectProjects {...choice('projects')}/></div>
      <Field label="备注" span><textarea {...bind('body')} rows={3}/></Field>
    </div>
  </Modal>
}
function PeopleImport(){
  const {save,close}=useApp()
  const [input,set]=useState('')
  const items=input.split('\n').filter(s=>s.trim()).map(s=>s.split(/[\t,，]/).map(s=>s.trim())).filter(v=>v[0]&&v[0]!=='姓名')
  return <Modal title="批量添加联系人" onSubmit={async()=>{
    if(!items.length)throw Error('没有识别到联系人')
    await save(items.map(([name,org,role,phone,email,category])=>({kind:'person',id:uid(),name,org,role,phone,email,category:category||'外部联系人',projects:[]})),'批量添加联系人')
    close()
  }}><div className="flow">
    <Field label="依次填写姓名、单位、职务、电话、邮箱、分类" hint="一人一行，字段用制表符或逗号分隔，可直接从表格粘贴。"><textarea rows={9} value={input} onChange={e=>set(e.target.value)}/></Field>
    <small>将添加 {items.length} 人</small>
  </div></Modal>
}
export function People(){
  const {get,edit,ask,show,one,exp,commit}=useApp()
  const [q,query]=useState(''),[pid,choose]=useState(''),[dup,find]=useState(false)
  const all=get('person')
  const duplicates=r=>all.filter(x=>x.id!==r.id&&(x.name===r.name||(r.phone&&x.phone===r.phone)))
  const list=get('person',pid).filter(r=>match(r,q)&&(!dup||duplicates(r).length)).sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'))
  function merge(r,other){
    const d={...r,projects:[...new Set([...(r.projects||[]),...(other.projects||[])])]}
    for(const k of ['org','phone','role','email','body'])if(!d[k])d[k]=other[k]
    const differ=['name','org','role','phone','email','body'].filter(k=>r[k]&&other[k]&&r[k]!==other[k]).map(k=>other[k])
    if(differ.length)d.body=[d.body,'合并记录：'+differ.join(' / ')].filter(Boolean).join('\n')
    ask({title:'确认合并联系人',body:'保留 '+r.name+'（'+(r.org||'—')+' '+(r.phone||'')+'），补充 '+other.name+'（'+(other.org||'—')+' '+(other.phone||'')+'）的空缺字段与关联项目。差异值保留在备注。原评审署名保持不变。',action:'合并',onConfirm:()=>commit([{data:d},{id:other.id,heads:other._heads,data:null}],'合并联系人')})
  }
  return <div className="page flow"><PageTitle title="通讯录" hint="项目成员、委托方与评审专家">
    <Btn icon="FileDown" onClick={()=>exp('contacts')}>导出</Btn><Btn icon="ClipboardPaste" onClick={()=>show(<PeopleImport/>)}>批量添加</Btn><Btn kind="primary" icon="UserPlus" onClick={()=>edit('person',{projects:pid?[pid]:[]})}>新建联系人</Btn></PageTitle>
    <div className="row wrap"><Search value={q} onChange={query} placeholder="姓名、单位、电话…"/><ProjectSelect value={pid} onChange={choose}/><Check value={dup} onChange={find}>只看疑似重复</Check></div>
    {!list.length?<Blank title="没有匹配的联系人" icon="Users"/>:<div className="people-grid">{list.map(r=><article className="panel pad flow" key={r.id}>
      <div className="row"><Avatar name={r.name}/><b className="grow">{r.name}</b><Badge>{r.category}</Badge><Btn small kind="ghost" icon="Pencil" title="编辑" onClick={()=>edit('person',r)}/></div>
      <div><div>{[r.org,r.role].filter(Boolean).join(' · ')||'未填单位'}</div><small>{[r.phone,r.email].filter(Boolean).join(' · ')||'未填联系方式'}</small></div>
      <div className="row wrap">{r.projects?.filter(id=>one(id)).map(id=><Badge key={id} tone="green">{one(id).name}</Badge>)}</div>
      {get('review').filter(v=>v.attendees?.includes(r.name)).map(v=><button key={v.id} className="text-btn" onClick={()=>edit('review',v)}>{v.date} · {v.name}</button>)}
      {dup&&duplicates(r).map(o=><Btn small key={o.id} icon="Merge" onClick={()=>merge(r,o)}>合并 {o.name} {o.phone}</Btn>)}
    </article>)}</div>}
  </div>
}
function Filing({r}){
  const {call,projects,one,save,close,busy}=useApp()
  const guess=projects.find(p=>r.path.includes(p.name)||(p.code&&r.path.includes(p.code)))
  const [pid,set]=useState(guess?.id||''),[dest,target]=useState(null),[mode,action]=useState('link')
  const p=one(pid)
  async function submit(){
    if(!p)throw Error('请选择一个项目')
    let path=r.path
    if(mode==='copy'){
      const dir=dest??p.roots[0]
      if(!p.roots.some(v=>!v||dir===v||dir.startsWith(v+'/')))throw Error('目标目录需要属于所选项目')
      ;[path]=await call('copy',{paths:[r.path],directory:dir})
    }
    await save([{...r,filed:true,project:p.id},{kind:'node',id:uid(),project:p.id,name:r.name,path,type:'file',anchor:'root'}],'归入项目')
    close()
  }
  return <Modal title="归入项目" onSubmit={submit}><div className="flow">
    <PathLink path={r.path}/><ProjectSelect value={pid} onChange={v=>{set(v);target(null)}} placeholder="选择项目"/>
    <Tabs value={mode} onChange={action} items={[['link','只在画布引用'],['copy','复制到项目并引用']]}/>
    {p&&mode==='copy'&&<PathPicker dir value={dest??p.roots[0]} onChange={target} allowEmpty={false}/>}
    <Msg>原收件文件保留在原位置。归入后移至收件箱的「已处理」列表。</Msg>
  </div></Modal>
}
export function Desk(){
  const {get,projects,save,call,show,remove,drop,one,edit,msg}=useApp()
  const [filed,set]=useState('open'),[q,query]=useState('')
  const rows=get('inbox').filter(r=>!!r.filed===(filed==='done')&&match(r,q))
  const guessProject=r=>projects.find(p=>!p.archived&&((p.code&&r.path.toLowerCase().includes(p.code.toLowerCase()))||r.path.includes(p.name)||(p.client&&r.path.includes(p.client))))
  const autoMatches=filed==='open'?rows.map(r=>[r,guessProject(r)]).filter(([,p])=>!!p):[]
  async function quickFile(r,p){
    await save([{...r,filed:true,project:p.id},{kind:'node',id:uid(),project:p.id,name:r.name,path:r.path,type:'file',anchor:'root'}],'归入项目 · '+p.name)
    msg('已引用到「'+p.name+'」画布')
  }
  async function fileAllMatched(){
    if(!autoMatches.length)return
    const batch=autoMatches.flatMap(([r,p])=>[{...r,filed:true,project:p.id},{kind:'node',id:uid(),project:p.id,name:r.name,path:r.path,type:'file',anchor:'root'}])
    await save(batch,'批量归入项目 · '+autoMatches.length+' 项')
    msg('已将 '+autoMatches.length+' 份识别文件归入对应项目')
  }
  async function add(files){
    const paths=files?await drop(files,'收件箱','import'):await call('choose',{directory:'收件箱',mode:'import'})
    if(paths.length)await save(paths.filter(p=>!get('inbox').some(r=>r.path===p)).map(path=>({kind:'inbox',id:uid(),name:basename(path),path})),'收取文件')
  }
  async function scan(){
    const result=await call('scan',{folders:['收件箱'],recursive:true})
    if(result.issues.length)throw Error('请先导入收件，或者在工作区内建立「收件箱」文件夹')
    await save(result.files.filter(f=>!f.dir&&!get('inbox').some(r=>r.path===f.path)).map(f=>({kind:'inbox',id:uid(),name:f.name,path:f.path})),'扫描收件箱')
  }
  return <div className="page flow" onDrop={e=>{e.preventDefault();add(e.dataTransfer.files)}} onDragOver={e=>e.preventDefault()}>
    <PageTitle title="收件箱" hint="把暂时无法归类的文件拖到这里，自动按项目名/编号识别并一键分送。">
      {autoMatches.length>0&&<Btn icon="Sparkles" onClick={fileAllMatched}>一键归入已识别（{autoMatches.length}）</Btn>}
      <Btn icon="RefreshCw" onClick={scan}>扫描收件箱目录</Btn><Btn icon="Plus" kind="primary" onClick={()=>add()}>收取文件</Btn>
    </PageTitle>
    <div className="row spread"><Tabs value={filed} onChange={set} items={[['open','待整理'],['done','已处理']]}/><Search value={q} onChange={query} placeholder="筛选收件…"/></div>
    {!rows.length?<Blank icon="Inbox" title="这里没有收件" hint="来自工作区之外的文件，会先确认再复制。"/>:<div className="panel">{rows.map(r=>{
      const matched=!r.filed?guessProject(r):null
      return <div className="resource-row" key={r.id}>
        <div className="grow"><PathLink path={r.path}/><small>{time(r._at,true)} · {one(r.project)?.name||r.path}</small></div>
        <Btn icon="LibraryBig" small onClick={()=>edit('item',libraryGuess(r.path))}>登记资料</Btn>
        {matched&&<Btn small kind="soft" icon="CornerDownRight" onClick={()=>quickFile(r,matched)}>归入 {matched.name}</Btn>}
        {r.filed?<Btn small onClick={()=>save({...r,filed:false},'重新整理')}>重新整理</Btn>:<Btn small icon="FolderInput" onClick={()=>show(<Filing r={r}/>)}>归入项目</Btn>}
        <Btn icon="X" small kind="ghost" title="移除收件记录" onClick={()=>remove(r)}/>
      </div>
    })}</div>}
  </div>
}
