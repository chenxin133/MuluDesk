const {contextBridge,ipcRenderer,webUtils}=require('electron')
const call=(action,args={})=>ipcRenderer.invoke('mulu',action,args)
contextBridge.exposeInMainWorld('mulu',{
  call,
  dropped:(files,directory,mode,space)=>call('drop',{files:Array.from(files,f=>webUtils.getPathForFile(f)).filter(Boolean),directory,mode,space}),
  onNavigate:cb=>{const fn=(_,target)=>cb(target);ipcRenderer.on('nav',fn);return ()=>ipcRenderer.removeListener('nav',fn)},
  onWindowState:cb=>{const fn=(_,state)=>cb(state);ipcRenderer.on('win-state',fn);return ()=>ipcRenderer.removeListener('win-state',fn)}
})
