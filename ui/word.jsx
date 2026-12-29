import React,{useEffect,useRef,useState} from 'react'
import {unzipSync} from 'fflate'
import {Btn,Search,Loader,Msg,useApp} from './kit'
const pageStyle=':host{display:block;font:12pt "Calibri","宋体",serif;color:#000;user-select:text;color-scheme:light;line-height:normal;text-align:left;isolation:isolate;min-width:100%} .docx-wrapper{padding:14px 0!important;background:transparent!important;width:max-content;min-width:100%} .docx-wrapper>section.docx{margin:0 12px 15px!important;box-shadow:0 1px 5px #19253732!important;overflow-wrap:anywhere}section.docx article{flex-grow:1}mark.word-hit{background:#ffe16f;color:#1e2536}mark.word-hit.current{background:#ffac47;outline:1px solid #c97000}'
function checkSize(bytes){
  let total=0,count=0,valid=false
  unzipSync(bytes,{filter:f=>{
    total+=f.originalSize
    if(++count>30000||!Number.isSafeInteger(total)||total>190*1024*1024||f.originalSize>70*1024*1024)throw Error('解压后文档过大，请切换到 Office 原版式或系统打开')
    if(f.name==='word/document.xml')valid=true
    return false
  }})
  if(!valid)throw Error('无法识别 Word 文件结构')
}
function search(root,q){
  for(const mark of root.querySelectorAll('mark.word-hit')){
    const parent=mark.parentNode
    mark.replaceWith(document.createTextNode(mark.textContent))
    parent.normalize()
  }
  const groups=[]
  q=q.trim().toLowerCase()
  if(!q)return groups
  for(const paragraph of root.querySelectorAll('p')){
    const walker=document.createTreeWalker(paragraph,NodeFilter.SHOW_TEXT)
    const nodes=[]
    let text='',node
    while((node=walker.nextNode())){
      nodes.push([node,text.length])
      text+=node.nodeValue.toLowerCase()
    }
    const ranges=[]
    for(let offset=0;(offset=text.indexOf(q,offset))>=0&&groups.length+ranges.length<1500;offset+=q.length)ranges.push(offset)
    const local=[]
    for(const start of ranges.reverse()){
      const group=[]
      for(const [node,offset] of nodes){
        if(offset>=start+q.length)break
        if(offset+node.length<=start)continue
        const n=node.splitText(Math.max(0,start-offset))
        n.splitText(Math.min(n.length,start+q.length-Math.max(start,offset)))
        const mark=document.createElement('mark')
        mark.className='word-hit';n.replaceWith(mark);mark.append(n);group.push(mark)
      }
      if(group.length)local.push(group)
    }
    groups.push(...local.reverse())
    if(groups.length>=1500)break
  }
  return groups
}
export function Word({bytes,fallback}){
  const {call}=useApp()
  const host=useRef(),area=useRef(),hits=useRef([]),input=useRef()
  const [ready,setReady]=useState(false),[error,fail]=useState(''),[width,fit]=useState(0)
  const [zoom,setZoom]=useState(null),[query,setQuery]=useState(''),[hit,setHit]=useState(0),[count,setCount]=useState(0)
  const [revisions,showRevisions]=useState(false),[pages,setPages]=useState(0),[page,setPage]=useState(1)
  useEffect(()=>{
    let stopped=false,observer
    const mount=host.current,scroll=area.current
    const root=mount.shadowRoot||mount.attachShadow({mode:'open'})
    const wrapper=document.createElement('div')
    const blockLinks=e=>e.preventDefault()
    setReady(false);fail('');setCount(0)
    async function paint(){
      checkSize(bytes)
      const {renderAsync}=await import('docx-preview')
      if(stopped)return
      await renderAsync(bytes,wrapper,wrapper,{useBase64URL:true,renderAltChunks:false,renderComments:false,
        renderChanges:revisions,ignoreLastRenderedPageBreak:false,renderHeaders:true,renderFooters:true,
        renderFootnotes:true,renderEndnotes:true,breakPages:true})
      if(stopped)return
      // Keep document styles inside the shadow root. No links, forms or HTML parts are activated.
      wrapper.querySelectorAll('script,iframe,object,embed,form,button,input,link,meta,base,foreignObject').forEach(n=>n.remove())
      for(const n of wrapper.querySelectorAll('[href],a,[src]')){
        n.removeAttribute('href');n.removeAttribute('target')
        if(n.hasAttribute('src')&&!/^data:/i.test(n.getAttribute('src')))n.removeAttribute('src')
      }
      const sections=[...wrapper.querySelectorAll('section.docx')]
      if(!sections.length||(!wrapper.querySelector('.docx-wrapper')?.textContent.trim()&&!wrapper.querySelector('img,svg,table,math')))throw Error('未读取到页面内容')
      const style=document.createElement('style');style.textContent=pageStyle
      root.replaceChildren(wrapper,style)
      root.addEventListener('click',blockLinks)
      // A hidden scroll area has zero layout width until React commits the first page.
      const adjust=()=>{
        if(!scroll.clientWidth)return
        const max=Math.max(...sections.map(n=>n.offsetWidth),200)+26
        fit(Math.max(.1,Math.min(1.5,(scroll.clientWidth-6)/max)))
      }
      observer=new ResizeObserver(adjust);observer.observe(scroll);adjust()
      setPages(sections.length);setPage(1);setReady(true)
    }
    paint().catch(e=>{if(!stopped)fail(e.message||'解析文档失败')})
    return ()=>{stopped=true;observer?.disconnect();root.removeEventListener('click',blockLinks);root.replaceChildren();hits.current=[]}
  },[bytes,revisions])
  useEffect(()=>{
    if(!ready)return
    const timer=setTimeout(()=>{
      hits.current=search(host.current.shadowRoot,query)
      setCount(hits.current.length);setHit(0)
      if(hits.current[0])focusHit(0)
    },160)
    return ()=>clearTimeout(timer)
  },[query,ready])
  function focusHit(i){
    if(!hits.current.length)return
    const idx=(i+hits.current.length)%hits.current.length
    for(const n of host.current.shadowRoot.querySelectorAll('.word-hit.current'))n.classList.remove('current')
    const group=hits.current[idx];group.forEach(n=>n.classList.add('current'))
    group[0].scrollIntoView({block:'center',inline:'nearest'});setHit(idx)
  }
  function go(n){
    const sections=host.current.shadowRoot.querySelectorAll('section.docx')
    sections[n-1]?.scrollIntoView({block:'start',inline:'nearest'});setPage(n)
  }
  function scrolled(){
    if(!ready)return
    const top=area.current.getBoundingClientRect().top+Math.min(110,area.current.clientHeight/3)
    const sections=host.current.shadowRoot.querySelectorAll('section.docx')
    let l=0,r=sections.length
    while(l<r){const mid=(l+r)>>1;if(sections[mid].getBoundingClientRect().bottom<top)l=mid+1;else r=mid}
    setPage(Math.min(l+1,sections.length))
  }
  const scale=zoom||width||1
  return <div className="word-view" onKeyDown={e=>{if(e.ctrlKey&&e.key.toLowerCase()==='f'){e.preventDefault();input.current?.querySelector('input')?.select()}}}>
    {!error&&<div className="row wrap gap5 doc-tools">
      {pages>1&&<><Btn small kind="ghost" icon="ChevronLeft" title="上一页" disabled={page<=1} onClick={()=>go(page-1)}/>
        <small>{page} / {pages}</small><Btn small kind="ghost" icon="ChevronRight" title="下一页" disabled={page>=pages} onClick={()=>go(page+1)}/></>}
      <Btn small kind="ghost" title="缩小" icon="Minus" onClick={()=>setZoom(Math.max(.25,scale-.15))}/>
      <Btn small kind="ghost" title="原始大小" onClick={()=>setZoom(1)}>{Math.round(scale*100)}%</Btn>
      <Btn small kind="ghost" title="放大" icon="Plus" onClick={()=>setZoom(Math.min(3,scale+.15))}/>
      <Btn small kind={!zoom?'soft':''} onClick={()=>setZoom(null)}>适应宽度</Btn>
      <Btn small kind={revisions?'soft':'ghost'} onClick={()=>showRevisions(!revisions)} icon="FilePenLine">{revisions?'隐藏修订':'显示修订'}</Btn>
      <span className="grow"/>
      <span ref={input}><Search value={query} onChange={setQuery} placeholder="查找正文" onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();focusHit(hit+(e.shiftKey?-1:1))}}}/></span>
      {query&&<><small>{count?hit+1:0}/{count}{count===1500?'+':''}</small><Btn small icon="ChevronUp" title="上一处" disabled={!count} onClick={()=>focusHit(hit-1)}/><Btn small icon="ChevronDown" title="下一处" disabled={!count} onClick={()=>focusHit(hit+1)}/></>}
      <Btn small icon="Copy" disabled={!ready} title="复制正文" onClick={()=>call('clipboard',{text:host.current.shadowRoot.querySelector('.docx-wrapper')?.innerText||''})}/>
    </div>}
    {error?<><Msg tone="warning">无法完整显示排版，已切换到正文。{error}</Msg>{fallback}</>:!ready?<Loader text="正在排版 Word 文档…"/>:null}
    <div className="word-scroll" hidden={!ready||!!error} ref={area} onScroll={scrolled}>
      <div className="word-paper" ref={host} style={{zoom:scale}}/>
    </div>
  </div>
}
