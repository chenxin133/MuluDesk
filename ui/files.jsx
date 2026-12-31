import React,{useState,useEffect,useMemo,useRef} from 'react'
import {Btn,Badge,PageTitle,Blank,Icon,Search,Tabs,Field,Select,Check,Modal,Msg,Loader,PathPicker,FileIcon,Actions,uid,cx,basename,dirname,ext,join,size,time,match,useFields,useLoad,useApp,templates,libraryGuess,inFolder} from './kit'
import {DeliveryEditor,GroupEditor} from './versions'
import {NodeEditor} from './board'
export function Thumbnail({path,dir}){
  const {call}=useApp()
  const ref=useRef(null)
  const [src,set]=useState(null)
  useEffect(()=>{
    if(dir)return
    let cancelled=false
    const observer=new IntersectionObserver(entries=>{if(entries[0].isIntersecting){
      observer.disconnect();call('thumb',{path}).then(s=>{if(!cancelled)set(s)}).catch(()=>{})
    }},{rootMargin:'80px'})
    observer.observe(ref.current)
    return ()=>{observer.disconnect();cancelled=true}
  },[path])
  return <span ref={ref} className="thumbnail">{src?<img src={src} alt=""/>:<FileIcon path={path} dir={dir} size={44}/>}</span>
}
function FileOperations({files,action,after}){
  const {call,close,apply,busy,ask}=useApp()
  const ren=action==='rename',single=files.length===1
  const [prefix,pre]=useState(''),[find,findSet]=useState(''),[to,toSet]=useState(''),[seq,number]=useState(false)
  const [name,setName]=useState(single?files[0].name:''),[dir,setDir]=useState(null)
  const title=ren?'重命名':action==='copy'?'复制到其他文件夹':'移动文件'
  const moves=files.map((f,i)=>{
    const next=single?name:prefix+(seq?String(i+1).padStart(2,'0')+'_':'')+(find?f.name.replaceAll(find,to):f.name)
    return {from:f.path,to:ren?join(dirname(f.path),next):join(dir,f.name),expected:{size:f.size,mtime:f.mtime}}
  }).filter(v=>v.from!==v.to)
  async function submit(){
    if(ren&&single&&(!name.trim()||/[\\/]/.test(name)))throw Error('请输入新文件名，不要包含路径')
    if(!ren&&dir==null)throw Error('请选择目标目录')
    if(!moves.length)throw Error('没有可执行的变动')
    if(action==='copy')await call('copy',{directory:dir,paths:files.map(f=>f.path)})
    else apply(await call('move',{moves,label:title+' · '+moves.length+' 项'}))
    after();close()
  }
  return <Modal title={title} width={720} onSubmit={submit} footer={<><Btn onClick={close}>取消</Btn><Btn type="submit" disabled={busy} kind="primary">确认{title}</Btn></>}>
    <div className="flow">
      {ren?single?<Field label="新名称（含扩展名）" value={name} onChange={e=>setName(e.target.value)} required/>:
        <><div className="form-grid"><Field label="查找" value={find} onChange={e=>findSet(e.target.value)}/><Field label="替换为" value={to} onChange={e=>toSet(e.target.value)}/><Field label="添加前缀" value={prefix} onChange={e=>pre(e.target.value)}/><Check value={seq} onChange={number}>添加两位序号</Check></div></>:
        <Field label="目标文件夹"><PathPicker dir value={dir} onChange={setDir} allowEmpty={false} placeholder="选择目录"/></Field>}
      <Msg tone={action==='copy'?'':'warning'}>{action==='copy'?'创建独立副本，文件关系仍指向原件。':'这会改变磁盘上的真实路径，网盘可能同步更改。请确保其他电脑已停止编辑。可在同步中心撤销。'}同名不覆盖。</Msg>
      <b>变更预览 · {moves.length}</b>
      {moves.slice(0,60).map(m=><div className="path-diff" key={m.from}><span>{m.from}</span><Icon name="ArrowRight"/><span>{m.to}</span></div>)}
      {moves.length>60&&<small>仅预览前 60 项。</small>}
    </div>
  </Modal>
}
function CreateDirs({dir,p,after}){
  const {get,save,call,close,busy}=useApp()
  const types=[...get('template'),...templates]
  const [text,set]=useState(''),[name,setName]=useState(''),[type,choose]=useState('')
  const list=text.split('\n').map(s=>s.trim().replaceAll('\\','/')).filter(Boolean)
  async function submit(){
    if(!list.length)throw Error('请填写目录名称')
    if(name.trim()&&types.some(t=>t.name===name.trim()))throw Error('模板名称已存在')
    await call('mkdir',{paths:list.map(p=>join(dir,p))})
    if(name.trim())await save({kind:'template',id:uid(),name:name.trim(),folders:list,stages:p.stages},'保存目录模板')
    after();close()
  }
  return <Modal title="新建目录" subtitle={dir||'工作区根目录'} onSubmit={submit}><div className="flow">
    <Field label="选择模板"><Select options={types.map(t=>t.name)} placeholder="手动填写" value={type} onChange={v=>{choose(v);set(types.find(t=>t.name===v)?.folders.join('\n')||'')}}/></Field>
    <Field label="每行一个文件夹，可使用 / 分层"><textarea rows={7} value={text} onChange={e=>set(e.target.value)} required/></Field>
    <Field label="另存为目录模板（可选）" value={name} onChange={e=>setName(e.target.value)}/>
  </div></Modal>
}
function FileNote({f,p,after}){
  const {get}=useApp()
  const memo=get('memo',p.id).find(r=>r.path===f.path)
  return <NodeEditor type="memo" path={f.path} p={p} row={memo}/>
}
function ExternalRefs({p,files}){
  const {get,save,call,edit,close,show,busy}=useApp()
  const nodes=get('node',p.id).filter(n=>n.type==='topic')
  const [anchor,choose]=useState(nodes[0]?.id||'root')
  const [name,set]=useState('')
  async function submit(){
    const topic=name.trim()?{name:name.trim(),id:uid(),kind:'node',type:'topic',color:'#2b5b84',project:p.id}:null
    const entries=files.map(f=>({id:uid(),kind:'node',project:p.id,name:f.name,path:f.path,type:'file',anchor:topic?.id||anchor}))
    await save(topic?[topic,...entries]:entries,'文件引用到画布')
    close()
  }
  return <Modal title="引用到画布" onSubmit={submit}><div className="flow">
    <Msg>将引用 {files.length} 份文件，原文件留在原来的位置。</Msg>
    <Field label="已有主题"><Select options={[['root','项目根节点'],...nodes.map(n=>[n.id,n.name])]} value={anchor} onChange={choose}/></Field>
    <Field label="或新建主题" value={name} onChange={e=>set(e.target.value)} placeholder="留空时使用上方选择"/>
  </div></Modal>
}
import {Backlinks} from './knowledge-body'
export function Files({p}){
  const {view,call,apply,drop,save,edit,go,preview,get,show,prompt,ask,refresh,tick,msg,db,fileHistory}=useApp()
  const [dir,enter]=useState(view.path!=null?dirname(view.path):p.roots[0])
  const [q,search]=useState(''),[mode,setMode]=useState('list'),[sort,order]=useState('name')
  const [picked,pick]=useState(view.path?[view.path]:[]),[limit,more]=useState(220),[stamp,set]=useState(0),[drag,dragging]=useState(false)
  const [scope,scopeSet]=useState('folder'),[format,filter]=useState('')
  const [menu,menuSet]=useState(false)
  const group=get('group',p.id),notes=get('memo',p.id),tasks=get('task',p.id)
  const versionMap=new Map(group.flatMap(g=>g.versions.map((v,i)=>[v.path,{g,v,i}])))
  const root=p.roots.find(r=>inFolder(dir,r))??p.roots[0]
  const recursive=q.trim()!==''||scope==='project'
  const {data,error,loading}=useLoad(()=>call('scan',{folders:recursive?p.roots:[dir],recursive}),[recursive,dir,p.id,p.roots.join('|'),stamp,tick])
  const files=useMemo(()=>{const list=(data?.files||[]).filter(f=>(!q||f.path.toLowerCase().includes(q.toLowerCase())||notes.find(n=>n.path===f.path&&match(n,q)))&&(!format||ext(f.path)===format))
    return list.sort((a,b)=>sort==='name'?Number(b.dir)-Number(a.dir)||a.name.localeCompare(b.name,'zh-CN',{numeric:true}):sort==='date'?b.mtime-a.mtime:b.size-a.size)
  },[data,q,format,sort,notes])
  const chosen=files.filter(f=>picked.includes(f.path)),only=chosen[0],docs=chosen.filter(f=>!f.dir)
  function open(f){if(f.dir){enter(f.path);scopeSet('folder');search('');filter('');pick([]);more(220)}else preview(f.path)}
  function toggle(f){pick(picked.includes(f.path)?picked.filter(p=>p!==f.path):[...picked,f.path])}
  function after(){pick([]);set(n=>n+1)}
  function selectFile(f,e){menuSet(false);if(e.ctrlKey||e.metaKey)toggle(f)
    else if(e.shiftKey&&picked.length){const a=files.findIndex(x=>x.path===picked[0]),b=files.indexOf(f);pick(files.slice(Math.min(a,b),Math.max(a,b)+1).map(x=>x.path))}
    else pick([f.path])
  }
  async function importPath(list){
    const result=list?await drop(list,dir,'copy'):await call('choose',{mode:'copy',directory:dir})
    if(result.length){after();msg('已复制 '+result.length+' 份文件')}
  }
  useEffect(()=>{
    function key(e){
      if(document.querySelector('.shade')||e.target.matches('input,textarea,select'))return
      if(e.key===' '&&only){e.preventDefault();open(only)}
      if(e.key==='Enter'&&only)call('open',{path:only.path})
      if(e.key==='F2'&&only)show(<FileOperations files={chosen} action="rename" after={after}/>)
      if(e.ctrlKey&&e.key==='a'){e.preventDefault();pick(files.map(f=>f.path))}
    }
    document.addEventListener('keydown',key)
    return ()=>document.removeEventListener('keydown',key)
  })
  function toolbar(f){
    return <Actions>
      <Btn kind="ghost" small icon={f.dir?'FolderOpen':'Eye'} title={f.dir?'进入目录':'预览'} onClick={()=>open(f)}/>
      {!f.dir&&<Btn kind="ghost" small icon="History" title="文件历史" onClick={()=>fileHistory(f.path)}/>}
      <Btn kind="ghost" small icon="MessageSquareText" title="文件备注" onClick={()=>show(<FileNote f={f} p={p}/>)}/>
      <Btn kind="ghost" small icon="ListPlus" title="创建文件待办" onClick={()=>edit('task',{project:p.id,path:f.path})}/>
      <Btn kind="ghost" small icon="ExternalLink" title="系统打开" onClick={()=>call('open',{path:f.path})}/>
    </Actions>
  }
  const crumb=dir?dir.split('/'):[]
  async function archiveChosen(){
    prompt({title:'归档到新文件夹',text:'新文件夹名称',initial:'归档_'+new Date().toLocaleDateString('sv-SE'),hint:'将在当前目录下建立子文件夹并移入所选条目，可在同步中心撤销。',onDone:async name=>{
      const target=join(dir,name.replaceAll('\\','/').replace(/^\/+|\/+$/g,''))
      await call('mkdir',{paths:[target]})
      const moves=chosen.map(f=>({from:f.path,to:join(target,f.name),expected:{size:f.size,mtime:f.mtime}}))
      apply(await call('move',{moves,label:'归档到 '+name+' · '+moves.length+' 项'}))
      after();msg('已归档 '+moves.length+' 项')
    }})
  }
  function recordSelected(){
    const paths=docs.map(f=>f.path)
    ask({title:'保存所选文件的版本？',body:<div className="flow"><b>共 {paths.length} 份 · {size(docs.reduce((n,f)=>n+f.size,0))}</b>
      <p>将原件快照存入「_木录数据/文件版本」，可从项目的「版本与交付」中恢复。相同内容只存一份，网盘可能同步或下载这些文件。</p>
      <p>{db.settings.autoHistory?'之后会记录检测到的修改，已暂停的文件保持暂停。单个文件超过 128 MB 需手动记录。':'本机已关闭自动记录，本次仅保存所选版本。'}</p>
    </div>,action:'保存所选版本',onConfirm:async()=>{
      const r=await call('recordMany',{paths})
      apply(r.snapshot);after()
      msg('已记录 '+r.recorded+' 份，未变化 '+r.skipped+' 份'+(r.errors.length?'，失败 '+r.errors.length+' 份。'+r.errors[0].path+' · '+r.errors[0].error:''),r.errors.length?'bad':'good')
    }})
  }
  async function saveNewVersion(file){
    const r=await call('saveVersion',{project:p.id,path:file.path})
    apply(r.snapshot);after();msg('已存为新版本 · '+basename(r.path))
  }
  return <div className={cx('inner flow',drag&&'dropzone')} onDragOver={e=>{e.preventDefault();dragging(true)}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget))dragging(false)}} onDrop={e=>{e.preventDefault();dragging(false);importPath(e.dataTransfer.files)}}>
    <div className="row spread wrap"><div className="row wrap gap5">
      {p.roots.length>1&&<Select options={p.roots.map(r=>[r,r||'根目录'])} value={root} onChange={r=>open({dir:true,path:r})}/>}
      <Btn kind="ghost" icon="ArrowUp" small disabled={dir===root} title="上一级" onClick={()=>open({dir:true,path:dirname(dir)})}/>
      <Btn small kind="ghost" icon="Folder" onClick={()=>open({dir:true,path:root})}>{basename(root)||'根目录'}</Btn>
      {crumb.slice(root?root.split('/').length:0).map((s,i,list)=><React.Fragment key={i}><Icon name="ChevronRight" size={13}/><button className="text-btn" onClick={()=>open({dir:true,path:join(root,...list.slice(0,i+1))})}>{s}</button></React.Fragment>)}
      <Btn small kind="ghost" icon="RefreshCw" title="刷新" onClick={after}/>
    </div><div className="row gap6">
      <Btn small icon="FilePlus2" onClick={()=>prompt({title:'新建文本文件',initial:'新建笔记.md',hint:'支持 .md、.txt、.csv',onDone:async name=>{await call('newFile',{path:join(dir,name)});after()}})}>新建文件</Btn>
      <Btn small icon="FolderPlus" onClick={()=>show(<CreateDirs dir={dir} p={p} after={after}/>)}>新建目录</Btn>
      <Btn small kind="primary" icon="Import" onClick={()=>importPath()}>导入文件</Btn>
    </div></div>
    <div className="row wrap gap8"><Search value={q} onChange={v=>{search(v);pick([])}} placeholder="搜索项目文件、路径或备注…"/>
      <Select options={[['folder','当前目录'],['project','整个项目']]} value={recursive?'project':scope} disabled={!!q} onChange={v=>{scopeSet(v);pick([])}}/>
      <Select value={format} onChange={filter} options={[...new Set((data?.files||[]).filter(f=>!f.dir).map(f=>ext(f.path)).filter(Boolean))].sort()} placeholder="全部格式"/>
      <span className="grow"/><Select value={sort} onChange={order} options={[['name','按名称'],['date','最近修改'],['size','文件大小']]}/>
      <Tabs value={mode} onChange={setMode} items={[['list','列表','List'],['grid','缩略图','LayoutGrid']]}/>
    </div>
    {chosen.length>0?<div className="select-bar row wrap gap6">
      <b>已选 {chosen.length}</b>
      {chosen.length===1&&<Backlinks compact target={{kind:chosen[0].dir?'folder':'file',id:chosen[0].path}}/>}
      {docs.length===chosen.length&&<>
        {docs.length>1&&<Btn small icon="FileClock" onClick={recordSelected}>批量保存版本</Btn>}
        {docs.length===1&&<Btn small icon="CopyPlus" onClick={()=>saveNewVersion(only)}>存新版本</Btn>}
        <Btn small icon="Layers3" onClick={()=>show(<GroupEditor p={p} paths={docs.map(f=>f.path)} row={docs.length===1?versionMap.get(only.path)?.g:null}/>)}>版本组</Btn>
        <Btn small icon="Workflow" onClick={()=>show(<ExternalRefs files={docs} p={p}/>)}>引用</Btn>
        <Btn small icon="Package" onClick={()=>show(<DeliveryEditor p={p} paths={docs.map(f=>f.path)}/>)}>打包</Btn>
        <Btn small icon="BookPlus" onClick={()=>docs.length===1?edit('item',{...libraryGuess(only.path),projects:[p.id]}):save(docs.filter(f=>!get('item').some(r=>r.path===f.path)).map(f=>({id:uid(),kind:'item',...libraryGuess(f.path),projects:[p.id]})),'批量登记资料')}>入库</Btn>
      </>}
      <Btn small icon="FolderArchive" onClick={archiveChosen}>归档</Btn>
      {['rename','move',...(docs.length===chosen.length?['copy']:[])].map(op=><Btn key={op} small onClick={()=>show(<FileOperations files={chosen} action={op} after={after}/>)}>{({rename:'改名',move:'移动',copy:'复制'})[op]}</Btn>)}
      <span className="grow"/><Btn small icon="X" kind="ghost" title="清空选择" onClick={()=>pick([])}/>
    </div>:<div className="row muted"><Check value={false} onChange={()=>pick(files.map(f=>f.path))}>全选 {files.length} 项</Check><span className="grow"/><small>双击进入或预览 · 空格预览 · Enter 系统打开 · Ctrl / Shift 多选</small></div>}
    {error&&<Msg tone="warning">{error}</Msg>}{data?.issues.length>0&&<Msg tone="warning">{data.issues[0].path}　{data.issues[0].message}</Msg>}{data?.truncated&&<Msg tone="warning">当前仅列出前 30000 项，请按目录浏览。</Msg>}
    {loading&&!data?<Loader/>:!files.length?<Blank title="没有找到文件" hint="可拖入文件，复制到当前目录。"/>:mode==='grid'?
      <div className="file-grid">{files.slice(0,limit).map(f=><div className={cx('file-tile',picked.includes(f.path)&&'selected')} key={f.path} onDoubleClick={()=>open(f)} onClick={e=>selectFile(f,e)}>
        <Thumbnail path={f.path} dir={f.dir}/><b title={f.path} className="truncate">{f.name}</b><small>{time(f.mtime)}</small>{toolbar(f)}</div>)}</div>:
      <div className="panel table-wrap"><table className="file-table"><thead><tr><th><Check value={chosen.length===files.length} onChange={v=>pick(v?files.map(f=>f.path):[])}/></th><th>名称</th><th>修改时间</th><th>大小</th><th>操作</th></tr></thead><tbody>{files.slice(0,limit).map(f=>{
        const version=versionMap.get(f.path),memo=notes.find(n=>n.path===f.path),count=tasks.filter(t=>t.path===f.path&&!t.done).length
        return <tr key={f.path} className={picked.includes(f.path)?'selected':''} onClick={e=>selectFile(f,e)} onDoubleClick={()=>open(f)}>
          <td onClick={e=>e.stopPropagation()}><Check value={picked.includes(f.path)} onChange={()=>toggle(f)}/></td>
          <td><div className="row" title={f.path}><FileIcon path={f.path} dir={f.dir} size={21}/><div className="grow"><b className="truncate">{f.name}</b>
            {(recursive||memo)&&<small className="truncate" title={memo?.body}>{memo?.body||dirname(f.path)}</small>}</div>
            {version&&<button className="text-btn" onClick={e=>{e.stopPropagation();show(<GroupEditor p={p} row={version.g}/>)}}><Badge tone={version.g.final===f.path?'green':''}>{version.g.final===f.path?'定稿':'V'+(version.i+1)}</Badge></button>}
            {!!count&&<Badge tone="amber" icon="ListChecks">{count}</Badge>}
          </div></td><td>{time(f.mtime,true)}</td><td>{f.dir?'—':size(f.size)}</td><td>{toolbar(f)}</td>
        </tr>})}</tbody></table></div>}
    {files.length>limit&&<Btn onClick={()=>more(limit+300)}>继续显示（剩余 {files.length-limit} 项）</Btn>}
  </div>
}
