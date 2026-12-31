'use strict'
// 本机目录驱动：备份到移动硬盘、NAS 映射盘，或百度「同步空间」、Google Drive 桌面版等同步文件夹。
const fsp=require('node:fs/promises'),native=require('node:fs'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const {pipeline}=require('node:stream/promises')
const {Transform}=require('node:stream')
const {CloudError}=require('../http.cjs')
const BASE='木录备份'
function create({root}){
  if(!root||!path.isAbsolute(root))throw new CloudError('config','请选择备份目录')
  const base=path.join(root,BASE)
  const abs=rel=>{
    const parts=String(rel||'').split('/').filter(Boolean)
    if(parts.some(p=>p==='.'||p==='..'||/[\\:]/.test(p)))throw new CloudError('config','备份路径无效')
    return path.join(base,...parts)
  }
  const wrapErr=e=>{
    if(e instanceof CloudError)throw e
    if(e.code==='ENOSPC')throw new CloudError('quota','备份目录所在磁盘空间不足')
    if(e.code==='ENOENT')throw new CloudError('notfound','备份目录中找不到文件')
    if(e.code==='ABORT_ERR'||e.name==='AbortError')throw new CloudError('cancel','已取消')
    throw new CloudError('remote','无法写入备份目录：'+e.message,e)
  }
  const meter=onBytes=>new Transform({transform(buf,_,cb){onBytes?.(buf.length);cb(null,buf)}})
  return {
    id:'local',root,
    async info(){
      try{
        await fsp.mkdir(base,{recursive:true})
        const s=await fsp.statfs(base)
        return {name:root,used:null,total:s.blocks*s.bsize,free:s.bavail*s.bsize}
      }catch(e){wrapErr(e)}
    },
    async list(rel){
      let items
      try{items=await fsp.readdir(abs(rel),{withFileTypes:true})}
      catch(e){if(e.code==='ENOENT'||e.code==='ENOTDIR')return [];wrapErr(e)}
      const out=[]
      for(const it of items){
        if(it.isSymbolicLink()||it.name.startsWith('.mulu-'))continue
        try{
          const st=await fsp.stat(path.join(abs(rel),it.name))
          out.push({name:it.name,dir:st.isDirectory(),size:st.isDirectory()?0:st.size,mtime:Math.trunc(st.mtimeMs)})
        }catch{}
      }
      return out
    },
    async put(rel,file,{overwrite=false,signal,onBytes}={}){
      const dest=abs(rel),tmp=path.join(path.dirname(dest),'.mulu-'+randomUUID()+'.tmp')
      try{
        await fsp.mkdir(path.dirname(dest),{recursive:true})
        await pipeline(native.createReadStream(file),meter(onBytes),native.createWriteStream(tmp,{flags:'wx'}),{signal})
        const h=await fsp.open(tmp,'r+');try{await h.sync()}finally{await h.close()}
        if(!overwrite&&native.existsSync(dest))throw new CloudError('remote','备份目录中已有同名文件')
        await fsp.rename(tmp,dest)
      }catch(e){await fsp.unlink(tmp).catch(()=>{});wrapErr(e)}
    },
    async get(rel,dest,{signal,onBytes}={}){
      try{await pipeline(native.createReadStream(abs(rel)),meter(onBytes),native.createWriteStream(dest),{signal})}
      catch(e){wrapErr(e)}
    },
    async remove(rels){
      for(const rel of rels)await fsp.unlink(abs(rel)).catch(e=>{if(e.code!=='ENOENT')wrapErr(e)})
    }
  }
}
module.exports={id:'local',title:'本机或同步文件夹',create}
