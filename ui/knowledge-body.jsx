import React,{useLayoutEffect,useMemo,useRef} from 'react'
import {Marked} from 'marked'
import DOMPurify from 'dompurify'
import model from '../core/knowledge.cjs'
import vault from '../core/obsidian-markdown.cjs'
import {useApp,Icon,Btn,cx,basename,Modal} from './kit'
const {kinds,reference,referencedBy,headings}=model
export const attachments=n=>[...new Set([n.path,...(n.paths||[])].filter(Boolean))]
export function NoteIcon({n,folder,size=17}){
  return <Icon name={n.icon||(folder?'FolderOpen':'FileText')} size={size} color={n.color||'var(--teal)'}/>
}
export function Backlinks({target,compact=false,inDialog=false}){
  const {get,go,show,close}=useApp()
  const hits=get('note').filter(n=>referencedBy(n,target))
  if(!hits.length)return null
  const buttons=hits.map(n=><Btn small key={n.id} icon="FileText" kind="ghost" onClick={()=>{if(compact||inDialog)close();go('notes',{id:n.id})}}>{n.name}</Btn>)
  if(compact)return <Btn small kind="ghost" icon="AtSign" onClick={()=>show(<BacklinkList buttons={buttons}/>)}>提及 {hits.length}</Btn>
  return <div className="kn-back row wrap gap6"><b>谁提到了它</b>{buttons}</div>
}
function BacklinkList({buttons}){return <Modal title="谁提到了它" footer={false}><div className="flow">{buttons}</div></Modal>}
const escape=s=>String(s).replace(/[<>"&]/g,c=>({'<':'&lt;','>':'&gt;','"':'&quot;','&':'&amp;'}[c]))
const markdown=new Marked({gfm:true,breaks:true,renderer:{
  image({href,text}){return reference(href)?.kind==='file'?'<a title="mulu-image" href="'+escape(href)+'">'+escape(text)+'</a>':'<span>图片 · '+escape(text)+'</span>'},
  checkbox({checked}){return '<span title="mulu-task">'+(checked?'☑':'☐')+'</span> '},
  html({text}){return escape(text)}
}})
const callouts={TIP:'提示',NOTE:'说明',WARNING:'警告',IMPORTANT:'重要',CAUTION:'注意',INFO:'信息'}
const clean=text=>DOMPurify.sanitize(markdown.parse(text||''),{
  ALLOWED_TAGS:['h1','h2','h3','h4','h5','h6','p','hr','br','pre','code','span','blockquote','ol','ul','li','table','thead','tbody','th','tr','td','strong','em','a','del'],
  ALLOWED_ATTR:['href','title','start','align'],ALLOW_DATA_ATTR:false
})
export function NoteBody({n,text=n.body,openNote,onTask,onOutline,passive=false}){
  const {db,call,one,msg,preview,edit,go}=useApp(),box=useRef()
  const html=useMemo(()=>clean(text),[text])
  useLayoutEffect(()=>{
    const root=box.current
    root.innerHTML=html
    const num=headings(),outline=[]
    for(const head of root.querySelectorAll('h1,h2,h3,h4,h5,h6')){
      const depth=Number(head.tagName[1]),label=head.textContent
      const prefix=n.numbered?num(depth)+'  ':''
      if(prefix)head.prepend(prefix)
      head.dataset.label=label
      outline.push({depth,label:prefix+label})
      if(!passive){
        const b=document.createElement('button')
        b.type='button';b.textContent='⌄';b.title='折叠或展开小节';b.className='kn-fold'
        b.setAttribute('aria-expanded','true');head.prepend(b)
      }
    }
    onOutline?.(outline)
    for(const block of root.querySelectorAll('blockquote')){
      const first=block.firstElementChild?.firstChild
      const m=first?.nodeType===3&&first.textContent.match(/^\[!(TIP|NOTE|WARNING|IMPORTANT|CAUTION|INFO)\]\s*/i)
      if(m){
        const type=m[1].toUpperCase()
        first.textContent=first.textContent.slice(m[0].length)
        block.className='kn-callout '+type
        const tag=document.createElement('b');tag.textContent=callouts[type]+'　';first.before(tag)
      }
    }
    let i=0
    for(const task of root.querySelectorAll('span[title=mulu-task]')){
      const input=document.createElement('input')
      input.type='checkbox';input.checked=task.textContent==='☑';input.disabled=!onTask
      input.dataset.task=i++;input.setAttribute('aria-label','勾选待办')
      task.replaceWith(input)
    }
    let stop=false
    const urls=[],files=new Set(attachments(n)),loads=[]
    for(const a of root.querySelectorAll('a')){
      const ref=reference(a.getAttribute('href'))
      if(!ref)continue
      const {kind,id}=ref
      const target=one(id)
      a.className='kn-ref'
      if(kind==='file'&&a.title==='mulu-image'&&files.has(id)&&vault.imageName(id)){
        a.textContent='正在读取 '+basename(id)
        loads.push(async()=>{
          try{
            const bytes=await call('binary',{path:id,limit:16*1024*1024})
            if(stop)return
            const url=URL.createObjectURL(new Blob([bytes]));urls.push(url)
            const img=document.createElement('img');img.alt=basename(id);img.src=url
            a.className='kn-image';a.title=id;a.replaceChildren(img)
          }catch{a.textContent='图片未同步 · '+basename(id)}
        })
      }else if(['file','folder'].includes(kind)){
        a.textContent=basename(id);a.title=id
      }else if(target?.kind===kind){
        const card=kind==='item'&&a.textContent.startsWith('依据')
        a.textContent=(card?'':'@')+target.name;a.title=kinds[kind]+' · '+target.name
        if(card){
          a.className='kn-citation'
          const detail=document.createElement('small')
          detail.textContent=['资料库',target.type,target.code,target.status].filter(Boolean).join(' · ')
          if(['废止','被替代'].includes(target.status))detail.className='red'
          a.append(detail)
        }
      }else{a.classList.add('kn-gone');a.title='引用目标已移除'}
    }
    for(let j=0;j<Math.min(3,loads.length);j++)(async()=>{while(!stop&&loads.length)await loads.shift()()})()
    return ()=>{stop=true;urls.forEach(url=>URL.revokeObjectURL(url))}
  },[html,db.stamp,n.numbered,JSON.stringify(n.paths),n.path,passive])
  function click(e){
    const head=e.target.closest('.kn-fold')
    if(head){
      const h=head.parentElement
      h.classList.toggle('collapsed')
      head.textContent=h.classList.contains('collapsed')?'›':'⌄'
      head.setAttribute('aria-expanded',String(!h.classList.contains('collapsed')))
      let level=7
      for(const el of h.parentNode.children){
        const depth=/^H[1-6]$/.test(el.tagName)?Number(el.tagName[1]):7
        if(depth<7&&depth<=level)level=7
        el.hidden=level<7
        if(!el.hidden&&el.classList.contains('collapsed'))level=depth
      }
      return
    }
    if(e.target.matches('[data-task]')){onTask?.(Number(e.target.dataset.task),e.target.checked);return}
    const a=e.target.closest('a')
    if(!a)return
    e.preventDefault()
    if(passive)return
    const href=a.getAttribute('href')||'',ref=reference(href)
    if(!ref){if(/^https?:/i.test(href))call('url',{url:href});return}
    const {id,kind,anchor}=ref,r=one(id)
    if(kind==='file')return preview(id)
    if(kind==='folder')return call('open',{path:id})
    if(r?.kind!==kind)return msg('引用目标已移除或未同步','bad')
    if(kind==='note')return openNote?openNote(id,anchor):go('notes',{id})
    if(kind==='project')return go('project',{pid:id,tab:'overview'})
    if(kind==='item')return go('library',{item:id})
    if(kind==='person')return edit('person',r)
    if(kind==='node')return go('project',{pid:r.project,tab:'board',node:id})
  }
  return <div ref={box} className={cx('markdown kn-markdown',passive&&'passive')} onClick={click}/>
}
