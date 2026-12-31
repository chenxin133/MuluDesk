import fs from 'node:fs/promises'
import native from 'node:fs'
import {pipeline} from 'node:stream/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {rcedit} from 'rcedit'
import yazl from 'yazl'
import {notices} from './notices.mjs'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
process.chdir(root)
const pkg=JSON.parse(await fs.readFile('package.json'))
const release=path.join(root,'release')
const version=pkg.version
const name='木录-'+version+'-Windows-x64'
const out=path.join(release,name)
const te=path.join(out,'resources','app')
const electron=path.resolve('node_modules','electron','dist')
const appFile=path.join(out,'木录.exe')
async function copyDir(src,dest,filter=()=>true){
  await fs.mkdir(dest,{recursive:true})
  for(const ent of await fs.readdir(src,{withFileTypes:true})){
    if(!filter(ent.name))continue
    const a=path.join(src,ent.name),b=path.join(dest,ent.name)
    if(ent.isDirectory())await copyDir(a,b,filter)
    else if(ent.isFile())await fs.copyFile(a,b)
    else throw Error('不复制链接 '+a)
  }
}
async function addTree(zip,dir,prefix,filter=()=>true){
  for(const item of await fs.readdir(dir,{withFileTypes:true})){
    if(!filter(item.name))continue
    const filename=path.join(dir,item.name)
    const key=prefix+'/'+item.name
    if(item.isDirectory())await addTree(zip,filename,key,filter)
    else if(item.isFile())zip.addFile(filename,key,{compress:true,compressionLevel:6})
    else throw Error('不打包链接 '+key)
  }
}
async function pack(file,populate){
  const zip=new yazl.ZipFile()
  const tmp=file+'.tmp'
  const task=pipeline(zip.outputStream,native.createWriteStream(tmp))
  zip.on('error',e=>zip.outputStream.destroy(e))
  await populate(zip)
  zip.end()
  await task
  await fs.rename(tmp,file)
  const hash=createHash('sha256')
  for await(const chunk of native.createReadStream(file))hash.update(chunk)
  console.log(path.basename(file), (await fs.stat(file)).size,'bytes')
  return hash.digest('hex')+'  '+path.basename(file)
}
if(process.platform!=='win32'||process.arch!=='x64')throw Error('请在 Windows x64 构建')
await fs.mkdir(release,{recursive:true})
if((await fs.realpath(release))!==release)throw Error('发布目录不能为联接')
for(const pathToCheck of [out,path.join(out,'resources'),te,path.join(te,'build')]){
  const st=await fs.lstat(pathToCheck).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(st&&(!st.isDirectory()||st.isSymbolicLink()))throw Error('输出目录异常 '+pathToCheck)
}
await fs.mkdir(te,{recursive:true})
const versionFile=(await fs.readFile(path.join(electron,'version'),'utf8')).trim().replace(/^v/,'')
if(versionFile!==pkg.devDependencies.electron)throw Error('运行时版本与锁定值不同')
if(!native.existsSync(appFile)||process.argv.includes('--runtime')){
  await copyDir(electron,out,n=>!['default_app.asar','electron.exe'].includes(n))
  await fs.copyFile(path.join(electron,'electron.exe'),appFile)
  await rcedit(appFile,{icon:path.join(root,'build','app.ico'),'version-string':{FileDescription:'木录 · 项目工作台',InternalName:'MuluDesk',OriginalFilename:'木录.exe',ProductName:'木录',CompanyName:'MuluDesk contributors',LegalCopyright:'MuluDesk contributors / Electron contributors'},'product-version':version,'file-version':version})
}
const entryNames=new Set(await fs.readdir('build'))
if(native.existsSync(path.join(te,'build')))for(const entry of await fs.readdir(path.join(te,'build'),{withFileTypes:true})){
  if(entry.isFile()&&!entryNames.has(entry.name)&&/^[\w.-]+-[A-Z0-9]{8}\.(js|css)$/.test(entry.name))await fs.unlink(path.join(te,'build',entry.name))
}
await copyDir('build',path.join(te,'build'))
await fs.writeFile(path.join(te,'package.json'),JSON.stringify({name:pkg.name,productName:pkg.productName,version,main:'build/main.cjs',license:'MIT',description:pkg.description},null,2))
await fs.copyFile('LICENSE',path.join(out,'LICENSE-MuluDesk.txt'))
const third=await notices()
await fs.writeFile(path.join(out,'THIRD-PARTY-NOTICES.txt'),third)
await fs.copyFile('docs/使用指南.md',path.join(out,'使用指南.md'))
await fs.copyFile('docs/功能核对.md',path.join(out,'功能核对.md'))
await fs.writeFile(path.join(out,'先读我.txt'),'\ufeff'+(await fs.readFile('docs/先读我.txt','utf8')).replace(/\r?\n/g,'\r\n'))
if(!process.argv.includes('--dir')){
  const hashes=[]
  hashes.push(await pack(path.join(release,name+'.zip'),zip=>addTree(zip,out,name)))
  const source='木录-'+version+'-源码'
  hashes.push(await pack(path.join(release,source+'.zip'),async zip=>{
    for(const dir of ['core','ui','tools','tests','docs'])await addTree(zip,dir,source+'/'+dir,f=>f!=='modules.json')
    for(const file of ['.gitignore','LICENSE','README.md','package.json','package-lock.json'])zip.addFile(file,source+'/'+file)
    if(native.existsSync('cloud-credentials.json'))zip.addFile('cloud-credentials.json',source+'/cloud-credentials.json')
    zip.addBuffer(Buffer.from(third),source+'/THIRD-PARTY-NOTICES.txt')
  }))
  await fs.writeFile(path.join(release,'SHA256SUMS.txt'),hashes.join('\n')+'\n')
}
console.log('木录发布目录',out)
if(!process.argv.includes('--dir'))await (await import('./sync-release.mjs')).syncRelease(true)
