'use strict'
const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID,createHash }=require('node:crypto')
const { META,MANIFEST,assertPlainDir,relative,exists,publish,batch,readSmall,under }=require('./paths.cjs')
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const kinds = ['project','group','node','link','memo','layout','task','review','person','item','note','place','delivery','inbox','template','fileAction','assignment','scratch','journal','libtype','library','fileRevision']
const idOk = id => typeof id==='string' && /^[a-zA-Z0-9][\w-]{0,100}$/.test(id) && !Object.hasOwn(Object.prototype,id)
const fmt='mulu/1'
const hash = s=>createHash('sha256').update(s).digest('hex')
const same = (a,b) => JSON.stringify(a)===JSON.stringify(b)
function clean(data) {
  return JSON.parse(JSON.stringify(data,(k,v)=>{
    if (k==='__proto__'||k==='constructor'||k==='prototype') throw Error('无效的字段')
    if(k.startsWith('_'))return
    return v
  }))
}
function validate(d) {
  if(!d||!idOk(d.id)||!kinds.includes(d.kind))throw Error('记录格式不正确')
  if(typeof d.name!=='string'||!d.name.trim()||d.name.length>1000)throw Error('请填写有效名称')
  if(d.project&&!idOk(d.project))throw Error('关联项目无效')
  if(d.path!=null)relative(d.path)
  if(d.paths) {if(!Array.isArray(d.paths))throw Error('路径列表无效'); d.paths.forEach(p=>relative(p,false))}
  if(d.kind==='project'){
    if(!Array.isArray(d.roots)||!d.roots.length||!Array.isArray(d.stages)||!d.stages.length)throw Error('项目需要关联目录和阶段')
    d.roots.forEach(r=>relative(r))
    for(const a of d.roots) for(const b of d.roots) if(a!==b&&under(a,b))throw Error('项目目录不应互相包含')
    if(new Set(d.roots).size!==d.roots.length)throw Error('项目目录重复')
    if(!d.stages.includes(d.stage))throw Error('阶段不在项目流程中')
    if(d.parent===d.id)throw Error('不能将项目设为自己的上级')
  }
  if(['task','project'].includes(d.kind)){
    if(d.start&&d.due&&d.start>d.due)throw Error('截止日期不能早于开始日期')
    if(d.progress!=null&&(!Number.isFinite(d.progress)||d.progress<0||d.progress>100))throw Error('进度应为 0 至 100')
  }
  if(d.kind==='group'){
    if(!Array.isArray(d.versions)||!d.versions.length)throw Error('请选择版本文件')
    const names=d.versions.map(v=>relative(v.path,false).toLowerCase())
    if(new Set(names).size!==names.length)throw Error('同一文件不能添加两次')
    if(d.final&&!d.versions.some(v=>v.path===d.final))throw Error('定稿不在组内')
  }
  if(d.kind==='link'&&(!d.from||!d.to||d.from===d.to))throw Error('请选择两个不同节点')
  if(d.kind==='node'&&d.url&&!/^https?:\/\/[^/]/i.test(d.url))throw Error('仅支持 http 或 https 网址')
  if(d.kind==='layout'&&(!Number.isFinite(d.x)||!Number.isFinite(d.y)))throw Error('坐标无效')
  if(d.kind==='fileRevision'){
    relative(d.path,false)
    if(!/^[0-9a-f]{64}$/.test(d.hash)||!Number.isSafeInteger(d.size)||d.size<0||typeof d.tracking!=='boolean')throw Error('文件版本信息无效')
  }
  if(d.kind==='note'&&typeof d.body!=='string')throw Error('知识正文无效')
  if(d.kind==='libtype'&&((d.fields!=null&&!Array.isArray(d.fields))||(d.categories!=null&&!Array.isArray(d.categories))))throw Error('资料类型的分类或字段无效')
  if(d.kind==='library'&&d.folder)relative(d.folder,false)
  if(d.kind==='item'&&d.fields!=null&&(typeof d.fields!=='object'||Array.isArray(d.fields)))throw Error('资料字段无效')
  return d
}
const publicVersion=v=>({rev:v.op.id,at:v.op.at,device:v.op.device,label:v.op.label,data:v.data,parents:v.parents})
function envelope(op) {
  const body=JSON.stringify(op)
  return JSON.stringify({checksum:hash(body),op})
}
function decode(bytes,space) {
  const {op,checksum}=JSON.parse(bytes)
  if(!op||op.format!==fmt||op.space!==space||!uuid.test(op.id)||!Array.isArray(op.changes)||!op.changes.length||
    !Number.isFinite(Date.parse(op.at))||typeof op.device!=='string'||typeof op.label!=='string'||
    hash(JSON.stringify(op))!==checksum) throw Error('记录不完整、来自其他空间或校验失败')
  const seen=new Set()
  for(const c of op.changes) {
    if(!idOk(c.id)||seen.has(c.id)||!Array.isArray(c.parents)||c.parents.some(p=>!uuid.test(p)||p===op.id))throw Error('修订关系无效')
    if(c.data!==null&&(validate(clean(c.data)).id!==c.id))throw Error('记录标识不一致')
    seen.add(c.id)
  }
  return {op,checksum}
}
async function probe(root) {
  root=await fs.realpath(root)
  await assertPlainDir(root)
  const folder=path.join(root,META)
  if(!await exists(folder))return {root,newSpace:true}
  await assertPlainDir(folder)
  const manifests=(await fs.readdir(folder)).filter(n=>n.endsWith('.json'))
  if(manifests.length!==1||manifests[0]!==MANIFEST)throw Error('工作区标识尚未同步完整或出现多个副本，请核实后重新打开。为保护记录，未新建数据。')
  const info=JSON.parse(await readSmall(path.join(folder,MANIFEST),8192))
  if(info.format!==fmt||!uuid.test(info.space))throw Error('无法识别此工作区，请检查软件版本和网盘同步状态')
  await assertPlainDir(path.join(folder,'记录'))
  return {root,newSpace:false,space:info.space}
}
class Store {
  static async open(root,device,create=false) {
    let p=await probe(root)
    if(p.newSpace){
      if(!create)throw Error('没有检测到木录工作区，若是第二台电脑，请先等网盘同步完成')
      const dir=path.join(p.root,META)
      await fs.mkdir(dir)
      await fs.mkdir(path.join(dir,'记录'))
      await publish(path.join(dir,MANIFEST),JSON.stringify({format:fmt,space:randomUUID(),created:new Date().toISOString()}))
      p=await probe(p.root)
    }
    const s=new Store(p.root,p.space,device)
    await s.refresh()
    return s
  }
  constructor(root,space,device){
    this.root=root;this.space=space;this.device=device
    this.dir=path.join(root,META,'记录')
    this.entries=new Map();this.versions=new Map();this.tips=new Map();this.ops=[];this.issues=[]
    this.serial=Promise.resolve()
    this.stamp=''
  }
  enqueue(fn) {
    const next=this.serial.then(fn)
    this.serial=next.catch(()=>{})
    return next
  }
  async refresh(force=false) {
    const info=await probe(this.root)
    if(info.space!==this.space)throw Error('工作区标识已变动。请检查网盘状态并重新选择目录')
    const names=(await fs.readdir(this.dir)).filter(n=>n.toLowerCase().endsWith('.json')).sort()
    const seen=new Set(names)
    const missing=Array.from(this.entries.keys()).filter(n=>!seen.has(n))
    const issues=[]
    const changed=force||this.issues.length||missing.length||names.length!==this.entries.size
    if(!changed) return
    const next=new Map()
    await batch(names,12,async name=>{
      try{
        const file=path.join(this.dir,name)
        const packet=(!force&&this.entries.get(name))||decode(await readSmall(file,16*1024*1024),this.space)
        next.set(name,packet)
      }catch(e){issues.push(name+' · '+e.message)}
    })
    const ids=new Map()
    for(const name of names){
      const packet=next.get(name)
      if(!packet)continue
      const {op,checksum}=packet
      if(ids.has(op.id)&&ids.get(op.id).checksum!==checksum)issues.push('同一修订号出现不同内容 '+name)
      else ids.set(op.id,packet)
    }
    // Keep the last observed revision set in memory if the drive temporarily drops files.
    for(const name of missing){
      const old=this.entries.get(name)
      if(!seen.has(name)&&old&&!ids.has(old.op.id)){
        issues.push('网盘缺少已读取的记录 '+name)
        next.set(name,old);ids.set(old.op.id,old)
      }
    }
    const ops=Array.from(ids.values(),v=>v.op).sort((a,b)=>b.at.localeCompare(a.at)||b.id.localeCompare(a.id))
    const versions=new Map(),tips=new Map()
    for(const op of ops) for(const c of op.changes) {
      if(!versions.has(c.id))versions.set(c.id,new Map())
      versions.get(c.id).set(op.id,{op,data:c.data,parents:c.parents})
    }
    for(const [id,l] of versions) {
      const superseded=new Set()
      for(const v of l.values())for(const p of v.parents){
        superseded.add(p)
        if(!l.has(p))issues.push('这一条的历史修订还在同步 '+id)
      }
      const heads=Array.from(l.values()).filter(v=>!superseded.has(v.op.id))
      if(!heads.length) issues.push('修订关系异常 '+id)
      tips.set(id,heads)
    }
    this.ops=ops;this.versions=versions;this.tips=tips;this.issues=issues
    this.entries=next
    this.stamp=hash(JSON.stringify([ops.map(o=>o.id),issues]))
  }
  heads(id){return (this.tips.get(id)||[]).map(v=>v.op.id).sort()}
  row(id){
    const heads=this.tips.get(id)||[]
    const visible=heads.find(v=>v.data)
    return visible?{...visible.data,_heads:this.heads(id),_at:visible.op.at,_device:visible.op.device}:null
  }
  rows(){return [...this.tips.keys()].map(id=>this.row(id)).filter(Boolean)}
  history(id) {return Array.from((this.versions.get(id)||new Map()).values(),publicVersion)}
  snapshot() {
    const conflicts=[]
    for(const [id,tips] of this.tips)if(tips.length>1)conflicts.push({id,options:tips.map(publicVersion)})
    return {space:this.space,root:this.root,device:this.device,stamp:this.stamp,rows:this.rows(),issues:this.issues.slice(0,50),
      count:this.ops.length,conflicts,log:this.ops.slice(0,250).map(op=>({
        id:op.id,at:op.at,device:op.device,label:op.label,ids:op.changes.map(c=>c.id)
      }))}
  }
  async commit(changes,label,resolve=false){
    return this.enqueue(async()=>{await this.refresh();return this._save(changes,label,resolve)})
  }
  async _save(changes,label,resolve=false){
    if(this.issues.length)throw Error('存在未同步或损坏的记录，已暂停写入。请先完成同步并刷新')
    if(!Array.isArray(changes)||!changes.length)throw Error('没有更改')
    const used=new Set()
    const newOp={format:fmt,space:this.space,id:randomUUID(),at:new Date().toISOString(),device:this.device,
      label:String(label||'更新记录').slice(0,200),changes:[]}
    for(const c of changes){
      const id=c.id||c.data?.id
      if(!idOk(id)||used.has(id))throw Error('记录标识重复或无效')
      used.add(id)
      const parents=this.heads(id)
      if(!same(parents,[...(c.heads||c.data?._heads||[])].sort()))throw Error('这条记录已在别处更新。请保留你的输入，刷新后重新核对')
      if(parents.length>1&&!resolve)throw Error('存在多个离线版本，请先在同步中心处理冲突')
      const data=c.data==null?null:validate(clean(c.data))
      if(data&&data.id!==id)throw Error('记录编号不一致')
      if(data&&this.row(id)&&this.row(id).kind!==data.kind)throw Error('不能更改记录类型')
      if(!parents.length&&!data)throw Error('原记录已不存在')
      if(!resolve&&same(data,clean(this.row(id))))continue
      newOp.changes.push({id,parents,data})
    }
    if(!newOp.changes.length)return this.snapshot()
    if(newOp.changes.some(c=>c.data?.kind==='note'))require('./knowledge.cjs').validateTree(this.rows(),newOp.changes)
    const bytes=envelope(newOp)
    if(Buffer.byteLength(bytes)>16*1024*1024)throw Error('这批记录过大，请分批保存')
    const name=newOp.id+'.json'
    await publish(path.join(this.dir,name),bytes)
    await this.refresh()
    if(!this.entries.has(name)) throw Error('无法确认修订已写入，请查看同步中心')
    return this.snapshot()
  }
}
module.exports={Store,probe,validate,clean,idOk,kinds,decode}
