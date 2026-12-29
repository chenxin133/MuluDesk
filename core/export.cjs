'use strict'
const fs=require('node:fs/promises')
const native=require('node:fs')
const path=require('node:path')
const {pipeline}=require('node:stream/promises')
const {Transform}=require('node:stream')
const {randomUUID,createHash}=require('node:crypto')
const yazl=require('yazl')
const {META,MANIFEST,resolveIn,exists,relative,assertPlainDir,inside,scan}=require('./paths.cjs')
const {stem}=require('./rules.cjs')
const csv=rows=>'\ufeff'+rows.map(row=>row.map(value=>{
  const v=String(value??'')
  return '"'+(/^[\s]*[=+\-@＝＋－＠]/.test(v)?"'":'')+v.replaceAll('"','""')+'"'
}).join(',')).join('\r\n')
function ledger(records){
  const projects=records.filter(r=>r.kind==='project')
  const tags=Array.from(new Set(projects.flatMap(p=>Object.keys(p.custom||{}))))
  return csv([['项目编号','项目名称','项目类型','上级项目','委托单位','项目地点','负责人','阶段','进度','开始日期','截止日期','状态','目录','未完成待办','最近评审','定稿数量',...tags],
    ...projects.map(p=>{
      const related=records.filter(r=>r.project===p.id)
      const review=related.filter(r=>r.kind==='review').sort((a,b)=>String(b.date).localeCompare(String(a.date)))[0]
      return [p.code,p.name,p.type,projects.find(r=>r.id===p.parent)?.name,p.client,p.address,p.owner,p.stage,(p.progress||0)+'%',p.start,p.due,p.archived?'已归档':'在办',p.roots.join(' | '),related.filter(r=>r.kind==='task'&&!r.done).length,review?[review.date,review.name,review.result].join(' '):'',related.filter(r=>r.kind==='group'&&r.final).length,...tags.map(k=>p.custom?.[k])]
    })])
}
function report(records,id) {
  const p=records.find(r=>r.id===id&&r.kind==='project')
  if(!p)throw Error('未找到项目')
  const group=k=>records.filter(v=>v.kind===k&&v.project===id)
  const lines=['# '+p.name+' · 项目过程记录','',p.code||'', '委托单位　'+(p.client||'—'),'负责人　'+(p.owner||'—'),
    '起止日期　'+(p.start||'未设')+' 至 '+(p.due||'未设'),'项目阶段　'+p.stage+' · '+p.progress+'%','',p.body||'']
  const section=(title,items)=>lines.push('','## '+title,'',...(items.length?items:['暂无记录']))
  section('版本与定稿',group('group').flatMap(g=>['### '+g.name,...g.versions.map((v,i)=>'- V'+(i+1)+' '+v.path+(g.final===v.path?' 【定稿】':'')+' '+(v.status||'')+' '+(v.body||''))]))
  section('项目依据',records.filter(r=>r.kind==='item'&&r.projects?.includes(p.id)).map(r=>'- '+[r.code,r.name,r.status,r.path].filter(Boolean).join(' · ')))
  section('评审意见',group('review').sort((a,b)=>String(a.date).localeCompare(String(b.date))).map(r=>'### '+[r.date,r.name,r.result].join(' ')+'\n\n'+[r.stage,r.location,r.attendees,r.body].filter(Boolean).join('\n\n')))
  section('任务与待办',group('task').map(r=>'- ['+(r.done?'x':' ')+'] '+[r.name,r.owner,r.due,r.path,r.body].filter(Boolean).join(' · ')))
  section('画布纪要',group('node').map(r=>'- '+[r.name,r.body,r.path,r.url].filter(Boolean).join(' · ')))
  section('对外交付',group('delivery').flatMap(r=>['### '+r.name+' · '+r.date+' · '+r.recipient,...r.files.map(f=>'- '+f.path+'  '+f.hash)]))
  return lines.join('\n')
}
async function archive(out,produce) {
  if(await exists(out))throw Error('目标文件已存在，请另存新文件')
  const tmp=path.join(path.dirname(out),'.mulu-'+randomUUID()+'.tmp')
  const z=new yazl.ZipFile()
  z.on('error',e=>z.outputStream.destroy(e))
  const pipe=pipeline(z.outputStream,native.createWriteStream(tmp,{flags:'wx'}))
  pipe.catch(()=>{})
  try {
    const result=await produce(z)
    z.end()
    await pipe
    if(await exists(out))throw Error('目标文件已存在，请换一个文件名')
    await fs.rename(tmp,out)
    return result
  }catch(e){
    z.outputStream.destroy()
    await pipe.catch(()=>{})
    await fs.unlink(tmp).catch(()=>{})
    throw e
  }
}
function journalReport(records,id,log=[]){
  const p=records.find(r=>r.id===id&&r.kind==='project')
  if(!p)throw Error('未找到项目')
  const items=[]
  for(const r of records.filter(v=>v.kind==='journal'&&v.project===id))items.push({date:r.date||String(r._at||'').slice(0,10),type:'项目动态',title:r.name,body:r.body||''})
  for(const r of records.filter(v=>v.kind==='review'&&v.project===id))items.push({date:r.date||'',type:'评审 · '+(r.result||'待审'),title:r.name,body:[r.stage,r.attendees,r.body].filter(Boolean).join('\n')})
  for(const r of records.filter(v=>v.kind==='delivery'&&v.project===id))items.push({date:r.date||'',type:'对外交付',title:r.name+' → '+r.recipient,body:[r.body,...(r.files||[]).map(f=>'- '+f.path)].filter(Boolean).join('\n')})
  const ownedIds=new Set(records.filter(r=>r.id===id||r.project===id).map(r=>r.id))
  for(const l of log.filter(x=>x.ids?.some(k=>ownedIds.has(k))).slice(0,120)){
    items.push({date:String(l.at||'').slice(0,10),type:'记录变更',title:l.label,body:(l.device||'')+' · '+String(l.at||'').slice(0,16).replace('T',' ')})
  }
  items.sort((a,b)=>String(b.date).localeCompare(String(a.date)))
  const lines=['# '+p.name+' · 项目动态小结','','阶段：'+p.stage+'（'+p.progress+'%）　负责人：'+(p.owner||'—'),'']
  let cur=''
  for(const it of items){
    if(it.date!==cur){cur=it.date||'未注明日期';lines.push('## '+cur,'')}
    lines.push('- **['+it.type+'] '+it.title+'**'+(it.body?'\n  '+it.body.replace(/\r?\n/g,'\n  '):''))
  }
  return lines.join('\n')+'\n'
}
async function deliver(store,options,out) {
  const {project,name,recipient,body,paths,cleanNames=false}=options
  if(!paths?.length||!recipient?.trim()||!name?.trim())throw Error('请填写接收方、标题并选择文件')
  await store.refresh(true)
  if(store.issues.length||store.snapshot().conflicts.length)throw Error('工作区有同步问题，请先核对再打包')
  const p=store.row(project)
  if(!p||p.kind!=='project')throw Error('缺少所属项目')
  const files=[]
  const list=[...new Set(paths.map(v=>relative(v,false)))]
  const targetNames=new Map()
  if(cleanNames){
    const counts=new Map()
    const proposed=list.map(rel=>{
      const dir=path.posix.dirname(rel)==='.'?'':path.posix.dirname(rel)
      const ext=path.extname(rel)
      const baseClean=stem(rel)
      const cleaned=baseClean?(dir?dir+'/'+baseClean+ext:baseClean+ext):rel
      counts.set(cleaned.toLowerCase(),(counts.get(cleaned.toLowerCase())||0)+1)
      return [rel,cleaned]
    })
    for(const [rel,cleaned] of proposed)targetNames.set(rel,counts.get(cleaned.toLowerCase())>1?rel:cleaned)
  }
  const date=new Date().toLocaleDateString('sv-SE')
  const row={id:randomUUID(),kind:'delivery',name,recipient,body,date,project,files}
  await archive(out,async zip=>{
    for(const rel of list){
      const file=await resolveIn(store.root,rel,{allowRoot:false})
      const st=await fs.stat(file)
      if(!st.isFile())throw Error('只支持打包普通文件：'+rel)
      const packedPath=targetNames.get(rel)||rel
      const hash=createHash('sha256')
      const done=new Promise((accept,reject)=>{
        const pass=new Transform({transform(buf,_,cb){hash.update(buf);cb(null,buf)}})
        const input=native.createReadStream(file)
        input.once('error',e=>{pass.destroy(e);reject(e)})
        pass.once('error',reject)
        pass.once('end',accept)
        zip.addReadStream(pass,'交付文件/'+packedPath,{size:st.size,mtime:st.mtime,compress:st.size<64*1024*1024})
        input.pipe(pass)
      })
      await done
      const after=await fs.stat(file)
      if(after.size!==st.size||after.mtimeMs!==st.mtimeMs)throw Error('打包期间文件变动，请重试 '+rel)
      const f={path:rel,delivered:packedPath,size:st.size,mtime:Math.trunc(st.mtimeMs),hash:hash.digest('hex')}
      const final=store.rows().find(r=>r.kind==='group'&&r.project===project&&r.final===rel)
      if(final?.versions.find(v=>v.path===rel)?.hash&&final.versions.find(v=>v.path===rel).hash!==f.hash)throw Error('定稿内容发生变化，请先核对并重新确认定稿 '+rel)
      files.push(f)
    }
    zip.addBuffer(Buffer.from(csv([['项目','接收方','交付日期','说明','相对路径','交付路径','字节数','SHA-256'],...files.map(f=>[p.name,recipient,date,body,f.path,f.delivered||f.path,f.size,f.hash])])),'交付清单.csv')
  })
  try{return await store.commit([{data:row}],'打包交付 · '+recipient)}
  catch(e){throw Error('压缩包已保存，但交付记录写入失败。'+e.message)}
}
async function backup(store,out,includeFiles){
  if(inside(store.root,out))throw Error('请将备份存到工作区以外，避免重复打包')
  await store.refresh(true)
  if(store.issues.length)throw Error('记录尚未同步完整，暂时不能备份')
  const meta=path.join(store.root,META)
  await assertPlainDir(meta)
  const list=includeFiles?await scan(store.root,[''],{limit:1000000}):null
  if(list&&(list.issues.length||list.truncated))throw Error('有目录无法完整读取，已取消备份')
  return archive(out,async zip=>{
    zip.addFile(path.join(meta,MANIFEST),META+'/'+MANIFEST)
    zip.addEmptyDirectory(META+'/记录/')
    for(const name of store.entries.keys())zip.addFile(path.join(store.dir,name),META+'/记录/'+name)
    if(includeFiles)await require('./revisions.cjs').backupBlobs(store,zip)
    if(list)for(const f of list.files){
      if(f.dir)zip.addEmptyDirectory(f.path+'/')
      else zip.addFile(await resolveIn(store.root,f.path),f.path,{compress:f.size<64*1024*1024})
    }
    return {count:list?.files.length||0}
  })
}
module.exports={csv,ledger,report,journalReport,backup,deliver}
