import {hierarchy,tree} from 'd3-hierarchy'
const colors=['#2b5b84','#3a6b5c','#b06a2c','#6e5693','#3d7682','#a84e62']
export function arrange({project,files,rows,folded,query,focus,numbering,showAll,balanced=false,hidden=new Set()}){
  const root={id:'root',name:project.name,type:'root',body:project.stage+' · '+project.progress+'%',color:project.color,children:[]}
  const all=new Map([['root',root]])
  const groupByFile=new Map(),memos=new Map(),positions=new Map(),tasks=new Map()
  const owned=rows.filter(r=>r.project===project.id)
  for(const r of owned){
    if(r.kind==='group')for(const v of r.versions)groupByFile.set(v.path,r)
    if(r.kind==='memo')memos.set(r.path,r)
    if(r.kind==='layout')positions.set(r.target,r)
    if(r.kind==='task'&&!r.done&&r.path)tasks.set(r.path,(tasks.get(r.path)||0)+1)
  }
  const keys=new Set(files.map(f=>f.path))
  const source=project.roots.length>1?[...project.roots.map(path=>({dir:true,name:path.split('/').at(-1),path})),...files]:files
  for(const file of source){
    const {path,name,dir}=file
    const group=groupByFile.get(path)
    if(!showAll&&!query&&group?.final&&group.final!==path&&keys.has(group.final))continue
    const memo=memos.get(path)
    const entry={id:'f:'+path,type:dir?'folder':'file',path,name,dir,group,memo,body:memo?.body||'',color:memo?.color,file,children:[],tasks:tasks.get(path)||0}
    all.set(entry.id,entry)
    const owner=all.get('f:'+path.split('/').slice(0,-1).join('/'))||root
    owner.children.push(entry);entry.up=owner.id
  }
  const manual=owned.filter(r=>r.kind==='node').sort((a,b)=>(a.order||0)-(b.order||0)||a.name.localeCompare(b.name,'zh-CN',{numeric:true}))
  const shared=project.parent?rows.filter(r=>r.kind==='node'&&r.project===project.parent&&r.shared):[]
  for(const r of [...manual,...shared]){
    const note=r.doc&&rows.find(v=>v.id===r.doc)
    all.set(r.id,{...r,name:note?.name||r.name,ref:r,readOnly:r.project!==project.id,children:[],body:note?.body||r.body,group:groupByFile.get(r.path)})
  }
  for(const r of [...manual,...shared]){
    const entry=all.get(r.id),visited=new Set([r.id])
    let owner=all.get(r.anchor)||root
    let a=owner
    while(a){
      if(visited.has(a.id)||visited.size>80){owner=root;break}
      visited.add(a.id);a=all.get(a.anchor||a.up)
    }
    owner.children.push(entry);entry.up=owner.id
  }
  let topic=0
  function prep(entry,key='',level=0){
    entry.index=key
    entry.amount=entry.children.length
    let num=0
    let hit=entry.id!=='root'&&[entry.name,entry.body,entry.path].join(' ').toLowerCase().includes(query.toLowerCase())
    entry.hit=!!query&&hit
    if(level>120){entry.children=[];return hit}
    entry.children=entry.children.filter((ch,i)=>{
      if(!query&&hidden.has(ch.id))return false
      ch.color=ch.color||(entry===root?colors[i%colors.length]:entry.color)
      let k=key
      if(ch.type==='topic')k=key?key+'.'+(++num):String(entry===root?++topic:++num)
      if(numbering&&ch.type==='topic')ch.display=k+'  '+ch.name
      const ok=prep(ch,k,level+1)
      if(ok)hit=true
      return !query||ok
    })
    entry.collapsed=!query&&folded.has(entry.id)
    return hit
  }
  prep(root)
  const focusNode=all.get(focus)||root
  let count=0,more=false
  const childFn=d=>{
    if(d.collapsed&&focusNode!==d)return []
    let children=d.children
    if(count+children.length>1200){more=true;children=children.slice(0,Math.max(0,1200-count))}
    count+=children.length
    return children
  }
  const layout=tree().nodeSize([78,276]).separation((a,b)=>a.parent===b.parent?1:1.22)
  let nodes=[],edges=[]
  if(balanced&&focusNode===root&&root.children.length>1){
    const mid=Math.ceil(root.children.length/2)
    const rightRoot={...root,children:root.children.slice(0,mid)}
    const leftRoot={...root,children:root.children.slice(mid)}
    const hr=layout(hierarchy(rightRoot,childFn))
    const hl=layout(hierarchy(leftRoot,childFn))
    const seen=new Set()
    const addNode=(n,side)=>{
      const d=n.data
      if(seen.has(d.id))return
      seen.add(d.id)
      const saved=(!focus&&!query)&&positions.get(d.id)
      const {children,...rest}=d
      const px=d.id==='root'?0:side==='left'?-n.y:n.y
      const py=d.id==='root'?0:n.x
      nodes.push({id:d.id,type:'entry',position:saved?{x:saved.x,y:saved.y}:{x:px,y:py},data:{...rest,side:d.id==='root'?'center':side},
        draggable:d.id!=='root'&&!d.readOnly&&!query&&!focus,connectable:!d.readOnly})
    }
    hr.descendants().forEach(n=>addNode(n,'right'))
    hl.descendants().forEach(n=>addNode(n,'left'))
    edges.push(...hr.links().map(({source,target})=>({id:'auto:'+target.data.id,source:source.data.id,target:target.data.id,type:'default',
      selectable:false,style:{stroke:target.data.color,strokeWidth:1.45,opacity:.55}})))
    edges.push(...hl.links().map(({source,target})=>({id:'auto:'+target.data.id,source:source.data.id,target:target.data.id,
      sourceHandle:'left-out',targetHandle:'right-in',type:'default',
      selectable:false,style:{stroke:target.data.color,strokeWidth:1.45,opacity:.55}})))
  }else{
    const h=layout(hierarchy(focusNode,childFn))
    const drawn=h.descendants()
    nodes=drawn.map(n=>{
      const d=n.data
      const saved=(!focus&&!query)&&positions.get(d.id)
      const {children,...rest}=d
      return {id:d.id,type:'entry',position:saved?{x:saved.x,y:saved.y}:{x:n.y,y:n.x},data:{...rest,side:'right'},
        draggable:d.id!=='root'&&!d.readOnly&&!query&&!focus,connectable:!d.readOnly}
    })
    edges=h.links().map(({source,target})=>({id:'auto:'+target.data.id,source:source.data.id,target:target.data.id,type:'default',
      selectable:false,style:{stroke:target.data.color,strokeWidth:1.45,opacity:.55}}))
  }
  const byId=new Map(nodes.map(n=>[n.id,n]))
  const ids=new Set(nodes.map(n=>n.id))
  for(const link of owned.filter(r=>r.kind==='link'&&ids.has(r.from)&&ids.has(r.to))){
    const returnPath=byId.get(link.from).position.x>=byId.get(link.to).position.x-40
    edges.push({id:link.id,source:link.from,target:link.to,label:link.name,type:returnPath?'outside':'default',targetHandle:returnPath?'outer':undefined,zIndex:0,
      markerEnd:{type:'arrowclosed',color:link.color||'#7b776e',width:14,height:14},
      labelStyle:{fontSize:11.5,fill:link.color||'#5c5851'},labelBgStyle:{fill:'var(--panel)'},labelBgBorderRadius:4,
      style:{strokeDasharray:'5 4',strokeWidth:1.5,stroke:link.color||'#7b776e'}})
  }
  return {nodes,edges,all,more}
}
