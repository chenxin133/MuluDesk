'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os')
const {randomBytes,randomUUID}=require('node:crypto')
const gdrive=require('../core/cloud/providers/gdrive.cjs')
const engine=require('../core/cloud/engine.cjs')
const {startGDriveMock}=require('./mocks/gdrive-server.cjs')

async function tempDir(){return fs.mkdtemp(path.join(os.tmpdir(),'mulu-gdrive-'))}

test('Google Drive 本机回环 + PKCE 授权成功、state 不匹配与用户拒绝',async()=>{
  const mock=await startGDriveMock()
  const visit=url=>{fetch(url,{redirect:'follow'}).catch(()=>{})}
  try{
    const account=await gdrive.authorize({fetch,credentials:mock.credentials,endpoints:mock.endpoints,openExternal:visit})
    assert.equal(account.provider,'gdrive')
    assert.equal(account.id,mock.email)
    assert.equal(account.name,mock.email)
    assert.ok(account.tokens.access&&account.tokens.refresh)

    mock.setAuthOutcome('bad_state')
    await assert.rejects(gdrive.authorize({fetch,credentials:mock.credentials,endpoints:mock.endpoints,openExternal:visit}),e=>e.code==='auth'&&/state/.test(e.message))

    mock.setAuthOutcome('denied')
    await assert.rejects(gdrive.authorize({fetch,credentials:mock.credentials,endpoints:mock.endpoints,openExternal:visit}),e=>e.code==='cancel')
  }finally{await mock.close()}
})

test('Google Drive 并发建目录不重复、0/1/多块上传下载、覆盖不重名、onBytes 准确',async()=>{
  const mock=await startGDriveMock(),dir=await tempDir()
  try{
    let saved=null
    const p=gdrive.create({fetch,credentials:mock.credentials,account:mock.account(),saveAccount:async a=>{saved=a},endpoints:mock.endpoints,chunkSize:256*1024,retryDelay:20})
    const f1=path.join(dir,'f1'),f2=path.join(dir,'f2')
    await fs.writeFile(f1,'alpha');await fs.writeFile(f2,'beta')
    await Promise.all([p.put('deep/nested/a.bin',f1),p.put('deep/nested/b.bin',f2)])
    assert.equal(mock.foldersNamed('木录备份').length,1,'根目录只建一次')
    assert.equal(mock.foldersNamed('deep').length,1,'父目录并发只建一次')
    assert.equal(mock.foldersNamed('nested').length,1,'子目录并发只建一次')
    assert.ok(saved?.extra?.rootId,'应缓存根目录 ID')

    const cases=[['empty.bin',Buffer.alloc(0)],['one.bin',Buffer.from('Z')],['multi.bin',randomBytes(1024*1024+777)]]
    for(const [name,data] of cases){
      const src=path.join(dir,'s-'+name),dst=path.join(dir,'d-'+name)
      await fs.writeFile(src,data)
      let up=0,dn=0
      await p.put('ws/objects/'+name,src,{onBytes:n=>{up+=n}})
      assert.equal(up,data.length,'上传字节累计准确 '+name)
      await p.get('ws/objects/'+name,dst,{onBytes:n=>{dn+=n}})
      assert.equal(dn,data.length,'下载字节累计准确 '+name)
      assert.ok((await fs.readFile(dst)).equals(data),'逐字节一致 '+name)
    }

    // overwrite=true 原地更新，不新增重名文件
    const r1=path.join(dir,'r1'),r2=path.join(dir,'r2'),rout=path.join(dir,'rout')
    await fs.writeFile(r1,'{"v":1}');await fs.writeFile(r2,'{"v":2,"updated":true}')
    await p.put('ws/repo.json',r1,{overwrite:true})
    await p.put('ws/repo.json',r2,{overwrite:true})
    assert.equal(mock.filesNamed('repo.json').length,1,'覆盖后仍只有一份 repo.json')
    await p.get('ws/repo.json',rout)
    assert.equal(await fs.readFile(rout,'utf8'),'{"v":2,"updated":true}')

    const info=await p.info()
    assert.equal(info.name,mock.email)
    assert.ok(info.total>0&&info.used>1024*1024)
  }finally{await mock.close();await fs.rm(dir,{recursive:true,force:true})}
})

test('Google Drive 分页列目录、不存在目录、删除、401 刷新、429/500 重试、分块中断续传与取消',async()=>{
  const mock=await startGDriveMock({maxPageSize:15}),dir=await tempDir()
  try{
    let saved=null
    const initial=mock.account()
    const p=gdrive.create({fetch,credentials:mock.credentials,account:initial,saveAccount:async a=>{saved=a},endpoints:mock.endpoints,chunkSize:256*1024,retryDelay:20})
    assert.deepEqual(await p.list('missing/dir'),[])

    // 上传 35 个文件验证分页
    const sample=path.join(dir,'s')
    await fs.writeFile(sample,'ok')
    for(let i=0;i<35;i++)await p.put('page/item'+i+'.bin',sample)
    const listed=await p.list('page')
    assert.equal(listed.length,35)
    await p.remove(['page/item0.bin','page/item1.bin','page/nonexistent.bin'])
    assert.equal((await p.list('page')).length,33)
    await assert.rejects(p.get('page/item0.bin',path.join(dir,'gone')),e=>e.code==='notfound')

    // 401 自动刷新并保留原 refresh_token
    mock.expire(initial.tokens.access)
    const info=await p.info()
    assert.equal(info.name,mock.email)
    assert.ok(saved&&saved.tokens.refresh===initial.tokens.refresh&&saved.tokens.access!==initial.tokens.access)

    // 429、500、分块中断续传
    const big=path.join(dir,'big.bin'),bigOut=path.join(dir,'big-out.bin'),payload=randomBytes(900*1024)
    await fs.writeFile(big,payload)
    mock.fault('upload-init','429',1)
    mock.fault('chunk','500',1)
    mock.fault('chunk','drop',1)
    let up=0
    await p.put('resume/big.bin',big,{onBytes:n=>{up+=n}})
    assert.equal(up,payload.length,'断点续传不应重复统计字节')
    await p.get('resume/big.bin',bigOut)
    assert.ok((await fs.readFile(bigOut)).equals(payload))

    // 空间不足错误分类
    mock.fault('upload-init','quota',1)
    await assert.rejects(p.put('resume/q.bin',sample),e=>e.code==='quota')

    // 取消信号
    const ac=new AbortController();ac.abort()
    await assert.rejects(p.put('resume/c.bin',sample,{signal:ac.signal}),e=>e.code==='cancel')
    await assert.rejects(p.list('resume',{signal:ac.signal}),e=>e.code==='cancel')
  }finally{await mock.close();await fs.rm(dir,{recursive:true,force:true})}
})

test('备份引擎与 Google Drive 驱动联调：加密增量备份、校验与恢复',async()=>{
  const mock=await startGDriveMock(),top=await tempDir()
  try{
    const ws=path.join(top,'ws'),space=randomUUID()
    await fs.mkdir(path.join(ws,'_木录数据','记录'),{recursive:true})
    await fs.writeFile(path.join(ws,'_木录数据','工作区.json'),JSON.stringify({format:1,space}))
    await fs.writeFile(path.join(ws,'_木录数据','记录','a.json'),JSON.stringify({id:'1',name:'谷歌测试'}))
    await fs.writeFile(path.join(ws,'报告.md'),'# Google Drive 备份测试')
    const p=gdrive.create({fetch,credentials:mock.credentials,account:mock.account(),endpoints:mock.endpoints,chunkSize:256*1024,retryDelay:20})
    const tmpDir=path.join(top,'tmp'),cacheDir=path.join(top,'cache')
    const {keys}=await engine.initRepo(p,space,'GDrivePass123!',tmpDir)
    const r1=await engine.backup({provider:p,keys,space,tmpDir,cacheDir},{root:ws,device:'Win测试',keep:5})
    assert.ok(r1.files>=3)
    const r2=await engine.backup({provider:p,keys,space,tmpDir,cacheDir},{root:ws,device:'Win测试',keep:5})
    assert.equal(r2.changed,0)
    const v=await engine.verify({provider:p,keys,space,tmpDir,cacheDir},{})
    assert.equal(v.missing,0)
    const restored=path.join(top,'restored')
    const res=await engine.restore({provider:p,keys,space,tmpDir,cacheDir},{snapshot:r2.snapshot,target:restored})
    assert.deepEqual(res.errors,[])
    assert.equal(await fs.readFile(path.join(restored,'报告.md'),'utf8'),'# Google Drive 备份测试')
  }finally{await mock.close();await fs.rm(top,{recursive:true,force:true})}
})
