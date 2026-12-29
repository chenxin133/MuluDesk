import React,{useState,useMemo,useEffect,useRef} from 'react'
import {marked} from 'marked'
import DOMPurify from 'dompurify'
import {useVault,VaultExport,VaultView} from './obsidian'
import obsidianMarkdown from '../core/obsidian-markdown.cjs'
import {useApp,useFields,useLoad,uid,day,time,cx,basename,dirname,ext,join,libraryGuess,libraryTypes,typeOf,categoryTree,categoryPath,inCategory,libraryConfig,inFolder,STATUSES,FIELD_KINDS,BASIC_LABELS,split,match,byDate,Icon,Btn,Badge,Modal,Field,Check,Select,ProjectSelect,SelectProjects,PathPicker,PathLink,PageTitle,Search,Tabs,Blank,Actions,Avatar,Msg,Loader,FileIcon} from './kit'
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
const DRAG='application/x-mulu-items'
const stale=r=>['废止','被替代'].includes(r?.status)
const statusTone=s=>s==='现行'?'green':stale({status:s})?'red':'amber'
function useTypes(){
  const {db}=useApp()
  return useMemo(()=>libraryTypes(db.rows),[db.rows])
}
function flatCategories(nodes,out=[]){for(const n of nodes){out.push(n.path);flatCategories(n.children,out)}return out}
const dateLabel=t=>t?.dateLabel||'日期',sourceLabel=t=>t?.sourceLabel||'来源'
function FieldInput({field,value,onChange}){
  if(field.kind==='select')return <Select value={value} onChange={onChange} placeholder="未选择" options={field.options||[]}/>
  return <input type={field.kind==='number'?'number':field.kind==='date'?'date':'text'} value={value??''} onChange={e=>onChange(e.target.value)}/>
}
export function ItemEditor({row={}}){
  const app=useApp()
  const {call,save,close,get,msg}=app
  const types=useTypes()
  const {d,put,set,bind,choice}=useFields({id:uid(),kind:'item',projects:[],name:'',category:'',status:'',fields:{},...row,type:typeOf(row,types)?.name||row.type||types[0]?.name||'规范标准'})
  const [coords,write]=useState(d.geometry?geometryBox(d.geometry)?.join(', ')||'':'')
  const [changed,change]=useState(false)
  const type=typeOf(d,types)
  const uses=k=>type?type.basic.includes(k)||(k!=='replacement'&&!!d[k]):true
  const cats=flatCategories(categoryTree(type,get('item').filter(r=>typeOf(r,types)?.id===type?.id)))
  const others=get('item').filter(v=>v.id!==d.id).sort((a,b)=>Number(typeOf(b,types)?.id===type?.id)-Number(typeOf(a,types)?.id===type?.id))
  async function locate(){
    if(!d.path)throw Error('请先关联文件')
    const geo=await readGeometry(d.path,call,true)
    const box=geometryBox(geo)
    if(!box)throw Error('未从文件中读取到位置，可手工输入坐标')
    put('geometry',geo);write(box.join(', '));change(false);msg('已提取空间位置')
  }
  function pick(path){
    if(!path){put('path','');return}
    const g=libraryGuess(path,types)
    set(old=>({...old,path,name:old.name||g.name,code:old.code||g.code,status:old.status||g.status,type:old.name?old.type:g.type,category:old.category||(old.name&&old.type!==g.type?'':g.category)}))
  }
  async function submit(){
    if(d.path&&get('item').some(i=>i.path===d.path&&i.id!==d.id))throw Error('该文件已登记，可在原记录中关联多个项目')
    let geometry=d.geometry
    if(changed)geometry=coords.trim()?point(coords):null
    const fields=Object.fromEntries(Object.entries(d.fields||{}).filter(([,v])=>v!==''&&v!=null))
    const replacement=stale(d)?d.replacement:''
    await save({...d,geometry,fields,replacement,category:categoryPath(d.category)},row.id?'编辑资料':'登记资料')
    close()
  }
  return <Modal title={row.id?'资料详情':'登记资料'} onSubmit={submit} width={720} footer={buttons(row,app)}>
    <div className="form-grid">
      <Field span label="文件（可选）" hint="地点、案例这类没有文件的资料也能先记下，以后再附上文件。"><PathPicker value={d.path} onChange={pick}/></Field>
      <Field span required label="资料名称" {...bind('name')}/>
      <Field label="资料类型"><Select value={type?.name||d.type} onChange={v=>set(old=>({...old,type:v,category:''}))} options={types.map(t=>t.name)}/></Field>
      <Field label="分类" hint="用「/」分层，最多四级"><input list="item-categories" {...bind('category')} placeholder="未分类"/><datalist id="item-categories">{cats.map(c=><option key={c} value={c}/>)}</datalist></Field>
      {uses('code')&&<Field label="编号" {...bind('code')} placeholder="如 GB/T 50001-2017"/>}
      {uses('status')&&<Field label="有效状态"><Select {...choice('status')} placeholder="不适用" options={STATUSES}/></Field>}
      {uses('source')&&<Field label={sourceLabel(type)} {...bind('source')}/>}
      {uses('effective')&&<Field label={dateLabel(type)} type="date" {...bind('effective')}/>}
      {stale(d)&&<Field span label="替代它的新版" hint="项目依据里引用了这一本时，会提示换成新版。"><Select {...choice('replacement')} options={others.map(v=>[v.id,[v.code,v.name].filter(Boolean).join(' ')])} placeholder="未指定"/></Field>}
      {type?.fields.map(f=><Field key={f.name} label={f.name}><FieldInput field={f} value={d.fields?.[f.name]} onChange={v=>put('fields',{...d.fields,[f.name]:v})}/></Field>)}
      <Field label="标签" {...bind('tags')} placeholder="用顿号分隔"/>
      {uses('address')&&<Field label="地址" {...bind('address')}/>}
      {uses('geometry')&&<Field span label="位置（WGS 84）" hint="经度, 纬度　或　西, 南, 东, 北"><div className="row"><input value={coords} onChange={e=>{write(e.target.value);change(true)}} placeholder="120.12, 30.25"/><Btn small icon="LocateFixed" onClick={locate}>从文件提取</Btn></div></Field>}
      <div className="field span"><span>作为这些项目的依据</span><SelectProjects {...choice('projects')}/></div>
      <Field span label="备注"><textarea rows={3} {...bind('body')}/></Field>
    </div>
  </Modal>
}
// 新建或编辑资料类型：名称、分类（最多四级）、自定义字段和默认视图。
function TypeEditor({type}){
  const {db,get,commit,close,busy,ask}=useApp()
  const types=useTypes()
  const [name,setName]=useState(type?.name||'')
  const [cats,setCats]=useState((type?.categories||[]).join('\n'))
  const [fields,setFields]=useState(type?.fields||[])
  const [basic,setBasic]=useState(type?.basic||['source','effective'])
  const [view,setView]=useState(type?.view||'list')
  const items=type?get('item').filter(r=>typeOf(r,types)?.id===type.id):[]
  const editField=(i,k,v)=>setFields(fields.map((f,j)=>j===i?{...f,[k]:v}:f))
  function record(extra={}){
    const base=type&&!type.implicit?{id:type.id,_heads:type._heads,icon:type.icon,dateLabel:type.dateLabel,sourceLabel:type.sourceLabel,order:type.order}:{id:uid(),icon:'Folder',order:types.length+10}
    return Object.fromEntries(Object.entries({...base,kind:'libtype',name:name.trim(),categories:split(cats.replace(/[,，、;]/g,'\n')).map(categoryPath).filter(Boolean),
      fields:fields.filter(f=>f.name?.trim()).map(f=>({name:f.name.trim(),kind:f.kind||'text',...(f.kind==='select'?{options:split(f.options?.join?f.options.join('、'):f.options)}:{})})),basic,view,...extra}).filter(([,v])=>v!==undefined))
  }
  async function submit(){
    const n=name.trim()
    if(!n)throw Error('请填写类型名称')
    if(types.some(t=>t.id!==type?.id&&(t.name===n||t.aliases.includes(n))))throw Error('已有同名类型')
    const changes=[{data:record()}]
    if(type&&type.name!==n)for(const r of items)changes.push({data:{...r,type:n}})
    await commit(changes,type?'编辑资料类型 · '+n:'新建资料类型 · '+n)
    close()
  }
  function drop(){
    if(items.length)throw Error('这个类型下还有 '+items.length+' 份资料，请先拖到别的类型')
    ask({title:'删除资料类型？',body:'删除「'+type.name+'」。资料文件不受影响，历史中可恢复。',action:'删除',danger:true,onConfirm:async()=>{
      if(type.builtin)await commit([{data:record({hidden:true})}],'隐藏资料类型 · '+type.name)
      else await commit([{id:type.id,heads:type._heads,data:null}],'删除资料类型 · '+type.name)
      close()
    }})
  }
  return <Modal title={type?'编辑资料类型':'新建资料类型'} width={640} onSubmit={submit} footer={<>{type&&!type.implicit&&<Btn icon="Trash2" kind="ghost red" onClick={drop}>删除类型</Btn>}<span className="grow"/><Btn onClick={close}>取消</Btn><Btn kind="primary" type="submit" disabled={busy}>保存</Btn></>}>
    <div className="flow">
      <div className="form-grid">
        <Field label="类型名称" required value={name} onChange={e=>setName(e.target.value)} placeholder="如 材料小样、供应商样本、制度文件"/>
        <Field label="默认视图"><Tabs value={view} onChange={setView} items={[['list','列表','List'],['tiles','缩略图','Grid2X2']]}/></Field>
        <Field span label="分类" hint="一行一个，用「/」分层，最多四级，例如：国家标准/工程建设"><textarea rows={5} value={cats} onChange={e=>setCats(e.target.value)}/></Field>
      </div>
      <div className="flow gap6"><b>通用字段</b><div className="row wrap gap8">{Object.entries(BASIC_LABELS).map(([k,v])=><Check key={k} value={basic.includes(k)} onChange={on=>setBasic(on?[...basic,k]:basic.filter(x=>x!==k))}>{k==='source'?sourceLabel(type):k==='effective'?dateLabel(type):v}</Check>)}</div></div>
      <div className="flow gap6"><div className="row spread"><b>自己加的字段</b><Btn small icon="Plus" onClick={()=>setFields([...fields,{name:'',kind:'text'}])}>添加字段</Btn></div>
        {!fields.length&&<small className="muted">文字、数字、日期或单选，比如「供应商」「单价」「到期日」。</small>}
        {fields.map((f,i)=><div key={i} className="row gap6 type-field">
          <input placeholder="字段名" value={f.name} onChange={e=>editField(i,'name',e.target.value)}/>
          <Select value={f.kind||'text'} onChange={v=>editField(i,'kind',v)} options={FIELD_KINDS}/>
          {f.kind==='select'&&<input className="grow" placeholder="选项，用顿号分隔" value={Array.isArray(f.options)?f.options.join('、'):f.options||''} onChange={e=>editField(i,'options',e.target.value)}/>}
          <Btn small kind="ghost" icon="X" title="删除字段" onClick={()=>setFields(fields.filter((_,j)=>j!==i))}/>
        </div>)}
      </div>
      {type&&type.name!==name.trim()&&items.length>0&&<Msg>改名后，这个类型下的 {items.length} 份资料一起改过去。</Msg>}
    </div>
  </Modal>
}
// 导入核对：识别类型、分类和编号，内容相同的跳过；外部文件按设置移进或复制进资料库的「类型/分类」子文件夹。
function ImportItems({files,preset,pid}){
  const {get,save,call,close,busy,db}=useApp()
  const types=useTypes(),config=libraryConfig(db.rows)
  const [rows,setRows]=useState(()=>{
    const items=get('item'),paths=new Set(items.map(r=>r.path).filter(Boolean)),hashes=new Map(items.filter(r=>r.hash).map(r=>[r.hash,r])),seen=new Set()
    return files.map(f=>{
      const g=libraryGuess(f.rel||f.hint||f.name,types)
      const keep=preset&&!g.code&&!(f.hint||'').includes('/')
      const dup=f.rel&&paths.has(f.rel)?'已登记':f.hash&&hashes.has(f.hash)?'与「'+hashes.get(f.hash).name+'」内容相同':f.hash&&seen.has(f.hash)?'本批重复':''
      if(f.hash)seen.add(f.hash)
      return {...f,...g,type:keep?preset.name:g.type,category:keep?preset.category||'':g.category,skip:!!dup,dup}
    })
  })
  const [mode,setMode]=useState(config.importMode==='copy'?'copy':'move'),[geo,setGeo]=useState(true),[status,progress]=useState(''),[report,done]=useState(null)
  const edit=(i,k,v)=>setRows(rows.map((r,j)=>j===i?{...r,[k]:v}:r))
  const chosen=rows.filter(r=>!r.skip),external=chosen.filter(r=>r.external).length
  async function submit(){
    if(report){close();return}
    if(!chosen.length)throw Error('没有要登记的资料')
    progress(external?(mode==='move'?'正在移进资料库…':'正在复制进资料库…'):'正在登记…')
    try{
      const {placed,errors}=await call('libraryPlace',{mode,items:chosen.map(r=>({token:r.token,dir:[config.folder,r.type,categoryPath(r.category)].filter(Boolean).join('/')}))})
      const at=new Map(placed.map(p=>[p.token,p.path])),out=[],nogeo=[]
      for(const [i,r] of chosen.entries()){
        const path=at.get(r.token)
        if(!path)continue
        progress('登记 '+(i+1)+' / '+chosen.length)
        const item=Object.fromEntries(Object.entries({id:uid(),kind:'item',name:r.name.trim()||basename(path),type:r.type,category:categoryPath(r.category),code:r.code,status:r.status,path,hash:r.hash,projects:pid?[pid]:[]}).filter(([,v])=>v!==''&&v!=null))
        if(geo&&/\.(jpe?g|png|tiff?|shp|kml|kmz|geojson)$/i.test(path)){try{item.geometry=await readGeometry(path,call,true)}catch{nogeo.push(item.name)}}
        out.push(item)
      }
      for(let i=0;i<out.length;i+=300)await save(out.slice(i,i+300),'导入资料 · '+out.length+' 份',{silent:i>0})
      done({count:out.length,skipped:rows.length-chosen.length,errors,nogeo,moved:external&&mode==='move'})
    }finally{progress('')}
  }
  return <Modal title="收进资料库" width={860} onSubmit={submit} footer={<><Btn onClick={close} disabled={!!status}>关闭</Btn><Btn kind="primary" type="submit" disabled={busy||!!status}>{report?'完成':status||'登记 '+chosen.length+' 份'}</Btn></>}>
    <div className="flow">{report?<>
      <Msg tone="ok">登记 {report.count} 份，跳过 {report.skipped} 份。{report.moved?'外部文件已移进资料库文件夹，原位置不再保留。':''}</Msg>
      {report.errors.length>0&&<Msg tone="warning">以下文件没有处理：{report.errors.join('；')}</Msg>}
      {report.nogeo.length>0&&<Msg>以下文件没读到位置，可在详情里手动补：{report.nogeo.join('、')}</Msg>}
    </>:<>
      <div className="row wrap gap8">
        {external>0&&<Tabs value={mode} onChange={setMode} items={[['move','移进资料库','FolderInput'],['copy','复制一份进资料库','Copy']]}/>}
        <Check value={geo} onChange={setGeo}>从影像、照片和空间文件读出位置</Check>
      </div>
      <Msg>{external>0?<>外部文件放进「{config.folder}/类型/分类」。{mode==='move'?'移动后原来的位置不再保留，资料只留一份。':'原文件留在原处。'}</>:null}工作区内的文件只记位置，不移动。内容逐字节相同的会跳过。编号由文件名识别，现行状态请再核实。</Msg>
      <div className="import-table panel">
        <div className="import-head"><span/><span>名称</span><span>类型</span><span>分类</span><span>编号</span><span>处理</span></div>
        {rows.map((r,i)=><div key={r.token} className={cx('import-line',r.skip&&'off')}>
          <Check value={!r.skip} onChange={v=>edit(i,'skip',!v)}/>
          <input value={r.name} onChange={e=>edit(i,'name',e.target.value)} title={r.hint||r.rel}/>
          <Select value={r.type} onChange={v=>setRows(rows.map((x,j)=>j===i?{...x,type:v,category:''}:x))} options={[...new Set([...types.map(t=>t.name),r.type])]}/>
          <input list="import-categories" value={r.category} onChange={e=>edit(i,'category',e.target.value)} placeholder="未分类"/>
          <input value={r.code} onChange={e=>edit(i,'code',e.target.value)} placeholder="—"/>
          <small className={cx(r.dup&&'red')}>{r.dup||(r.external?(mode==='move'?'移入':'复制'):'只记位置')}</small>
        </div>)}
        <datalist id="import-categories">{[...new Set(types.flatMap(t=>t.categories))].map(c=><option key={c} value={c}/>)}</datalist>
      </div>
    </>}</div>
  </Modal>
}
function MoveItems({rows,after}){
  const {save,close,busy,get}=useApp()
  const types=useTypes()
  const [type,setType]=useState(typeOf(rows[0],types)?.name||types[0]?.name),[category,setCategory]=useState('')
  const t=types.find(x=>x.name===type)
  const cats=flatCategories(categoryTree(t,get('item').filter(r=>typeOf(r,types)?.id===t?.id)))
  return <Modal title={'改类型和分类 · '+rows.length+' 份'} width={480} onSubmit={async()=>{await save(rows.map(r=>({...r,type,category:categoryPath(category)})),'改资料分类');after?.();close()}}>
    <div className="form-grid"><Field label="类型"><Select value={type} onChange={v=>{setType(v);setCategory('')}} options={types.map(t=>t.name)}/></Field>
      <Field label="分类"><input list="move-categories" value={category} onChange={e=>setCategory(e.target.value)} placeholder="未分类"/><datalist id="move-categories">{cats.map(c=><option key={c} value={c}/>)}</datalist></Field></div>
  </Modal>
}
function RemoveItems({rows,after}){
  const {commit,call,close,busy,db,msg}=useApp()
  const folder=libraryConfig(db.rows).folder
  const inside=rows.filter(r=>r.path&&inFolder(r.path,folder))
  const [trash,setTrash]=useState(inside.length>0)
  async function submit(){
    await commit(rows.map(r=>({id:r.id,heads:r._heads,data:null})),'移除资料 · '+rows.length+' 份')
    if(trash&&inside.length){const n=await call('libraryTrash',{paths:inside.map(r=>r.path),ids:rows.map(r=>r.id)});msg('已移除 '+rows.length+' 份，'+n+' 个文件移入回收站')}
    after?.();close()
  }
  return <Modal title={'移除 '+rows.length+' 份资料？'} width={500} onSubmit={submit} footer={<><Btn onClick={close}>取消</Btn><Btn kind="danger" type="submit" disabled={busy}>移除</Btn></>}>
    <div className="flow"><p>{rows.slice(0,5).map(r=>r.name).join('、')}{rows.length>5?' 等':''}。记录可在历史中恢复。</p>
      {inside.length>0?<Check value={trash} onChange={setTrash}>同时把资料库文件夹里的 {inside.length} 个文件移入回收站</Check>:<small className="muted">文件不在资料库文件夹里，保留在原处。</small>}
    </div>
  </Modal>
}
// 用报告模板新建到项目：替换〔项目名称〕或 {{项目名称}} 等占位，模板本身不变。
function UseTemplate({item,pid}){
  const {projects,one,call,close,msg,busy}=useApp()
  const [id,setId]=useState(pid||projects.find(p=>!p.archived)?.id||'')
  const p=one(id)
  const [name,setName]=useState('')
  const file=name||((p?.name||'项目')+'_'+basename(item.path))
  async function submit(){
    if(!p)throw Error('请选择项目')
    const path=await call('template',{item:item.id,project:p.id,name:/\.docx$/i.test(file)?file:file+'.docx'})
    msg('已生成 '+path);close()
  }
  return <Modal title="用这个模板新建到项目" width={520} onSubmit={submit} footer={<><Btn onClick={close}>取消</Btn><Btn kind="primary" type="submit" disabled={busy}>新建</Btn></>}>
    <div className="flow"><Field label="项目"><ProjectSelect value={id} onChange={setId} placeholder="选择项目"/></Field>
      <Field label="文件名" hint={p?'放进 '+(p.roots[0]||'工作区根目录')+'，重名不覆盖。':''}><input value={file} onChange={e=>setName(e.target.value)}/></Field>
      <small className="muted">能填：项目名称、项目编号、委托单位、项目地点、负责人、阶段、开始日期、截止日期、日期和项目自定义字段。没填的、不认识的占位保留原样。</small>
    </div>
  </Modal>
}
function ItemDetail({r,types,onPick,onClose,pid}){
  const {one,get,edit,save,preview,call,history,go,projects,show}=useApp()
  const t=typeOf(r,types),repl=one(r.replacement),older=get('item').filter(x=>x.replacement===r.id)
  const used=projects.filter(p=>r.projects?.includes(p.id))
  const notes=get('note').filter(n=>n.body?.includes('@'+r.name)||(r.code&&n.body?.includes(r.code)))
  async function swap(list){
    const ids=list.map(p=>p.id)
    await save([{...r,projects:r.projects.filter(x=>!ids.includes(x))},{...repl,projects:[...new Set([...(repl.projects||[]),...ids])]}],'依据换成新版 · '+(repl.code||repl.name))
  }
  const facts=[['编号',r.code],['类型',t?.name||r.type],['分类',r.category],[dateLabel(t),r.effective],[sourceLabel(t),r.source],
    ...(t?.fields||[]).map(f=>[f.name,r.fields?.[f.name]]),...Object.entries(r.fields||{}).filter(([k])=>!t?.fields.some(f=>f.name===k)),['标签',r.tags],['地址',r.address],['位置',r.geometry?geometryBox(r.geometry)?.map(v=>Number(v).toFixed(4)).join(', '):'']].filter(([,v])=>v)
  return <aside className="lib-detail">
    <div className="row gap6"><FileIcon path={r.path||r.name} size={20}/><b className="grow lib-detail-title">{r.name}</b><Btn small kind="ghost" icon="X" title="关闭详情" onClick={onClose}/></div>
    {r.status&&<div><Badge tone={statusTone(r.status)}>{r.status}</Badge></div>}
    {r.path&&/\.(jpe?g|png|webp|bmp|gif|tiff?|pdf)$/i.test(r.path)&&<div className="lib-thumb"><Thumbnail path={r.path}/></div>}
    {r.path&&<div className="row wrap gap6"><PathLink path={r.path}/><span className="grow"/><Btn small icon="Eye" title="预览" onClick={()=>preview(r.path)}/><Btn small icon="ExternalLink" title="用系统程序打开" onClick={()=>call('open',{path:r.path})}/><Btn small icon="FolderSearch" title="在文件夹中显示" onClick={()=>call('open',{path:r.path,reveal:true})}/></div>}
    <dl>{facts.map(([k,v])=><React.Fragment key={k}><dt>{k}</dt><dd>{String(v)}</dd></React.Fragment>)}</dl>
    {stale(r)&&(repl?<div className="lib-newer"><small>新版是</small><button type="button" className="text-btn" onClick={()=>onPick(repl.id)}><b>{[repl.code,repl.name].filter(Boolean).join(' ')}</b></button>{repl.effective&&<small>{repl.effective} 实施</small>}</div>
      :<Msg tone="warning">已{r.status}，还没指定替代它的新版。<button type="button" className="text-btn" onClick={()=>edit('item',r)}>去指定</button></Msg>)}
    {older.length>0&&<div className="flow gap6"><h4>替代了</h4>{older.map(o=><button key={o.id} type="button" className="text-btn" onClick={()=>onPick(o.id)}>{[o.code,o.name].filter(Boolean).join(' ')}</button>)}</div>}
    <div className="flow gap6"><div className="row spread"><h4>被这些项目引用（{used.length}）</h4>{stale(r)&&repl&&used.length>1&&<Btn small onClick={()=>swap(used)}>全部换成新版</Btn>}</div>
      {!used.length&&<small className="muted">还没有项目把它当作依据。</small>}
      {used.map(p=><div key={p.id} className="row gap6"><span className="dot" style={{background:p.color}}/><button type="button" className="text-btn grow truncate" onClick={()=>go('project',{pid:p.id})}>{p.name}</button>{stale(r)&&repl&&<Btn small kind="soft" onClick={()=>swap([p])}>换成新版</Btn>}</div>)}
    </div>
    {notes.length>0&&<div className="flow gap6"><h4>提到它的地方</h4>{notes.map(n=><button key={n.id} type="button" className="text-btn" onClick={()=>go('notes',{id:n.id})}><Icon name="FileText" size={13}/> {n.name}</button>)}</div>}
    {r.body&&<div className="flow gap6"><h4>备注</h4><p className="lib-note">{r.body}</p></div>}
    <div className="row wrap gap6 lib-detail-actions">
      <Btn small icon="Pencil" onClick={()=>edit('item',r)}>编辑</Btn>
      {r.path&&/\.docx$/i.test(r.path)&&<Btn small icon="FilePlus2" onClick={()=>show(<UseTemplate item={r} pid={pid}/>)}>用这个新建到项目</Btn>}
      <Btn small icon="History" kind="ghost" onClick={()=>history(r.id)}>历史</Btn>
      <Btn small icon="Trash2" kind="ghost red" onClick={()=>show(<RemoveItems rows={[r]} after={onClose}/>)}>移除</Btn>
    </div>
  </aside>
}
function CategoryNodes({nodes,type,depth,items,filter,setFilter,target}){
  return nodes.map(n=>{
    const count=items.filter(r=>inCategory(r,n.path)).length
    return <React.Fragment key={n.path}>
      <button type="button" className={cx('lib-nav-row',filter.type===type.id&&filter.category===n.path&&'active')} style={{paddingLeft:12+depth*14}} onClick={()=>setFilter({type:type.id,category:n.path})} {...target(type,n.path)}>
        <Icon name={n.children.length?'FolderOpen':'Folder'} size={14}/><span className="truncate grow">{n.name}</span>{count>0&&<span className="count">{count}</span>}
      </button>
      {n.children.length>0&&<CategoryNodes nodes={n.children} type={type} depth={depth+1} items={items} filter={filter} setFilter={setFilter} target={target}/>}
    </React.Fragment>
  })
}
export function Resources(){
  const {view,go,edit,one,get,save,call,drop,exp,show,db,preview}=useApp()
  const types=useTypes(),config=libraryConfig(db.rows)
  const [filter,setFilter]=useState({type:view.libType||'',category:''}),[open,openSet]=useState(()=>({[view.libType||'lt-standard']:true}))
  const [q,query]=useState(''),[status,statusSet]=useState(''),[tag,tagSet]=useState(''),[pid,project]=useState(view.pid||''),[range,rangeSet]=useState(false)
  const [mode,modeSet]=useState(''),[selected,select]=useState([]),[focus,focusSet]=useState(view.item||''),[over,overSet]=useState('')
  const lastClick=useRef('')
  const items=get('item').sort(byDate),p=one(pid)
  const type=types.find(t=>t.id===filter.type)
  const viewMode=mode||type?.view||'list'
  const ofType=(r,t)=>typeOf(r,types)?.id===t.id
  const tags=[...new Set(items.flatMap(r=>split(r.tags)))].sort((a,b)=>a.localeCompare(b,'zh-CN'))
  const chosen=items.filter(r=>(!type||ofType(r,type))&&inCategory(r,filter.category)&&match(r,q)&&(!status||r.status===status)&&(!tag||split(r.tags).includes(tag))&&(!range||intersects(p?.geometry,r.geometry)))
  const current=items.find(r=>r.id===focus)
  const picked=selected.map(id=>items.find(r=>r.id===id)).filter(Boolean)
  const staleUsed=p?items.filter(r=>r.projects?.includes(pid)&&stale(r)):[]
  useEffect(()=>{select(s=>s.filter(id=>chosen.some(r=>r.id===id)))},[filter.type,filter.category])
  async function add(files,folder=false){
    const list=files?await drop(files,'','library'):await call('libraryPick',{mode:folder?'folder':'files'})
    if(!list?.length)return
    show(<ImportItems files={list} pid={pid} preset={type&&!type.implicit?{name:type.name,category:filter.category}:null}/>)
  }
  async function reclassify(ids,t,category){
    const rows=ids.map(id=>items.find(r=>r.id===id)).filter(r=>r&&(!ofType(r,t)||categoryPath(r.category)!==category))
    if(!rows.length)return
    await save(rows.map(r=>({...r,type:t.name,category})),'改资料分类 · '+t.name+(category?' / '+category:''))
  }
  const target=(t,category='')=>({
    onDragOver:e=>{if(e.dataTransfer.types.includes(DRAG)){e.preventDefault();e.dataTransfer.dropEffect='move';overSet(t.id+':'+category)}},
    onDragLeave:()=>overSet(''),
    onDrop:e=>{if(!e.dataTransfer.types.includes(DRAG))return;e.preventDefault();e.stopPropagation();overSet('');reclassify(JSON.parse(e.dataTransfer.getData(DRAG)||'[]'),t,category)},
    'data-drop':over===t.id+':'+category?'on':undefined
  })
  function clickRow(e,r){
    if(e.ctrlKey||e.metaKey){select(s=>s.includes(r.id)?s.filter(x=>x!==r.id):[...s,r.id]);lastClick.current=r.id;return}
    if(e.shiftKey&&lastClick.current){
      const a=chosen.findIndex(x=>x.id===lastClick.current),b=chosen.findIndex(x=>x.id===r.id)
      if(a>=0&&b>=0){select([...new Set([...selected,...chosen.slice(Math.min(a,b),Math.max(a,b)+1).map(x=>x.id)])]);return}
    }
    lastClick.current=r.id;select([]);focusSet(r.id)
  }
  function dragStart(e,r){
    const ids=selected.includes(r.id)?selected:[r.id]
    e.dataTransfer.setData(DRAG,JSON.stringify(ids));e.dataTransfer.effectAllowed='move'
  }
  const link=(rows,on)=>save(rows.map(r=>({...r,projects:on?[...new Set([...(r.projects||[]),pid])]:(r.projects||[]).filter(x=>x!==pid)})),on?'设为项目依据':'移出项目依据')
  return <div className="page flex-page library-page" onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()}} onDrop={e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();add(e.dataTransfer.files)}}}>
    <PageTitle title="资料库" hint={'规范标准、报告模板、数据和影像按类型归档。拖进文件或文件夹即可识别编号和分类，放在「'+config.folder+'」。'}>
      <Btn icon="FileDown" onClick={()=>exp('library')}>导出索引</Btn><Btn icon="FolderOpen" onClick={()=>add(null,true)}>导入文件夹</Btn><Btn icon="Import" onClick={()=>add()}>导入文件</Btn>
      <Btn icon="Plus" kind="primary" onClick={()=>edit('item',{projects:pid?[pid]:[],type:type&&!type.implicit?type.name:undefined,category:filter.category})}>新增资料</Btn>
    </PageTitle>
    <div className={cx('library-layout panel',current&&'with-detail')}>
      <nav className="lib-nav" aria-label="资料类型">
        <button type="button" className={cx('lib-nav-row',!filter.type&&'active')} onClick={()=>setFilter({type:'',category:''})}><Icon name="LibraryBig" size={15}/><span className="grow">全部资料</span><span className="count">{items.length}</span></button>
        <small className="lib-nav-label">类型</small>
        {types.map(t=>{
          const list=items.filter(r=>ofType(r,t)),tree=categoryTree(t,list),expanded=open[t.id]
          return <div key={t.id} className="lib-nav-type">
            <div className={cx('lib-nav-row',filter.type===t.id&&!filter.category&&'active')} role="button" tabIndex={0} onClick={()=>{setFilter({type:t.id,category:''});openSet({...open,[t.id]:true})}} onKeyDown={e=>{if(e.key==='Enter')setFilter({type:t.id,category:''})}} {...target(t)}>
              <button type="button" className="caret" aria-label={expanded?'收起分类':'展开分类'} onClick={e=>{e.stopPropagation();openSet({...open,[t.id]:!expanded})}}>{tree.length>0&&<Icon name={expanded?'ChevronDown':'ChevronRight'} size={13}/>}</button>
              <Icon name={t.icon||'Folder'} size={15}/><span className="grow truncate">{t.name}</span>
              <button type="button" className="edit" title={'编辑类型「'+t.name+'」'} aria-label="编辑类型" onClick={e=>{e.stopPropagation();show(<TypeEditor type={t}/>)}}><Icon name="Settings2" size={13}/></button>
              <span className="count">{list.length}</span>
            </div>
            {expanded&&<CategoryNodes nodes={tree} type={t} depth={1} items={list} filter={filter} setFilter={setFilter} target={target}/>}
          </div>
        })}
        <button type="button" className="lib-nav-row add" onClick={()=>show(<TypeEditor/>)}><Icon name="Plus" size={14}/><span>新建类型</span></button>
      </nav>
      <div className="lib-main">
        <div className="lib-tools">
          <Search value={q} onChange={query} placeholder="搜编号、名称、标签…"/>
          <Select value={status} onChange={statusSet} placeholder="全部状态" options={STATUSES}/>
          {tags.length>0&&<Select value={tag} onChange={tagSet} placeholder="全部标签" options={tags}/>}
          <ProjectSelect value={pid} onChange={v=>{project(v);rangeSet(false)}} placeholder="对照项目依据"/>
          {p&&<Check disabled={!p.geometry} value={range} onChange={rangeSet}>只看项目范围内</Check>}
          <span className="grow"/>
          <Tabs value={viewMode} onChange={modeSet} items={[['list','列表','List'],['tiles','缩略图','Grid2X2']]}/>
        </div>
        {picked.length>0?<div className="lib-batch"><b>已选 {picked.length} 份</b><span className="muted">拖到左侧的类型或分类上即可改分类</span><span className="grow"/>
          <Btn small icon="FolderTree" onClick={()=>show(<MoveItems rows={picked} after={()=>select([])}/>)}>改分类</Btn>
          {p&&<Btn small icon="Link" onClick={()=>link(picked,true)}>设为「{p.name}」依据</Btn>}
          <Btn small icon="Trash2" kind="ghost red" onClick={()=>show(<RemoveItems rows={picked} after={()=>select([])}/>)}>删除</Btn>
          <Btn small kind="ghost" onClick={()=>select([])}>取消选择</Btn>
        </div>:<div className="lib-status row gap8"><span className="muted">{type?type.name+(filter.category?' / '+filter.category:''):'全部资料'} · {chosen.length} 份</span>
          {staleUsed.length>0&&<Badge tone="red" icon="TriangleAlert">「{p.name}」引用了 {staleUsed.length} 本已废止或被替代的资料</Badge>}
          {range&&<small className="muted">点位项目按周边 500 米，线、面按实际几何相交。</small>}
        </div>}
        {!chosen.length?<Blank title={items.length?'没有匹配的资料':'资料库还是空的'} icon="LibraryBig" hint={items.length?'':'把规范 PDF 或整个文件夹拖进来，自动认出编号和分类。'}/>:
        <div className={cx('lib-list',viewMode==='tiles'&&'resource-grid')}>
          {chosen.map(r=>{
            const linked=r.projects?.includes(pid),sel=selected.includes(r.id),t=typeOf(r,types)
            return <article key={r.id} draggable onDragStart={e=>dragStart(e,r)} onClick={e=>clickRow(e,r)} onDoubleClick={()=>edit('item',r)}
              className={cx('resource-row lib-row',viewMode==='tiles'&&'tile',sel&&'selected',focus===r.id&&'focused')}>
              <span className="lib-check" onClick={e=>e.stopPropagation()}><Check value={sel} onChange={v=>select(v?[...selected,r.id]:selected.filter(x=>x!==r.id))} aria-label={'选择 '+r.name}/></span>
              {viewMode==='tiles'&&r.path?<Thumbnail path={r.path}/>:<FileIcon path={r.path||r.name} size={22}/>}
              <div className="record-title grow"><b>{r.code&&<span className="lib-code">{r.code}</span>}{r.name}</b><small>{[!type&&t?.name,r.category,r.effective&&(dateLabel(t)+' '+r.effective),r.source].filter(Boolean).join(' · ')||(r.path?basename(r.path):'没有文件')}</small></div>
              {r.status&&<Badge tone={statusTone(r.status)}>{r.status}</Badge>}
              {viewMode!=='tiles'&&<Actions>
                {r.geometry&&<Btn small icon="MapPin" kind="ghost" title="在地图上看" onClick={()=>go('map',{item:r.id})}/>}
                {r.path&&<Btn small icon="Eye" kind="ghost" title="预览文件" onClick={()=>preview(r.path)}/>}
                {p&&<Btn small kind={linked?'soft':''} icon={linked?'Check':'Plus'} onClick={()=>link([r],!linked)}>{linked?'已是依据':'设为依据'}</Btn>}
              </Actions>}
            </article>
          })}
        </div>}
      </div>
      {current&&<ItemDetail r={current} types={types} pid={pid} onPick={id=>{const r=items.find(x=>x.id===id);if(r){setFilter({type:'',category:''});focusSet(id)}}} onClose={()=>focusSet('')}/>}
    </div>
  </div>
}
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
      <Select value="" placeholder="/引用资料" onChange={v=>{const r=one(v);if(r)put('body',(d.body?d.body.replace(/\s*$/,'')+'\n\n':'')+'> 依据：@'+r.name+([r.code,r.status].filter(Boolean).length?'（'+[r.code,r.status].filter(Boolean).join('，')+'）':'')+'\n')}} options={get('item').map(v=>[v.id,[v.code,v.name].filter(Boolean).join(' ')])}/>
    </div>
    <div className="note-edit">{mode!=='preview'&&<textarea rows={14} {...bind('body')} placeholder="使用 Markdown 书写…"/>}
      {mode!=='edit'&&<div className="note-preview"><Markdown text={d.body}/></div>}</div>
    <div className="row"><input placeholder="查找" value={find} onChange={e=>seek(e.target.value)}/><input placeholder="替换为" value={replace} onChange={e=>to(e.target.value)}/><Btn small onClick={()=>find&&put('body',d.body.split(find).join(replace))}>全部替换</Btn><input placeholder="标签" {...bind('tags')}/></div>
    </div>
  </Modal>
}
export function Notes(){
  const {get,one,edit,exp,view,history,db}=useApp()
  const connection=useVault(),tabKey='knowledge-source:'+db.space
  const [source,pick]=useState(()=>!view.id&&localStorage.getItem(tabKey)==='vault'?'vault':'local')
  const [initial,target]=useState('')
  const [q,query]=useState(''),[id,set]=useState(view.id||''),[pid,choose]=useState('')
  const readingRef=useRef(null)
  function switchSource(v){pick(v);localStorage.setItem(tabKey,v)}
  function imported(id){query('');choose('');set(id);switchSource('local')}
  useEffect(()=>{if(view.id)imported(view.id)},[view.id])
  const tabs=<Tabs value={source} onChange={switchSource} items={[['local','知识页','FileText'],['vault','Obsidian','Gem']]}/>
  const list=get('note',pid).filter(r=>match(r,q)).sort(byDate)
  const selected=list.find(r=>r.id===id)||list[0]
  const page=useMemo(()=>selected?.obsidian?obsidianMarkdown.splitProperties(selected.body):{body:selected?.body||''},[selected?.body,selected?.obsidian])
  const headings=useMemo(()=>Array.from(page.body.matchAll(/^(#{1,3})\s+(.+)$/gm),m=>({level:m[1].length,text:m[2].trim()})),[page.body])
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
  if(source==='vault')return <VaultView tabs={tabs} connection={connection} initial={initial} onImported={imported}/>
  return <div className="page flex-page"><PageTitle title="知识库" hint="技术笔记、过程记录和可复用的经验">{tabs}<Btn icon="Plus" kind="primary" onClick={()=>edit('note',{project:pid})}>新建知识页</Btn></PageTitle>
    <div className="notes-layout panel"><div className="notes-nav flow"><Search value={q} onChange={query} placeholder="搜索标题和正文"/><ProjectSelect value={pid} onChange={choose}/>
      <div>{flat.map(([n,depth])=><button key={n.id} className={cx('navitem',selected?.id===n.id&&'active')} style={{paddingLeft:10+depth*12}} onClick={()=>set(n.id)}><Icon name="FileText" size={16}/><span className="truncate">{n.name}</span></button>)}</div>
    </div><div className="reading" ref={readingRef}>{!selected?<Blank icon="BookOpen" title="没有匹配的知识页"/>:<div className="flow">
      <div className="row spread wrap"><small>{one(selected.project)?.name||'通用知识'} · {time(selected._at,true)}</small>
        <Actions><VaultExport connection={connection} note={selected} onSaved={p=>{target(p);switchSource('vault')}}/><Btn icon="History" small kind="ghost" onClick={()=>history(selected.id)}>历史</Btn><Btn icon="FileDown" title="导出 Markdown" small kind="ghost" onClick={()=>exp('note',{id:selected.id})}/>
          <Btn small icon="FilePlus" title="添加子页面" kind="ghost" onClick={()=>edit('note',{parent:selected.id,project:selected.project})}/><Btn small icon="Pencil" onClick={()=>edit('note',selected)}>编辑</Btn></Actions>
      </div>
      <h1>{selected.name}</h1><PathLink path={selected.path}/>
      {page.properties&&<details className="vault-properties" key={selected.id}><summary>文首属性</summary><pre className="plain">{page.properties}</pre></details>}
      {headings.length>1&&<div className="note-toc row wrap gap6"><small>大纲</small>{headings.map((h,i)=><button key={i} type="button" className="toc-chip" style={{paddingLeft:6+(h.level-1)*6}} onClick={()=>jumpHeading(i)}>{h.text}</button>)}</div>}
      <Markdown text={page.body}/>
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
