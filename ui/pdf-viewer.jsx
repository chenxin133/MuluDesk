import React,{useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {Btn,Icon,Loader,Msg,useApp} from './kit'
import './pdf-viewer.css'

const clamp=(n,lo,hi)=>Math.min(hi,Math.max(lo,n))
const plain=content=>content.items.map(v=>(v.str||'')+(v.hasEOL?'\n':'')).join('')
const fold=s=>s.replace(/\s+/gu,'').toLowerCase()
const asset=path=>new URL('./'+path,document.baseURI).href

function loadingTask(lib,bytes){
  if(!bytes?.byteLength)throw Error('PDF 为空，无法读取。')
  lib.GlobalWorkerOptions.workerSrc=asset('pdf.worker.min.mjs')
  // PDF.js transfers the backing buffer to its worker. The caller may still
  // need those bytes for a comparison, export or a second preview.
  const data=bytes instanceof ArrayBuffer?new Uint8Array(bytes.slice(0)):new Uint8Array(bytes)
  return lib.getDocument({data,enableXfa:false,useWasm:false,useSystemFonts:true,
    cMapUrl:asset('cmaps/'),cMapPacked:true,standardFontDataUrl:asset('standard_fonts/'),
    wasmUrl:asset('wasm/'),canvasMaxAreaInBytes:64*1024*1024})
}
function describe(error){
  if(error.name==='PasswordException')return 'PDF 已加密，请在预览中输入密码。'
  if(error.name==='InvalidPDFException')return '文件损坏或无法识别为 PDF，请检查文件是否已同步完整。'
  return error.message||'无法解析此 PDF。'
}
export async function openPdf(bytes){
  const task=loadingTask(await import('pdfjs-dist/build/pdf.mjs'),bytes)
  try{return await task.promise}
  catch(error){await task.destroy().catch(()=>{});throw Error(describe(error))}
}
export async function pdfTextFromBytes(bytes,{details=false}={}){
  const doc=await openPdf(bytes)
  try{
    const pages=[]
    let budget=2000000,truncated=doc.numPages>500
    for(let n=1;n<=Math.min(doc.numPages,500);n++){
      if(n>1&&budget<2){truncated=true;break}
      const page=await doc.getPage(n)
      const content=plain(await page.getTextContent())
      page.cleanup()
      budget-=n>1?2:0
      pages.push(content.slice(0,Math.max(0,budget)))
      budget-=content.length
      if(budget<0){truncated=true;break}
    }
    const text=pages.join('\n\n')
    if(details)return {text,pages,totalPages:doc.numPages,truncated}
    return text+(truncated?'\n\n【仅提取前 500 页、最多 200 万字符，内容已截断】':'')
  }finally{await doc.loadingTask.destroy()}
}

function Password({request}){
  const input=useRef()
  function submit(){request.update(input.current.value);input.current.value=''}
  return <div className="pdf-unlock flow">
    <Msg icon="LockKeyhole" tone={request.wrong?'warning':''}>{request.wrong?'密码不正确，请重新输入。':'此 PDF 需要密码。密码仅用于本次预览。'}</Msg>
    <div className="row"><input ref={input} type="password" placeholder="打开密码" aria-label="PDF 密码" autoFocus autoComplete="off"
      onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();submit()}}}/>
      <Btn kind="primary" onClick={submit}>打开文档</Btn></div>
  </div>
}
export function Pdf({bytes,path}){
  const [state,setState]=useState({})
  useEffect(()=>{
    let disposed=false,task
    setState({})
    async function read(){
      const lib=await import('pdfjs-dist/build/pdf.mjs')
      if(disposed)return
      task=loadingTask(lib,bytes)
      task.onPassword=(update,reason)=>{
        if(!disposed)setState({request:{update,wrong:reason===lib.PasswordResponses.INCORRECT_PASSWORD}})
      }
      const doc=await task.promise
      if(!disposed)setState({doc,lib})
    }
    read().catch(error=>{
      if(disposed)return
      task?.destroy().catch(()=>{});task=null
      setState({error:describe(error)})
    })
    return ()=>{disposed=true;task?.destroy().catch(()=>{})}
  },[bytes])
  if(state.error)return <Msg tone="warning">无法预览 PDF · {state.error}</Msg>
  if(state.request)return <Password request={state.request}/>
  if(!state.doc)return <Loader text="正在打开 PDF…"/>
  return <Reader key={state.doc.loadingTask.docId} {...state} path={path}/>
}

// Placeholders use the first page's proportions until the page enters the
// visible window. No eager canvas, text or page fetch for distant pages.
const gap=14
const a4={width:595,height:842}
function arrange(count,sizes,view,mode,rotation){
  let y=gap,width=view.width
  const pages=[null]
  for(let n=1;n<=count;n++){
    const normal=sizes.get(n)||sizes.get(1)||a4
    const [w,h]=rotation%180?[normal.height,normal.width]:[normal.width,normal.height]
    const fit=(view.width-2*gap)/w
    const scale=Math.min(12000/Math.max(w,h),mode==='width'?fit:mode==='page'?Math.min(fit,(view.height-2*gap)/h):mode/75)
    const page={normal,top:y,width:Math.max(1,Math.round(w*scale)),height:Math.max(1,Math.round(h*scale)),scale}
    pages.push(page)
    y+=page.height+gap
    width=Math.max(width,page.width+2*gap)
  }
  // Keep jumps and scroll position meaningful even above Chromium's CSS height limit.
  const range=Math.max(pages[count].top-gap,y-view.height,0),ratio=Math.max(1,range/24000000)
  function at(top){
    let first=1,last=count
    while(first<last){
      const mid=Math.ceil((first+last)/2)
      if(pages[mid].top<=top)first=mid
      else last=mid-1
    }
    return first
  }
  function current(top){
    const n=at(top+gap+1),first=pages[n]
    return n<count&&first.top+first.height-top<Math.min(first.height*.5,view.height*.35)?n+1:n
  }
  return {pages,width,height:view.height+Math.ceil(range/ratio),ratio,at,current}
}

// Match across separate PDF text runs, including line breaks and CJK spacing.
// The PDF text remains literal DOM text, never document-supplied markup.
function markLayer(layer,hits,term,selected){
  let cursor=0,index=0,target=null
  const divs=layer.textDivs,strings=layer.textContentItemsStr
  for(let i=0;i<divs.length;i++){
    const span=divs[i],value=strings[i]
    if(span.firstElementChild)span.textContent=value
    if(!value||!hits?.length)continue
    const end=cursor+fold(value).length
    while(index<hits.length&&hits[index].start+term.length<=cursor)index++
    if(index>=hits.length||hits[index].start>=end){cursor=end;continue}
    let start=0,from=0,current=null
    span.replaceChildren()
    function piece(to){
      if(to===from)return
      const text=value.slice(from,to)
      if(current){
        const marker=document.createElement('mark')
        marker.textContent=text
        if(current===selected){marker.className='pdf-match-active';target??=marker}
        span.append(marker)
      }else span.append(text)
      from=to
    }
    for(const char of value){
      while(index<hits.length&&hits[index].start+term.length<=cursor)index++
      const hit=hits[index]?.start<=cursor?hits[index]:null
      if(hit!==current){piece(start);current=hit}
      start+=char.length;cursor+=fold(char).length
    }
    piece(start)
  }
  return target
}

function Sheet({reader,n,box,left,top,rotation,term,hits,selected,focus}){
  const canvas=useRef(),overlay=useRef()
  const [ready,setReady]=useState(false),[layer,setLayer]=useState(null),[error,fail]=useState('')
  const {doc,lib,measure,record}=reader
  useEffect(()=>{
    let dead=false,page,render,selection
    const surface=canvas.current,container=overlay.current
    async function paint(){
      page=await doc.getPage(n)
      if(dead)return
      const natural=page.getViewport({scale:1})
      if(!(natural.width>0&&natural.height>0&&Number.isFinite(natural.width+natural.height)))throw Error('页面尺寸异常')
      measure(n,natural)
      if(box.normal.width!==natural.width||box.normal.height!==natural.height)return
      const viewport=page.getViewport({scale:box.scale,rotation:(page.rotate+rotation)%360})
      const dpr=Math.min(Math.max(1.4,window.devicePixelRatio),2,
        14400/Math.max(box.width,box.height),Math.sqrt(12000000/(box.width*box.height)))
      surface.width=Math.max(1,Math.round(box.width*dpr))
      surface.height=Math.max(1,Math.round(box.height*dpr))
      render=page.render({canvas:surface,viewport,background:'#ffffff',
        transform:[surface.width/viewport.width,0,0,surface.height/viewport.height,0,0]})
      await render.promise
      if(dead)return
      setReady(true)
      const content=await page.getTextContent()
      if(dead)return
      const text=plain(content)
      record(n,text)
      if(!text.trim())return
      container.style.setProperty('--total-scale-factor',String(viewport.scale*viewport.userUnit))
      selection=new lib.TextLayer({container,viewport,textContentSource:content})
      await selection.render()
      if(!dead)setLayer(selection)
    }
    paint().catch(error=>{if(!dead){record(n,null);fail(describe(error))}})
    return ()=>{
      dead=true;render?.cancel();selection?.cancel()
      surface.width=surface.height=0
      reader.forget(n)
      page?.cleanup()
    }
  },[reader,n,box.normal.width,box.normal.height,box.scale,rotation])
  useLayoutEffect(()=>{
    if(!layer)return
    const target=markLayer(layer,hits,term,selected)
    if(target&&focus)reader.reveal(n,target,focus)
  },[layer,term,hits,selected,focus,reader,n])
  return <section aria-label={'第 '+n+' 页'} data-page={n} className="pdf-sheet"
      style={{left,top,width:box.width,height:box.height}}>
    <canvas ref={canvas} aria-hidden="true" style={{visibility:ready?'visible':'hidden'}}/>
    <div ref={overlay} className="pdf-text-layer textLayer"/>
    {!ready&&!error&&<div className="pdf-page-state"><Loader text={'第 '+n+' 页'}/></div>}
    {error&&<div className="pdf-page-state"><Msg tone="warning">第 {n} 页{ready?'文字层':'图像'}读取失败 · {error}</Msg></div>}
  </section>
}

function useSearch(doc,query,cache){
  const term=fold(query),[result,report]=useState(null)
  useEffect(()=>{
    report(null)
    if(!term)return
    let dead=false
    const start=setTimeout(async()=>{
      const matches=[]
      let skipped=0,last=0
      for(let n=1;n<=doc.numPages&&!dead;n++){
        try{
          let text=cache.current.get(n)
          if(text==null){
            const page=await doc.getPage(n)
            if(dead)return
            text=plain(await page.getTextContent())
            if(dead)return
            cache.current.add(n,text)
          }
          const hay=fold(text)
          for(let pos=hay.indexOf(term);pos>=0&&matches.length<10000;pos=hay.indexOf(term,pos+term.length)){
            matches.push({n,start:pos})
          }
        }catch{skipped++}
        if(dead)return
        const overflow=matches.length>=10000,done=n===doc.numPages||overflow
        if(done||performance.now()-last>100){
          report({term,matches:matches.slice(),done,overflow,skipped,n})
          if(done)return
          last=performance.now()
          await new Promise(resolve=>setTimeout(resolve,0))
        }
      }
    },200)
    return ()=>{dead=true;clearTimeout(start)}
  },[doc,term,cache])
  const found=term&&result?.term===term?result:null
  const grouped=useMemo(()=>{
    const out=new Map()
    for(const item of found?.matches||[]){
      if(!out.has(item.n))out.set(item.n,[])
      out.get(item.n).push(item)
    }
    return out
  },[found])
  return {term,found,grouped}
}

function textCache(){
  const pages=new Map()
  let total=0
  return {get:n=>pages.get(n),add:(n,text)=>{
    total+=text.length-(pages.get(n)?.length||0)
    pages.delete(n);pages.set(n,text)
    while(pages.size>1&&(total>5000000||pages.size>2000)){
      const first=pages.keys().next().value
      total-=pages.get(first).length;pages.delete(first)
    }
  }}
}

// Bookmarks are internal page destinations only. Ignore URL, launch, script
// and attachment actions, even when a document gives them a friendly title.
function Outline({doc,jump}){
  const {msg}=useApp()
  const [entries,setEntries]=useState(null),[error,fail]=useState('')
  useEffect(()=>{
    let disposed=false
    doc.getOutline().then(items=>{
      if(disposed)return
      const entries=[],stack=(items||[]).map(item=>({item,depth:0})).reverse()
      while(stack.length&&entries.length<5000){
        const {item,depth}=stack.pop()
        const title=item.title?.trim()||'无标题书签'
        entries.push({title,depth,dest:item.dest})
        for(let i=(item.items?.length||0)-1;i>=0;i--)stack.push({item:item.items[i],depth:depth+1})
      }
      setEntries(entries)
      if(stack.length)fail('仅列出前 5000 条书签。')
    }).catch(()=>{if(!disposed){setEntries([]);fail('目录读取失败。')}})
    return ()=>{disposed=true}
  },[doc])
  async function visit(dest){
    try{
      if(typeof dest==='string')dest=await doc.getDestination(dest)
      if(!Array.isArray(dest)||dest[0]==null)throw Error()
      const n=(Number.isInteger(dest[0])?dest[0]:await doc.getPageIndex(dest[0]))+1
      if(!Number.isInteger(n)||n<1||n>doc.numPages)throw Error()
      jump(n)
    }catch{msg('书签已失效，无法定位到本文件中的页面。','bad')}
  }
  return <nav className="pdf-outline" aria-label="PDF 书签">
    <h3>文档目录</h3>
    {!entries?<Loader/>:!entries.length&&!error?<small>此文件没有嵌入目录。</small>:entries.map(({title,depth,dest},i)=>
      <button key={i} type="button" title={dest?title:'此项没有文档内的页码'} disabled={!dest}
        style={{paddingLeft:8+Math.min(depth,5)*10}} onClick={()=>visit(dest)}>
        <span className="truncate">{title}</span>
      </button>)}
    {error&&<small>{error}</small>}
  </nav>
}

function NumberBox({current,count,jump}){
  const [draft,write]=useState(null)
  function commit(){
    if(draft?.trim())jump(clamp(Math.round(Number(draft)||current),1,count))
    write(null)
  }
  return <input type="number" className="pdf-page-input" value={draft??current} aria-label="页码" min={1} max={count}
    onFocus={e=>e.target.select()} onChange={e=>write(e.target.value)} onBlur={commit}
    onKeyDown={e=>{
      if(e.key==='Enter'){e.preventDefault();e.target.blur()}
      if(e.key==='Escape'&&draft!=null){e.stopPropagation();write(null)}
    }}/>
}
function Reader({doc,lib,path}){
  const {call,msg}=useApp()
  const scroller=useRef(),searchInput=useRef(),root=useRef(),activeLayout=useRef(null)
  const cache=useRef(null),visibleText=useRef(new Map()),measured=useRef(new Map()),pending=useRef(null)
  cache.current??=textCache()
  const [view,resize]=useState({width:0,height:0}),[revision,update]=useState(0)
  const [position,move]=useState(0),[rotation,rotate]=useState(0),[mode,zoom]=useState('width')
  const [query,type]=useState(''),[hitIndex,select]=useState(0),[focus,point]=useState(null)
  const [toc,toggleToc]=useState(false)
  const [,refresh]=useState(0)
  const count=doc.numPages
  const {term,found,grouped}=useSearch(doc,query,cache)
  const matches=found?.matches||[],active=matches[hitIndex]
  const layout=useMemo(()=>arrange(count,measured.current,
    {width:Math.max(100,view.width),height:Math.max(100,view.height)},mode,rotation),
    [count,view,mode,rotation,revision])
  const y=position*layout.ratio
  const current=layout.current(y)
  const actual=Math.round(layout.pages[current].scale*75)
  const first=Math.max(1,layout.at(y+gap+1)-1)
  const last=Math.min(layout.at(y+view.height)+1,count)
  const now=visibleText.current.get(current)
  const jump=useCallback(n=>{
    const viewport=scroller.current,model=activeLayout.current
    if(!viewport||!model?.pages[n])return
    viewport.scrollTop=(model.pages[n].top-gap)/model.ratio
    move(viewport.scrollTop)
  },[])
  const reader=useMemo(()=>({doc,lib,
    measure(n,{width,height}){
      if(!measured.current.has(n)){
        const was=measured.current.get(1)||a4
        measured.current.set(n,{width,height})
        if(was.width!==width||was.height!==height)update(v=>v+1)
      }
    },
    record(n,text){
      visibleText.current.set(n,text)
      if(text!=null)cache.current.add(n,text)
      refresh(v=>v+1)
    },
    forget(n){visibleText.current.delete(n)},
    reveal(n,target,request){
      if(request!==pending.current)return
      const port=scroller.current,model=activeLayout.current
      if(!port||!model)return
      pending.current=null
      const outer=port.getBoundingClientRect(),rect=target.getBoundingClientRect()
      const start=model.pages[n].top-gap
      const next=port.scrollTop*model.ratio+rect.top-outer.top-port.clientHeight*.38
      const end=start+Math.max(0,model.pages[n].height+2*gap-port.clientHeight)
      port.scrollTop=clamp(next,start,end)/model.ratio
      if(rect.left<outer.left||rect.right>outer.right)port.scrollLeft+=rect.left-outer.left-port.clientWidth*.35
      move(port.scrollTop)
    }
  }),[doc,lib])
  useLayoutEffect(()=>{
    const port=scroller.current
    const observer=new ResizeObserver(()=>{
      const width=port.clientWidth,height=port.clientHeight
      resize(old=>width===old.width&&height===old.height?old:{width,height})
    })
    observer.observe(port)
    return ()=>observer.disconnect()
  },[])
  useLayoutEffect(()=>{
    // Avoid losing the reading position when a newly visible page has a
    // different aspect ratio, the panel is resized or zoom is changed.
    const previous=activeLayout.current,port=scroller.current
    activeLayout.current=layout
    if(!previous)return
    const oldY=position*previous.ratio,n=previous.current(oldY)
    const was=previous.pages[n],next=layout.pages[n]
    const fraction=mode==='page'?0:clamp((oldY+gap-was.top)/was.height,0,1)
    port.scrollTop=(next.top-gap+fraction*next.height)/layout.ratio
    move(port.scrollTop)
  },[layout])
  const showHit=useCallback((index,item)=>{
    if(!item)return
    const request={n:item.n}
    pending.current=request
    select(index);jump(item.n);point(request)
  },[jump])
  const initial=matches[0]
  useEffect(()=>{showHit(0,initial)},[initial,showHit])
  function nextHit(step){
    if(!matches.length)return
    const i=(hitIndex+step+matches.length)%matches.length
    showHit(i,matches[i])
  }
  function changeZoom(step){zoom(clamp(actual+step,25,500))}
  useEffect(()=>{
    function shortcut(e){
      if(root.current?.closest('[inert]')||(!e.ctrlKey&&!e.metaKey))return
      if(e.key.toLowerCase()==='f'){
        e.preventDefault();searchInput.current.focus();searchInput.current.select()
      }else if(['+','=','-','0'].includes(e.key)){
        e.preventDefault()
        if(e.key==='0')zoom('width')
        else changeZoom(e.key==='-'?-15:15)
      }
    }
    function wheel(e){
      if(!e.ctrlKey)return
      e.preventDefault();changeZoom(e.deltaY>0?-15:15)
    }
    const port=scroller.current
    window.addEventListener('keydown',shortcut)
    port.addEventListener('wheel',wheel,{passive:false})
    return ()=>{window.removeEventListener('keydown',shortcut);port.removeEventListener('wheel',wheel)}
  },[actual])
  const levels=[...new Set([50,75,100,125,150,200,300,400,...(typeof mode==='number'?[mode]:[])])].sort((a,b)=>a-b)
  const sheets=[]
  if(view.width&&view.height)for(let n=first;n<=last;n++){
    const box=layout.pages[n]
    sheets.push(<Sheet key={[n,rotation,box.scale,box.normal.width,box.normal.height].join('/')}
      n={n} box={box} left={Math.round((layout.width-box.width)/2)} top={box.top-y+position}
      rotation={rotation} reader={reader} term={term} hits={grouped.get(n)}
      selected={active?.n===n?active:null} focus={focus?.n===n?focus:null}/>)
  }
  return <div className="pdf-reader" ref={root}>
    <div className="pdf-tools" role="group" aria-label="PDF 工具栏">
      <div className="pdf-toolset">
        <Btn small kind={toc?'soft':'ghost'} aria-pressed={toc} icon="ListTree" title="文档目录" onClick={()=>toggleToc(!toc)}/>
        <Btn small kind="ghost" icon="ChevronLeft" title="上一页" disabled={current<=1} onClick={()=>jump(current-1)}/>
        <NumberBox current={current} count={count} jump={jump}/><span>/ {count}</span>
        <Btn small kind="ghost" icon="ChevronRight" title="下一页" disabled={current>=count} onClick={()=>jump(current+1)}/>
      </div>
      <div className="pdf-toolset">
        <Btn small kind="ghost" icon="Minus" title="缩小" disabled={actual<=25} onClick={()=>changeZoom(-15)}/>
        <select aria-label="PDF 缩放" title={'当前缩放 '+actual+'%'} value={mode} onChange={e=>zoom(Number(e.target.value)||e.target.value)}>
          <option value="width">适合宽度</option><option value="page">适合整页</option>
          {levels.map(v=><option key={v} value={v}>{v}%</option>)}
        </select>
        <Btn small kind="ghost" icon="Plus" title="放大" disabled={actual>=500} onClick={()=>changeZoom(15)}/>
        <Btn small kind="ghost" icon="RotateCw" title="顺时针旋转 90°" onClick={()=>rotate(r=>(r+90)%360)}/>
      </div>
      <Btn small icon="Copy" kind="ghost" disabled={!now?.trim()} title={now?.trim()?'复制本页文字':'扫描件或无文字层时无法复制'}
        onClick={async()=>{await call('clipboard',{text:now});msg('已复制第 '+current+' 页文字')}}>
        {now===undefined?'读取文字…':now?.trim()?'复制本页文字':'无文字层'}</Btn>
      <div className="pdf-find">
        <Icon name="Search" size={14}/>
        <input ref={searchInput} aria-label="搜索 PDF 全文" type="search" value={query} placeholder="查找全文  Ctrl+F"
          onChange={e=>type(e.target.value)} onKeyDown={e=>{
            if(e.nativeEvent.isComposing)return
            if(e.key==='Enter'){e.preventDefault();nextHit(e.shiftKey?-1:1)}
            if(e.key==='Escape'&&query){e.preventDefault();e.stopPropagation();type('')}
          }}/>
        {term&&<span aria-live="polite">{matches.length?(hitIndex+1)+'/'+matches.length+(found.overflow?'+':''):found?.done?'未找到':'查找中…'}</span>}
        {term&&found&&!found.done&&<Icon name="LoaderCircle" size={13} className="spin" title={'已检索 '+found.n+' 页'}/>}
        <Btn icon="ChevronUp" small kind="ghost" title="上一处匹配" disabled={!matches.length} onClick={()=>nextHit(-1)}/>
        <Btn icon="ChevronDown" small kind="ghost" title="下一处匹配" disabled={!matches.length} onClick={()=>nextHit(1)}/>
      </div>
    </div>
    {!!found?.skipped&&<small>有 {found.skipped} 页的文字层读取失败，已跳过。</small>}
    {found?.overflow&&<small>最多显示前 10000 处匹配，请输入更具体的关键词。</small>}
    <div className="pdf-content">
      {toc&&<Outline doc={doc} jump={jump}/>}
      <div className="pdf-scroll" tabIndex={0} aria-label={'PDF 连续阅读 · '+path} ref={scroller}
        onScroll={e=>move(e.currentTarget.scrollTop)}>
        <div className="pdf-stage" style={{width:layout.width,height:layout.height}}>{sheets}</div>
      </div>
    </div>
  </div>
}
