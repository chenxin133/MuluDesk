import React,{useEffect,useState} from 'react'
import {useApp,useLoad,time,label,Blank,Loader,Msg,Btn,Badge,PageTitle,Modal,Icon,Tabs,Field,Check,Select,Search,cx,day,libraryConfig,CONFIG_ID,PathPicker} from './kit'
import {Difference} from './diff-view'
import {TrackedFiles} from './file-history'
import {CloudBackup,CloudBackupSummary} from './cloud'
const fields={icon:'图标',color:'颜色',cover:'封面',favorite:'收藏',numbered:'标题编号',paths:'附件路径',parent:'上级',kind:'类型',name:'名称',body:'正文或说明',owner:'负责人',source:'来源',client:'委托单位',code:'编号',address:'地点',progress:'进度',start:'开始日期',due:'截止日期',stage:'阶段',path:'文件路径',final:'定稿',status:'状态',result:'结果',date:'日期',projects:'参与项目',roots:'关联目录',versions:'版本列表',priority:'优先级',phone:'电话',email:'邮箱',org:'单位',category:'分类',role:'职务',tags:'标签',steps:'检查步骤',done:'完成',geometry:'空间范围',time:'时间',place:'位置'}
function describe(data){
  if(!data)return '此版本已移除记录'
  return Object.entries(data).filter(([k,v])=>!k.startsWith('_')&&k!=='id'&&k!=='checkpoint'&&v!==''&&v!=null).map(([k,v])=>(fields[k]||k)+'　'+(k==='kind'?(label[v]||v):typeof v==='object'?JSON.stringify(v,null,2):String(v))).join('\n')
}
export function History({id}){
  const {call,commit,close,db,busy,ask,prompt,save}=useApp()
  const labels=db.rows.filter(r=>r.kind==='template'&&r.usage==='mark'&&r.target===id)
  const mark=v=>labels.find(t=>t.rev===v.rev)
  const {data:d,loading,error}=useLoad(()=>call('history',{id}),[id,db.stamp])
  const [index,choose]=useState(0),[diff,compare]=useState(true),[base,pickBase]=useState('')
  const v=d?.versions[index],latest=d?.versions.find(v=>v.data),blocked=['fileAction','delivery'].includes(latest?.data?.kind)
  const earlier=d?.versions.find(r=>r.rev===base&&r.rev!==v?.rev)||d?.versions.find(r=>v?.parents?.includes(r.rev))||d?.versions[index+1]||d?.versions.find(r=>r.rev!==v?.rev)
  const side=r=>({text:describe(r.data),path:(r.data?.name||'记录')+'.txt',label:time(r.at,true)+' · '+r.label,device:r.device,at:r.at})
  async function restore(){
    if(!v?.data)return
    await commit([{id,heads:d.heads,data:v.data}],'恢复历史 · '+v.data.name,{restore:true})
    close()
  }
  return <Modal title={'修订历史 · '+(latest?.data?.name||'记录')} width={960} footer={<>
    <Check value={diff} onChange={compare}>对比修订</Check>
    {v?.data?.kind==='note'&&<Btn small icon="Bookmark" onClick={()=>prompt({title:'命名此版本',initial:mark(v)?.name||'',onDone:name=>save({id:crypto.randomUUID(),kind:'template',usage:'mark',target:id,rev:v.rev,...mark(v),name},'命名知识页版本')})}>命名此版本</Btn>}
    {diff&&earlier&&<Select aria-label="对照记录" value={earlier.rev} onChange={pickBase} options={d.versions.filter(r=>r!==v).map(r=>[r.rev,side(r).label])}/>}<span className="grow"/><Btn onClick={close}>关闭</Btn>
    <Btn kind="primary" disabled={busy||!v?.data||d?.heads.length!==1||d.heads[0]===v.rev||blocked} onClick={restore}>恢复这版记录</Btn>
  </>}>
    {loading?<Loader/>:error?<Msg tone="warning">{error}</Msg>:!v?<Blank title="找不到历史记录"/>:<div className="flow">
      <Msg>此处恢复木录记录。要找回 Word、Excel 等原件，请打开「文件历史」。</Msg>
      <div className="history-layout"><div className="history-list">{d.versions.map((entry,i)=><button type="button" className={cx('revision',i===index&&'selected')} key={entry.rev} onClick={()=>{choose(i);pickBase('')}}>
        <b>{mark(entry)?.name||entry.label}</b><small>{time(entry.at,true)} · {entry.device}</small>{d.heads.includes(entry.rev)&&<Badge tone="green">当前</Badge>}
      </button>)}</div>
      <div className="history-content">{diff&&earlier?<Difference key={earlier.rev+v.rev} left={side(earlier)} right={side(v)} name={(latest?.data?.name||'记录')+'_修订差异'} description="比较记录字段和正文。"/>:<pre className="plain">{describe(v.data)}</pre>}</div></div>
    </div>}
  </Modal>
}
function Conflict({conflict}){
  const {commit,close,busy}=useApp()
  const [selected,pick]=useState(''),[body,text]=useState('')
  const options=conflict.options,chosen=options.find(v=>v.rev===selected),latest=options.find(v=>v.data)?.data
  async function resolve(){
    if(!chosen)return
    const data=chosen.data?{...chosen.data,...(chosen.data.body!=null?{body}:{})}:null
    await commit([{id:conflict.id,heads:options.map(v=>v.rev),data}],'解决离线冲突 · '+latest?.name,{resolve:true})
    close()
  }
  return <Modal title={'核对离线版本 · '+(latest?.name||'记录')} width={960} footer={<><Btn onClick={close}>稍后处理</Btn><Btn kind={chosen&&!chosen.data?'danger':'primary'} disabled={!chosen||busy} onClick={resolve}>{chosen&&!chosen.data?'确认移除记录':'保留所选内容'}</Btn></>}>
    <div className="flow">
      <Msg tone="warning">多个设备分别修改了同一条记录。请选择要使用的版本，有正文时可合并编辑。各份历史都会保留。</Msg>
      <div className="compare-grid">{options.map(v=><button type="button" key={v.rev} className={cx('conflict',v.rev===selected&&'selected')} onClick={()=>{pick(v.rev);text(v.data?.body||'')}}>
        <div className="row"><Icon name={selected===v.rev?'CircleCheck':'Circle'}/><b>{v.device}</b></div><small>{time(v.at,true)} · {v.label}</small><pre className="plain">{describe(v.data)}</pre>
      </button>)}</div>
      {chosen?.data?.body!=null&&<Field label="保留的正文（可编辑）"><textarea rows={5} value={body} onChange={e=>text(e.target.value)}/></Field>}
    </div>
  </Modal>
}
export function Sync(){
  const {db,call,apply,history,show,ask,get,one,refresh,exp,workspace,view}=useApp()
  const [q,query]=useState(''),[mode,choose]=useState(['files','backup','conflict','log'].includes(view.tab)?view.tab:db.conflicts.length?'conflict':'log')
  useEffect(()=>{if(['files','backup','conflict','log'].includes(view.tab))choose(view.tab)},[view.tab])
  const collisions=db.conflicts,issues=db.issues
  const logs=db.log.filter(r=>[r.label,r.device,...r.ids.map(i=>one(i)?.name)].join(' ').includes(q))
  function undo(r){
    ask({title:'撤销这次磁盘操作？',body:'将把以下路径还原。若原路径已被占用或文件已变更，操作会中止。\n\n'+r.moves.map(m=>m.to+' → '+m.from).join('\n'),action:'确认撤销',onConfirm:async()=>apply(await call('undo',{id:r.id}))})
  }
  return <div className="page flow">
    <PageTitle title="同步与历史" hint={'本机 '+db.device+' · 已读取 '+db.count+' 批修改'}><Btn icon="FolderSync" onClick={workspace}>切换工作区</Btn><Btn icon="RefreshCw" kind="primary" onClick={()=>refresh(true)}>重新核对</Btn></PageTitle>
    <div className="tray">
      <div className="tray-head"><div className="tray-title"><Icon name="FolderSync" size={14} color="var(--teal)"/><span>当前工作区状态</span></div><small className="mono">{db.space.slice(0,16)}</small></div>
      <div className="tray-card flow">
        <div className="row"><Icon name="FolderOpen"/><b className="grow truncate" title={db.root}>{db.root}</b><Btn small icon="FolderOpen" kind="ghost" onClick={()=>call('open',{path:''})}>打开</Btn></div>
        <small>工作区标识　{db.space}</small>
        <Msg tone={issues.length||collisions.length?'warning':'ok'} icon={issues.length||collisions.length?'TriangleAlert':'CircleCheck'}>{issues.length?'记录未完整到达或校验失败，已暂停写入。':collisions.length?'有 '+collisions.length+' 条离线冲突待核对。':'本地未检测到记录冲突。'} 网盘上传情况请以网盘客户端为准。</Msg>
        {issues.length>0&&<pre className="plain">{issues.join('\n')}</pre>}
      </div>
    </div>
    <div className="row spread wrap"><Tabs value={mode} onChange={choose} items={[['log','操作历史','History'],['files','文件历史','FileClock'],['conflict','离线冲突','GitMerge',collisions.length],['backup','网盘与备份','CloudUpload']]}/>{mode==='log'&&<Search value={q} onChange={query} placeholder="筛选操作记录…"/>}</div>
    {mode==='files'?<TrackedFiles/>:mode==='conflict'?!collisions.length?<Blank icon="CheckCheck" title="本地没有待处理冲突"/>:<div className="tray"><div className="tray-card flush">{collisions.map(c=><div className="resource-row" key={c.id}><Icon name="GitFork"/><b className="grow">{one(c.id)?.name}</b><span>{c.options.length} 份记录</span><Btn icon="GitCompare" onClick={()=>show(<Conflict conflict={c}/>)}>对照并处理</Btn></div>)}</div></div>:
      mode==='backup'?<div className="flow">
        <CloudBackup/>
        <div className="tray"><div className="tray-head"><div className="tray-title"><Icon name="Archive" size={14} color="var(--warn)"/><span>离线 ZIP 备份与恢复</span></div></div><div className="tray-card flow">
        <h3>导出本地备份压缩包</h3><p className="muted">记录包仅含记录、版本说明与指纹。要找回历史原件，请选「备份记录和资料」，其中包括文件快照和可扫描的资料，可能触发云端下载。请将 ZIP 保存到其他位置。</p>
        <div className="row"><Btn icon="DatabaseBackup" onClick={()=>exp('backup',{includeFiles:false})}>备份记录</Btn><Btn icon="Package" onClick={()=>exp('backup',{includeFiles:true})}>备份记录和资料</Btn></div>
        <h3>从 ZIP 恢复到独立目录</h3><p className="muted">把 ZIP 解压到空目录，通过「切换工作区」打开该目录。若只备份了记录，还需按原相对路径补回资料和「_木录数据/文件版本」。请先核对恢复结果，再决定是否用于后续工作。</p>
        <Msg>扫描不穿过链接、目录联接，跳过 .git、.svn、node_modules、系统目录与临时文件。需要完整的磁盘备份时请同时使用常规备份工具。</Msg>
      </div></div></div>:<div className="tray"><div className="tray-card flush">{logs.map(r=>{
        const op=r.ids.map(one).find(t=>t?.kind==='fileAction'&&t._heads.includes(r.id))
        return <div className="row history-row" key={r.id}>
          <Icon name="History"/><div className="grow"><b>{r.label}</b><small>{time(r.at,true)} · {r.device} · {r.ids.length} 条</small></div>
          {op&&!op.undone&&<Btn icon="Undo2" small onClick={()=>undo(op)}>撤销文件操作</Btn>}
          {r.ids.length===1?<Btn small kind="ghost" onClick={()=>history(r.ids[0])}>查看历史</Btn>:
            <Select value="" onChange={v=>v&&history(v)} options={r.ids.map(k=>[k,one(k)?.name||'已移除 · '+k.slice(0,8)])} placeholder="查看批次记录"/>}
        </div>})}{db.count>250&&<small className="pad">展示最近 250 批修改，各条记录的完整历史仍保留。</small>}</div></div>}
  </div>
}
const shortcuts=[
  ['全局搜索（支持多词与 !排除）','Ctrl K'],
  ['新建项目','Ctrl N'],
  ['收起 / 展开侧边栏','Ctrl B'],
  ['切换最近项目','Ctrl Tab'],
  ['重新读取本地目录','F5'],
  ['关闭弹窗 / 预览','Esc'],
  ['画布查找节点','Ctrl F'],
  ['画布目录大纲','Q'],
  ['画布快捷操作盘','A'],
  ['隐藏 / 恢复隐藏节点','H / Shift+H'],
  ['画布新增子主题 / 编辑','Tab / E'],
  ['文件预览 / 重命名 / 打开','Space / F2 / Enter']
]
function LibrarySettings(){
  const {db,save,go}=useApp()
  const config=libraryConfig(db.rows)
  const put=values=>save({...config,kind:'library',id:CONFIG_ID,name:'资料库设置',...values},'资料库设置')
  return <div className="tray">
    <div className="tray-head"><div className="tray-title"><Icon name="LibraryBig" size={14} color="var(--purple)"/><span>资料库</span></div></div>
    <div className="tray-card flush settings-rows">
      <div className="settings-row"><div className="row spread wrap gap8"><div className="grow"><b>资料库位置</b><small>工作区内的文件夹。外部文件导入时按「类型/分类」分好子文件夹。换位置后，已登记的资料留在原处。</small></div>
        <div style={{minWidth:260}}><PathPicker dir allowEmpty={false} value={config.folder} onChange={folder=>folder&&put({folder})} placeholder="选择工作区内文件夹"/></div></div></div>
      <div className="settings-row"><div className="row spread wrap gap8"><div><b>导入文件时</b><small>项目文件夹和工作区内的文件只记位置，不移动。</small></div>
        <Tabs value={config.importMode==='copy'?'copy':'move'} onChange={importMode=>put({importMode})} items={[['move','移进资料库','FolderInput'],['copy','复制一份进资料库','Copy']]}/></div></div>
      <div className="settings-row"><div className="row spread gap8"><div><b>资料类型、分类和字段</b><small>在资料库左侧的类型上点齿轮编辑，或新建类型。</small></div><Btn onClick={()=>go('library')}>打开资料库</Btn></div></div>
    </div>
  </div>
}
export function Settings(){
  const {db,apply,call,workspace,go,switchSpace,msg}=useApp()
  const [name,set]=useState(db.device)
  async function change(values){apply(await call('settings',values));msg('本机设置已保存')}
  return <div className="page flow settings">
    <PageTitle title="设置" hint={'木录 '+db.settings.version+' · Windows 本地工作台'}/>
    <div className="tray">
      <div className="tray-head"><div className="tray-title"><Icon name="SlidersHorizontal" size={14} color="var(--teal)"/><span>工作区与外观</span></div></div>
      <div className="tray-card flush settings-rows">
        <div className="settings-row">
          <div className="row spread gap8"><div className="grow"><b>当前目录</b><small className="truncate" title={db.root}>{db.root}</small></div><Btn icon="FolderOpen" onClick={workspace}>切换工作区</Btn></div>
        </div>
        <div className="settings-row">
          <Field label="本机显示名称" hint="用于区分不同电脑产生的记录，可改成“办公室电脑”或“家中笔记本”。"><div className="row"><input value={name} onChange={e=>set(e.target.value)}/><Btn onClick={()=>change({device:name})} disabled={!name.trim()}>保存名称</Btn></div></Field>
        </div>
        <div className="settings-row">
          <div className="row spread wrap gap8"><div><b>外观主题</b><small>全部 6 种外观均通过 WCAG AA 高可读性对比度校验</small></div><Tabs value={db.settings.theme} onChange={theme=>change({theme})} items={[['auto','跟随系统','Monitor'],['light','明亮','Sun'],['sage','护眼','Leaf'],['sakura','晨樱','Flower2'],['dark','深色','Moon'],['dusk','暮山','CloudMoon']]}/></div>
        </div>
      </div>
    </div>
    <div className="tray">
      <div className="tray-head"><div className="tray-title"><Icon name="FileClock" size={14} color="var(--teal)"/>文档版本</div></div>
      <div className="tray-card flow">
        <div className="row spread gap8"><Check value={db.settings.autoHistory} onChange={autoHistory=>change({autoHistory})}>在这台电脑自动记录文档修改</Check><Btn small icon="History" onClick={()=>go('sync',{tab:'files'})}>查看文件历史</Btn></div>
        <small>通过木录新建、导入、登记版本或打开常用文档编辑时，保存首份可恢复原件。木录运行时会记录检测到的稳定保存，连续快速保存可能合并。自动记录上限为单文件 128 MB。只预览不会启用记录。</small>
        <small>快照按内容去重，明文保存在工作区的「_木录数据/文件版本」，随目录同步。可在单个文件历史里暂停，关闭自动记录后仍可手动保存。外部 Obsidian 仓库的木录编辑历史单独保存在本机。</small>
      </div>
    </div>
    <LibrarySettings/>
    <CloudBackupSummary/>
    <div className="tray">
      <div className="tray-head"><div className="tray-title"><Icon name="Laptop" size={14} color="var(--green)"/><span>在另一台电脑上继续</span></div></div>
      <div className="tray-card flow">
        <ol className="steps-list"><li>第一台电脑选择网盘同步的资料根目录，建立项目或关联已有目录。</li>
        <li>等待网盘完成同步，包含整个「_木录数据」。建议将该子目录设为始终保留在本地。</li>
        <li>另一台电脑单独解压木录，选择同一个网盘目录的本地副本。两台电脑在「同步与历史」里显示的工作区标识应一致。</li>
        <li>请勿并行改名、移动文件或修改同一份 Word 等原件。记录冲突可在木录里核对，原文件冲突由网盘处理。</li></ol>
        <Msg>无需木录账号。工作区本地记录以明文 JSON 保存，便于网盘同步；如需防网盘明文读取和定时自动留存，可在「网盘与备份」里启用 AES-256 加密增量备份。</Msg>
        <div className="row"><Btn onClick={()=>go('sync')}>同步与历史</Btn><Btn onClick={()=>switchSpace({demo:true})}>打开独立体验空间</Btn></div>
      </div>
    </div>
    <div className="tray">
      <div className="tray-head"><div className="tray-title"><Icon name="Keyboard" size={14} color="var(--warn)"/><span>键盘快捷键</span></div></div>
      <div className="tray-card">
        <div className="shortcut-grid">{shortcuts.map(([desc,key])=><div key={key} className="shortcut-item"><span>{desc}</span><kbd>{key}</kbd></div>)}</div>
      </div>
    </div>
    <small>木录为独立应用。使用 React Flow、Electron、Leaflet、PDF.js 等开源项目。第三方许可见解压目录下的 THIRD-PARTY-NOTICES.txt。</small>
  </div>
}
export function Agent(){
  const {db,apply,call,msg}=useApp()
  const [format,set]=useState('json')
  const cmd=db.settings.agentCmd
  const args=[db.settings.agentScript]
  const config=format==='json'?JSON.stringify({mcpServers:{mulu:{command:cmd,args,env:{ELECTRON_RUN_AS_NODE:'1'}}}},null,2):'[mcp_servers.mulu]\ncommand = '+JSON.stringify(cmd)+'\nargs = '+JSON.stringify(args)+'\nenv = { ELECTRON_RUN_AS_NODE = "1" }'
  return <div className="page flow settings"><PageTitle title="本地智能体" hint="通过标准输入输出连接支持 MCP 的客户端，无需开放网络端口。"/>
    <div className="tray">
      <div className="tray-head"><div className="tray-title"><Icon name="ShieldCheck" size={14} color="var(--teal)"/><span>当前工作区权限</span></div><Tabs value={db.settings.agent} onChange={async agent=>apply(await call('settings',{agent}))} items={[['off','关闭'],['read','只读'],['write','可读写']]}/></div>
      <div className="tray-card flow">
        <Msg>仅本机生效，切换工作区后自动关闭。只读可检索工作区记录、文件名和支持的正文。读写另可新增或更新待办、知识、评审、资料等记录，不能通过此接口删除磁盘文件。</Msg>
        <small>只向可信客户端提供配置。内容是否离开电脑取决于你选用的 AI 客户端和模型服务。</small>
      </div>
    </div>
    <div className="tray">
      <div className="tray-head"><div className="tray-title"><Icon name="Terminal" size={14} color="var(--purple)"/><span>客户端配置</span></div><Tabs value={format} onChange={set} items={[['json','JSON'],['toml','Codex TOML']]}/></div>
      <div className="tray-card flow">
        <pre className="plain config">{config}</pre><div><Btn icon="Copy" onClick={async()=>{await call('clipboard',{text:config});msg('已复制配置')}}>复制配置</Btn></div>
        <p className="muted">在目标客户端手动合并此配置并重启连接。每台电脑使用各自的安装路径。无需提供网盘账号或密码。</p>
      </div>
    </div></div>
}
