'use strict'
// 网盘备份管理：账号授权、备份目标、密钥解锁、定时任务、进度通知。只在主进程运行。
const fsp=require('node:fs/promises'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const engine=require('./engine.cjs'),C=require('./crypto.cjs')
const {CloudError}=require('./http.cjs')
const INTERVALS={'6h':6*3600e3,daily:24*3600e3,weekly:7*24*3600e3}
const PROVIDERS={
  webdav:{title:'WebDAV 网盘',load:()=>require('./providers/webdav.cjs'),needs:[]},
  baidu:{title:'百度网盘',load:()=>require('./providers/baidu.cjs'),needs:['appKey','secretKey','appName']},
  gdrive:{title:'Google Drive',load:()=>require('./providers/gdrive.cjs'),needs:['clientId','clientSecret']},
  local:{title:'本机或同步文件夹',load:()=>require('./providers/local.cjs'),needs:[]}
}
async function readCredentials(dir){
  const file=(process.env.MULU_TEST_DATA&&process.env.MULU_CLOUD_CREDENTIALS)||path.join(dir,'cloud-credentials.json')
  try{return JSON.parse(await fsp.readFile(file,'utf8'))}catch{return {}}
}
async function readTestEndpoints(){
  if(!process.env.MULU_TEST_DATA||!process.env.MULU_CLOUD_ENDPOINTS)return {}
  const raw=process.env.MULU_CLOUD_ENDPOINTS
  try{return raw.trim().startsWith('{')?JSON.parse(raw):JSON.parse(await fsp.readFile(raw,'utf8'))}catch{return {}}
}
function createCloud({profile,appDir,safeStorage,shell,fetch,getStore,isDemo=()=>false,prefs,savePrefs,send,notify,version,device}){
  const home=path.join(profile,'云备份'),tmpDir=path.join(home,'临时'),cacheDir=path.join(home,'缓存'),vaultFile=path.join(home,'本机凭据.json')
  let builtinCredentials={},testEndpoints={},vault={accounts:{},keys:{},credentials:{}},job=null,auth=null,timer=null,lastRestored=''
  const unlocked=new Map()
  const secure=()=>safeStorage.isEncryptionAvailable()
  const encrypt=obj=>safeStorage.encryptString(JSON.stringify(obj)).toString('base64')
  const decrypt=s=>JSON.parse(safeStorage.decryptString(Buffer.from(s,'base64')))
  async function saveVault(){
    await fsp.mkdir(home,{recursive:true})
    const tmp=vaultFile+'.'+randomUUID()+'.tmp'
    await fsp.writeFile(tmp,JSON.stringify(vault,null,2));await fsp.rename(tmp,vaultFile)
  }
  const hasAll=(id,c)=>PROVIDERS[id].needs.every(k=>typeof c?.[k]==='string'&&c[k].trim())
  function customCreds(id){
    const box=vault.credentials?.[id]
    if(!box)return null
    try{return decrypt(box)}catch{return null}
  }
  function credsFor(id){
    const custom=customCreds(id)
    if(custom&&hasAll(id,custom))return custom
    return builtinCredentials[id]||{}
  }
  function credSource(id){
    if(id==='local'||id==='webdav')return 'builtin'
    const custom=customCreds(id)
    if(custom&&hasAll(id,custom))return 'custom'
    if(hasAll(id,builtinCredentials[id]))return 'builtin'
    return 'none'
  }
  const endpointsFor=id=>testEndpoints[id]||undefined
  const accountKey=a=>a.provider+':'+a.id
  function accounts(){
    const out=[]
    for(const [key,box] of Object.entries(vault.accounts))try{
      const a=decrypt(box)
      out.push({key,provider:a.provider,name:a.name,id:a.id,...(a.provider==='webdav'?{url:a.extra?.url||a.tokens?.url||'',folder:a.extra?.folder??a.tokens?.folder??'',username:a.extra?.username||''}:{})})
    }catch{}
    return out
  }
  function account(key){
    const box=vault.accounts[key]
    if(!box)throw new CloudError('auth','网盘账号未连接或已移除，请重新连接')
    try{return decrypt(box)}catch{throw new CloudError('auth','本机保存的网盘授权无法读取，请重新连接')}
  }
  async function storeAccount(a){
    if(!secure())throw Error('Windows 凭据加密不可用，无法安全保存网盘授权')
    vault.accounts[accountKey(a)]=encrypt(a);await saveVault();return accountKey(a)
  }
  const config=space=>({interval:'daily',keep:30,scope:'all',...(prefs().cloud?.[space]||{})})
  async function setConfig(space,patch){
    const p=prefs();p.cloud={...(p.cloud||{}),[space]:{...config(space),...patch}};await savePrefs()
  }
  function provider(target){
    if(!target?.provider)throw new CloudError('config','请先选择备份位置')
    const def=PROVIDERS[target.provider]
    if(!def)throw new CloudError('config','未知的备份位置')
    const mod=def.load()
    if(target.provider==='local')return mod.create({root:target.root})
    const key=target.account
    const ep=endpointsFor(target.provider)
    return mod.create({fetch,credentials:credsFor(target.provider),account:account(key),endpoints:ep,
      ...(ep?{retryDelay:20}:{}),
      saveAccount:async a=>{vault.accounts[key]=encrypt({...a});await saveVault()}})
  }
  const available=id=>hasAll(id,credsFor(id))
  async function keysFor(space){
    if(unlocked.has(space))return unlocked.get(space)
    const box=vault.keys[space]
    if(box)try{const k=C.fromMaster(decrypt(box).master);unlocked.set(space,k);return k}catch{}
    return null
  }
  function ctx(space,target,keys,signal,progress){
    return {provider:provider(target),keys,space,tmpDir,cacheDir,signal,progress}
  }
  function message(e){
    if(e?.code==='cancel')return '已取消'
    if(e?.code==='auth')return e.message+'。请在「网盘与备份」里重新连接账号'
    return e?.message||String(e)
  }
  let lastSent=0
  function progress(state){
    if(!job)return
    job.state=state
    const now=Date.now()
    if(now-lastSent>200||state.phase==='done'){lastSent=now;send('cloud-progress',{type:job.type,space:job.space,...state})}
  }
  function start(type,space,run){
    if(job)throw Error('已有'+(job.type==='backup'?'备份':job.type==='restore'?'恢复':'核验')+'任务正在进行')
    const controller=new AbortController()
    job={type,space,controller,state:{phase:'start'},started:Date.now()}
    const current=job
    const promise=(async()=>{
      try{
        const result=await run(controller.signal)
        send('cloud-done',{type,space,ok:true,result})
        return result
      }catch(e){
        send('cloud-done',{type,space,ok:false,error:message(e),code:e?.code})
        throw e
      }finally{if(job===current)job=null}
    })()
    promise.catch(()=>{})
    return promise
  }
  async function runBackup(space,{auto=false}={}){
    const c=config(space)
    const keys=await keysFor(space)
    if(!keys)throw Error('请先输入备份密码解锁')
    return start('backup',space,async signal=>{
      const store=getStore()
      try{
        if(store.space!==space)throw Error('工作区已切换')
        await store.refresh(true)
        if(store.issues.length)throw Error('工作区记录尚未同步完整，暂不备份')
        const r=await engine.backup(ctx(space,c.target,keys,signal,progress),{root:store.root,scope:c.scope,device:device(),version,keep:c.keep,label:path.basename(store.root)})
        await setConfig(space,{last:{at:new Date().toISOString(),ok:true,auto,snapshot:r.snapshot,files:r.files,bytes:r.bytes,uploaded:r.uploaded,changed:r.changed,warnings:r.warnings.length,warningList:r.warnings.slice(0,20),seconds:r.seconds}})
        return r
      }catch(e){
        if(e?.code!=='cancel'){
          await setConfig(space,{last:{...(config(space).last||{}),failedAt:new Date().toISOString(),ok:false,auto,error:message(e)}})
          if(auto)notify('木录 · 网盘备份未完成',message(e))
        }
        throw e
      }
    })
  }
  function due(space){
    const c=config(space),every=INTERVALS[c.interval]
    if(!every||!c.target)return false
    const okAt=Date.parse(c.last?.ok?c.last.at:c.last?.at||0)||0,failAt=Date.parse(c.last?.failedAt||0)||0
    if(Date.now()-okAt<every)return false
    return Date.now()-failAt>=Math.min(every,3600e3)
  }
  async function tick(){
    try{
      const store=getStore()
      if(job||!store||isDemo()||!due(store.space)||!await keysFor(store.space))return
      await runBackup(store.space,{auto:true})
    }catch{}
  }
  function status(space){
    const c=config(space)
    return {
      providers:Object.entries(PROVIDERS).map(([id,d])=>{
        const eff=credsFor(id)
        return {id,title:d.title,available:hasAll(id,eff),source:credSource(id),appName:id==='baidu'?(eff.appName||''):''}
      }),
      accounts:accounts(),secure:secure(),demo:isDemo(),
      config:{target:c.target||null,interval:c.interval,keep:c.keep,scope:c.scope,last:c.last||null,remember:!!vault.keys[space]},
      unlocked:unlocked.has(space)||!!vault.keys[space],
      job:job&&{type:job.type,space:job.space,state:job.state,started:job.started},
      auth:auth&&{provider:auth.provider,info:auth.info}
    }
  }
  async function qrData(url){
    try{
      const res=await fetch(url,{signal:AbortSignal.timeout(15000)})
      const type=res.headers.get('content-type')||'image/png'
      if(!res.ok||!type.startsWith('image/'))return null
      return 'data:'+type+';base64,'+Buffer.from(await res.arrayBuffer()).toString('base64')
    }catch{return null}
  }
  async function authStart(id){
    if(!PROVIDERS[id]||id==='local'||id==='webdav')throw Error('该位置不需要 OAuth 登录')
    if(!available(id))throw Error(PROVIDERS[id].title+' 的应用凭据尚未配置。可在下方「应用凭据设置」中填写，或先使用「本机或同步文件夹」')
    if(!secure())throw Error('Windows 凭据加密不可用，无法安全保存网盘授权')
    auth?.controller.abort()
    const mod=PROVIDERS[id].load(),controller=new AbortController(),creds=credsFor(id),endpoints=endpointsFor(id)
    const current={provider:id,controller,info:null}
    auth=current
    if(id==='baidu'){
      const p=await mod.beginAuth({fetch,credentials:creds,endpoints,signal:controller.signal})
      current.info={kind:'qr',userCode:p.userCode,verificationUrl:p.verificationUrl,qr:await qrData(p.qrcodeUrl),expiresAt:Date.now()+p.expiresIn*1000}
      current.wait=(async()=>{
        let interval=endpoints?0.05:Math.max(2,p.interval||5)
        while(Date.now()<current.info.expiresAt){
          await new Promise((ok,fail)=>{const t=setTimeout(ok,interval*1000);controller.signal.addEventListener('abort',()=>{clearTimeout(t);fail(new CloudError('cancel','已取消登录'))},{once:true})})
          const r=await mod.pollAuth({fetch,credentials:creds,endpoints,deviceCode:p.deviceCode,signal:controller.signal})
          if(r.status==='ok')return r.account
          if(r.status==='slow')interval=endpoints?0.08:interval+5
          if(r.status==='denied')throw Error('已在百度网盘页面拒绝授权')
          if(r.status==='expired')break
        }
        throw Error('二维码已过期，请重新连接')
      })()
    }else{
      let resolveUrl
      const urlReady=new Promise(r=>{resolveUrl=r})
      current.info={kind:'browser',authUrl:''}
      current.wait=mod.authorize({
        fetch,credentials:creds,endpoints,
        openExternal:url=>{
          current.info={kind:'browser',authUrl:url}
          resolveUrl(url)
          if(!(process.env.MULU_TEST_DATA&&process.env.MULU_CLOUD_NO_BROWSER==='1'))return shell.openExternal(url)
        },
        signal:controller.signal
      })
      current.wait.catch(()=>{resolveUrl('')})
      await Promise.race([urlReady,new Promise(r=>setTimeout(r,1500))])
    }
    current.wait.catch(()=>{})
    return current.info
  }
  async function authWait(){
    const current=auth
    if(!current)throw Error('没有进行中的登录')
    try{
      const a=await current.wait
      const key=await storeAccount(a)
      return {key,name:a.name,provider:a.provider}
    }finally{if(auth===current)auth=null}
  }
  async function unlock(space,{password,remember}){
    const c=config(space)
    const p=provider(c.target)
    let repo=await engine.readRepo(p,space,tmpDir),keys,created=false
    if(repo)keys=await C.unlock(repo,password)
    else{C.checkPassword(password);({repo,keys}=await engine.initRepo(p,space,password,tmpDir));created=true}
    unlocked.set(space,keys)
    if(remember){
      if(!secure())throw Error('Windows 凭据加密不可用，无法在本机记住密码')
      vault.keys[space]=encrypt({master:keys.master.toString('hex')})
    }else delete vault.keys[space]
    await saveVault()
    return {created}
  }
  async function restoreTarget(space,a){
    const target=a.target||config(space).target
    const targetSpace=a.space||space
    if(a.target||targetSpace!==space||a.password){
      const p=provider(target)
      const repo=await engine.readRepo(p,targetSpace,tmpDir)
      if(!repo)throw Error('网盘上找不到该工作区的备份')
      const keys=a.password?await C.unlock(repo,a.password):(targetSpace===space&&!a.target?await keysFor(space):null)
      if(!keys)throw Error('请输入备份密码')
      return {target,keys,space:targetSpace}
    }
    const keys=await keysFor(space)
    if(!keys)throw Error('请先输入备份密码解锁')
    return {target,keys,space}
  }
  return {
    async init(){
      builtinCredentials=await readCredentials(appDir)
      testEndpoints=await readTestEndpoints()
      try{vault={accounts:{},keys:{},credentials:{},...JSON.parse(await fsp.readFile(vaultFile,'utf8'))}}catch{}
      await fsp.rm(tmpDir,{recursive:true,force:true}).catch(()=>{})
      clearInterval(timer)
      setTimeout(tick,90e3).unref?.()
      timer=setInterval(tick,5*60e3);timer.unref?.()
    },
    busy:()=>!!job,
    lastRestored:()=>lastRestored,
    cancelAll(){job?.controller.abort();auth?.controller.abort()},
    async handle(a,{space,chooseFolder,confirm}){
      const op=a.op
      switch(op){
        case 'status':return status(space)
        case 'saveCredentials':{
          const id=a.provider
          if(!PROVIDERS[id]||id==='local'||id==='webdav')throw Error('无效的网盘类型')
          if(!secure())throw Error('Windows 凭据加密不可用，无法安全保存凭据')
          const clean={}
          for(const k of PROVIDERS[id].needs){
            const v=String(a.credentials?.[k]||'').trim()
            if(!v)throw Error('请完整填写所有凭据字段')
            clean[k]=v
          }
          vault.credentials={...(vault.credentials||{}),[id]:encrypt(clean)}
          await saveVault()
          return status(space)
        }
        case 'clearCredentials':{
          if(vault.credentials?.[a.provider]){delete vault.credentials[a.provider];await saveVault()}
          return status(space)
        }
        case 'authStart':return authStart(a.provider)
        case 'authWait':return authWait()
        case 'authCancel':auth?.controller.abort();auth=null;return status(space)
        case 'webdavConnect':{
          if(!secure())throw Error('Windows 凭据加密不可用，无法安全保存 WebDAV 密码')
          const mod=PROVIDERS.webdav.load()
          const acc=await mod.connect({fetch,url:a.url,username:a.username,password:a.password,folder:a.folder,label:a.label})
          const key=await storeAccount(acc)
          return {key,name:acc.name,provider:'webdav',status:status(space)}
        }
        case 'disconnect':{
          const used=Object.entries(prefs().cloud||{}).filter(([,c])=>c.target?.account===a.key).length
          if(!await confirm('断开网盘账号','从这台电脑移除此账号的授权？',(used?'有 '+used+' 个工作区使用它备份，断开后自动备份会暂停。':'')+'\n网盘上已有的备份不会删除。','断开'))return status(space)
          delete vault.accounts[a.key];await saveVault();return status(space)
        }
        case 'pickFolder':{
          const root=await chooseFolder('选择存放木录备份的文件夹')
          return root?{provider:'local',root}:null
        }
        case 'target':{
          let target
          if(a.provider==='local'){
            const root=a.root||await chooseFolder('选择备份目录（可选移动硬盘、NAS 或网盘的同步文件夹）')
            if(!root)return status(space)
            target={provider:'local',root}
          }else{
            account(a.account)
            if(!a.account.startsWith(a.provider+':'))throw Error('账号与网盘不匹配')
            target={provider:a.provider,account:a.account}
          }
          const old=config(space).target
          if(JSON.stringify(old)!==JSON.stringify(target)){unlocked.delete(space);delete vault.keys[space];await saveVault()}
          await setConfig(space,{target,last:null})
          return status(space)
        }
        case 'probe':{
          const c=config(space),p=provider(a.target||c.target)
          const [info,repo]=await Promise.all([p.info().catch(e=>({error:message(e)})),engine.readRepo(p,space,tmpDir).catch(e=>({error:message(e)}))])
          if(repo?.error)throw Error(repo.error)
          return {info,exists:!!repo,created:repo?.created||null}
        }
        case 'unlock':return {...await unlock(space,a),status:status(space)}
        case 'lock':unlocked.delete(space);delete vault.keys[space];await saveVault();return status(space)
        case 'settings':{
          const patch={}
          if(a.interval in INTERVALS||a.interval==='off')patch.interval=a.interval
          if(Number.isInteger(a.keep)&&a.keep>=1&&a.keep<=365)patch.keep=a.keep
          if(['all','records'].includes(a.scope))patch.scope=a.scope
          await setConfig(space,patch);return status(space)
        }
        case 'password':{
          const keys=await keysFor(space),c=config(space),p=provider(c.target)
          if(!keys)throw Error('请先解锁')
          const repo=await engine.readRepo(p,space,tmpDir)
          await C.unlock(repo,a.old)
          await engine.changePassword(p,repo,keys,a.password,tmpDir)
          return status(space)
        }
        case 'run':{runBackup(space).catch(()=>{});return status(space)}
        case 'cancel':job?.controller.abort();return status(space)
        case 'snapshots':{
          const {target,keys,space:s}=await restoreTarget(space,a)
          return engine.snapshots(ctx(s,target,keys))
        }
        case 'repos':return engine.listRepos(provider(a.target||config(space).target))
        case 'verify':{
          const {target,keys,space:s}=await restoreTarget(space,a)
          start('verify',s,signal=>engine.verify(ctx(s,target,keys,signal,progress),{snapshot:a.snapshot})).catch(()=>{})
          return status(space)
        }
        case 'restore':{
          const {target,keys,space:s}=await restoreTarget(space,a)
          const folder=await chooseFolder('选择一个空文件夹，备份会恢复到这里')
          if(!folder)return null
          if((await fsp.readdir(folder)).length)throw Error('请选择空文件夹，避免覆盖已有文件')
          start('restore',s,async signal=>{
            const res=await engine.restore(ctx(s,target,keys,signal,progress),{snapshot:a.snapshot,target:folder,only:a.only})
            lastRestored=folder
            return res
          }).catch(()=>{})
          return {folder,status:status(space)}
        }
        default:throw Error('未识别的备份操作')
      }
    }
  }
}
module.exports={createCloud,readCredentials,PROVIDERS}
