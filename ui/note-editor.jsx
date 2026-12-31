import React,{useState,useRef,useEffect,useLayoutEffect,useMemo} from 'react'
import {marked} from 'marked'
import {useApp,uid,cx,basename,matchText,Btn,Icon,Modal,Field,Check,Select,ProjectSelect,Tabs,Msg,PathLink,Search,themeColors} from './kit'
import model from '../core/knowledge.cjs'
import {NoteBody,NoteIcon,attachments} from './knowledge-body'
import parser from '../core/obsidian-markdown.cjs'
const {kinds,family,link}=model
const noteTemplates={
  '开始使用':'# 记录项目经验\n\n输入 / 试着插入一张表格，或者输入 @ 搜索参与项目的联系人。\n\n> [!TIP]\n> 用左侧手柄拖动段落，点击手柄可把段落转换成标题或列表。\n\n## 练习清单\n\n- [ ] 插入一条资料库引用\n- [ ] 在页面设置中开启标题编号\n- [ ] 在历史中给重要版本起名',
  '会议纪要':'## 时间与参会人员\n\n## 议题\n\n## 决议\n\n## 后续安排\n\n| 待办 | 负责人 | 截止日期 |\n| --- | --- | --- |\n| | | |',
  '规范摘录':'## 资料与适用范围\n\n## 原文及位置\n\n> \n\n## 项目中的应用\n',
  '工作流程':'## 输入\n\n## 处理步骤\n\n1. \n\n## 质量检查\n\n## 成果\n',
  '现场记录':'## 时间地点\n\n## 现场情况\n\n## 资料清单\n\n## 待核实事项\n',
  '项目复盘':'## 目标与实际结果\n\n## 关键决策\n\n## 遇到的问题\n\n## 下次怎么做\n'
}

const commands=[
 ['一级标题','# '],['二级标题','## '],['三级标题','### '],['无序列表','- '],['有序列表','1. '],['待办清单','- [ ] '],
 ['表格','| 项目 | 内容 |\n| --- | --- |\n|  |  |'],['图片'],['附件'],['引用资料'],['提及'],['提示框','> [!TIP]\n> '],['警告','> [!WARNING]\n> '],
 ['重要','> [!IMPORTANT]\n> '],['引用','> '],['代码块','```\n\n```'],['分割线','---'],['链接','[链接文字](https://)']
]
const icons='FileText BookOpen Notebook Bookmark BookMarked FolderOpen Map Building2 Scale ChartColumn Lightbulb CircleCheck Pin Compass Tag Archive Clipboard Paperclip Pencil Library Receipt Files StickyNote Package ListChecks Users Calculator House Landmark Factory TrainFront Route Trees Mountain Waves Droplet Sprout MapPin Construction Globe Star Flame Zap TriangleAlert CircleHelp Info Bell Target Flag Lock Key Puzzle Wrench Hammer Settings FlaskConical Calendar Image Layers'.split(' ')
function toParts(text){
  if(!text)return ['']
  const parts=[]
  let offset=0
  for(const t of marked.lexer(text)){
    if(t.type==='space')continue
    const pos=text.indexOf(t.raw,offset)
    if(pos<0)return [text]
    if(pos>0&&parts.length)parts[parts.length-1]+=text.slice(offset,pos)
    parts.push((!parts.length?text.slice(0,pos):'')+t.raw)
    offset=pos+t.raw.length
  }
  if(!parts.length)return [text]
  parts[parts.length-1]+=text.slice(offset)
  return parts
}
const glue=parts=>parts.map((v,i)=>i===parts.length-1?v:v.replace(/\n*$/,'\n\n')).join('')
function TemplateManager(){
  const {db,save,remove,close}=useApp()
  const list=db.rows.filter(t=>t.kind==='template'&&t.usage==='note')
  const options=Object.entries(noteTemplates).map(([name,body])=>list.find(t=>t.original===name)||{name,body,original:name}).concat(list.filter(t=>!t.original))
  const [d,set]=useState({name:'',body:''})
  return <Modal title="管理知识页模板" onSubmit={async()=>{
    if(!d.body.trim())throw Error('请填写模板内容')
    await save({kind:'template',usage:'note',...d,id:d.id||uid()},'保存知识页模板');close()
  }} footer={<>{d.id&&<Btn kind="ghost red" onClick={()=>remove(d,close)}>{d.original?'还原默认模板':'删除模板'}</Btn>}<span className="grow"/><Btn onClick={close}>取消</Btn><Btn type="submit" kind="primary">保存模板</Btn></>}>
    <div className="flow">
      <Select aria-label="编辑模板" placeholder="新建模板" value={d.original||d.id||''} options={options.map(t=>[t.original||t.id,t.name])} onChange={v=>set(options.find(t=>(t.original||t.id)===v)||{name:'',body:''})}/>
      <Field label="模板名称" required value={d.name} onChange={e=>set({...d,name:e.target.value})}/>
      <textarea rows={12} placeholder="模板内容" required value={d.body} onChange={e=>set({...d,body:e.target.value})}/>
    </div>
  </Modal>
}
export function trashNote(app,n,after){
  const ids=family(app.get('note'),n.id)
  const rows=app.get('note').filter(v=>ids.has(v.id))
  app.ask({title:'移到知识库回收站？',body:'「'+n.name+'」'+(rows.length>1?'和 '+(rows.length-1)+' 个子页面':'')+'将在回收站保留 30 天，可整组恢复。附件原件不删除。',danger:true,action:'移入回收站',onConfirm:async()=>{
    await app.commit(rows.map(r=>({id:r.id,heads:r._heads,data:null})),'移除知识页 · '+n.name)
    after?.()
  }})
}
function TableGrid({token,change}){
  const cells=[token.header,...token.rows].map(row=>row.map(c=>c.text))
  const update=rows=>change(rows.map((r,i)=>'| '+r.map(c=>c.replace(/\\?\|/g,'\\|')).join(' | ')+' |'+(i?'':'\n| '+r.map((_,j)=>({left:':---',center:':---:',right:'---:'})[token.align[j]]||'---').join(' | ')+' |')).join('\n'))
  return <div className="kn-grid">
    <table><tbody>{cells.map((r,i)=><tr key={i}>{r.map((c,j)=><td key={j}><input aria-label={'第 '+(i+1)+' 行第 '+(j+1)+' 列'} value={c} onChange={e=>{cells[i][j]=e.target.value;update(cells)}}/></td>)}</tr>)}</tbody></table>
    <div className="row gap6"><Btn small onClick={()=>update([...cells,cells[0].map(()=> '')])}>加行</Btn><Btn small onClick={()=>update(cells.map(r=>[...r,'']))}>加列</Btn>
      <Btn small disabled={cells.length<3} onClick={()=>update(cells.slice(0,-1))}>删末行</Btn><Btn small disabled={cells[0].length<2} onClick={()=>update(cells.map(r=>r.slice(0,-1)))}>删末列</Btn></div>
  </div>
}
export function NoteEditor({row={},onSaved}){
  const app=useApp()
  const {db,one,get,call,save,close,show,msg,ask,busy,prompt}=app
  const [d,set]=useState(()=>({id:uid(),kind:'note',name:'',body:'',...row}))
  const [mode,switchMode]=useState('blocks'),[parts,split]=useState(()=>toParts(d.body)),[active,activate]=useState(0)
  const [focus,immerse]=useState(false),[details,expand]=useState(false),[style,custom]=useState(false)
  const [search,toggleSearch]=useState(false),[find,seek]=useState(''),[replacement,to]=useState('')
  const [status,report]=useState(''),[error,fail]=useState(''),[menu,pop]=useState(null),[files,scan]=useState([])
  const [convert,selectType]=useState(null),[rawTable,raw]=useState(false),[pending,wait]=useState(false)
  const editor=useRef(),body=useRef(),finder=useRef(),drag=useRef(),caret=useRef(),popup=useRef()
  const latest=useRef(d),saved=useRef(d),op=useRef(null),leaving=useRef(false),card=useRef(row._card)
  const dirty=d!==saved.current
  const block=mode==='blocks'
  const index=block?active:0
  const text=block?parts[active]||'':d.body
  const activeTitle=block&&text.match(/^(#{1,6}) /)?.[1]?.length
  const tree=useMemo(()=>family(get('note'),d.id),[db.rows,d.id])
  const templates=db.rows.filter(t=>t.kind==='template'&&t.usage==='note')
  const options=Object.entries(noteTemplates).map(([name,body])=>templates.find(t=>t.original===name)||{name,body}).concat(templates.filter(t=>!t.original))
  function update(fields){
    const next={...latest.current,...fields}
    latest.current=next;set(next);fail('');report('有修改')
  }
  function changeParts(list,at,offset){
    split(list);activate(at);update({body:glue(list)})
    if(offset!=null)caret.current=[offset,offset]
  }
  function change(value,start,end=start){
    if(block){const next=parts.slice();next[active]=value;changeParts(next,active)}
    else update({body:value})
    if(start!=null)caret.current=[start,end]
  }
  function changeMode(next){
    pop(null);selectType(null);raw(false)
    if(next==='blocks'){split(toParts(latest.current.body));activate(0)}
    switchMode(next)
  }
  async function persist(label,exit=false){
    if(leaving.current)return
    if(exit)leaving.current=true
    try{
      if(op.current)await op.current
      const value=latest.current
      if(!value.name.trim())throw Error('请填写知识页标题')
      if(value!==saved.current||!saved.current._heads||label){
        report('正在保存…')
        const data={...value,name:value.name.trim(),_heads:saved.current._heads}
        const list=[data]
        if(label)data.checkpoint=uid()
        if(card.current)list.push({...card.current,type:'doc',doc:data.id,body:'',name:data.name})
        op.current=save(list,label?'知识页 · '+label:!saved.current._heads?'新建知识页':exit?'更新知识页':'知识页自动保存',{silent:true})
        const result=await op.current
        op.current=null;card.current=null
        const fresh=result.rows.find(r=>r.id===data.id)
        saved.current=fresh
        if(latest.current===value){latest.current=fresh;set(fresh);report('已保存')}
        fail('')
      }
      if(exit){
        if(latest.current!==saved.current){leaving.current=false;return persist('',true)}
        close();onSaved?.(value.id)
      }
    }catch(e){op.current=null;leaving.current=false;report('');fail(e.message)}
  }
  useEffect(()=>{
    if(!dirty||!d.name.trim()||error||pending)return
    const timer=setTimeout(()=>persist(''),1700)
    return ()=>clearTimeout(timer)
  },[d,error,pending])
  useEffect(()=>{
    const warn=e=>{if(latest.current!==saved.current||op.current){e.preventDefault();e.returnValue=false}}
    window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[])
  function leave(){
    if(pending)return
    if(!dirty&&!op.current){close();if(saved.current._heads)onSaved?.(d.id);return}
    if(op.current)return persist('',true)
    ask({title:'还有未保存的编辑',body:'返回编辑可继续保存。放弃只会丢弃上次自动保存之后的输入。',action:'放弃未保存的修改',danger:true,onConfirm:()=>{close();if(saved.current._heads)onSaved?.(d.id)}})
  }
  useEffect(()=>{
    const key=e=>{
      if(!body.current||body.current.closest('[inert]'))return
      if(e.key==='Escape'){e.stopImmediatePropagation();e.preventDefault();if(menu)pop(null);else if(search)toggleSearch(false);else if(focus)immerse(false);else leave()}
      if(e.ctrlKey&&['f','h','s'].includes(e.key.toLowerCase())){
        e.stopImmediatePropagation();e.preventDefault()
        if(e.key.toLowerCase()==='s'){if(!pending)persist('');return}
        toggleSearch(true);requestAnimationFrame(()=>finder.current?.focus())
      }
    }
    window.addEventListener('keydown',key,true)
    return ()=>window.removeEventListener('keydown',key,true)
  })
  useLayoutEffect(()=>{
    const el=editor.current
    if(!el)return
    if(block){el.style.height='auto';el.style.height=Math.max(48,el.scrollHeight+6)+'px'}
    if(caret.current){el.focus();el.setSelectionRange(...caret.current);caret.current=null}
  })
  useEffect(()=>{
    if(menu?.kind!=='@'||files.length)return
    const folders=[...new Set(get('project').flatMap(p=>p.roots))]
    if(folders.length)call('scan',{folders,recursive:true,limit:30000}).then(v=>scan(v.files),e=>msg(e.message,'bad'))
  },[menu?.kind])
  useEffect(()=>{popup.current?.querySelector('.current')?.scrollIntoView({block:'nearest'})},[menu])
  function showMenu(kind,start=editor.current?.selectionStart??text.length,end=editor.current?.selectionEnd??text.length,q='',typed=false){
    pop({kind,start,end,q,typed,pos:0})
  }
  function input(e){
    const el=e.target,v=el.value,pos=el.selectionStart
    change(v)
    const m=v.slice(0,pos).match(/([@/])([^@\s/]{0,36})$/)
    if(m&&(m[1]==='@'||!/[a-zA-Z0-9:#/_]/.test(v[pos-m[0].length-1]||'')))showMenu(m[1],pos-m[0].length,pos,m[2],true)
    else pop(null)
  }
  function insert(str,range=menu,asBlock=false,select=0){
    const start=range?.start??editor.current?.selectionStart??text.length
    const end=range?.end??editor.current?.selectionEnd??text.length
    const before=text.slice(0,start),after=text.slice(end)
    pop(null)
    if(block&&asBlock){
      const left=before.trim()?[before.trimEnd()]:[],right=after.trim()?[after.trimStart()]:[]
      const next=parts.slice();next.splice(active,1,...left,str,...right)
      raw(false);changeParts(next,active+left.length,str.length)
    }else{
      const lead=asBlock&&before.trim()?'\n\n':'',tail=asBlock&&after.trim()?'\n\n':''
      const pos=before.length+lead.length+str.length
      change(before+lead+str+tail+after,pos-select,pos)
    }
  }
  async function attach(type,range=menu,dropFiles){
    pop(null);wait(true)
    try{
      const paths=type==='paste'?[await call('paste',{note:true})]:dropFiles?await app.drop(dropFiles,'','attachment'):await call('choose',{mode:'attachment'})
      if(!paths.length)return
      const snippets=paths.map(p=>link('file',p,basename(p),parser.imageName(p)))
      if(block){
        const start=range?.start??editor.current?.selectionStart??text.length
        const end=range?.end??editor.current?.selectionEnd??text.length
        const before=text.slice(0,start).trimEnd(),after=text.slice(end).trimStart()
        const list=parts.slice(),inserted=[...(before?[before]:[]),...snippets,after]
        list.splice(active,1,...inserted);changeParts(list,active+inserted.length-1,0);raw(false)
      }else insert(snippets.join('\n\n'),range,true)
      update({paths:[...new Set([...attachments(d),...paths])]})
    }finally{wait(false)}
  }
  function choose(cmd,value){
    if(value!=null)return insert(value,menu,true)
    if(['图片','附件'].includes(cmd))return attach(cmd)
    if(cmd==='引用资料'||cmd==='提及')showMenu(cmd==='提及'?'@':'item',menu?.start,menu?.end)
  }
  const choices=useMemo(()=>{
    if(!menu)return []
    const q=menu.q
    if(menu.kind==='/')return commands.filter(([name])=>name.includes(q)).map(([name,v])=>({name,cmd:true,value:v}))
    const arr=db.rows.filter(v=>v.id!==d.id&&(menu.kind==='item'?v.kind==='item':['note','project','person','item'].includes(v.kind)||v.kind==='node'&&v.type==='topic'))
    if(menu.kind==='@')for(const f of files)arr.push({kind:f.dir?'folder':'file',name:f.name||basename(f.path),id:f.path,path:f.path})
    return arr.filter(v=>matchText([v.name,v.code,v.path,v.org,kinds[v.kind],one(v.project)?.name].join(' '),q))
      .sort((a,b)=>Number(b.name.startsWith(q))-Number(a.name.startsWith(q))).slice(0,80)
  },[menu,files,db.rows])
  function pick(v){
    if(v.cmd)return choose(v.name,v.value)
    const cite=menu.kind==='item'
    insert(link(v.kind,v.id,(cite?'依据 · ':'@')+v.name),menu,cite)
  }
  function wrap(a,b=a){
    const start=editor.current?.selectionStart||0,end=editor.current?.selectionEnd||start
    const chosen=text.slice(start,end)||'文字'
    change(text.slice(0,start)+a+chosen+b+text.slice(end),start+a.length,start+a.length+chosen.length)
  }
  function keyDown(e){
    if(e.nativeEvent.isComposing)return
    if(menu&&['ArrowDown','ArrowUp','Enter','Tab'].includes(e.key)&&choices.length){
      e.preventDefault();e.stopPropagation()
      if(e.key==='Enter'||e.key==='Tab')pick(choices[menu.pos]||choices[0])
      else pop({...menu,pos:(menu.pos+(e.key==='ArrowUp'?-1:1)+choices.length)%choices.length})
      return
    }
    if(e.ctrlKey&&['b','i'].includes(e.key.toLowerCase())){e.preventDefault();wrap(e.key.toLowerCase()==='b'?'**':'*');return}
    if(!block)return
    const start=e.target.selectionStart,end=e.target.selectionEnd
    if(e.key==='Enter'&&!e.shiftKey&&!e.ctrlKey&&!/^(\s*```|---\n)/.test(text)){
      e.preventDefault();pop(null)
      const left=text.slice(0,start),right=text.slice(end)
      const marker=left.split('\n').at(-1).match(/^(\s*)(- \[.\] |[-*] |> |\d+\. )/)
      if(marker){
        const next=marker[0].replace(/\[x\]/i,'[ ]').replace(/\d+/,v=>String(Number(v)+1))
        if(left.endsWith(marker[0]))change(left.slice(0,-marker[0].length)+right,start-marker[0].length)
        else change(left+'\n'+next+right,start+next.length+1)
        return
      }
      const list=parts.slice();list.splice(active,1,left,right);changeParts(list,active+1,0)
    }
    if(e.key==='Backspace'&&active>0&&start===0&&end===0){
      e.preventDefault()
      const list=parts.slice(),prev=list[active-1].trimEnd()
      list.splice(active-1,2,prev+text);changeParts(list,active-1,prev.length)
    }
  }
  function lookup(replace=false){
    if(!find)return
    const source=d.body,from=block?0:editor.current?.selectionEnd||0
    let start=source.indexOf(find,from)
    if(start<0)start=source.indexOf(find)
    if(start<0)return msg('未找到匹配文字')
    if(replace&&editor.current?.value.slice(editor.current.selectionStart,editor.current.selectionEnd)===find)start=editor.current.selectionStart
    changeMode('source')
    if(replace)update({body:source.slice(0,start)+replacement+source.slice(start+find.length)})
    caret.current=[start,start+(replace?replacement.length:find.length)]
    requestAnimationFrame(()=>{if(editor.current)editor.current.scrollTop=Math.max(0,editor.current.scrollHeight*start/source.length-editor.current.clientHeight/3)})
  }
  function transform(i,value){
    const list=parts.slice(),str=list[i].trimEnd().replace(/^(?:#{1,6} |> |- \[.\] |[-*] |\d+\. )/,'')
    if(value==='delete')list.splice(i,1)
    else if(value==='copy')list.splice(i+1,0,list[i])
    else list[i]=value+str
    selectType(null);raw(false);changeParts(list.length?list:[''],Math.min(i,Math.max(0,list.length-1)))
  }
  function move(from,to){
    if(!Number.isInteger(from)||from===to)return
    const list=parts.slice();list.splice(to,0,list.splice(from,1)[0]);changeParts(list,to);pop(null)
  }

  const token=block&&text.startsWith('|')&&!rawTable?marked.lexer(text)[0]:null
  const prefixes=useMemo(()=>{
    if(!d.numbered||!block)return []
    const step=model.headings()
    return parts.map(p=>{const hit=p.match(/^(#{1,6}) /);return hit?step(hit[1].length)+'  ':''})
  },[parts,d.numbered,block])
  const area=<textarea ref={editor} value={text} disabled={pending} className={cx('kn-text',activeTitle&&'kn-heading-'+activeTitle)} aria-label="Markdown 正文" placeholder="写点什么，输入 / 插入内容，@ 提及记录"
    onChange={input} onKeyDown={keyDown} onClick={()=>pop(null)} onPaste={e=>{
      if([...e.clipboardData.items].some(i=>i.type.startsWith('image/'))){e.preventDefault();attach('paste')}
    }}/>
  function appendBlock(){
    pop(null);raw(false)
    if(parts.at(-1).trim())changeParts([...parts,''],parts.length,0)
    else{activate(parts.length-1);editor.current?.focus()}
  }
  const actions=menu&&<div className="kn-menu" ref={popup} onMouseDown={e=>{if(e.target.tagName!=='INPUT')e.preventDefault()}}>
    <div className="row gap6"><b>{menu.kind==='/'?'插入内容':menu.kind==='item'?'引用资料':'提及'}</b>
      {menu.typed?<small className="grow">{menu.q||'继续输入可筛选'}</small>:<input className="grow" autoFocus placeholder="搜索…" value={menu.q} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();if(['ArrowDown','ArrowUp','Enter'].includes(e.key))keyDown(e)}} onChange={e=>pop({...menu,q:e.target.value,pos:0})}/>}
      <Btn icon="X" small title="关闭菜单" onClick={()=>pop(null)}/></div>
    {choices.length===0&&<p>未找到匹配项</p>}
    {choices.map((v,i)=><button type="button" key={i} className={cx('kn-option',i===menu.pos&&'current')} onClick={()=>pick(v)} title={v.path||v.name}>
      <span className="truncate">{v.name}</span><small className="truncate">{v.cmd?'':kinds[v.kind]+' '+(v.code||v.org||v.path||one(v.project)?.name||'')}</small>
    </button>)}
  </div>
  return <Modal title={row.id?'编辑知识页':'新建知识页'} onClose={leave} className={cx('kn-editor',focus&&'immersive')} width={1140} onSubmit={()=>persist('',true)}
    footer={<>
      {saved.current._heads&&<Btn small kind="ghost red" icon="Trash2" disabled={dirty||busy} onClick={()=>trashNote(app,saved.current,close)}>移除</Btn>}
      <small className="grow">{status}　{d.body.length} 字符</small>
      <Btn small icon="Bookmark" disabled={pending||!d.name.trim()} onClick={()=>prompt({title:'保存命名版本',text:'版本名称',onDone:name=>persist(name)})}>命名版本</Btn>
      <Btn onClick={leave} disabled={pending}>关闭</Btn><Btn type="submit" kind="primary" disabled={pending||busy}>保存</Btn>
    </>}>
    <div ref={body} className="kn-edit-wrap" onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()}} onDrop={e=>{if(e.dataTransfer.files.length){e.preventDefault();attach('drop',null,[...e.dataTransfer.files])}}}>
      <div className="row gap8 kn-title">
        <button type="button" title="图标与封面" onClick={()=>custom(!style)}><NoteIcon n={d} size={26}/></button>
        <Field label="标题" required value={d.name} onChange={e=>update({name:e.target.value})} placeholder="输入页面标题" autoFocus/>
        <Btn small icon="SlidersHorizontal" kind={details?'soft':'ghost'} onClick={()=>expand(!details)}>页面设置</Btn>
        <Btn small icon="Search" title="查找替换 (Ctrl+F)" onClick={()=>{toggleSearch(!search);requestAnimationFrame(()=>finder.current?.focus())}}/>
        <Btn small icon={focus?'Minimize2':'Maximize2'} title={focus?'退出沉浸':'沉浸式写作'} onClick={()=>immerse(!focus)}/>
      </div>
      {style&&<div className="kn-styles">
        <div className="row wrap">{icons.map(name=><Btn small key={name} icon={name} title={name} kind={d.icon===name?'soft':'ghost'} onClick={()=>update({icon:name})}/>)}</div>
        <div className="row wrap gap6"><small>图标颜色</small>{themeColors.map(color=><button type="button" key={color} className="swatch" style={{background:color}} onClick={()=>update({color})} title={'图标颜色 '+color}/>)}
          <small>页面封面</small>{['','indigo','sea','sunset','pine'].map((v,i)=><button key={i} type="button" className={'kn-sample '+v} title={['无封面','深蓝','海岸','日落','松林'][i]} onClick={()=>update({cover:v})}>{v?'':'无'}</button>)}
          <Btn small onClick={()=>custom(false)}>完成</Btn></div>
      </div>}
      {details&&<div className="kn-meta">
        <Field label="所属项目"><ProjectSelect value={d.project} onChange={project=>update({project})} placeholder="通用知识"/></Field>
        <Field label="上级页面"><Select value={d.parent} onChange={parent=>update({parent})} options={get('note').filter(r=>!tree.has(r.id)).map(v=>[v.id,v.name])} placeholder="顶层页面"/></Field>
        <Field label="标签" value={d.tags||''} placeholder="用顿号分隔" onChange={e=>update({tags:e.target.value})}/>
        <Check value={d.numbered} onChange={numbered=>update({numbered})}>标题自动编号</Check>
      </div>}
      <div className="row wrap gap6 kn-tools">
        <Tabs value={mode} onChange={changeMode} items={[['blocks','块编辑'],['source','Markdown'],['split','分栏预览']]}/>
        <Btn small icon="Plus" kind="soft" onClick={()=>showMenu('/')}>插入</Btn>
        <Btn small icon="AtSign" title="提及记录" onClick={()=>showMenu('@')}/>
        <Btn small icon="BookMarked" title="/引用资料" onClick={()=>showMenu('item')}>引用资料</Btn>
        <Btn small icon="Paperclip" title="插入附件或图片" onClick={()=>attach('file')}/>
        <Btn small icon="Bold" title="加粗" onClick={()=>wrap('**')}/>
        <Btn small icon="Italic" title="斜体" onClick={()=>wrap('*')}/>
        <span className="grow"/>
        <Select aria-label="追加模板" value="" placeholder="追加模板" options={options.map((v,i)=>[String(i),v.name])} onChange={v=>{
          if(v==='')return
          const next=[d.body.trimEnd(),options[Number(v)].body].filter(Boolean).join('\n\n')
          update({body:next});changeMode(mode)
        }}/>
        <Btn small icon="Settings2" title="管理知识页模板" onClick={()=>show(<TemplateManager/>)}/>
      </div>
      {actions}
      {search&&<div className="row wrap gap6 kn-search" onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();lookup()}}}>
        <input ref={finder} placeholder="查找" value={find} onChange={e=>seek(e.target.value)}/><small>{find?d.body.split(find).length-1:0} 处</small>
        <input placeholder="替换为" value={replacement} onChange={e=>to(e.target.value)}/>
        <Btn small onClick={()=>lookup()}>下一处</Btn><Btn small onClick={()=>lookup(true)}>替换</Btn>
        <Btn small onClick={()=>{if(find){update({body:d.body.split(find).join(replacement)});changeMode(mode)}}}>全部替换</Btn>
        <Btn icon="X" small title="关闭查找" onClick={()=>toggleSearch(false)}/>
      </div>}
      {error&&<Msg tone="warning">{error}　<Btn small onClick={()=>{saved.current={};card.current=null;update({id:uid(),name:d.name+' 副本',parent:'',_heads:undefined});persist('',true)}}>另存副本</Btn></Msg>}
      {block?<div className="kn-blocks">
        {parts.map((p,i)=><div className={cx('kn-block',active===i&&'editing')} key={i}
          onDragOver={e=>{if(drag.current!=null){e.preventDefault();e.currentTarget.classList.add('over')}}} onDragLeave={e=>e.currentTarget.classList.remove('over')}
          onDrop={e=>{if(drag.current!=null){e.preventDefault();e.currentTarget.classList.remove('over');move(drag.current,i);drag.current=null}}}>
          <button type="button" className="kn-handle" title="拖动排序或转换段落" draggable onDragStart={e=>{drag.current=i;e.dataTransfer.setData('application/x-kn-block',String(i))}} onDragEnd={()=>drag.current=null} onClick={()=>selectType(convert===i?null:i)}><Icon name="GripVertical"/></button>
          {convert===i&&<div className="kn-transform row wrap gap6">
            {[['正文',''],...commands.slice(0,6),['引用','> '],['复制段落','copy'],['删除段落','delete']].map(([name,value])=><Btn key={name} small onClick={()=>transform(i,value)}>{name}</Btn>)}
            <Btn small disabled={!i} onClick={()=>{move(i,i-1);selectType(null)}}>上移</Btn>
            <Btn small disabled={i===parts.length-1} onClick={()=>{move(i,i+1);selectType(null)}}>下移</Btn>
          </div>}
          {i===active?token?.type==='table'?<><TableGrid token={token} change={change}/><Btn small onClick={()=>raw(true)}>编辑表格源码</Btn></>:area:
            <div className="kn-view-block" onClick={e=>{if(e.target.closest('a'))e.preventDefault();pop(null);activate(i);raw(false);caret.current=[p.trimEnd().length,p.trimEnd().length]}}><NoteBody n={{...d,numbered:false}} text={prefixes[i]?p.replace(/^(#+ )/,'$1'+prefixes[i]):p} passive/></div>}
        </div>)}
        <button type="button" className="kn-append" onClick={appendBlock}>＋ 继续写一段</button>
      </div>:<div className="kn-source">{area}{mode==='split'&&<div className="kn-live"><NoteBody n={d} passive/></div>}</div>}
      {attachments(d).length>0&&<div className="row wrap kn-attachments">{attachments(d).map(p=><div className="row gap6" key={p}><PathLink path={p}/><Btn small icon="X" title={'取消关联 '+basename(p)} onClick={()=>{
        const next=model.rewriteLinks(d.body,t=>model.reference(t.href)?.id===p?'':undefined)
        update({path:'',paths:attachments(d).filter(a=>a!==p),body:next});changeMode(mode)
      }}/></div>)}</div>}
      {!focus&&<small className="muted">输入 / 插入内容，@ 提及记录。拖动段落左侧的手柄可排序，Shift+Enter 换行。附件会复制到工作区，取消关联保留文件。</small>}
    </div>
  </Modal>
}
