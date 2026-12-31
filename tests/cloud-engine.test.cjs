'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os')
const {randomBytes,randomUUID}=require('node:crypto')
const engine=require('../core/cloud/engine.cjs'),C=require('../core/cloud/crypto.cjs')
const local=require('../core/cloud/providers/local.cjs')
async function workspace(dir){
  const space=randomUUID()
  await fs.mkdir(path.join(dir,'_木录数据','记录'),{recursive:true})
  await fs.mkdir(path.join(dir,'_木录数据','文件版本','ab'),{recursive:true})
  await fs.writeFile(path.join(dir,'_木录数据','工作区.json'),JSON.stringify({format:1,space}))
  for(let i=0;i<40;i++)await fs.writeFile(path.join(dir,'_木录数据','记录','r'+i+'.json'),JSON.stringify({i,body:'记录'+i}))
  await fs.writeFile(path.join(dir,'_木录数据','文件版本','ab','blob'),randomBytes(3000))
  await fs.mkdir(path.join(dir,'项目A','成果','空目录'),{recursive:true})
  await fs.writeFile(path.join(dir,'项目A','说明.md'),'# 样区\n样本数 106\n')
  await fs.writeFile(path.join(dir,'项目A','空文件.txt'),'')
  await fs.writeFile(path.join(dir,'项目A','副本.md'),'# 样区\n样本数 106\n')
  await fs.writeFile(path.join(dir,'项目A','成果','影像.bin'),randomBytes(2.5*1024*1024))
  return space
}
async function tree(dir,base=dir,out={}){
  for(const e of await fs.readdir(dir,{withFileTypes:true})){
    const p=path.join(dir,e.name),rel=path.relative(base,p).replaceAll('\\','/')
    if(e.isDirectory()){out[rel+'/']=true;await tree(p,base,out)}
    else out[rel]=(await fs.readFile(p)).toString('base64')
  }
  return out
}
async function setup(){
  const top=await fs.mkdtemp(path.join(os.tmpdir(),'mulu-cloud-'))
  const root=path.join(top,'ws'),target=path.join(top,'disk')
  await fs.mkdir(root);const space=await workspace(root)
  const provider=local.create({root:target})
  const ctx=extra=>({provider,space,tmpDir:path.join(top,'tmp'),cacheDir:path.join(top,'cache'),smallSize:512*1024,partSize:1024*1024,packSize:64*1024,...extra})
  return {top,root,target,space,provider,ctx}
}
test('加密增量备份：首次、无变化、修改后，再恢复逐字节一致',async()=>{
  const {top,root,space,provider,ctx}=await setup()
  const {keys}=await engine.initRepo(provider,space,'正确的密码123',path.join(top,'tmp'))
  await assert.rejects(engine.initRepo(provider,space,'另一个密码456',path.join(top,'tmp')),/已有此工作区的备份/)
  const progress=[]
  const first=await engine.backup(ctx({keys,progress:p=>progress.push(p.phase)}),{root,device:'测试机',keep:5})
  assert.ok(first.uploaded>2.5*1024*1024,'首次应上传全部数据')
  assert.ok(progress.includes('upload')&&progress.at(-1)==='done')
  const second=await engine.backup(ctx({keys}),{root,keep:5})
  assert.equal(second.changed,0);assert.ok(second.uploaded<20000,'无变化时只上传清单，实际 '+second.uploaded)
  await fs.writeFile(path.join(root,'项目A','说明.md'),'# 样区\n样本数 128\n')
  await fs.writeFile(path.join(root,'_木录数据','记录','new.json'),'{"n":1}')
  const third=await engine.backup(ctx({keys}),{root,keep:5})
  assert.equal(third.changed,2);assert.ok(third.uploaded<200000)
  // 网盘上不应出现明文文件名或内容
  for(const f of await fs.readdir(path.join(top,'disk','木录备份',space,'objects'))){
    const buf=await fs.readFile(path.join(top,'disk','木录备份',space,'objects',f))
    assert.ok(!buf.includes(Buffer.from('样本数'))&&!buf.includes(Buffer.from('记录')))
  }
  const list=await engine.snapshots(ctx({keys}))
  assert.equal(list.length,3);assert.equal(list.at(-1).device,'测试机');assert.equal(list[0].files,third.files)
  const out=path.join(top,'restored')
  const r=await engine.restore(ctx({keys}),{snapshot:list[0].name,target:out})
  assert.deepEqual(r.errors,[])
  assert.deepEqual(await tree(out),await tree(root))
  const old=path.join(top,'restored-old')
  await engine.restore(ctx({keys}),{snapshot:list[2].name,target:old})
  assert.equal(await fs.readFile(path.join(old,'项目A','说明.md'),'utf8'),'# 样区\n样本数 106\n')
  await assert.rejects(engine.restore(ctx({keys}),{snapshot:list[0].name,target:out}),/空文件夹/)
  const v=await engine.verify(ctx({keys}),{})
  assert.equal(v.missing,0)
})
test('密码错误被拒绝，换密码后旧密码失效',async()=>{
  const {top,provider,space}=await setup()
  const tmp=path.join(top,'tmp')
  const {repo,keys}=await engine.initRepo(provider,space,'第一个密码abc',tmp)
  await assert.rejects(C.unlock(await engine.readRepo(provider,space,tmp),'错误密码xxxx'),/密码不正确/)
  await engine.changePassword(provider,repo,keys,'第二个密码def',tmp)
  const again=await engine.readRepo(provider,space,tmp)
  await assert.rejects(C.unlock(again,'第一个密码abc'),/密码不正确/)
  const k2=await C.unlock(again,'第二个密码def')
  assert.ok(k2.enc.equals(keys.enc))
  await assert.rejects(C.createRepo('短',space),/至少 8 位/)
})
test('篡改或缺失的数据会被发现，保留份数会清理旧快照',async()=>{
  const {top,root,space,provider,ctx}=await setup()
  const {keys}=await engine.initRepo(provider,space,'正确的密码123',path.join(top,'tmp'))
  for(let i=0;i<4;i++){
    await fs.writeFile(path.join(root,'项目A','说明.md'),'版本 '+i)
    await engine.backup(ctx({keys}),{root,keep:2})
  }
  assert.equal((await engine.snapshots(ctx({keys}))).length,2)
  const objects=path.join(top,'disk','木录备份',space,'objects')
  const big=(await fs.readdir(objects)).map(f=>path.join(objects,f))
  const sizes=await Promise.all(big.map(async f=>[(await fs.stat(f)).size,f]))
  const largest=sizes.sort((a,b)=>b[0]-a[0])[0][1]
  const buf=await fs.readFile(largest);buf[buf.length-5]^=1;await fs.writeFile(largest,buf)
  const snap=(await engine.snapshots(ctx({keys})))[0].name
  const r=await engine.restore(ctx({keys}),{snapshot:snap,target:path.join(top,'r1')})
  assert.equal(r.errors.length,1);assert.match(r.errors[0],/影像\.bin：备份数据校验失败/)
  await fs.unlink(largest)
  const v=await engine.verify(ctx({keys}),{})
  assert.equal(v.missing,1);assert.deepEqual(v.broken,['项目A/成果/影像.bin'])
})
test('加密分段格式：截断、调换和错误密钥都会失败',()=>{
  const keys={enc:randomBytes(32),mac:randomBytes(32)},other={enc:randomBytes(32),mac:randomBytes(32)}
  const plain=randomBytes(C.CHUNK*2+10),box=C.encryptBuffer(keys,plain)
  assert.equal(box.length,C.encryptedSize(plain.length))
  assert.ok(C.decryptBuffer(keys,box).equals(plain))
  assert.throws(()=>C.decryptBuffer(other,box),/校验失败/)
  assert.throws(()=>C.decryptBuffer(keys,box.subarray(0,32+C.CHUNK+16)),/校验失败/)
  assert.ok(C.decryptBuffer(keys,C.encryptBuffer(keys,Buffer.alloc(0))).length===0)
  assert.notEqual(C.objectName(keys,'a'),C.objectName(other,'a'))
})
test('取消备份时抛出已取消并清理临时文件',async()=>{
  const {top,root,space,provider,ctx}=await setup()
  const {keys}=await engine.initRepo(provider,space,'正确的密码123',path.join(top,'tmp'))
  const ac=new AbortController()
  await assert.rejects(engine.backup(ctx({keys,signal:ac.signal,progress:p=>{if(p.phase==='upload'&&p.done>3)ac.abort()}}),{root}),e=>e.code==='cancel')
  assert.deepEqual((await fs.readdir(path.join(top,'tmp'))).filter(n=>n.startsWith('job-')),[])
  assert.equal((await engine.snapshots(ctx({keys}))).length,0)
})
