const {contextBridge,ipcRenderer,webUtils}=require('electron')
const call=(action,args={})=>ipcRenderer.invoke('mulu',action,args)
contextBridge.exposeInMainWorld('mulu',{
  call,
  dropped:(files,directory,mode,space)=>call('drop',{files:Array.from(files,f=>webUtils.getPathForFile(f)).filter(Boolean),directory,mode,space}),
  onRevision:cb=>{const fn=(_,update)=>cb(update);ipcRenderer.on('file-revision',fn);return ()=>ipcRenderer.removeListener('file-revision',fn)},
  onNavigate:cb=>{const fn=(_,target)=>cb(target);ipcRenderer.on('nav',fn);return ()=>ipcRenderer.removeListener('nav',fn)},
  onWindowState:cb=>{const fn=(_,state)=>cb(state);ipcRenderer.on('win-state',fn);return ()=>ipcRenderer.removeListener('win-state',fn)},
  onCloudProgress:cb=>{const fn=(_,data)=>cb(data);ipcRenderer.on('cloud-progress',fn);return ()=>ipcRenderer.removeListener('cloud-progress',fn)},
  onCloudDone:cb=>{const fn=(_,data)=>cb(data);ipcRenderer.on('cloud-done',fn);return ()=>ipcRenderer.removeListener('cloud-done',fn)}
})
