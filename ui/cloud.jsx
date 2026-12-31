import React,{useEffect,useState,useCallback,useRef} from 'react'
import {useApp,time,size,Btn,Badge,Msg,Modal,Icon,Tabs,Field,Check,Select,Progress,Blank,Loader,cx} from './kit'

const providerMeta={
  webdav:{title:'WebDAV 网盘',icon:'Server',desc:'免开发者认证。支持坚果云、群晖 NAS、Nextcloud，以及 OpenList / AList 挂载的百度和夸克网盘'},
  baidu:{title:'百度网盘',icon:'Cloud',desc:'扫码登录，加密备份到「我的应用数据/<应用名>/木录备份」'},
  gdrive:{title:'Google Drive',icon:'HardDrive',desc:'浏览器登录，仅申请 drive.file 权限，备份到「木录备份」'},
  local:{title:'本机或同步文件夹',icon:'FolderSync',desc:'备份到移动硬盘、NAS，或百度网盘客户端的同步空间与自动备份目录'}
}
const webdavPresets=[
  {id:'jianguoyun',name:'坚果云',url:'https://dav.jianguoyun.com/dav/木录备份',folder:'',label:'坚果云',
    hint:'请先在坚果云网页端新建对应文件夹（如「木录备份」），并在坚果云「账户信息 → 安全选项 → 第三方应用管理」生成专用应用密码填入下方，不要直接填账号登录密码。'},
  {id:'openlist',name:'OpenList / AList',url:'http://127.0.0.1:5244/dav/百度网盘',folder:'木录备份',label:'OpenList 百度网盘',
    hint:'先在本机或服务器通过 OpenList / AList 挂载百度网盘、夸克网盘等，再把挂载路径（如 /dav/百度网盘 或 /dav/夸克网盘）与 OpenList 账号密码填到这里。'},
  {id:'nas',name:'NAS / Nextcloud',url:'https://',folder:'木录备份',label:'私有云 WebDAV',
    hint:'填写群晖 WebDAV Server、Nextcloud、OwnCloud 或飞牛/极空间等提供的完整 WebDAV 地址与账号密码，支持 Basic 与 Digest 认证。'},
  {id:'custom',name:'自定义',url:'',folder:'木录备份',label:'',
    hint:'支持任意标准 WebDAV 服务。所有备份内容与文件名均在上传前完成 AES-256 加密，服务端无法查看明文。'}
]
const intervalLabels={off:'关闭','6h':'每 6 小时',daily:'每天',weekly:'每周'}
const phaseLabels={start:'准备中…',scan:'正在扫描工作区…',upload:'正在加密并上传增量数据…',manifest:'正在写入加密备份清单…',prune:'正在按保留份数清理旧备份…',download:'正在下载并解密校验…',verify:'正在核验云端加密对象…',done:'已完成'}

function targetLabel(target,accounts){
  if(!target)return '尚未配置'
  if(target.provider==='local')return '本机目录 · '+target.root
  const a=accounts.find(x=>x.key===target.account)
  const title=providerMeta[target.provider]?.title||target.provider
  return title+' · '+(a?.name||target.account.split(':').slice(1).join(':')||'已断开')
}

function AuthModal({provider,info,onSuccess}){
  const {call,close,msg}=useApp()
  const [err,setErr]=useState('')
  const [left,setLeft]=useState(()=>info.expiresAt?Math.max(0,Math.ceil((info.expiresAt-Date.now())/1000)):0)
  const doneRef=useRef(false)
  useEffect(()=>{
    let alive=true
    call('cloud',{op:'authWait'}).then(res=>{
      if(!alive)return
      doneRef.current=true
      msg('已连接 '+(providerMeta[provider]?.title||provider)+'：'+res.name)
      onSuccess(res)
      close()
    }).catch(e=>{
      if(!alive||doneRef.current)return
      if(!/已取消/.test(e.message))setErr(e.message)
    })
    return ()=>{alive=false;if(!doneRef.current)call('cloud',{op:'authCancel'}).catch(()=>{})}
  },[])
  useEffect(()=>{
    if(!info.expiresAt)return
    const t=setInterval(()=>setLeft(Math.max(0,Math.ceil((info.expiresAt-Date.now())/1000))),1000)
    return ()=>clearInterval(t)
  },[info.expiresAt])
  const cancel=()=>{doneRef.current=true;call('cloud',{op:'authCancel'}).catch(()=>{});close()}
  const title='连接 '+(providerMeta[provider]?.title||provider)
  return <Modal title={title} width={480} onClose={cancel} footer={<Btn onClick={cancel}>取消</Btn>}>
    <div className="flow">
      {err&&<Msg tone="warning" icon="TriangleAlert">{err}</Msg>}
      {info.kind==='qr'?<div className="cloud-qr-wrap">
        {info.qr?<img src={info.qr} alt="百度网盘授权二维码" className="cloud-qr"/>:
          <Msg>未能直接显示二维码图片，请点击下方按钮在浏览器输入授权码完成登录。</Msg>}
        <div><small>使用手机百度网盘扫码，或打开授权页输入下方授权码</small></div>
        <div className="row gap8">
          <span className="cloud-code">{info.userCode}</span>
          <Btn small icon="Copy" onClick={async()=>{await call('clipboard',{text:info.userCode});msg('已复制授权码')}}>复制</Btn>
        </div>
        <div className="row gap8 wrap" style={{justifyContent:'center'}}>
          {info.verificationUrl&&<Btn small icon="ExternalLink" onClick={()=>call('url',{url:info.verificationUrl})}>在浏览器打开授权页</Btn>}
        </div>
        {!err&&<div className="row gap6 muted"><Icon name="LoaderCircle" size={14} className="spin"/><span>正在等待确认授权{left>0?'（剩余 '+left+' 秒）':''}…</span></div>}
      </div>:<div className="flow">
        <div className="row gap8"><Icon name="LoaderCircle" size={18} className="spin"/><b>请在系统浏览器中完成 Google 登录授权</b></div>
        <p className="muted">木录只申请 <span className="mono">drive.file</span> 最小权限，仅能读写木录自己创建的「木录备份」文件夹，无法读取你的其他云端硬盘文件。</p>
        {info.authUrl&&<div className="row gap8 wrap">
          <Btn icon="ExternalLink" onClick={()=>call('url',{url:info.authUrl})}>重新打开浏览器</Btn>
          <Btn icon="Copy" onClick={async()=>{await call('clipboard',{text:info.authUrl});msg('已复制登录链接')}}>复制登录链接</Btn>
        </div>}
        <Msg>若浏览器未能打开 Google 页面，请检查系统代理或网络设置，也可以复制链接到已开启代理的浏览器打开。</Msg>
      </div>}
    </div>
  </Modal>
}

function UnlockModal({exists,created,onDone}){
  const {call,close,msg}=useApp()
  const [password,setPassword]=useState('')
  const [confirm,setConfirm]=useState('')
  const [remember,setRemember]=useState(true)
  const [busy,setBusy]=useState(false)
  const [err,setErr]=useState('')
  async function submit(){
    setErr('')
    if([...password].length<8)return setErr('备份密码至少需要 8 位字符')
    if(!exists&&password!==confirm)return setErr('两次输入的密码不一致')
    setBusy(true)
    try{
      const res=await call('cloud',{op:'unlock',password,remember})
      msg(res.created?'已初始化加密备份并解锁':'加密备份已解锁')
      onDone(res.status)
      close()
    }catch(e){setErr(e.message)}finally{setBusy(false)}
  }
  return <Modal title={exists?'解锁加密备份':'设置备份加密密码'} width={480} onSubmit={submit} footer={<><Btn onClick={close}>取消</Btn><Btn kind="primary" disabled={busy||!password} onClick={submit}>{busy?'处理中…':exists?'解锁':'确认并初始化'}</Btn></>}>
    <div className="flow">
      {err&&<Msg tone="warning" icon="TriangleAlert">{err}</Msg>}
      {exists?<Msg icon="Lock">检测到该位置已有此工作区的加密备份{created?'（创建于 '+time(created,true)+'）':''}。请输入当时设置的备份密码解锁。</Msg>:
        <Msg tone="warning" icon="ShieldAlert">所有文件与文件名在上传前都会用 AES-256 加密，网盘方无法查看内容。密码不会上传到网盘，请务必牢记或记录在密码管理器中，遗忘后将无法恢复备份。</Msg>}
      <Field label="备份密码" hint="至少 8 位，建议包含字母和数字"><input type="password" autoFocus value={password} onChange={e=>setPassword(e.target.value)} placeholder="输入备份密码"/></Field>
      {!exists&&<Field label="确认密码"><input type="password" value={confirm} onChange={e=>setConfirm(e.target.value)} placeholder="再次输入同一密码"/></Field>}
      <Check value={remember} onChange={setRemember}>在这台电脑记住密码（使用 Windows 凭据加密保存，定时自动备份需要开启）</Check>
    </div>
  </Modal>
}

function ChangePasswordModal({onDone}){
  const {call,close,msg}=useApp()
  const [old,setOld]=useState(''),[password,setPassword]=useState(''),[confirm,setConfirm]=useState('')
  const [busy,setBusy]=useState(false),[err,setErr]=useState('')
  async function submit(){
    setErr('')
    if([...password].length<8)return setErr('新密码至少 8 位')
    if(password!==confirm)return setErr('两次输入的新密码不一致')
    setBusy(true)
    try{
      const st=await call('cloud',{op:'password',old,password})
      msg('备份密码已更新')
      onDone(st);close()
    }catch(e){setErr(e.message)}finally{setBusy(false)}
  }
  return <Modal title="修改备份密码" width={460} onSubmit={submit} footer={<><Btn onClick={close}>取消</Btn><Btn kind="primary" disabled={busy||!old||!password} onClick={submit}>{busy?'更新中…':'确认修改'}</Btn></>}>
    <div className="flow">
      {err&&<Msg tone="warning" icon="TriangleAlert">{err}</Msg>}
      <Msg>修改密码只会重新加密云端主密钥，历史备份无需重新上传。在其他电脑恢复或解锁时请使用新密码。</Msg>
      <Field label="当前备份密码"><input type="password" autoFocus value={old} onChange={e=>setOld(e.target.value)}/></Field>
      <Field label="新密码（至少 8 位）"><input type="password" value={password} onChange={e=>setPassword(e.target.value)}/></Field>
      <Field label="确认新密码"><input type="password" value={confirm} onChange={e=>setConfirm(e.target.value)}/></Field>
    </div>
  </Modal>
}

function WebDavModal({onSuccess}){
  const {call,close,msg}=useApp()
  const [preset,setPreset]=useState('jianguoyun')
  const [url,setUrl]=useState(webdavPresets[0].url)
  const [username,setUsername]=useState('')
  const [password,setPassword]=useState('')
  const [folder,setFolder]=useState(webdavPresets[0].folder)
  const [label,setLabel]=useState(webdavPresets[0].label)
  const [busy,setBusy]=useState(false),[err,setErr]=useState('')
  const curPreset=webdavPresets.find(p=>p.id===preset)||webdavPresets[3]
  function applyPreset(id){
    setPreset(id);setErr('')
    const p=webdavPresets.find(x=>x.id===id)
    if(p){setUrl(p.url);setFolder(p.folder);setLabel(p.label)}
  }
  const plainHttp=(()=>{
    try{const u=new URL(url.trim());return u.protocol==='http:'&&!['127.0.0.1','localhost','::1'].includes(u.hostname)}catch{return false}
  })()
  async function submit(){
    setErr('');setBusy(true)
    try{
      const res=await call('cloud',{op:'webdavConnect',url,username,password,folder,label})
      msg('已连接 WebDAV：'+res.name)
      await onSuccess(res)
      close()
    }catch(e){setErr(e.message)}finally{setBusy(false)}
  }
  return <Modal title="添加 WebDAV 网盘服务" width={580} onSubmit={submit} footer={<>
    <Btn onClick={close}>取消</Btn>
    <Btn kind="primary" icon="Plug" disabled={busy||!url.trim()} onClick={submit}>{busy?'正在测试连接…':'测试并连接'}</Btn>
  </>}>
    <div className="flow">
      <Tabs value={preset} onChange={applyPreset} items={webdavPresets.map(p=>[p.id,p.name])}/>
      <Msg icon="Info">{curPreset.hint}</Msg>
      {err&&<Msg tone="warning" icon="TriangleAlert">{err}</Msg>}
      <Field label="WebDAV 地址（URL）" hint="需以 http:// 或 https:// 开头">
        <input value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://dav.jianguoyun.com/dav/木录备份 或 http://127.0.0.1:5244/dav/百度网盘"/>
      </Field>
      {plainHttp&&<Msg tone="warning" icon="ShieldAlert">当前是局域网或公网明文 HTTP 地址：备份数据本身仍会用 AES-256 加密，但若跨公网传输建议优先启用 HTTPS 以保护 WebDAV 登录密码。</Msg>}
      <div className="cloud-two-col">
        <Field label="用户名 / 邮箱"><input value={username} onChange={e=>setUsername(e.target.value)} placeholder="登录账号（匿名可留空）"/></Field>
        <Field label="密码 / 应用密码"><input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="密码或坚果云应用密码"/></Field>
      </div>
      <div className="cloud-two-col">
        <Field label="远程备份子目录（可选）" hint="留空则直接写入上方地址目录"><input value={folder} onChange={e=>setFolder(e.target.value)} placeholder="默认：木录备份"/></Field>
        <Field label="显示名称（可选）" hint="便于区分多个 WebDAV 位置"><input value={label} onChange={e=>setLabel(e.target.value)} placeholder="例如 坚果云 或 OpenList 百度网盘"/></Field>
      </div>
      <small className="muted">WebDAV 密码仅通过 Windows 凭据保护加密保存在本机，不会写入工作区目录。</small>
    </div>
  </Modal>
}

function CredentialsModal({providers,onSaved}){
  const {call,close,msg}=useApp()
  const [tab,setTab]=useState('baidu')
  const [baidu,setBaidu]=useState({appKey:'',secretKey:'',appName:providers.find(p=>p.id==='baidu')?.appName||''})
  const [gdrive,setGdrive]=useState({clientId:'',clientSecret:''})
  const [busy,setBusy]=useState(false),[err,setErr]=useState('')
  const cur=providers.find(p=>p.id===tab)
  async function save(){
    setErr('');setBusy(true)
    try{
      const st=await call('cloud',{op:'saveCredentials',provider:tab,credentials:tab==='baidu'?baidu:gdrive})
      msg((providerMeta[tab]?.title||tab)+' 应用凭据已加密保存')
      onSaved(st);close()
    }catch(e){setErr(e.message)}finally{setBusy(false)}
  }
  async function clear(){
    setErr('');setBusy(true)
    try{
      const st=await call('cloud',{op:'clearCredentials',provider:tab})
      msg('已清除自定义凭据')
      onSaved(st)
    }catch(e){setErr(e.message)}finally{setBusy(false)}
  }
  return <Modal title="网盘应用凭据设置" width={540} footer={<>
    {cur?.source==='custom'&&<Btn kind="ghost" className="red" disabled={busy} onClick={clear}>恢复默认/清除</Btn>}
    <span className="grow"/><Btn onClick={close}>关闭</Btn><Btn kind="primary" disabled={busy} onClick={save}>{busy?'保存中…':'加密保存凭据'}</Btn>
  </>}>
    <div className="flow">
      <div className="row spread wrap gap8">
        <Tabs value={tab} onChange={v=>{setTab(v);setErr('')}} items={[['baidu','百度网盘','Cloud'],['gdrive','Google Drive','HardDrive']]}/>
        <Badge tone={cur?.source==='none'?'amber':'green'}>{cur?.source==='custom'?'已用自定义凭据':cur?.source==='builtin'?'已内置木录凭据':'尚未配置'}</Badge>
      </div>
      {err&&<Msg tone="warning" icon="TriangleAlert">{err}</Msg>}
      {tab==='baidu'?<>
        <p className="muted">若当前版本未内置凭据，或你想使用自己的百度网盘开放平台应用，请在 <span className="mono">pan.baidu.com/union</span> 创建软件应用后填入以下三项。凭据仅以 Windows 加密方式保存在本机。</p>
        <Field label="AppKey"><input value={baidu.appKey} onChange={e=>setBaidu({...baidu,appKey:e.target.value})} placeholder="百度开放平台 AppKey"/></Field>
        <Field label="SecretKey"><input type="password" value={baidu.secretKey} onChange={e=>setBaidu({...baidu,secretKey:e.target.value})} placeholder="百度开放平台 SecretKey"/></Field>
        <Field label="应用名称（AppName）" hint="必须与开放平台控制台一致，备份会保存在「我的应用数据/<应用名>/木录备份」"><input value={baidu.appName} onChange={e=>setBaidu({...baidu,appName:e.target.value})} placeholder="例如 MuluDesk"/></Field>
      </>:<>
        <p className="muted">若当前版本未内置凭据，或你想使用自己的 Google Cloud 项目，请在 Google Cloud Console 启用 Google Drive API 并创建「桌面应用」OAuth 客户端 ID 后填入。</p>
        <Field label="客户端 ID（Client ID）"><input value={gdrive.clientId} onChange={e=>setGdrive({...gdrive,clientId:e.target.value})} placeholder="xxxx.apps.googleusercontent.com"/></Field>
        <Field label="客户端密钥（Client Secret）"><input type="password" value={gdrive.clientSecret} onChange={e=>setGdrive({...gdrive,clientSecret:e.target.value})} placeholder="GOCSPX-..."/></Field>
      </>}
    </div>
  </Modal>
}

function RestoreOtherModal({status,onStarted}){
  const {call,close,msg}=useApp()
  const defaultTarget=status.config.target||(status.accounts[0]?{provider:status.accounts[0].provider,account:status.accounts[0].key}:null)
  const [target,setTarget]=useState(defaultTarget)
  const [repos,setRepos]=useState(null),[loadingRepos,setLoadingRepos]=useState(false)
  const [pickedSpace,setPickedSpace]=useState(''),[password,setPassword]=useState('')
  const [snaps,setSnaps]=useState(null),[loadingSnaps,setLoadingSnaps]=useState(false)
  const [err,setErr]=useState('')

  const options=[
    ...status.accounts.map(a=>[a.key,(providerMeta[a.provider]?.title||a.provider)+' · '+a.name]),
    ...(target?.provider==='local'?[['local:'+target.root,'本机目录 · '+target.root]]:[])
  ]
  const curVal=target?(target.provider==='local'?'local:'+target.root:target.account):''

  async function scanRepos(t=target){
    if(!t)return
    setErr('');setLoadingRepos(true);setRepos(null);setPickedSpace('');setSnaps(null)
    try{
      const list=await call('cloud',{op:'repos',target:t})
      setRepos(list)
      if(list.length===1)setPickedSpace(list[0].space)
    }catch(e){setErr(e.message)}finally{setLoadingRepos(false)}
  }
  async function pickLocal(){
    const t=await call('cloud',{op:'pickFolder'})
    if(t){setTarget(t);scanRepos(t)}
  }
  async function loadSnaps(){
    if(!target||!pickedSpace||!password)return
    setErr('');setLoadingSnaps(true)
    try{
      setSnaps(await call('cloud',{op:'snapshots',target,space:pickedSpace,password}))
    }catch(e){setErr(e.message);setSnaps(null)}finally{setLoadingSnaps(false)}
  }
  async function doRestore(snapshot){
    setErr('')
    try{
      const res=await call('cloud',{op:'restore',target,space:pickedSpace,password,snapshot})
      if(res){msg('已开始下载恢复到 '+res.folder);onStarted(res.status);close()}
    }catch(e){setErr(e.message)}
  }

  return <Modal title="从网盘恢复备份（支持跨电脑恢复）" width={660} footer={<Btn onClick={close}>关闭</Btn>}>
    <div className="flow">
      <p className="muted">即使在新电脑上刚安装木录，只需连接同一个网盘账号（或选择存有备份的同步文件夹），输入当时的备份密码，即可把历史工作区完整恢复到空文件夹。</p>
      {err&&<Msg tone="warning" icon="TriangleAlert">{err}</Msg>}
      <div className="row wrap gap8">
        <Select style={{flex:'1 1 240px',minWidth:220}} value={curVal} placeholder="选择已连接的网盘账号…" options={options} onChange={v=>{
          if(v.startsWith('local:'))setTarget({provider:'local',root:v.slice(6)})
          else{const a=status.accounts.find(x=>x.key===v);if(a)setTarget({provider:a.provider,account:a.key})}
          setRepos(null);setSnaps(null);setPickedSpace('')
        }}/>
        <Btn small icon="FolderOpen" onClick={pickLocal}>选择本机备份目录</Btn>
        <Btn small kind="primary" icon="Search" disabled={!target||loadingRepos} onClick={()=>scanRepos()}>{loadingRepos?'查找中…':'查找备份'}</Btn>
      </div>
      {loadingRepos&&<Loader text="正在扫描网盘上的备份目录…"/>}
      {repos&&!repos.length&&<Blank icon="CloudOff" title="该位置下没有找到木录备份" hint="请确认选对了账号或文件夹（备份位于「木录备份」子目录下）。"/>}
      {repos&&repos.length>0&&<div className="flow">
        <Field label="1. 选择要恢复的工作区备份">
          <div className="flow" style={{gap:6}}>
            {repos.map(r=><button type="button" key={r.space} className={cx('cloud-repo-item',pickedSpace===r.space&&'selected')} onClick={()=>{setPickedSpace(r.space);setSnaps(null)}}>
              <Icon name={pickedSpace===r.space?'CircleCheck':'Circle'} size={15} color={pickedSpace===r.space?'var(--teal)':'var(--muted)'}/>
              <div className="grow">
                <b className="mono">{r.space.slice(0,18)}…</b>
                <small>共 {r.count} 份历史快照 · 最近备份 {time(r.lastAt,true)}</small>
              </div>
            </button>)}
          </div>
        </Field>
        {pickedSpace&&<Field label="2. 输入该备份的加密密码">
          <div className="row gap8">
            <input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="输入备份密码以读取快照列表" onKeyDown={e=>{if(e.key==='Enter')loadSnaps()}}/>
            <Btn kind="primary" disabled={!password||loadingSnaps} onClick={loadSnaps}>{loadingSnaps?'解密中…':'查看快照'}</Btn>
          </div>
        </Field>}
      </div>}
      {snaps&&<div className="panel">
        {!snaps.length?<Blank title="没有可恢复的快照"/>:snaps.map(s=><div className="cloud-snap-row" key={s.name}>
          <Icon name="History" size={16} color="var(--teal)"/>
          <div className="grow">
            <b>{time(s.at,true)}</b>
            <small>{s.device||'未知设备'} · {s.scope==='records'?'仅记录':'全部记录和资料'} · {s.files??'—'} 份文件（{size(s.bytes)}）</small>
          </div>
          <Btn small kind="primary" icon="Download" onClick={()=>doRestore(s.name)}>恢复到空文件夹</Btn>
        </div>)}
      </div>}
    </div>
  </Modal>
}

export function CloudBackup(){
  const {db,call,show,msg,switchSpace}=useApp()
  const [st,setSt]=useState(null)
  const [probe,setProbe]=useState(null)
  const [snaps,setSnaps]=useState(null)
  const [loadingSnaps,setLoadingSnaps]=useState(false)
  const [prog,setProg]=useState(null)
  const [verifyRes,setVerifyRes]=useState(null)
  const [restoreRes,setRestoreRes]=useState(null)
  const [keepInput,setKeepInput]=useState('30')
  const [connecting,setConnecting]=useState('')
  const topRef=useRef(null)

  const loadStatus=useCallback(async()=>{
    const s=await call('cloud',{op:'status'})
    setSt(s)
    setKeepInput(String(s.config.keep||30))
    if(s.job)setProg({type:s.job.type,space:s.job.space,...s.job.state})
    return s
  },[call])

  const loadProbeAndSnaps=useCallback(async(s)=>{
    if(!s?.config?.target){setProbe(null);setSnaps(null);return}
    call('cloud',{op:'probe'}).then(setProbe).catch(e=>setProbe({error:e.message}))
    if(s.unlocked){
      setLoadingSnaps(true)
      call('cloud',{op:'snapshots'}).then(setSnaps).catch(()=>setSnaps(null)).finally(()=>setLoadingSnaps(false))
    }else setSnaps(null)
  },[call])

  useEffect(()=>{
    let alive=true
    loadStatus().then(s=>{if(alive)loadProbeAndSnaps(s)}).catch(e=>msg(e.message,'bad'))
    return ()=>{alive=false}
  },[db.space])

  useEffect(()=>{
    const offP=window.mulu.onCloudProgress?.(data=>setProg(data))
    const offD=window.mulu.onCloudDone?.(async data=>{
      setProg(null)
      const s=await loadStatus().catch(()=>null)
      if(data.ok){
        if(data.type==='backup'){
          const r=data.result
          msg(`网盘备份完成 · 共 ${r.files} 份文件，本次增量上传 ${size(r.uploaded)}`)
          if(s)loadProbeAndSnaps(s)
        }else if(data.type==='verify'){
          setVerifyRes(data.result)
          topRef.current?.scrollIntoView?.({behavior:'smooth',block:'nearest'})
          msg(data.result.missing?'核验发现 '+data.result.missing+' 个缺失数据块':'核验通过：所有云端加密数据完整',data.result.missing?'bad':'good')
        }else if(data.type==='restore'){
          setRestoreRes(data.result)
          topRef.current?.scrollIntoView?.({behavior:'smooth',block:'nearest'})
          msg(data.result.errors?.length?'恢复完成，但有 '+data.result.errors.length+' 份文件校验失败':'已完整恢复 '+data.result.files+' 份文件',data.result.errors?.length?'bad':'good')
        }
      }else if(data.code!=='cancel'){
        msg((data.type==='backup'?'网盘备份失败：':data.type==='restore'?'恢复失败：':'核验失败：')+data.error,'bad')
      }else{
        msg('已取消当前网盘任务')
      }
    })
    return ()=>{offP?.();offD?.()}
  },[loadStatus,loadProbeAndSnaps])

  async function startConnect(id){
    if(id==='webdav'){
      show(<WebDavModal onSuccess={async res=>{
        const next=res.status||await loadStatus()
        setSt(next)
        if(!next.config.target){
          const updated=await call('cloud',{op:'target',provider:'webdav',account:res.key})
          setSt(updated);loadProbeAndSnaps(updated)
        }
      }}/>)
      return
    }
    const prov=st?.providers.find(p=>p.id===id)
    if(!prov?.available){
      show(<CredentialsModal providers={st.providers} onSaved={s=>setSt(s)}/>)
      return
    }
    setConnecting(id)
    try{
      const info=await call('cloud',{op:'authStart',provider:id})
      show(<AuthModal provider={id} info={info} onSuccess={async res=>{
        const next=await loadStatus()
        if(!next.config.target){
          const updated=await call('cloud',{op:'target',provider:id,account:res.key})
          setSt(updated);loadProbeAndSnaps(updated)
        }
      }}/>)
    }catch(e){msg(e.message,'bad')}finally{setConnecting('')}
  }

  async function chooseTarget(provider,account){
    try{
      const s=await call('cloud',{op:'target',provider,account})
      setSt(s);setVerifyRes(null);setRestoreRes(null)
      loadProbeAndSnaps(s)
      msg('已切换备份目标')
    }catch(e){msg(e.message,'bad')}
  }

  async function disconnect(key){
    const s=await call('cloud',{op:'disconnect',key})
    setSt(s)
  }

  async function openUnlock(){
    let info=probe
    if(!info||info.error){
      try{info=await call('cloud',{op:'probe'});setProbe(info)}catch(e){msg(e.message,'bad');return}
    }
    show(<UnlockModal exists={!!info.exists} created={info.created} onDone={s=>{setSt(s);loadProbeAndSnaps(s)}}/>)
  }

  async function runNow(){
    setVerifyRes(null)
    try{
      const s=await call('cloud',{op:'run'})
      setSt(s);setProg({type:'backup',phase:'start',done:0,total:0,bytesDone:0,bytesTotal:0,uploaded:0,current:''})
    }catch(e){msg(e.message,'bad')}
  }

  async function updatePolicy(patch){
    try{
      const s=await call('cloud',{op:'settings', ...patch})
      setSt(s);setKeepInput(String(s.config.keep||30))
      msg('备份策略已保存')
    }catch(e){msg(e.message,'bad')}
  }

  async function startRestore(snapshot){
    setRestoreRes(null)
    try{
      const res=await call('cloud',{op:'restore',snapshot})
      if(res){setSt(res.status);setProg({type:'restore',phase:'download',done:0,total:0,bytesDone:0,bytesTotal:0,uploaded:0,current:''});msg('开始恢复到 '+res.folder)}
    }catch(e){msg(e.message,'bad')}
  }

  async function startVerify(snapshot){
    setVerifyRes(null)
    try{
      const s=await call('cloud',{op:'verify',snapshot})
      setSt(s);setProg({type:'verify',phase:'verify',done:0,total:0,bytesDone:0,bytesTotal:0,uploaded:0,current:''})
    }catch(e){msg(e.message,'bad')}
  }

  if(!st)return <Loader text="正在读取网盘备份状态…"/>
  const target=st.config.target,last=st.config.last,running=!!(prog||st.job)
  const pct=prog?.bytesTotal>0?Math.min(100,Math.round((prog.bytesDone/prog.bytesTotal)*100)):prog?.total>0?Math.min(100,Math.round((prog.done/prog.total)*100)):0
  const quota=probe?.info&&!probe.info.error&&probe.info.total>0?probe.info:null
  const quotaPct=quota&&quota.used!=null?Math.min(100,Math.round((quota.used/quota.total)*100)):null

  return <div className="flow">
    {/* 1. 当前工作区网盘备份总览 */}
    <div className="tray" ref={topRef}>
      <div className="tray-head">
        <div className="tray-title"><Icon name="CloudUpload" size={14} color="var(--teal)"/><span>网盘加密增量备份</span></div>
        <div className="row gap6">
          <Btn small kind="ghost" icon="KeyRound" onClick={()=>show(<CredentialsModal providers={st.providers} onSaved={s=>setSt(s)}/>)}>应用凭据</Btn>
          <Btn small icon="CloudDownload" onClick={()=>show(<RestoreOtherModal status={st} onStarted={s=>{setSt(s);setProg({type:'restore',phase:'download',done:0,total:0,bytesDone:0,bytesTotal:0,uploaded:0,current:''})}}/>)}>恢复其他备份</Btn>
        </div>
      </div>
      <div className="tray-card flow">
        {st.demo&&<Msg icon="FlaskConical">当前是体验空间，不会触发定时自动备份；仍可手动测试备份，或点右上角「恢复其他备份」从网盘找回正式工作区。</Msg>}
        {!st.secure&&<Msg tone="warning" icon="TriangleAlert">Windows 凭据加密当前不可用，无法在本机保存网盘登录授权或记住备份密码。</Msg>}

        <div className="row spread wrap gap12">
          <div className="grow">
            <div className="row wrap gap8">
              <b>{targetLabel(target,st.accounts)}</b>
              {target&&(st.unlocked?<Badge tone="green" icon="ShieldCheck">AES-256 已解锁</Badge>:<Badge tone="amber" icon="Lock">未解锁</Badge>)}
              {target&&st.config.interval!=='off'&&<Badge icon="Clock">{intervalLabels[st.config.interval]}自动</Badge>}
            </div>
            <small>
              {last?.ok?`上次备份：${time(last.at,true)}（${last.auto?'自动':'手动'}）· ${last.files} 份文件 · 增量上传 ${size(last.uploaded)} · 耗时 ${last.seconds??0} 秒`:
                last?.error?`上次尝试（${time(last.failedAt,true)}）失败：${last.error}`:
                target?'尚未向此目标执行过备份。上传前会在本机完成 AES-256 加密，只传输变更内容。':'请先在下方添加 WebDAV（坚果云 / OpenList / NAS）、连接百度网盘 / Google Drive，或选择本机同步文件夹作为备份位置。'}
            </small>
            {quota&&<div className="cloud-quota" style={{marginTop:6}}>
              <Icon name="Database" size={13}/>
              {quotaPct!=null?<><div className="meter"><span style={{width:quotaPct+'%'}}/></div><span>已用 {size(quota.used)} / {size(quota.total)}</span></>:
                <span>可用空间 {size(quota.free)} / 总计 {size(quota.total)}</span>}
            </div>}
          </div>
          <div className="row gap8 wrap">
            {running?<Btn kind="danger" icon="Square" onClick={()=>call('cloud',{op:'cancel'})}>取消任务</Btn>:
              target&&!st.unlocked?<Btn kind="primary" icon="KeyRound" onClick={openUnlock}>输入密码解锁</Btn>:
              target?<Btn kind="primary" icon="CloudUpload" onClick={runNow}>立即备份</Btn>:null}
          </div>
        </div>

        {probe?.error&&<Msg tone="warning" icon="TriangleAlert">连接目标异常：{probe.error}</Msg>}

        {running&&prog&&<div className="cloud-progress">
          <div className="row spread gap8">
            <div className="row gap6"><Icon name="LoaderCircle" size={15} className="spin"/><b>{phaseLabels[prog.phase]||prog.phase}</b></div>
            <small className="mono">{prog.total>0?`${prog.done}/${prog.total} 份 · `:''}{prog.uploaded>0?`已传输 ${size(prog.uploaded)}`:''}</small>
          </div>
          <Progress value={pct}/>
          {prog.current&&<small className="truncate" title={prog.current}>当前：{prog.current}</small>}
        </div>}

        {verifyRes&&<Msg tone={verifyRes.missing?'warning':'ok'} icon={verifyRes.missing?'TriangleAlert':'CircleCheck'}>
          {verifyRes.missing?`核验发现 ${verifyRes.missing} 个缺失或损坏的数据块，影响 ${verifyRes.brokenCount} 份文件：${verifyRes.broken.slice(0,5).join('、')}`:
            `完整性核验通过：快照包含 ${verifyRes.files} 份文件，云端 ${verifyRes.objects} 个加密数据块全部完好。`}
        </Msg>}

        {restoreRes&&<Msg tone={restoreRes.errors?.length?'warning':'ok'} icon={restoreRes.errors?.length?'TriangleAlert':'CircleCheck'}>
          <div className="flow" style={{gap:8}}>
            <div>
              <b>恢复完成（共 {restoreRes.files} 份文件，{size(restoreRes.bytes)}）</b>
              <small>已恢复到：{restoreRes.target}</small>
              {restoreRes.errors?.length>0&&<small className="red">有 {restoreRes.errors.length} 份文件未通过校验：{restoreRes.errors.slice(0,5).join('；')}</small>}
            </div>
            <div className="row gap8">
              <Btn small kind="primary" icon="FolderOpen" onClick={()=>switchSpace({restored:true})}>用木录打开恢复后的工作区</Btn>
              <Btn small kind="ghost" onClick={()=>setRestoreRes(null)}>知道了</Btn>
            </div>
          </div>
        </Msg>}

        {last?.warnings>0&&last.warningList?.length>0&&<Msg tone="warning" icon="Info">
          上次备份跳过了 {last.warnings} 个无法读取或正在修改的文件：{last.warningList.slice(0,3).join('；')}
        </Msg>}
      </div>
    </div>

    {/* 2. 选择备份位置与网盘账号 */}
    <div className="tray">
      <div className="tray-head">
        <div className="tray-title"><Icon name="Plug" size={14} color="var(--purple)"/><span>网盘连接与备份位置</span></div>
        <small>支持 WebDAV、百度网盘、Google Drive 与本机同步目录</small>
      </div>
      <div className="tray-card flow">
        <div className="cloud-providers">
          {st.providers.map(p=>{
            const meta=providerMeta[p.id]
            const accts=st.accounts.filter(a=>a.provider===p.id)
            const isCur=target?.provider===p.id
            const needsCreds=p.id!=='local'&&p.id!=='webdav'&&!p.available
            return <div key={p.id} className={cx('cloud-card',isCur&&'active')}>
              <div className="cloud-card-head">
                <span className="cloud-card-icon"><Icon name={meta.icon} size={16}/></span>
                <div className="grow">
                  <div className="row gap6 wrap">
                    <b>{meta.title}</b>
                    {isCur&&<Badge tone="green">当前目标</Badge>}
                    {needsCreds&&<Badge tone="amber">需填凭据</Badge>}
                  </div>
                </div>
              </div>
              <p>{p.id==='baidu'&&p.appName?`扫码登录，加密备份到「我的应用数据/${p.appName}/木录备份」`:meta.desc}</p>
              {p.id==='local'?<>
                {isCur&&<small className="mono truncate" title={target.root}>{target.root}</small>}
                <div className="row gap6" style={{marginTop:'auto'}}>
                  <Btn small icon="FolderOpen" kind={isCur?'':'primary'} onClick={()=>chooseTarget('local')}>{isCur?'更换目录':'选择目录'}</Btn>
                </div>
              </>:<>
                {accts.length>0&&<div className="cloud-accounts">
                  {accts.map(a=>{
                    const selected=target?.provider===p.id&&target?.account===a.key
                    const tip=a.url?(a.url+(a.folder?'/'+a.folder:'')):a.name
                    return <div key={a.key} className={cx('cloud-acct',selected&&'active')}>
                      <Icon name={p.id==='webdav'?'Server':'UserCheck'} size={13} color={selected?'var(--teal)':'var(--muted)'}/>
                      <span className="grow truncate" title={tip}>{a.name}</span>
                      {!selected&&<Btn small kind="soft" onClick={()=>chooseTarget(p.id,a.key)}>使用</Btn>}
                      <Btn small kind="ghost" icon="Unlink" title="断开此账号" onClick={()=>disconnect(a.key)}/>
                    </div>
                  })}
                </div>}
                <div className="row gap6" style={{marginTop:'auto'}}>
                  <Btn small kind={accts.length?'':'primary'} icon={p.id==='webdav'?'Plus':p.available?'LogIn':'KeyRound'} disabled={connecting===p.id} onClick={()=>startConnect(p.id)}>
                    {connecting===p.id?'启动登录…':p.id==='webdav'?(accts.length?'添加其他 WebDAV':'添加 WebDAV 服务'):!p.available?'配置凭据':accts.length?'连接其他账号':'连接 '+meta.title}
                  </Btn>
                </div>
              </>}
            </div>
          })}
        </div>
      </div>
    </div>

    {/* 3. 加密与自动策略（选定目标后显示） */}
    {target&&<div className="tray">
      <div className="tray-head">
        <div className="tray-title"><Icon name="ShieldCheck" size={14} color="var(--green)"/><span>加密保护与自动策略</span></div>
      </div>
      <div className="tray-card flush settings-rows">
        <div className="settings-row">
          <div className="row spread wrap gap8">
            <div className="grow">
              <b>端到端加密（AES-256-GCM）</b>
              <small>文件按 1 MB 分段加密并校验完整性，对象名称经 HMAC 去重，网盘无法查看你的项目名、文件名或正文。</small>
            </div>
            <div className="row gap6">
              {st.unlocked?<>
                <Btn small icon="KeyRound" onClick={()=>show(<ChangePasswordModal onDone={s=>setSt(s)}/>)}>修改密码</Btn>
                <Btn small icon="Lock" onClick={async()=>{const s=await call('cloud',{op:'lock'});setSt(s);setSnaps(null);msg('已锁定并清除本机记住的密码')}}>锁定</Btn>
              </>:<Btn small kind="primary" icon="KeyRound" onClick={openUnlock}>设置/输入密码</Btn>}
            </div>
          </div>
        </div>
        <div className="settings-row">
          <div className="row spread wrap gap8">
            <div className="grow"><b>备份内容</b><small>增量备份只上传新增和修改过的文件，大小和修改时间未变的文件直接复用云端数据块。</small></div>
            <Tabs value={st.config.scope} onChange={scope=>updatePolicy({scope})} items={[['all','记录、历史和资料','Package'],['records','仅项目记录','Database']]}/>
          </div>
        </div>
        <div className="settings-row">
          <div className="row spread wrap gap8">
            <div className="grow"><b>定时自动备份</b><small>木录打开期间按间隔自动增量备份；若电脑关机错过时间，下次打开木录约 1 分钟后自动补做。需勾选「记住密码」。</small></div>
            <Tabs value={st.config.interval} onChange={interval=>updatePolicy({interval})} items={[['off','关闭'],['6h','每 6 小时'],['daily','每天'],['weekly','每周']]}/>
          </div>
        </div>
        <div className="settings-row">
          <div className="row spread wrap gap8">
            <div className="grow"><b>云端保留份数</b><small>超出份数的旧快照会在备份完成后自动清理，未被引用的过期数据块在 48 小时保护期后释放空间。</small></div>
            <div className="row gap6">
              <input className="cloud-keep-input" type="number" min={1} max={365} value={keepInput} onChange={e=>setKeepInput(e.target.value)}/>
              <span className="muted">份</span>
              <Btn small disabled={Number(keepInput)===st.config.keep||!(Number(keepInput)>=1&&Number(keepInput)<=365)} onClick={()=>updatePolicy({keep:Math.trunc(Number(keepInput))})}>保存</Btn>
            </div>
          </div>
        </div>
      </div>
    </div>}

    {/* 4. 云端历史快照与恢复 */}
    {target&&st.unlocked&&<div className="tray">
      <div className="tray-head">
        <div className="tray-title"><Icon name="History" size={14} color="var(--teal)"/><span>云端历史备份</span></div>
        <div className="row gap6">
          <Btn small kind="ghost" icon="ShieldCheck" disabled={running||!snaps?.length} onClick={()=>startVerify()}>核验最新一份</Btn>
          <Btn small kind="ghost" icon="RefreshCw" disabled={loadingSnaps} onClick={()=>loadProbeAndSnaps(st)}>刷新列表</Btn>
        </div>
      </div>
      <div className="tray-card flush">
        {loadingSnaps?<Loader text="正在读取网盘快照列表…"/>:
          !snaps?.length?<Blank icon="CloudUpload" title="网盘上还没有此工作区的备份" hint="点击上方「立即备份」创建第一份加密快照。"/>:
          snaps.map((s,idx)=><div className="cloud-snap-row" key={s.name}>
            <Icon name="Archive" size={16} color={idx===0?'var(--teal)':'var(--muted)'}/>
            <div className="grow">
              <div className="row gap6 wrap">
                <b>{time(s.at,true)}</b>
                {idx===0&&<Badge tone="green">最新</Badge>}
                <Badge>{s.scope==='records'?'仅记录':'全部资料'}</Badge>
                {s.warnings>0&&<Badge tone="amber">{s.warnings} 个跳过</Badge>}
              </div>
              <small>{s.device||'未知设备'} · {s.files??'—'} 份文件（共 {size(s.bytes)}）{s.uploaded!=null?` · 本次上传 ${size(s.uploaded)}`:''}</small>
            </div>
            <div className="row gap6">
              <Btn small kind="ghost" icon="ShieldCheck" disabled={running} onClick={()=>startVerify(s.name)}>核验</Btn>
              <Btn small icon="Download" disabled={running} onClick={()=>startRestore(s.name)}>恢复到空文件夹</Btn>
            </div>
          </div>)}
      </div>
    </div>}
  </div>
}

export function CloudBackupSummary(){
  const {db,call,go}=useApp()
  const [st,setSt]=useState(null)
  useEffect(()=>{call('cloud',{op:'status'}).then(setSt).catch(()=>{})},[db.space])
  const target=st?.config?.target,last=st?.config?.last
  return <div className="tray">
    <div className="tray-head"><div className="tray-title"><Icon name="CloudUpload" size={14} color="var(--teal)"/><span>网盘加密备份</span></div></div>
    <div className="tray-card flow">
      <div className="row spread wrap gap8">
        <div className="grow">
          <b>{st?targetLabel(target,st.accounts):'正在读取…'}</b>
          <small>{last?.ok?`最近备份：${time(last.at,true)} · ${last.files} 份文件 · 增量上传 ${size(last.uploaded)}`:
            last?.error?`上次备份失败：${last.error}`:'支持 WebDAV（坚果云 / OpenList / NAS）、百度网盘、Google Drive 或本机同步目录，AES-256 加密、增量上传与一键恢复。'}</small>
        </div>
        <Btn icon="CloudUpload" onClick={()=>go('sync',{tab:'backup'})}>{target?'管理网盘备份':'配置网盘备份'}</Btn>
      </div>
    </div>
  </div>
}
