import React,{useState,useMemo,useEffect} from 'react'
import {diffLines} from 'diff'
import {useApp,useLoad,uid,basename,day,md,size,time,match,cx,stem,suggestions,Btn,Badge,Blank,Icon,Search,Msg,Modal,Field,Select,Check,PathLink,Actions,Loader,FileIcon,useFields} from './kit'
export function Changes({left,right}){
  const parts=useMemo(()=>diffLines(left.slice(0,100000),right.slice(0,100000),{timeout:1000,maxEditLength:4000}),[left,right])
  return <>{(left.length>100000||right.length>100000)&&<Msg tone="warning">仅对比前 10 万字符</Msg>}
    {!parts?<Msg>差异较大，请分别查看两份内容。</Msg>:<pre className="changes">{parts.map((v,i)=><span key={i} className={v.added?'added':v.removed?'deleted':''}>{v.value.split(/\n/).map((line,j,arr)=>j===arr.length-1&&!line?'':(v.added?'＋ ':v.removed?'－ ':'　 ')+line+'\n').join('')}</span>)}</pre>}</>
}
function Compare({versions}){
  const [a,l]=useState(versions[0].path),[b,r]=useState(versions.at(-1).path)
  const {call}=useApp()
  const options=versions.map((v,i)=>[v.path,'V'+(i+1)+' · '+basename(v.path)])
  const {data,loading,error}=useLoad(async()=>{
    const metadata=await call('stats',{paths:[a,b],full:true})
    if(metadata.some(v=>v.missing))throw Error('文件尚未完整同步，无法比较')
    const texts=await Promise.all([a,b].map(async p=>{
      try{
        if(/\.pdf$/i.test(p)){
          const {pdfText}=await import('./preview')
          return await pdfText(p,call)
        }
        return (await call('doc',{path:p})).text
      }catch{return null}
    }))
    return {metadata,texts}
  },[a,b])
  return <Modal title="版本对比" width={880} footer={false}><div className="flow">
    <div className="form-grid"><Field label="基准版本"><Select value={a} onChange={l} options={options}/></Field><Field label="对比版本"><Select value={b} onChange={r} options={options}/></Field></div>
    {loading?<Loader text="正在核对文件内容…"/>:error?<Msg tone="warning">{error}</Msg>:a===b?<Msg>请选择两个不同版本。</Msg>:data&&<>
      <Msg tone={data.metadata[0].hash===data.metadata[1].hash?'ok':'warning'}>{data.metadata[0].hash===data.metadata[1].hash?'文件字节完全一致':'文件字节不同'} · {data.metadata.map(m=>size(m.size)).join(' / ')}</Msg>
      {data.texts.every(v=>v!=null&&v.length>0)?<><small>文本比较不包含排版、图片或批注。红色为删除，绿色为新增。</small><Changes left={data.texts[0]} right={data.texts[1]}/></>:<Msg>此格式仅比较文件内容校验值，无法提取两份可比较的正文。</Msg>}
    </>}
  </div></Modal>
}
export function GroupEditor({p,row,paths=[],suggestion}){
  const {get,save,close,call,remove,busy,show}=useApp()
  const [name,setName]=useState(row?.name||suggestion?.name||stem(paths[0]||''))
  const [vs,update]=useState(row?.versions||suggestion?.versions||paths.map(path=>({path})))
  const [final,mark]=useState(row?.final||''),[certify,cert]=useState(false)
  const used=get('group',p.id).filter(r=>r.id!==row?.id).flatMap(r=>r.versions.map(v=>v.path))
  const set=(i,x)=>update(vs.map((v,j)=>j===i?{...v,...x}:v))
  function move(i,offset){
    const next=vs.slice();next.splice(i+offset,0,...next.splice(i,1));update(next)
  }
  function removeVersion(v){
    update(vs.filter(x=>x.path!==v.path))
    if(v.path===final)mark('')
  }
  async function add(){
    const next=await call('choose',{mode:'link'})
    const fresh=next.filter(p=>!vs.some(v=>v.path===p))
    if(!name&&fresh.length)setName(stem(fresh[0]))
    update([...vs,...fresh.map(path=>({path}))])
  }
  async function submit(){
    if(!vs.length)throw Error('至少添加一个文件')
    if(vs.some(v=>used.includes(v.path)))throw Error('其中有文件已在本项目其他版本组，请先移出')
    const meta=await call('stats',{paths:vs.map(v=>v.path)})
    const versions=vs.map((v,i)=>v.size!=null?v:{...v,...meta[i]})
    if(versions.some(v=>v.dir))throw Error('不能将文件夹作为文件版本')
    const data={kind:'group',project:p.id,id:uid(),...row,name,versions,final}
    await save(data,row?'编辑版本组':'新建版本组',{certify})
    close()
  }
  return <Modal title={row?'编辑版本组':'建立版本组'} width={780} subtitle="仅登记版本关系。原文件名称、位置和内容保持不变。" onSubmit={submit}
    footer={<>{row&&<Btn kind="ghost red" icon="Trash2" onClick={()=>remove(row,close)}>解散版本组</Btn>}<span className="grow"/><Btn onClick={close}>取消</Btn><Btn kind="primary" type="submit" disabled={busy}>保存版本组</Btn></>}>
    <div className="flow"><Field label="版本组名称" required value={name} onChange={e=>setName(e.target.value)} placeholder="例如，技术报告"/>
      <div className="row spread"><b>文件顺序 · {vs.length}</b><div className="row"><Btn icon="GitCompare" small onClick={()=>show(<Compare versions={vs}/>)} disabled={vs.length<2}>对比</Btn><Btn small icon="Plus" onClick={add}>添加版本</Btn></div></div>
      {!vs.length&&<Blank title="还没有版本文件" hint="从工作区选择一份或多份文件"/>}
      {vs.map((v,i)=><div className="version-row flow" key={v.path}>
        <div className="row gap8"><Badge>V{i+1}</Badge><div className="grow"><PathLink path={v.path} full/></div>
          <Btn small icon="ArrowUp" title="前移" kind="ghost" disabled={!i} onClick={()=>move(i,-1)}/><Btn small icon="ArrowDown" title="后移" kind="ghost" disabled={i===vs.length-1} onClick={()=>move(i,1)}/>
          <Btn small icon="X" title="移出版本组" kind="ghost" onClick={()=>removeVersion(v)}/></div>
        <div className="row gap8"><Select value={v.status||'草稿'} onChange={status=>set(i,{status})} options={['草稿','校核','送审','已审','已交付']}/>
          <input value={v.body||''} placeholder="版本说明" onChange={e=>set(i,{body:e.target.value})}/>
          <Btn small kind={final===v.path?'soft':''} icon={final===v.path?'BadgeCheck':'Circle'} onClick={()=>{mark(final===v.path?'':v.path);cert(true)}}>{final===v.path?'定稿':'设为定稿'}</Btn>
        </div></div>)}
      {final&&<Msg>保存定稿会计算 SHA-256，便于识别同名文件的内容变化。若网盘文件仅在线，可能触发下载。{row?.final===final&&<Check value={certify} onChange={cert}>我已复核，按当前文件重新确认定稿</Check>}</Msg>}
    </div></Modal>
}
export function DeliveryEditor({p,paths=[]}){
  const {get,call,exp,close,busy}=useApp()
  const groups=get('group',p.id)
  const finals=groups.map(g=>g.final).filter(Boolean)
  const [list,set]=useState(paths.length?paths:finals)
  const [cleanNames,setClean]=useState(false)
  const {d,bind}=useFields({recipient:'',name:p.name+'_交付_'+day(),body:''})
  const nonFinalSwap=list.map(path=>{
    const g=groups.find(x=>x.final&&x.final!==path&&x.versions.some(v=>v.path===path))
    return g?[path,g.final]:null
  }).filter(Boolean)
  const badStandards=get('item',p.id).filter(r=>['废止','被替代'].includes(r.status))
  const {data:checked}=useLoad(async()=>list.length?call('stats',{paths:list,full:true}):[],[list.join('|')],[])
  const tampered=list.filter((path,i)=>{
    const g=groups.find(x=>x.final===path)
    const oldHash=g?.versions.find(v=>v.path===path)?.hash
    return oldHash&&checked?.[i]?.hash&&checked[i].hash!==oldHash
  })
  async function add(){set([...new Set([...list,...await call('choose',{mode:'link'})])])}
  function swapToFinals(){
    const m=new Map(nonFinalSwap)
    set([...new Set(list.map(p=>m.get(p)||p))])
  }
  async function pack(){
    if(!list.length)throw Error('请先选择文件')
    const result=await exp('deliver',{...d,paths:list,project:p.id,cleanNames})
    if(result)close()
  }
  return <Modal title="打包交付" subtitle="生成 ZIP 和带校验值的交付清单，保存到你选择的位置。不会发送给任何人。" width={720} onSubmit={pack}
    footer={<><Btn onClick={close}>取消</Btn><Btn icon="PackageCheck" kind="primary" type="submit" disabled={busy}>保存交付包</Btn></>}>
    <div className="flow"><Field label="交付名称" {...bind('name')} required/><Field label="接收方" required {...bind('recipient')} placeholder="单位或联系人"/><Field label="说明" {...bind('body')}/>
      <Check value={cleanNames} onChange={setClean}>去掉交付包内文件名的修改痕迹（如 _修改稿、_送审稿、_v2；同目录重名时自动保留原名）</Check>
      {nonFinalSwap.length>0&&<Msg tone="warning"><div className="row spread wrap"><span>交付前检查：有 {nonFinalSwap.length} 份文件不是对应版本组的定稿。</span><Btn small onClick={swapToFinals}>一键换为定稿</Btn></div></Msg>}
      {badStandards.length>0&&<Msg tone="warning">交付前检查：本项目关联了已废止/被替代依据（{badStandards.map(r=>r.name).join('、')}），请确认交付内容已更新。</Msg>}
      {tampered.length>0&&<Msg tone="warning">交付前检查：以下定稿登记后内容已变化，打包会被拦截，请先在版本组重新确认定稿：{tampered.map(basename).join('、')}</Msg>}
      <div className="row spread"><b>文件清单 · {list.length}</b><div className="row"><Btn small icon="BadgeCheck" onClick={()=>set([...new Set([...list,...finals])])}>加入全部定稿</Btn><Btn icon="Plus" small onClick={add}>添加文件</Btn></div></div>
      {list.map(path=>{
        const extName=basename(path).includes('.')?'.'+basename(path).split('.').at(-1):''
        const clean=stem(path)?stem(path)+extName:basename(path)
        return <div key={path} className="row line-item"><div className="grow"><PathLink path={path} full/>{cleanNames&&clean!==basename(path)&&<small>交付为 → {clean}</small>}</div><Badge tone={finals.includes(path)?'green':'amber'}>{finals.includes(path)?'定稿':'其他文件'}</Badge><Btn small icon="X" kind="ghost" title="移出清单" onClick={()=>set(list.filter(v=>v!==path))}/></div>
      })}
      <Msg>压缩包包含文件的相对路径、接收方与说明。请核对以上内容后再自行对外提供。</Msg>
    </div>
  </Modal>
}
function Verify({row,delivery=false}){
  const {call}=useApp()
  const items=delivery?row.files:row.versions
  const {data,error,loading}=useLoad(()=>call('stats',{paths:items.map(f=>f.path),full:true}),[])
  return <Modal title={delivery?'核对交付后变动':'校验版本文件'} subtitle={row.name} width={760} footer={false}>
    {loading?<Loader text="正在计算内容校验值…"/>:error?<Msg tone="warning">{error}</Msg>:items.map((v,i)=>{
      const f=data[i],same=v.hash&&f.hash===v.hash
      return <div key={v.path} className="verify">
        <div className="row spread"><PathLink path={v.path} full/><Badge tone={f.missing?'red':same?'green':'amber'}>{f.missing?'缺失':!v.hash?'无历史校验值':same?'内容一致':'内容已变'}</Badge></div>
        <small className="mono">原值　{v.hash||'未登记'}</small><small className="mono">当前　{f.hash||'无法计算'}</small>
      </div>
    })}
  </Modal>
}
export function Versions({p}){
  const {get,show,edit,call,apply,tick,save,history,preview,go,view,msg}=useApp()
  const groups=get('group',p.id),deliveries=get('delivery',p.id)
  const [q,query]=useState(''),[verTick,bump]=useState(0)
  const {data,error,loading}=useLoad(()=>call('scan',{folders:p.roots,recursive:true}),[p.id,tick,verTick])
  const byPath=useMemo(()=>new Map(data?.files.map(f=>[f.path,f])||[]),[data])
  async function copyVersion(path){
    const r=await call('saveVersion',{project:p.id,path})
    apply(r.snapshot);bump(n=>n+1);msg('已存为新版本 · '+basename(r.path))
  }
  const candidates=suggestions(data?.files||[],groups)
  return <div className="inner flow">
    <div className="row wrap"><Search value={q} onChange={query} placeholder="搜索版本、文件或接收方"/><div className="grow"/>
      <Btn icon="Layers3" onClick={()=>show(<GroupEditor p={p}/>)}>建立版本组</Btn>
      <Btn icon="PackageOpen" kind="primary" onClick={()=>show(<DeliveryEditor p={p}/>)}>打包交付</Btn>
    </div>
    {error&&<Msg tone="warning">{error}</Msg>}
    {candidates.length>0&&<div className="panel pad flow"><h3>可能属于同一文档的版本 <Badge>{candidates.length}</Badge></h3><small>根据同一目录中的文件名推测。确认后才登记，默认按修改时间排列。</small>
      {candidates.filter(c=>match(c,q)).map((c,i)=><div key={i} className="row line-item"><Icon name="Files"/><b className="grow truncate">{c.name}</b><span>{c.versions.length} 份</span><Btn small onClick={()=>show(<GroupEditor p={p} suggestion={c}/>)}>核对并成组</Btn></div>)}</div>}
    <h3>版本组 <Badge>{groups.length}</Badge></h3>
    {!groups.length&&<Blank icon="Layers3" title="还没有版本组" hint="在文件页多选同一文档的不同版本，或在这里建立版本组。"/>}
    {groups.filter(g=>match(g,q)).map(g=><div className="panel" key={g.id}>
      <div className="row group-title"><Icon name="Layers3"/><b className="grow">{g.name}</b>{!g.final&&<Badge tone="amber">未定稿</Badge>}
        <Actions><Btn icon="GitCompare" small kind="ghost" disabled={g.versions.length<2} onClick={()=>show(<Compare versions={g.versions}/>)}>版本对比</Btn>
          <Btn small kind="ghost" icon="ShieldCheck" onClick={()=>show(<Verify row={g}/>)}>校验</Btn>
          <Btn small kind="ghost" icon="History" title="查看历史" onClick={()=>history(g.id)}/>
          <Btn small icon="Pencil" onClick={()=>show(<GroupEditor p={p} row={g}/>)}>编辑</Btn></Actions>
      </div>
      {g.versions.map((v,i)=>{
        const latest=byPath.get(v.path),final=g.final===v.path,changed=latest&&v.mtime&&(v.size!==latest.size||v.mtime!==latest.mtime)
        return <div key={v.path} className="row version-line"><Badge>V{i+1}</Badge><div className="grow"><PathLink path={v.path}/><small>{v.body||v.path}</small></div>
          {final&&<Badge icon="BadgeCheck" tone="green">定稿</Badge>}<Badge>{v.status||'草稿'}</Badge><span className="muted">{size(latest?.size||v.size)}</span>
          {!latest&&!loading?<Badge tone="red">未检出</Badge>:changed?<Badge tone="amber">需复核</Badge>:<small>{time(latest?.mtime)}</small>}
          <Btn small kind="ghost" icon="CopyPlus" title="基于此文件存为新版本" onClick={()=>copyVersion(v.path)}/>
          {!final?<Btn small onClick={()=>save({...g,final:v.path},'确认定稿')}>设为定稿</Btn>:<Btn small icon="Package" onClick={()=>show(<DeliveryEditor p={p} paths={[v.path]}/>)}>打包</Btn>}
        </div>
      })}
    </div>)}
    <h3>交付记录 <Badge>{deliveries.length}</Badge></h3>
    {!deliveries.length?<div className="panel pad muted">打包后会记录接收方、日期、文件清单和当时的内容校验值。</div>:
      deliveries.filter(r=>match(r,q)).map(r=><div className="panel pad row" key={r.id}><Icon name="PackageCheck"/><div className="grow"><b>{r.name}</b><small>{r.date} · {r.recipient} · {r.files.length} 份 · {r.body}</small></div><Btn small icon="ShieldCheck" onClick={()=>show(<Verify row={r} delivery/>)}>交付后复查</Btn></div>)}
  </div>
}
