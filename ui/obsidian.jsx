import React,{useState,useMemo,useRef,useEffect} from 'react'
import {Marked} from 'marked'
import DOMPurify from 'dompurify'
import parser from '../core/obsidian-markdown.cjs'
import {useApp,useLoad,uid,time,cx,dirname,join,Icon,Btn,Badge,Modal,Field,Select,ProjectSelect,PageTitle,Search,Tabs,Blank,Msg,Loader} from './kit'
import {Difference} from './diff-view'
import './obsidian.css'
const {noteName,imageName,wiki,splitProperties,linkIndex,resolveLink}=parser

export function useVault(){
  const {call,db}=useApp()
  const [entry,set]=useState(null),[pending,wait]=useState(true),[error,fail]=useState('')
  useEffect(()=>{
    let stop=false
    call('vault',{op:'status'}).then(v=>{if(!stop)set(v)},e=>{if(!stop)fail(e.message)}).finally(()=>{if(!stop)wait(false)})
    return ()=>{stop=true}
  },[db.space])
  async function connect(){
    if(pending)return
    wait(true);fail('')
    try{
      const v=await call('vault',{op:'connect'})
      if(v)set(v)
      return v
    }catch(e){fail(e.message);throw e}finally{wait(false)}
  }
  async function disconnect(){
    wait(true)
    try{await call('vault',{op:'disconnect',id:entry.id});set(null);fail('')}finally{wait(false)}
  }
  return {entry,pending,error,connect,disconnect}
}

const escapeHtml=v=>String(v).replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[c]))
function renderNote(body,path,index){
  // Generate inert fragment links. The real URL or relative file path stays
  // in a separate array and never becomes an HTML src or navigable href.
  const links=[],images=[]
  function reference(ref,label,embed=false){
    const target=resolveLink(index,path,ref)
    if(embed&&target.path&&imageName(target.path)){
      const width=/^(\d{1,4})(?:x\d{1,4})?$/i.exec(ref.title||'')?.[1]
      const id=images.push({path:target.path,alt:ref.title&&!width?ref.title:target.path,width})-1
      return '<span data-vault-image="'+id+'">'+escapeHtml(target.path)+'</span>'
    }
    if(!target.path&&!target.url&&!target.options&&!target.missing)return label
    const id=links.push(target)-1
    const title=target.path||target.url||target.missing||ref.href
    return '<a href="#vault-'+id+'" data-vault-link="'+id+'" title="'+escapeHtml(title)+'">'+label+'</a>'
  }
  const md=new Marked({
    gfm:true,breaks:true,
    extensions:[{...wiki,renderer(t){return reference({...t,wiki:true},escapeHtml(t.title||t.href),t.embed)}}],
    renderer:{
      html(t){return escapeHtml(t.text)},
      checkbox(t){return t.checked?'☑ ':'☐ '},
      image(t){return reference({...t,title:t.text},escapeHtml(t.text||t.href),true)},
      link(t){return reference(t,this.parser.parseInline(t.tokens))}
    }
  })
  const html=DOMPurify.sanitize(md.parse(body),{
    ALLOWED_TAGS:['h1','h2','h3','h4','h5','h6','p','hr','br','pre','code','span','blockquote','ol','ul','li','table','thead','tbody','th','tr','td','b','strong','em','i','a','del','s','kbd','mark'],
    ALLOWED_ATTR:['href','title','colspan','rowspan','data-vault-image','data-vault-link'],ALLOW_DATA_ATTR:false
  })
  return {links,images,markup:{__html:html}}
}
const mediaTypes={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',bmp:'image/bmp',gif:'image/gif',avif:'image/avif'}
function VaultMarkdown({body,path,index,id,onLink}){
  const ref=useRef(null)
  const {call}=useApp()
  const view=useMemo(()=>{
    if(body.length>1048576)return null
    try{return renderNote(body,path,index)}catch{return null}
  },[body,path,index])
  useEffect(()=>{
    if(!view?.images.length)return
    let stopped=false,read=0
    const urls=[]
    async function load(){
      for(const [i,image] of view.images.entries()){
        if(stopped)return
        const slot=ref.current?.querySelector('[data-vault-image="'+i+'"]')
        if(!slot)continue
        if(read>=64*1024*1024||i>=40){slot.textContent='已达图片预览上限 · '+image.path;continue}
        try{
          const bytes=await call('vault',{op:'image',id,path:image.path})
          if(stopped)return
          read+=bytes.length
          const type=mediaTypes[image.path.split('.').at(-1).toLowerCase()]
          const url=URL.createObjectURL(new Blob([bytes],{type}))
          urls.push(url)
          const img=new Image()
          img.alt=image.alt;img.loading='lazy'
          if(Number(image.width)>0)img.width=Number(image.width)
          img.onerror=()=>{if(!stopped)slot.textContent='无法显示图片 · '+image.path}
          img.src=url
          slot.replaceChildren(img)
        }catch(e){if(!stopped)slot.textContent=image.path+' · '+e.message}
      }
    }
    const timer=setTimeout(load,120)
    return ()=>{stopped=true;clearTimeout(timer);urls.forEach(url=>URL.revokeObjectURL(url))}
  },[id,view])
  if(!view)return <><Msg>笔记较长或排版无法解析，当前显示 Markdown 原文。</Msg><pre className="plain">{body}</pre></>
  function visit(e){
    const a=e.target.closest('a')
    if(!a)return
    e.preventDefault()
    const link=view.links[a.dataset.vaultLink]
    if(link?.url)call('url',{url:link.url})
    else if(link)onLink?.(link)
  }
  return <div className="markdown vault-markdown" ref={ref} onClick={visit} dangerouslySetInnerHTML={view.markup}/>
}

function VaultEditor({entry,initial,index,onSaved,title}){
  const {call,close,ask,msg,db}=useApp()
  const [path,setPath]=useState(initial.path),[body,setBody]=useState(initial.text),[copy,asCopy]=useState(!initial.hash)
  const [pending,wait]=useState(false),[error,fail]=useState(''),[mode,setMode]=useState('edit')
  const ref=useRef(null),saving=useRef(false)
  const target=path.trim().replaceAll('\\','/').replace(/(?:\.md)?$/i,'.md')
  const layout=useMemo(()=>index||linkIndex([]),[index])
  const dirty=body!==initial.text||path!==initial.path
  const paused=initial.workspace&&(db.settings.autoHistory===false||db.rows.some(r=>r.kind==='fileRevision'&&r.path.toLowerCase()===initial.workspace.toLowerCase()&&!r.tracking))
  function leave(){
    if(saving.current)return
    if(!dirty)return close()
    ask({title:'放弃未保存的修改？',body:'关闭后会丢失本次输入。',action:'放弃修改',danger:true,onConfirm:close})
  }
  async function submit(){
    if(saving.current)return
    if(copy&&(!path.trim()||/\/\.md$/i.test(target)||target==='.md')){fail('请填写笔记文件名');return}
    saving.current=true;wait(true);fail('')
    try{
      const result=await call('vault',{id:entry.id,op:copy?'create':'save',path:copy?target:initial.path,text:body,expected:initial.hash})
      close()
      onSaved(result.path)
      msg(result.warning||(result.unchanged?'文件内容没有变化':'已保存到 '+result.path),result.warning?'bad':'good')
    }catch(e){fail(e.message)}
    finally{saving.current=false;wait(false)}
  }
  useEffect(()=>{
    const keyboard=e=>{
      if(!ref.current||ref.current.closest('[inert]')||e.isComposing)return
      if(e.key==='Escape'||(e.ctrlKey&&e.key.toLowerCase()==='s')){
        e.preventDefault();e.stopImmediatePropagation()
        if(e.key==='Escape')leave()
        else submit()
      }
    }
    window.addEventListener('keydown',keyboard,true)
    return ()=>window.removeEventListener('keydown',keyboard,true)
  })
  function duplicate(){
    setPath(initial.path.replace(/\.md$/i,'_副本.md'));asCopy(true);fail('')
  }
  return <Modal title={title||(copy?'新建 Obsidian 笔记':'编辑 Obsidian 笔记')} subtitle={entry.name+' / '+(copy?'新文件':initial.path)} className="vault-editor" width={1080} onClose={leave} onSubmit={submit}
    footer={<>{!copy&&<Btn icon="CopyPlus" onClick={duplicate} disabled={pending}>另存副本</Btn>}<small className="grow">{copy?'同名文件不会覆盖':paused?'工作区已暂停此文件的自动版本记录':'保存到原文件，并保留修改历史'} · Ctrl + S</small><Btn onClick={leave} disabled={pending}>取消</Btn><Btn type="submit" icon="Save" kind="primary" disabled={pending}>{pending?'正在保存…':copy?'创建笔记':'保存修改'}</Btn></>}>
    <div className="flow" ref={ref}>
      {copy&&<Field label="仓库内路径" value={path} onChange={e=>setPath(e.target.value)} placeholder="例：研究/外业记录.md，可省略扩展名" disabled={pending}/>}
      {error&&<Msg tone="warning">{error}</Msg>}
      <div className="row wrap spread"><Tabs items={[['edit','Markdown'],['both','分栏预览']]} value={mode} onChange={setMode}/><small>属性与正文一起编辑，输入 [[笔记名|显示文字]] 建立双链</small></div>
      <div className="note-edit">
        <textarea value={body} aria-label="Obsidian 笔记正文" onChange={e=>setBody(e.target.value)} disabled={pending} placeholder="使用 Markdown 书写…" spellCheck="false"/>
        {mode==='both'&&<div className="note-preview"><VaultMarkdown body={splitProperties(body).body} path={target} id={entry.id} index={layout}/></div>}
      </div>
    </div>
  </Modal>
}
export function VaultExport({connection,note,onSaved}){
  const {show}=useApp()
  async function write(){
    const entry=connection.entry||await connection.connect()
    if(!entry)return
    const name=note.name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').trim().replace(/\.md$/i,'')
    show(<VaultEditor entry={entry} title="另存到 Obsidian" initial={{path:name+'.md',text:note.body}} onSaved={onSaved}/>)
  }
  return <Btn icon="Gem" kind="ghost" small disabled={connection.pending} onClick={write} title="另存到 Obsidian">存到 Obsidian</Btn>
}
function ImportNote({doc,note,onImported}){
  const {save,close,get}=useApp()
  const [name,title]=useState(note.name),[project,choose]=useState('')
  const duplicate=get('note').some(n=>n.name===name)
  async function submit(){
    const id=uid()
    await save({kind:'note',id,name:name.trim(),project,body:doc.text,tags:note.tags.join('、'),obsidian:true},'从 Obsidian 导入知识页')
    close();onImported(id)
  }
  return <Modal title="导入为木录知识页" subtitle={doc.path} onSubmit={submit}>
    <div className="flow">
      <Field label="标题" required value={name} onChange={e=>title(e.target.value)}/>
      <Field label="所属项目"><ProjectSelect value={project} onChange={choose} placeholder="通用知识"/></Field>
      <Msg>复制当前 Markdown 原文到工作区，包括文首属性。附件仍留在原仓库。此后两份笔记独立编辑，知识页将随工作区同步。</Msg>
      {duplicate&&<Msg tone="warning">已有同名知识页，保存时将新建一份。</Msg>}
    </div>
  </Modal>
}
function VaultHistory({entry,doc,onSaved}){
  const {call,close,show,ask,msg}=useApp()
  const [index,select]=useState(0),[mode,change]=useState('diff')
  const params={id:entry.id,path:doc.path}
  const {data:versions,loading,error}=useLoad(()=>call('vault',{op:'history',...params}),[])
  const selected=versions?.[index],prior=versions?.[index+1]
  const contents=useLoad(async()=>selected?Promise.all([selected,prior].map(async(v,i)=>{
    if(!v)return null
    const data=await call('vault',{...params,op:'version',rev:v.id})
    return {...data,rev:v.id,hash:v.hash,path:doc.path,label:'V'+(versions.length-index-i)+' · '+v.label,at:new Date(v.at).toLocaleString('sv-SE')}
  })):null,[selected?.id])
  const number=versions?.length-index
  function restore(){
    ask({title:'将笔记恢复为 V'+number+'？',body:'会先保存当前文件，再将选中的历史内容写回原路径。此操作会产生一个新版本。',action:'恢复此版',onConfirm:async()=>{
      const result=await call('vault',{...params,op:'restore',rev:selected.id,expected:doc.hash})
      close();onSaved(doc.path)
      msg(result.warning||'已恢复为 V'+number,result.warning?'bad':'good')
    }})
  }
  function duplicate(){
    show(<VaultEditor entry={entry} initial={{text:contents.data[0].text,path:doc.path.replace(/\.md$/i,'_V'+number+'.md')}} onSaved={p=>{close();onSaved(p)}}/>)
  }
  const ready=!contents.loading&&!contents.error&&selected&&contents.data?.[0]?.rev===selected.id
  return <Modal title="笔记版本历史" subtitle={doc.path+' · 外部仓库的版本保存在本机'} width={1080} className="vault-history"
    footer={<>{selected&&<><Btn icon="CopyPlus" onClick={duplicate} disabled={!ready}>另存副本</Btn><span className="grow"/></>}
      <Btn onClick={close}>关闭</Btn>{selected&&<Btn kind="primary" icon="History" disabled={!ready||doc.hash===selected.hash} onClick={restore}>恢复此版</Btn>}</>}>
    {loading?<Loader/>:error?<Msg tone="warning">{error}</Msg>:!selected?<Blank icon="History" title="还没有本机版本" hint="首次在木录中保存时，会同时记录原件和修改稿。"/>:
      <div className="vault-history-body">
        <div className="vault-history-list">{versions.map((v,i)=><button key={v.id} type="button" className={cx(index===i&&'active')} onClick={()=>select(i)}>
          <span className="row"><b>V{versions.length-i}</b>{v.label}</span><small>{time(v.at,true)}</small>
        </button>)}</div>
        <div className="vault-history-preview">
          <div className="row wrap spread"><Tabs value={prior?mode:'text'} onChange={change} items={prior?[['diff','对比上一版'],['text','原文']]:[['text','原文']]}/>
            <small>{prior&&mode==='diff'?'V'+(number-1)+' → ':''}V{number} {doc.hash===selected.hash?'· 当前内容':''}</small></div>
          {contents.error?<Msg tone="warning">{contents.error}</Msg>:!ready?<Loader/>:mode==='diff'&&prior?
            <Difference key={selected.id} name={noteName(doc.path)+'_V'+(number-1)+'-V'+number} left={contents.data[1]} right={contents.data[0]} description="比较两版 Markdown 原文与文首属性。"/>:<pre className="plain">{contents.data[0].text}</pre>}
        </div>
      </div>}
  </Modal>
}
function Settings({connection}){
  const {entry,connect,disconnect}=connection
  const {close}=useApp()
  const [pending,wait]=useState(false)
  async function swap(disable){
    if(pending)return
    wait(true)
    try{
      if(disable){await disconnect();close()}
      else if(await connect())close()
    }finally{wait(false)}
  }
  return <Modal title="Obsidian 仓库设置" width={570}
    footer={<><Btn kind="ghost red" icon="Unplug" onClick={()=>swap(true)} disabled={pending}>断开连接</Btn><span className="grow"/><Btn onClick={close}>返回</Btn><Btn icon="FolderOpen" kind="primary" onClick={()=>swap(false)} disabled={pending}>切换仓库</Btn></>}>
    <div className="flow">
      <div className="row"><Icon name="Gem" color="var(--purple)"/><b className="truncate">{entry.name}</b><Badge>{entry.obsidian?'Obsidian':'Markdown 文件夹'}</Badge></div>
      <p className="mono">{entry.root}</p>
      <Msg>此连接仅在本机当前工作区生效。断开连接后，原仓库和已经保存的版本都会保留。重新选择同一文件夹即可继续使用。</Msg>
      <small>索引仅在内存中建立，不改动仓库配置、隐藏目录、回收站或插件。外部仓库只记录通过木录保存的文件版本。</small>
    </div>
  </Modal>
}
function LinkChooser({options,onPick}){
  const {close}=useApp()
  return <Modal title="选择同名笔记" footer={false}><div className="flow">
    {options.map(p=><button className="result" key={p} type="button" onClick={()=>{close();onPick(p)}}>{p}</button>)}
  </div></Modal>
}
function VaultBrowser({connection,tabs,initial,onImported}){
  const {entry}=connection
  const {call,show,tick,msg,fileHistory,db}=useApp()
  const id=entry.id
  const [q,query]=useState(''),[dir,choose]=useState(''),[sort,order]=useState('time')
  const [selected,select]=useState({path:initial}),[trail,remember]=useState([])
  const [reload,bump]=useState({n:0}),[limit,more]=useState(120),[matches,filter]=useState(null)
  const reader=useRef(null),listRef=useRef(null)
  const refresh=force=>bump(old=>({n:old.n+1,force}))
  const {data,loading,error}=useLoad(()=>call('vault',{op:'index',id,force:reload.force}),[id,reload.n,tick])
  useEffect(()=>{
    let last=Date.now()
    function focus(){
      if(Date.now()-last<1500||document.querySelector('.layer'))return
      last=Date.now();refresh(false)
    }
    window.addEventListener('focus',focus)
    return ()=>window.removeEventListener('focus',focus)
  },[])
  useEffect(()=>{
    if(!q.trim()||!data){filter(null);return}
    let stop=false
    const timer=setTimeout(async()=>{
      try{
        const paths=await call('vault',{id,op:'search',q})
        if(!stop)filter(new Set(paths))
      }catch(e){if(!stop)msg(e.message,'bad')}
    },150)
    return ()=>{stop=true;clearTimeout(timer)}
  },[q,data])
  const index=useMemo(()=>linkIndex(data?.notes||[],data?.images||[]),[data])
  const list=useMemo(()=>{
    const notes=(data?.notes||[]).filter(n=>(!matches||matches.has(n.path))&&(!dir||n.path.startsWith(dir+'/')))
    return notes.sort((a,b)=>(sort==='time'&&(b.mtime||0)-(a.mtime||0))||a.path.localeCompare(b.path,'zh-CN',{numeric:true}))
  },[data,matches,sort,dir])
  const current=list.find(n=>n.path===selected.path)||list[0]
  const path=current?.path
  const content=useLoad(()=>path?call('vault',{id,op:'read',path}):null,[path,id,reload.n,tick])
  const doc=content.data?.path===path?content.data:null
  // Applying a workspace restore updates the Store immediately, without a
  // filesystem focus event. Refresh the open reader when its revision changes.
  const currentRevision=doc?.workspace&&db.rows.find(r=>r.kind==='fileRevision'&&r.path.toLowerCase()===doc.workspace.toLowerCase())
  const previous=useRef(null)
  useEffect(()=>{
    if(currentRevision&&previous.current===doc.workspace&&currentRevision.hash!==doc.hash)refresh(false)
    previous.current=doc?.workspace
  },[doc?.workspace,currentRevision?._heads.join()])
  const parsed=useMemo(()=>splitProperties(doc?.text||''),[doc])
  const alias=current?.aliases||[],tags=current?.tags||[],links=current?.backlinks||[]
  useEffect(()=>{more(120);if(listRef.current)listRef.current.scrollTop=0},[matches,sort,dir])
  useEffect(()=>{
    if(!doc||!reader.current)return
    const anchor=selected.path===doc.path?selected.anchor:''
    const fold=s=>s.toLowerCase().replace(/\s+/g,' ').trim()
    if(!anchor){reader.current.scrollTop=0;return}
    const block=anchor.startsWith('^')
    const selector=block?'p,li,blockquote':'h1,h2,h3,h4,h5,h6'
    const match=Array.from(reader.current.querySelectorAll('.vault-markdown :is('+selector+')'))
      .find(el=>block?el.innerText.trim().endsWith(anchor):fold(el.innerText)===fold(anchor))
    if(match)match.scrollIntoView({block:'start'})
    else{reader.current.scrollTop=0;msg('未找到小节 '+anchor)}
  },[doc?.path,selected])
  function jump(target,anchor='',back=false){
    if(!back&&path&&target!==path)remember(t=>[...t.slice(-49),path])
    query('');filter(null);choose('');select({path:target,anchor})
  }
  function visit(link){
    if(link.options)return show(<LinkChooser options={link.options} onPick={p=>jump(p,link.anchor)}/>)
    if(link.path&&!imageName(link.path))return jump(link.path,link.anchor)
    if(link.missing){query(noteName(link.missing));choose('');msg('未找到目标笔记，已按名称搜索');return}
    if(link.path)msg('图片可使用 ![[文件名]] 嵌入预览')
  }
  function saved(p){jump(p);refresh(false)}
  function editor(existing){
    const initial=existing||{path:dir?dir+'/':'',text:''}
    show(<VaultEditor entry={entry} index={index} initial={initial} onSaved={saved}/>)
  }
  function history(){
    if(doc.workspace)return fileHistory(doc.workspace)
    show(<VaultHistory entry={entry} doc={doc} onSaved={saved}/>)
  }
  const issue=data?.truncated||data?.partial||data?.unreadable
  return <div className="page flex-page vault-page">
    <PageTitle title="知识库" hint="直接读写本机仓库中的 Markdown 文件">{tabs}
      <Btn icon="Settings2" onClick={()=>show(<Settings connection={connection}/>)}>仓库设置</Btn>
      <Btn icon="Plus" kind="primary" onClick={()=>editor()} disabled={!!error}>新建笔记</Btn>
    </PageTitle>
    <div className="notes-layout panel vault-layout">
      <aside className="vault-sidebar">
        <div className="row gap6">
          <Icon name="Gem" color="var(--purple)" size={17}/><b className="grow truncate" title={entry.root}>{entry.name}</b>
          <Btn kind="ghost" small icon={loading?'LoaderCircle':'RefreshCw'} title="刷新仓库" onClick={()=>refresh(true)} disabled={loading}/>
        </div>
        <Search value={q} onChange={query} placeholder="搜索标题、正文或 #标签"/>
        <div className="row gap6">
          <Select value={dir} onChange={choose} options={(data?.dirs||[]).filter(Boolean)} placeholder="全部目录" aria-label="筛选仓库目录"/>
          <Btn small kind="ghost" icon={sort==='time'?'Clock3':'ArrowDownAZ'} title={sort==='time'?'当前按修改时间排序，切换到文件名':'当前按文件名排序，切换到修改时间'} onClick={()=>order(sort==='time'?'name':'time')}/>
        </div>
        <div className="vault-file-list" ref={listRef}>
          {list.slice(0,limit).map(n=><button type="button" key={n.path} className={cx('vault-file',path===n.path&&'active')} title={n.path} onClick={()=>select({path:n.path})}>
            <span className="truncate">{n.name}</span>
            <small className="row gap6"><span className="grow truncate">{dirname(n.path)||'根目录'}</span>{n.partial&&<Icon name="Info" size={13}/>}<span>{time(n.mtime)}</span></small>
          </button>)}
          {list.length>limit&&<Btn small kind="ghost" onClick={()=>more(n=>n+120)}>显示更多笔记</Btn>}
        </div>
        <div className="vault-count row spread"><small>{list.length} / {data?.notes.length||0} 篇笔记</small>
          {loading?<small>读取中…</small>:!!issue&&<button className="text-btn" type="button" onClick={()=>show(<Modal title="部分笔记未建索引" footer={false}>
            <div className="flow"><p>未完整读取 {data.unreadable} 项，另有 {data.partial} 篇超出正文索引范围。可尝试单独打开。</p>
              <small>仅为不超过 1 MB 的笔记建立正文索引，总上限 64 MB。单篇阅读和编辑上限为 8 MB。</small>
              {data.truncated&&<Msg tone="warning">已达到 100000 个目录项或 15000 篇笔记的扫描上限，可切换到更小的子目录。</Msg>}</div></Modal>)}>部分未索引</button>}
        </div>
      </aside>
      <div className="vault-main">
        {error?<Blank title="暂时无法读取仓库" hint={error}><Btn icon="RefreshCw" onClick={()=>refresh(true)}>重新读取</Btn></Blank>:
          !data?<Loader text="正在索引本机笔记…"/>:!current?<Blank icon="BookOpen" title={data.notes.length?'没有匹配的笔记':'仓库内还没有笔记'}>
            {data.notes.length?<Btn onClick={()=>{query('');choose('')}}>清除筛选</Btn>:<Btn onClick={()=>editor()} icon="Plus">创建第一篇笔记</Btn>}
          </Blank>:content.error?<Blank title="暂时无法读取笔记" hint={content.error}><Btn onClick={()=>refresh(true)}>刷新仓库</Btn></Blank>:!doc?<Loader/>:<>
            <div className="vault-bar row gap6">
              {trail.length>0&&<Btn icon="ArrowLeft" small kind="ghost" title="返回上一笔记" onClick={()=>{jump(trail.at(-1),'',true);remember(t=>t.slice(0,-1))}}/>}
              <small className="truncate grow" title={path}>{path}</small>
              <Btn icon="ExternalLink" small kind="ghost" title="用 Obsidian 打开" onClick={()=>call('vault',{id,op:'open',path})}/>
              <Btn icon="Import" small kind="ghost" title="导入为木录知识页" onClick={()=>show(<ImportNote doc={doc} note={current} onImported={onImported}/>)}>导入知识页</Btn>
              <Btn icon="History" small kind="ghost" onClick={history}>版本历史</Btn>
              <Btn icon="Pencil" small onClick={()=>editor(doc)}>编辑</Btn>
            </div>
            <div className="vault-scroll" ref={reader}>
              <article className="vault-paper">
                <small className="vault-date">修改于 {time(doc.mtime,true)}{alias.length?'　别名 '+alias.join('、'):''}</small>
                {parsed.body.trimStart().split(/\r?\n/,1)[0]!=='# '+current.name&&<h1>{current.name}</h1>}
                {tags.length>0&&<div className="row gap6 wrap">{tags.map(tag=><button type="button" className="vault-tag" key={tag} onClick={()=>{query('#'+tag);choose('')}}>#{tag}</button>)}</div>}
                {parsed.properties&&<details className="vault-properties" key={path}><summary>文首属性</summary><pre className="plain">{parsed.properties}</pre></details>}
                <VaultMarkdown body={parsed.body} path={doc.path} id={id} index={index} onLink={visit}/>
                {links.length>0&&<div className="vault-backlinks"><div className="row gap6"><Icon name="Link2" size={16}/><b>反向链接</b><Badge>{links.length}</Badge></div>
                  <div className="row wrap gap6">{links.map(p=><button key={p} type="button" className="vault-link" title={p} onClick={()=>jump(p)}><span className="truncate">{p.replace(/\.md$/i,'')}</span><Icon name="ArrowUpRight" size={13}/></button>)}</div>
                </div>}
              </article>
            </div>
          </>}
      </div>
    </div>
  </div>
}
export function VaultView({connection,...rest}){
  if(connection.entry)return <VaultBrowser key={connection.entry.id} connection={connection} {...rest}/>
  return <div className="page flex-page vault-page">
    <PageTitle title="知识库" hint="在木录中使用本机 Obsidian 仓库">{rest.tabs}</PageTitle>
    <div className="panel vault-start">
      <span><Icon name="Gem" size={27}/></span>
      <h2>连接 Obsidian 仓库</h2>
      <p>选择包含 .obsidian 的仓库根目录，也可以选择普通 Markdown 文件夹。笔记保留在原处，支持双链跳转、反向链接、标签搜索和本地图片预览。</p>
      <Btn icon="FolderOpen" kind="primary" disabled={connection.pending} onClick={connection.connect}>选择仓库文件夹</Btn>
      {connection.error&&<Msg tone="warning">{connection.error}</Msg>}
    </div>
  </div>
}
