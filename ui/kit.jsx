import React,{useState,useEffect,useMemo,createContext,useContext,useRef} from 'react'
import * as Icons from 'lucide-react'
import rules from '../core/rules.cjs'
import library from '../core/library.cjs'
export const {basename,dirname,ext,templates,stem,suggestions}=rules
export const {libraryGuess,libraryTypes,typeOf,categoryTree,categoryPath,inCategory,libraryConfig,STATUSES,FIELD_KINDS,BASIC_LABELS,CONFIG_ID,DEFAULT_FOLDER}=library
export const AppContext=createContext(null)
export const useApp=()=>useContext(AppContext)
export const uid=()=>crypto.randomUUID()
export const cx=(...args)=>args.filter(Boolean).join(' ')
export const day=(n=0)=>{const d=new Date();d.setDate(d.getDate()+n);return d.toLocaleDateString('sv-SE')}
export const time=(v,long=false)=>{if(!v)return '—';const d=new Date(v);return isNaN(d)?'—':d.toLocaleString('sv-SE').slice(long?0:5,16)}
export const md=v=>v?v.slice(5).replace('-','/'):'未设日期'
export const size=n=>!Number.isFinite(n)?'—':n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':n<1073741824?(n/1048576).toFixed(1)+' MB':(n/1073741824).toFixed(2)+' GB'
export const join=(...ps)=>ps.filter(Boolean).join('/')
export const split=s=>String(s||'').split(/[、,，;\n]/).map(x=>x.trim()).filter(Boolean)
export const match=(r,q)=>{
  const terms=String(q||'').trim().toLowerCase().split(/\s+/).filter(Boolean)
  if(!terms.length)return true
  const hay=Object.entries(r).filter(([k])=>!k.startsWith('_')&&!['id','project','geometry'].includes(k)).map(([,v])=>typeof v==='string'?v:JSON.stringify(v)).join(' ').toLowerCase()
  return terms.every(t=>t.startsWith('!')&&t.length>1?!hay.includes(t.slice(1)):hay.includes(t))
}
export const matchText=(text,q)=>{
  const terms=String(q||'').trim().toLowerCase().split(/\s+/).filter(Boolean)
  if(!terms.length)return true
  const hay=String(text||'').toLowerCase()
  return terms.every(t=>t.startsWith('!')&&t.length>1?!hay.includes(t.slice(1)):hay.includes(t))
}
export const byDate=(a,b)=>String(b._at).localeCompare(String(a._at))
export const label={project:'项目',task:'待办',node:'画布节点',layout:'节点位置',group:'版本组',memo:'文件备注',review:'评审',item:'资料',person:'联系人',link:'连线',note:'知识页',place:'位置',delivery:'交付记录',inbox:'收件箱',fileAction:'文件操作',template:'模板',assignment:'协作',scratch:'随手记',journal:'项目动态',libtype:'资料类型',library:'资料库设置',fileRevision:'文件历史'}
export const themeColors=['#2b5b84','#3a6b5c','#b06a2c','#6e5693','#b34b52','#3d7682','#6b7a40']
export const taskLate=t=>!t.done&&t.due&&t.due<day()
export const inFolder=(p,r)=>!r||p===r||p.startsWith(r+'/')
export function Icon({name,size=16,strokeWidth=1.65,...rest}){
  const I=Icons[name]||Icons.File
  return <I size={size} strokeWidth={strokeWidth} aria-hidden {...rest}/>
}
export function Btn({icon,children,kind='',small=false,className='',...rest}){
  const ariaLabel=rest['aria-label']||(!children?rest.title:undefined)
  return <button type="button" aria-label={ariaLabel} className={cx('btn',kind,small&&'small',!children&&'icon-only',className)} {...rest}><>{icon&&<Icon name={icon} size={small?14:15}/>}{children}</></button>
}
export function Badge({children,tone='',icon,style}){
  return <span className={cx('badge',tone)} style={style}>{icon&&<Icon name={icon} size={13}/>}{children}</span>
}
export function Progress({value=0,color,show=true}){
  return <div className="row gap8 pct"><div className="meter"><span style={{width:value+'%',background:color}}/></div>{show&&<strong>{value}%</strong>}</div>
}
export const onKeyActivate=fn=>e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();fn(e)}}
export function Avatar({name='未',color}){
  return <span className="avatar" style={color?{'--av':color}:undefined}>{name?.slice(0,1)||'—'}</span>
}
export function PageTitle({title,hint,children}){
  return <div className="page-title"><div className="grow"><h1>{title}</h1>{hint&&<div className="muted sub">{hint}</div>}</div><div className="row wrap gap8">{children}</div></div>
}
export function Blank({icon='FolderOpen',title='暂无内容',hint,children}){
  return <div className="blank"><span><Icon name={icon} size={29}/></span><b>{title}</b>{hint&&<p>{hint}</p>}{children}</div>
}
export function Msg({children,tone='',icon='Info'}){
  return <div className={cx('message',tone)}><Icon name={icon} size={17}/><div className="grow">{children}</div></div>
}
export function Search({value,onChange,placeholder='搜索',autoFocus=false,...rest}){
  return <div className="search-input"><Icon name="Search" size={16}/><input type="search" value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} autoFocus={autoFocus} {...rest}/></div>
}
export function Tabs({value,onChange,items,style='switch'}){
  return <div className={style} role="tablist">{items.map(([id,name,icon,count])=><button key={id} type="button" role="tab" aria-selected={value===id} className={cx(value===id&&'active')} onClick={()=>onChange(id)}>{icon&&<Icon name={icon} size={15}/>}{name}{count!=null&&<span className="counter">{count}</span>}</button>)}</div>
}
export function Modal({title,subtitle,children,width=560,footer,onClose,className='',onSubmit}){
  const {close,busy}=useApp()
  const ref=useRef()
  useEffect(()=>{
    const prev=document.activeElement
    const f=ref.current
    const t=setTimeout(()=>{if(!f?.contains(document.activeElement))(f?.querySelector('input:not([type="checkbox"]),textarea')||f)?.focus()},60)
    return ()=>{clearTimeout(t);prev?.isConnected&&prev.focus()}
  },[])
  function trap(e){
    if(e.key!=='Tab')return
    const all=[...ref.current.querySelectorAll('input,textarea,button,select,[tabindex="0"]')].filter(el=>!el.disabled&&el.offsetParent)
    if(!all.length)return
    if(e.shiftKey&&document.activeElement===all[0]){e.preventDefault();all.at(-1).focus()}
    else if(!e.shiftKey&&document.activeElement===all.at(-1)){e.preventDefault();all[0].focus()}
  }
  return <div className="shade"><form ref={ref} tabIndex={-1} className={cx('modal',className)} style={{width}} role="dialog" aria-modal="true" aria-label={typeof title==='string'?title:undefined}
    onKeyDown={trap} onSubmit={e=>{e.preventDefault();if(!busy)onSubmit?.()}}>
    <header><div className="grow"><h2>{title}</h2>{subtitle&&<p className="muted">{subtitle}</p>}</div><Btn icon="X" kind="ghost" aria-label="关闭" title="关闭" onClick={onClose||close}/></header>
    <div className="modal-body">{children}</div>
    {footer!==false&&<footer>{footer||<><Btn onClick={onClose||close}>取消</Btn><Btn kind="primary" type="submit" disabled={busy}>保存</Btn></>}</footer>}
  </form></div>
}
export function Field({label,hint,span=false,children,...rest}){
  return <label className={cx('field',span&&'span')}><span>{label}{rest.required&&<em> *</em>}</span>{children||<input {...rest}/>}{hint&&<small>{hint}</small>}</label>
}
export function Select({value,onChange,options,placeholder,...rest}){
  return <select value={value??''} onChange={e=>onChange(e.target.value)} {...rest}>{placeholder!=null&&<option value="">{placeholder}</option>}{options.map(o=>{const [v,k]=Array.isArray(o)?o:[o,o];return <option value={v} key={v}>{k}</option>})}</select>
}
export function Check({value,onChange,children,...rest}){
  return <label className={cx('check',!children&&'bare')}><input type="checkbox" checked={!!value} onChange={e=>onChange(e.target.checked)} {...rest}/>{children}</label>
}
export function useFields(initial) {
  const [d,set]=useState(initial)
  const put=(key,val)=>set(old=>({...old,[key]:val}))
  const bind=(key,num=false)=>({value:d[key]??'',onChange:e=>put(key,num?Number(e.target.value):e.target.value)})
  const choice=key=>({value:d[key],onChange:v=>put(key,v)})
  return {d,set,put,bind,choice}
}
export function ColorInput({value,onChange}){
  return <div className="row colors">{themeColors.map(c=><button type="button" key={c} title={c} style={{background:c}} className={cx('swatch',value===c&&'chosen')} onClick={()=>onChange(c)}>{value===c&&<Icon name="Check" size={15}/>}</button>)}<input type="color" value={value||themeColors[0]} onChange={e=>onChange(e.target.value)} title="自选颜色"/></div>
}
export function PathPicker({value,onChange,dir=false,placeholder='选择工作区内文件',allowEmpty=true}){
  const {call}=useApp()
  async function choose(){const [p]=await call('choose',{mode:dir?'folder':'link',single:true});if(p!=null)onChange(p)}
  return <div className="row gap6"><button type="button" className="input-like row grow" onClick={choose} title={value}><Icon name={dir?'Folder':'Paperclip'} size={16}/><span className="truncate">{value||(dir&&value===''?'工作区根目录':placeholder)}</span></button>{allowEmpty&&value&&<Btn icon="X" title="清除" onClick={()=>onChange('')}/>}</div>
}
export function fileInfo(name,dir=false) {
  const e=ext(name)
  if(dir)return ['FolderClosed','#b47e36']
  if(['doc','docx','wps','docm'].includes(e))return ['FileText','#3d68a8']
  if(['xlsx','xls','csv','xlsm','tsv'].includes(e))return ['FileSpreadsheet','#33765a']
  if(['ppt','pptx','pptm'].includes(e))return ['Presentation','#bf633b']
  if(e==='pdf')return ['FileText','#bf4f4a']
  if(['jpg','jpeg','png','webp','bmp','gif','psd','tif','tiff'].includes(e))return ['FileImage','#7c59a6']
  if(['geojson','shp','kml','kmz','gpx','dwg','dxf'].includes(e))return ['Map','#2d7a78']
  if(['zip','rar','7z','gz','tar'].includes(e))return ['FileArchive','#9d753d']
  if(['md','txt','log','rst'].includes(e))return ['FileText','#4e687f']
  if(['mov','mp4','wav','mp3'].includes(e))return ['FileVideo','#9c568f']
  return ['File','#717c87']
}
export function FileIcon({path,dir=false,size=19}){
  const [name,color]=fileInfo(path,dir)
  return <Icon name={name} size={size} color={color} fill={dir?'color-mix(in srgb,'+color+' 14%, transparent)':'none'}/>
}
export function Actions({children}){return <div className="row gap5 actions" onClick={e=>e.stopPropagation()}>{children}</div>}
export function PathLink({path,dir=false,full=false}){
  const {preview,call}=useApp()
  if(!path)return null
  return <button type="button" title={path} className="path-link row gap6" onClick={e=>{e.stopPropagation();dir?call('open',{path}):preview(path)}}><FileIcon path={path} dir={dir} size={16}/><span className="truncate">{full?path:basename(path)}</span></button>
}
export function PersonSelect({value,onChange}){
  const {get}=useApp()
  const id=React.useId()
  return <><input value={value||''} onChange={e=>onChange(e.target.value)} list={id} placeholder="选择或输入姓名"/><datalist id={id}>{get('person').map(p=><option key={p.id} value={p.name}>{p.org}</option>)}</datalist></>
}
export function ProjectSelect({value,onChange,placeholder='全部项目',exclude,...rest}){
  const {projects}=useApp()
  return <Select value={value} onChange={onChange} placeholder={placeholder} options={projects.filter(p=>p.id!==exclude).map(p=>[p.id,p.name])} {...rest}/>
}
export function SelectProjects({value=[],onChange}){
  const {projects}=useApp()
  return <div className="checklist">{projects.map(p=><Check key={p.id} value={value.includes(p.id)} onChange={v=>onChange(v?[...value,p.id]:value.filter(id=>id!==p.id))}>{p.name}</Check>)}</div>
}
export function Prompt({title,text='',hint,initial='',area=false,confirm='确定',onDone,placeholder,optional=false}){
  const [v,set]=useState(initial)
  const {close,busy}=useApp()
  const f={value:v,onChange:e=>set(e.target.value),placeholder,required:!optional,autoFocus:true}
  return <Modal title={title} onSubmit={async()=>{if((optional||v.trim())&&(await onDone(v.trim()))!==false)close()}} footer={<><Btn onClick={close}>取消</Btn><Btn kind="primary" type="submit" disabled={busy}>{confirm}</Btn></>}>
    <Field label={text||title} hint={hint}>{area?<textarea rows="6" {...f}/>:<input {...f}/>}</Field>
  </Modal>
}
export function Confirm({title,body,action='确定',danger=false,onConfirm}){
  const {close,busy}=useApp()
  return <Modal title={title} width={480} footer={<><Btn onClick={close}>取消</Btn><Btn kind={danger?'danger':'primary'} disabled={busy} onClick={async()=>{if(await onConfirm()!==false)close()}}>{action}</Btn></>}><div className="confirm-body">{body}</div></Modal>
}
export function useLoad(fn,deps,base=null){
  const [data,set]=useState(base),[error,fail]=useState(''),[loading,mark]=useState(true)
  useEffect(()=>{let stop=false;mark(true);fail('');Promise.resolve().then(fn).then(data=>{if(!stop)set(data)},e=>{if(!stop)fail(e.message)}).finally(()=>{if(!stop)mark(false)})
    return ()=>{stop=true}
  },deps)
  return {data,error,loading}
}
export function Loader({text='正在读取…'}){return <div className="loader"><Icon name="LoaderCircle" className="spin" size={21}/>{text}</div>}
export function FadeList({children}) {return <div className="list panel">{children}</div>}
export function TextBlock({text}){return <pre className="plain">{text}</pre>}
