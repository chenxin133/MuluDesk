import React,{useState,useEffect,useRef,useMemo} from 'react'
import {useApp,useLoad,uid,match,byDate,cx,time,Icon,Btn,Select,ProjectSelect,PageTitle,Tabs,PathLink,Blank,Search,Loader,Msg,Badge,Modal} from './kit'
import {VaultView,VaultExport,useVault} from './obsidian'
import {NoteEditor,trashNote} from './note-editor'
import {NoteBody,NoteIcon,Backlinks,attachments} from './knowledge-body'
import parser from '../core/obsidian-markdown.cjs'
import model from '../core/knowledge.cjs'
import {marked} from 'marked'
import './knowledge.css'
function picture(n){return ['sea','indigo','sunset','pine'].includes(n.cover)?n.cover:''}
function Trash({open}){
  const {call,db,apply,msg,close}=useApp()
  const {data,loading,error}=useLoad(()=>call('noteBin'),[db.stamp])
  async function restore(g){
    apply(await call('noteRestore',{id:g.id}));close();open(g.root);msg('已恢复 '+g.count+' 个页面')
  }
  return <Modal title="知识库回收站" subtitle="保留 30 天，子页面会一起恢复。超过期限可在同步中心查看历史。" width={630} footer={false}>
    {loading?<Loader/>:error?<Msg>{error}</Msg>:!data.length?<Blank icon="Trash2" title="回收站为空"/>:data.map(g=><div className="kn-trash row gap8" key={g.id}><Icon name="Folder"/><div className="grow"><b>{g.name}</b><div><small>{time(g.at,true)} · {g.count} 页 · 剩余 {Math.ceil((g.expires-Date.now())/86400000)} 天</small></div></div><Btn small icon="RotateCcw" onClick={()=>restore(g)}>恢复页面</Btn></div>)}
  </Modal>
}
function Home({list,childrenBy,open,favorite,create}){
  const [filter,set]=useState('all')
  const visible=list.filter(n=>filter==='star'?n.favorite:filter==='recent'||!list.some(p=>p.id===n.parent))
  return <div className="reading kn-home">
    <div className="row wrap spread"><h1>知识库首页</h1><Tabs value={filter} onChange={set} items={[['all','全部','LayoutGrid'],['recent','最近编辑','Clock'],['star','收藏','Star']]}/></div>
    {!visible.length?<Blank title={filter==='star'?'还没有收藏的页面':'从第一篇知识页开始'} hint="新建页面后输入 / 插入表格、图片、提示框，输入 @ 关联项目和资料。" icon="BookOpen"><Btn kind="soft" onClick={()=>create({})}>写一篇知识页</Btn></Blank>:
      <div className="kn-cards">{visible.map(n=>{
        const kids=childrenBy.get(n.id)||[]
        return <article key={n.id} className={cx('kn-card',kids.length>0&&'folder')}>
          <button type="button" onClick={()=>open(n.id)}>
            <div className={cx('kn-card-top',picture(n))}><NoteIcon n={n} folder={!!kids.length} size={23}/></div>
            <h3>{n.name}</h3>
            <p>{kids.length?kids.slice(0,4).map(c=>c.name).join('　/　'):(n.obsidian?parser.splitProperties(n.body).body:n.body).slice(0,260).replace(/\]\([^)]*\)/g,'').replace(/[#>*|[\]]/g,'')||'空白页'}</p>
            <small>{kids.length?kids.length+' 个子页面 · ':''}{time(n._at,true)}</small>
          </button>
          <Btn small kind={n.favorite?'soft':'ghost'} icon="Star" title={n.favorite?'取消收藏':'收藏'} onClick={()=>favorite(n)}/>
        </article>
      })}</div>}
  </div>
}
function Reader({n,open,create,childrenBy,connection,toVault,favorite}){
  const app=useApp()
  const {get,one,save,show,history,exp,msg}=app
  const [outline,set]=useState([]),[wide,focus]=useState(false),[index,showIndex]=useState(true)
  const doc=useRef()
  const page=useMemo(()=>n.obsidian?parser.splitProperties(n.body):{body:n.body},[n.body,n.obsidian])
  const kids=childrenBy.get(n.id)||[],trail=[],seen=new Set()
  for(let p=one(n.parent);p&&!seen.has(p.id);p=one(p.parent)){trail.unshift(p);seen.add(p.id)}
  useEffect(()=>{
    if(!wide)return
    const key=e=>{if(e.key==='Escape'&&!document.querySelector('.shade'))focus(false)}
    window.addEventListener('keydown',key);return ()=>window.removeEventListener('keydown',key)
  },[wide])
  function jump(i){
    const target=doc.current.querySelectorAll('.kn-markdown [data-label]')[i]
    if(!target)return
    if(target.hidden)for(const b of doc.current.querySelectorAll('.kn-fold[aria-expanded=false]'))b.click()
    target.scrollIntoView({block:'start',behavior:'smooth'})
  }
  function task(pos,checked){
    let current=0,offset=0,result=n.body
    marked.walkTokens(marked.lexer(page.body),t=>{
      if(!t.task||t.type!=='list_item')return
      const start=page.body.indexOf(t.raw,offset)
      if(start<0)return
      offset=start+1
      if(current++!==pos)return
      const hit=t.raw.match(/^(?:[-*+]|\d+[.)])\s+\[[ xX]\]/)
      if(!hit)return
      const i=start+hit[0].length-2+n.body.length-page.body.length
      result=n.body.slice(0,i)+(checked?'x':' ')+n.body.slice(i+1)
    })
    if(result!==n.body)return save({...n,body:result},checked?'勾选知识页待办':'取消勾选知识页待办')
    msg('请在编辑器中修改此项','bad')
  }
  function board(){
    let project=n.project
    show(<BoardPick note={n} initial={project}/>)
  }
  return <div className={cx('kn-reader',wide&&'kn-wide')} ref={doc}>
    <div className="kn-bar row wrap gap6">
      <div className="row kn-crumb grow">
        <button type="button" onClick={()=>open('')}>首页</button>
        {trail.map(t=><React.Fragment key={t.id}><Icon name="ChevronRight" size={12}/><button type="button" onClick={()=>open(t.id)}>{t.name}</button></React.Fragment>)}
        <Icon name="ChevronRight" size={12}/><span className="truncate">{n.name}</span>
      </div>
      <Btn small icon="Star" title={n.favorite?'取消收藏':'收藏'} kind={n.favorite?'soft':'ghost'} onClick={()=>favorite(n)}/>
      <Select aria-label="导出知识页" value="" placeholder="导出…" options={[['noteWord','Word (.docx)'],['notePdf','PDF'],['note','Markdown'],['noteZip','Markdown 和附件']]} onChange={type=>{if(type)exp(type,{id:n.id})}}/>
      <Btn small icon="History" kind="ghost" onClick={()=>history(n.id)}>历史</Btn>
      <Btn small icon="ListTree" title="显示或隐藏大纲" kind={index?'soft':'ghost'} onClick={()=>showIndex(!index)}/>
      <Btn small icon={wide?'Minimize2':'Maximize2'} title={wide?'退出沉浸':'沉浸阅读'} kind="ghost" onClick={()=>focus(!wide)}/>
      <Btn small icon="FilePlus" title="添加子页面" kind="ghost" onClick={()=>create({parent:n.id,project:n.project})}/>
      <Btn small icon="Pencil" kind="primary" onClick={()=>create(n)}>编辑</Btn>
    </div>
    <div className="reading">
      {picture(n)&&<div className={'kn-cover '+picture(n)}/>}
      <div className="kn-paper">
        <article>
          <div className="row gap8 kn-main-heading"><NoteIcon n={n} size={30}/><h1 onDoubleClick={()=>create(n)}>{n.name}</h1></div>
          <div className="row wrap gap6 kn-byline"><small>{one(n.project)?.name||'通用知识'}　·　{time(n._at,true)} 更新</small>{n.tags&&<Badge>{n.tags}</Badge>}</div>
          {page.properties&&<details className="vault-properties"><summary>文首属性</summary><pre className="plain">{page.properties}</pre></details>}
          {page.body?<NoteBody n={n} text={page.body} openNote={open} onOutline={set} onTask={task}/>:<button className="kn-start" onClick={()=>create(n)}>点击开始写作，或选择模板</button>}
          {kids.length>0&&<div className="kn-kids"><b>子页面</b>{kids.map(v=><button key={v.id} type="button" onClick={()=>open(v.id)}><NoteIcon n={v} folder={childrenBy.has(v.id)}/>{v.name}</button>)}</div>}
          {!!attachments(n).length&&<div className="kn-kids"><b>附件 · {attachments(n).length}</b>{attachments(n).map(p=><PathLink key={p} path={p}/>)}</div>}
          <Backlinks target={n}/>
          <div className="kn-more row wrap gap6">
            <VaultExport connection={connection} note={n} onSaved={toVault}/>
            <Btn small kind="ghost" icon="Workflow" onClick={board}>放到画布</Btn>
            <Btn small kind="ghost" icon="Copy" onClick={()=>{const {id,_heads,_at,_device,...fields}=n;create({...fields,name:n.name+' 副本'})}}>复制页面</Btn>
            <Btn small kind="ghost red" icon="Trash2" onClick={()=>trashNote(app,n,()=>open(''))}>移除</Btn>
          </div>
        </article>
        {outline.length>0&&index&&<div className="kn-index"><b>本页大纲</b>{outline.map((h,i)=><button key={i} type="button" onClick={()=>jump(i)} style={{paddingLeft:8+Math.min(4,h.depth-1)*10}}>{h.label}</button>)}</div>}
      </div>
    </div>
  </div>
}
function BoardPick({note,initial}){
  const {save,close,get}=useApp()
  const [pid,set]=useState(initial||'')
  return <Modal title="放到项目画布" onSubmit={async()=>{
    if(get('node',pid).some(n=>n.doc===note.id))throw Error('此画布已有该页面')
    await save({kind:'node',id:uid(),project:pid,type:'doc',name:note.name,doc:note.id,anchor:'root'},'添加知识页到画布');close()
  }}><ProjectSelect value={pid} required onChange={set} placeholder="选择项目"/></Modal>
}
export function Notes(){
  const {db,get,view,show,save,call,apply,msg}=useApp()
  const connection=useVault(),key='knowledge-source:'+db.space
  const [source,pick]=useState(()=>!view.id&&localStorage.getItem(key)==='vault'?'vault':'local')
  const [initial,target]=useState(''),[q,query]=useState(''),[id,set]=useState(view.id??localStorage.getItem(key+'-page')??''),[pid,choose]=useState('')
  const [width,size]=useState(Number(localStorage.getItem('kn-width'))||243),[hidden,hide]=useState(false),[fold,collapse]=useState(new Set())
  const notes=useMemo(()=>get('note').sort(byDate),[db.rows]),selected=notes.find(n=>n.id===id)
  const childrenBy=useMemo(()=>{
    const map=new Map()
    for(const n of notes){const p=n.parent||'';if(!map.has(p))map.set(p,[]);map.get(p).push(n)}
    for(const a of map.values())a.sort((x,y)=>(x.order??1e9)-(y.order??1e9)||x.name.localeCompare(y.name,'zh-CN',{numeric:true}))
    return map
  },[notes])
  function switchSource(v){pick(v);localStorage.setItem(key,v)}
  function open(next,anchor){
    set(next);localStorage.setItem(key+'-page',next);switchSource('local')
    const expanded=new Set(fold),seen=new Set()
    for(let p=notes.find(n=>n.id===next)?.parent;p&&!seen.has(p);p=notes.find(n=>n.id===p)?.parent){expanded.delete(p);seen.add(p)}
    collapse(expanded)
    if(anchor)requestAnimationFrame(()=>[...document.querySelectorAll('.kn-reader [data-label]')].find(h=>h.dataset.label===anchor)?.scrollIntoView({block:'start'}))
  }
  function imported(next){query('');choose('');open(next)}
  function create(row={}){show(<NoteEditor row={{project:pid,...row}} onSaved={imported}/>)}
  useEffect(()=>{if(view.id)imported(view.id)},[view.id])
  const tabs=<Tabs value={source} onChange={switchSource} items={[['local','知识页','FileText'],['vault','Obsidian','Gem']]}/>
  if(source==='vault')return <VaultView tabs={tabs} connection={connection} initial={initial} onImported={imported}/>
  const list=notes.filter(n=>(!pid||n.project===pid)&&match(n,q))
  const filtered=!!(q||pid)
  const flat=[],visited=new Set()
  function visit(n,depth){
    if(visited.has(n.id))return
    visited.add(n.id);flat.push([n,depth])
    if(!filtered&&!fold.has(n.id))for(const v of childrenBy.get(n.id)||[])visit(v,depth+1)
  }
  if(filtered)list.forEach(n=>visit(n,0))
  else{
    for(const n of childrenBy.get('')||[])visit(n,0)
    for(const n of list)if(n.parent&&!notes.some(p=>p.id===n.parent))visit(n,0)
  }
  const favorite=n=>save({...n,favorite:!n.favorite},n.favorite?'取消收藏':'收藏知识页')
  async function importData(folder){
    const result=await call('noteImport',{folder})
    if(result){apply(result.snapshot);imported(result.id);msg('已导入 '+result.count+' 篇笔记、'+result.assets+' 份附件'+(result.unresolved?'，'+result.unresolved+' 处链接保留原文':''))}
  }
  async function place(e,n){
    e.preventDefault()
    const moved=notes.find(v=>v.id===e.dataTransfer.getData('application/x-kn-page'))
    if(!moved||moved.id===n?.id)return
    const before=n&&e.clientY<e.currentTarget.getBoundingClientRect().top+9
    const parent=before?n.parent||'':n?.id||''
    if(model.family(notes,moved.id).has(parent))throw Error('不能移到自己的子页下')
    const rows=(childrenBy.get(parent)||[]).filter(v=>v.id!==moved.id)
    rows.splice(before?rows.findIndex(v=>v.id===n.id):rows.length,0,{...moved,parent})
    await save(rows.map((r,order)=>({...r,order})),'整理知识页目录')
    collapse(new Set([...fold].filter(v=>v!==parent)))
  }
  function toggle(n){const next=new Set(fold);if(next.has(n.id))next.delete(n.id);else next.add(n.id);collapse(next)}
  return <div className="page flex-page kn-page">
    <PageTitle title="知识库">{tabs}
      <Select aria-label="导入知识页" value="" placeholder="导入…" options={[['file','Markdown 文件'],['folder','Obsidian 仓库 / 文件夹']]} onChange={v=>{if(v)importData(v==='folder')}}/>
      <Btn icon="Plus" kind="primary" onClick={()=>create()}>新建知识页</Btn>
    </PageTitle>
    <div className={cx('notes-layout panel kn-layout',hidden&&'closed')} style={{'--kn-width':width+'px'}}>
      <aside className="kn-nav">
        <div className="row gap6">{!hidden&&<Search value={q} onChange={query} placeholder="搜索标题、正文与标签"/>}
          <Btn small icon={hidden?'PanelLeftOpen':'PanelLeftClose'} kind="ghost" title={hidden?'展开目录':'收起目录'} onClick={()=>hide(!hidden)}/></div>
        {!hidden&&<>
          <ProjectSelect value={pid} onChange={choose}/>
          <button className={cx('navitem',!selected&&'active')} onClick={()=>open('')} onDragOver={e=>e.preventDefault()} onDrop={e=>place(e,null)} title="拖到这里移至顶层"><Icon name="House"/>知识库首页</button>
          <div className="row spread"><small>{filtered?'匹配结果':'页面'} · {list.length}</small><Btn small icon="ChevronsUpDown" kind="ghost" title="展开或折叠全部" onClick={()=>collapse(fold.size?new Set():new Set(notes.map(n=>n.id)))}/></div>
          <div className="kn-tree">
            {flat.map(([n,depth])=><div key={n.id} className={cx('kn-leaf',n===selected&&'active')} style={{paddingLeft:Math.min(depth,7)*13}} draggable
              onDragStart={e=>e.dataTransfer.setData('application/x-kn-page',n.id)}
              onDragOver={e=>{e.preventDefault();e.currentTarget.dataset.place=e.clientY<e.currentTarget.getBoundingClientRect().top+9?'before':'inside'}}
              onDragLeave={e=>delete e.currentTarget.dataset.place} onDrop={e=>{delete e.currentTarget.dataset.place;place(e,n)}}>
              {!filtered&&childrenBy.has(n.id)?<button title="展开或折叠子页" onClick={()=>toggle(n)}><Icon name={fold.has(n.id)?'ChevronRight':'ChevronDown'} size={13}/></button>:<span/>}
              <button className="kn-leaf-name" title={n.name} onClick={()=>open(n.id)}><NoteIcon n={n} folder={childrenBy.has(n.id)}/><span>{n.name}</span>{n.favorite&&<Icon size={11} name="Star"/>}</button>
              <button className="kn-child" title={'在「'+n.name+'」下新建'} onClick={()=>create({parent:n.id,project:n.project})}><Icon name="Plus" size={14}/></button>
            </div>)}
            {!flat.length&&<small>没有匹配的页面</small>}
          </div>
          <Btn icon="Trash2" kind="ghost" onClick={()=>show(<Trash open={imported}/>)}>回收站</Btn>
        </>}
      </aside>
      <div className="kn-resize" onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={e=>{
        if(e.currentTarget.hasPointerCapture(e.pointerId)&&!hidden){const v=Math.max(184,Math.min(415,e.clientX-e.currentTarget.parentElement.getBoundingClientRect().left));size(v);localStorage.setItem('kn-width',String(v))}
      }}/>
      {selected?<Reader key={selected.id} n={selected} {...{open,create,childrenBy,connection,favorite}} toVault={p=>{target(p);switchSource('vault')}}/>:<Home {...{list,childrenBy,open,create,favorite}}/>}
    </div>
  </div>
}
