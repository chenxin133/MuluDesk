'use strict'
const native=require('node:fs')
const {resolveIn,base,parent,batch}=require('./paths.cjs')
const {capture,working,AUTO_LIMIT}=require('./revisions.cjs')
const signature=f=>f.missing?'missing':[f.mtime,f.ctime,f.size].join('/')

// Watch containing directories because Word, Excel and many editors replace the file on save.
// Polling also covers silent sync providers, directory replacement and edits made while closed.
class RevisionMonitor{
  constructor(store,notify=()=>{},{delay=750,poll=12000}={}){
    this.s=store;this.notify=notify;this.delay=delay
    this.folders=new Map();this.rows=new Map();this.timers=new Map();this.seen=new Map();this.errors=new Map();this.inFlight=new Set()
    this.poll=setInterval(()=>this.check(),poll);this.poll.unref()
    this.sync()
    this.check()
  }
  sync(){
    if(this.stopped)return
    const rows=this.s.rows().filter(r=>r.kind==='fileRevision'&&r.tracking&&r._heads.length===1)
    this.rows=new Map(rows.map(r=>[r.id,r]))
    const folders=new Map()
    for(const r of rows){
      const dir=parent(r.path)
      if(!folders.has(dir))folders.set(dir,new Map())
      folders.get(dir).set(base(r.path).toLowerCase(),r.id)
    }
    for(const [dir,item] of this.folders)if(!folders.has(dir)){
      item.watcher?.close();this.folders.delete(dir)
    }
    for(const [dir,files] of folders){
      if(this.folders.has(dir)){this.folders.get(dir).files=files;continue}
      if(this.folders.size>=192)break
      const item={files}
      this.folders.set(dir,item)
      const remove=()=>{item.watcher?.close();if(this.folders.get(dir)===item)this.folders.delete(dir)}
      resolveIn(this.s.root,dir).then(folder=>{
        if(this.stopped||this.folders.get(dir)!==item)return
        item.watcher=native.watch(folder,{persistent:false},(_evt,file)=>{
          if(!file){for(const id of item.files.values())this.schedule(id);return}
          const id=item.files.get(String(file).toLowerCase())
          if(id)this.schedule(id)
        }).on('error',remove)
      }).catch(remove)
    }
  }
  schedule(id){
    if(this.stopped)return
    clearTimeout(this.timers.get(id))
    const timer=setTimeout(()=>{this.timers.delete(id);this.record(id)},this.delay)
    timer.unref()
    this.timers.set(id,timer)
  }
  record(id){
    const task=this.inspect(id,true)
    this.inFlight.add(task)
    task.finally(()=>this.inFlight.delete(task))
    return task
  }
  async flush(){
    // Drain already signalled saves before the app switches to a different workspace or exits.
    const pending=[...this.timers.keys()]
    for(const timer of this.timers.values())clearTimeout(timer)
    this.timers.clear()
    await Promise.allSettled([...this.inFlight,...pending.map(id=>this.record(id))])
    await this.s.serial
  }
  async inspect(id,force=false){
    const r=this.rows.get(id)
    if(!r||this.stopped)return
    try{
      const disk=await working(this.s,r.path,false)
      const stamp=r._heads[0]+':'+signature(disk)
      if(!force&&(signature(disk)===signature(r)||this.seen.get(id)===stamp))return
      if(!force){if(!this.timers.has(id))this.schedule(id);return}
      if(disk.size>AUTO_LIMIT)throw Error('超过 128 MB，请手动保存版本')
      if(this.stopped||this.rows.get(id)?.path!==r.path)return
      const updated=await capture(this.s,r.path,{id,auto:true,knownOnly:true,allowMissing:true,fromWatch:true,
        source:'external',label:r.missing?'文件重新出现':'检测到文件修改'})
      this.seen.set(id,stamp);this.errors.delete(id)
      if(!this.stopped&&updated&&updated._heads[0]!==r._heads[0]){
        this.sync();this.notify({path:updated.path,id})
      }
    }catch(e){
      if(!this.stopped&&this.errors.get(id)!==e.message){
        this.errors.set(id,e.message);this.notify({path:r.path,error:e.message,id})
      }
    }
  }
  async check(){
    if(this.stopped||this.checking)return
    this.checking=true
    try{
      this.sync()
      await batch([...this.rows.keys()],4,id=>this.inspect(id))
    }finally{this.checking=false}
  }
  close(){
    this.stopped=true
    clearInterval(this.poll)
    for(const t of this.timers.values())clearTimeout(t)
    for(const item of this.folders.values())item.watcher?.close()
    this.timers.clear();this.folders.clear()
  }
}
module.exports={RevisionMonitor}
