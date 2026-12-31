// Local, opt-in deployment of the portable Windows build. No user or machine path
// belongs in the distributed source. Never mirror/delete unrelated files.
import fs from 'node:fs/promises'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {unzipSync} from 'fflate'
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const dist=path.join(repo,'release')
const read=async p=>JSON.parse((await fs.readFile(p,'utf8')).replace(/^\uFEFF/,''))
const info=async p=>fs.lstat(p).catch(e=>{if(e.code!=='ENOENT')throw e})
const hash=b=>createHash('sha256').update(b).digest('hex')
const fileHash=async p=>{
  const fd=await fs.open(p,'r')
  try{
    const h=createHash('sha256')
    for await(const chunk of fd.createReadStream({autoClose:false}))h.update(chunk)
    return h.digest('hex')
  }finally{await fd.close()}
}
const versionOK=v=>/^\d+\.\d+\.\d+$/.test(v)
const prefix=v=>'木录-'+v+'-Windows-x64'
async function checked(root,rel,create=false){
  let file=root
  const parts=rel.split('/')
  for(const [i,p] of parts.entries()){
    if(!p||p==='..'||p==='.'||/[\\:\0]/.test(p))throw Error('无效的发布路径')
    file=path.join(file,p)
    const s=await info(file)
    if(s&&(s.isSymbolicLink()||(i===parts.length-1?!s.isFile():!s.isDirectory())))throw Error('文件类型异常或存在联接 '+file)
    if(!s&&create&&i<parts.length-1)await fs.mkdir(file)
  }
  return file
}
async function saveArchive(target,v){
  const lines=[]
  const sub='发行存档/v'+v+'/'
  for(const name of [prefix(v)+'.zip','木录-'+v+'-源码.zip']){
    const source=await checked(dist,name),dest=await checked(target,sub+name,true)
    const digest=await fileHash(source)
    if(!await info(dest))await fs.copyFile(source,dest,fs.constants.COPYFILE_EXCL)
    if(await fileHash(dest)!==digest)throw Error('同一版本已有不同的发行文件，请检查版本号 '+dest)
    lines.push(digest+'  '+name)
  }
  const file=await checked(target,sub+'SHA256SUMS.txt',true)
  const contents=lines.join('\n')+'\n'
  if(!await info(file))await fs.writeFile(file,contents,{flag:'wx'})
  if((await fs.readFile(file,'utf8')).replace(/\r\n/g,'\n')!==contents)throw Error('校验清单不符 '+file)
  console.log('已核对发行存档 v'+v)
  return contents
}
async function manifest(file,v){
  const root=prefix(v)+'/'
  const list=new Map()
  for(const [name,bytes] of Object.entries(unzipSync(await fs.readFile(file)))){
    if(!name.startsWith(root))throw Error('异常的发布目录')
    const rel=name.slice(root.length)
    if(rel.startsWith('发行存档/'))throw Error('保留的存档路径')
    list.set(rel,hash(bytes))
  }
  if(!list.has('木录.exe')||!list.has('resources/app/package.json'))throw Error('不完整的程序包')
  return list
}
export async function syncRelease(optional=false){
  const config=path.join(repo,'.checks','local-release.json')
  if(!await info(config)){
    if(optional)return
    throw Error('请在 .checks/local-release.json 设置绝对路径 target')
  }
  const {target}=await read(config)
  const {version}=await read(path.join(repo,'package.json'))
  if(!versionOK(version)||!path.isAbsolute(target)||path.resolve(target)===path.parse(target).root||
    path.resolve(target).toLowerCase()!==(await fs.realpath(target)).toLowerCase()||
    path.resolve(target).toLowerCase().startsWith(repo.toLowerCase()+path.sep)||path.resolve(target)===repo)
    throw Error('请选择独立、已创建的本地程序目录，不能使用目录联接')
  if(await info(path.join(target,'_木录数据')))throw Error('目标为资料工作区，不能部署程序')
  const previous=await checked(target,'resources/app/package.json')
  const old=await info(previous)?await read(previous):null
  if(old&&(old.name!=='mulu-desk'||!versionOK(old.version)))throw Error('目标目录不是木录程序')
  const versions=(await fs.readdir(dist)).map(f=>/^木录-(\d+\.\d+\.\d+)-Windows-x64\.zip$/.exec(f)?.[1]).filter(Boolean)
  if(!versions.includes(version))throw Error('请先生成本次发布包')
  if(old&&version.localeCompare(old.version,'en',{numeric:true})<0)throw Error('不自动降级本机版本')
  for(const v of versions.sort()){
    if(!await info(path.join(dist,'木录-'+v+'-源码.zip'))){
      if(v===version)throw Error('缺少当前版本源码包')
      continue
    }
    const sums=await saveArchive(target,v)
    if(v===version&&sums!==(await fs.readFile(path.join(dist,'SHA256SUMS.txt'),'utf8')).replace(/\r\n/g,'\n'))throw Error('本次发布校验失败')
  }
  const incoming=path.join(dist,prefix(version))
  const bundle=v=>path.join(target,'发行存档','v'+v,prefix(v)+'.zip')
  const after=await manifest(bundle(version),version)
  const before=!old?new Map():old.version===version?after:await manifest(bundle(old.version),old.version)
  const changes=[]
  for(const name of new Set([...before.keys(),...after.keys()])){
    const dest=await checked(target,name)
    const actual=await info(dest)?await fileHash(dest):null
    if(actual===after.get(name)||(!actual&&!after.has(name)))continue
    if(actual&&actual!==before.get(name))throw Error('检测到自行修改或同名文件，保留现场 '+name)
    const source=after.has(name)?await checked(incoming,name):null
    if(source&&await fileHash(source)!==after.get(name))throw Error('待同步文件与发行包不同 '+name)
    changes.push({name,dest,source,actual})
  }
  if(!changes.length){console.log('本地已是最新版本 '+version);return}
  if(old){
    const running=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      "if(Get-Process -ErrorAction SilentlyContinue | Where-Object {$_.Path -eq $env:MULU_PORTABLE_EXE}){Write-Output 'running'}"],
      {encoding:'utf8',windowsHide:true,env:{...process.env,MULU_PORTABLE_EXE:path.join(target,'木录.exe')}})
    if(running.trim())throw Error('木录正在运行，请退出后执行 npm run sync-release')
  }
  // Replace only verified application files, retaining rollback copies until every hash matches.
  const done=[]
  try{
    for(const c of changes){
      await checked(target,c.name,true)
      const backup=c.dest+'.'+randomUUID()+'.old'
      if(c.actual)await fs.rename(c.dest,backup)
      const change={...c,backup}
      done.push(change)
      if(c.source){
        await fs.copyFile(c.source,c.dest,fs.constants.COPYFILE_EXCL)
        change.installed=true
        if(await fileHash(c.dest)!==after.get(c.name))throw Error('本机程序校验失败 '+c.name)
      }
    }
  }catch(e){
    for(const c of done.reverse()){
      if(c.installed&&await info(c.dest))await fs.unlink(c.dest)
      if(c.actual)await fs.rename(c.backup,c.dest)
    }
    throw e
  }
  for(const c of done)if(c.actual)await fs.unlink(c.backup)
  console.log('本地程序已同步 v'+version+' · '+after.size+' 个文件 · '+target)
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await syncRelease()
