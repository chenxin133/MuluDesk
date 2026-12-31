'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os')
const {randomBytes,randomUUID}=require('node:crypto')
const baidu=require('../core/cloud/providers/baidu.cjs')
const engine=require('../core/cloud/engine.cjs')
const {startBaiduMock}=require('./mocks/baidu-server.cjs')

async function tempDir(){return fs.mkdtemp(path.join(os.tmpdir(),'mulu-baidu-'))}

test('百度设备码授权完整流程（pending → slow → ok）及 uinfo',async()=>{
  const mock=await startBaiduMock({deviceScript:['authorization_pending','slow_down','ok']})
  try{
    const begin=await baidu.beginAuth({fetch,credentials:mock.credentials,endpoints:mock.endpoints})
    assert.ok(begin.deviceCode&&begin.userCode&&begin.verificationUrl&&begin.qrcodeUrl)
    const r1=await baidu.pollAuth({fetch,credentials:mock.credentials,endpoints:mock.endpoints,deviceCode:begin.deviceCode})
    assert.equal(r1.status,'pending')
    const r2=await baidu.pollAuth({fetch,credentials:mock.credentials,endpoints:mock.endpoints,deviceCode:begin.deviceCode})
    assert.equal(r2.status,'slow')
    const r3=await baidu.pollAuth({fetch,credentials:mock.credentials,endpoints:mock.endpoints,deviceCode:begin.deviceCode})
    assert.equal(r3.status,'ok')
    assert.equal(r3.account.provider,'baidu')
    assert.equal(r3.account.id,String(mock.uk))
    assert.equal(r3.account.name,mock.netdiskName)
    assert.ok(r3.account.tokens.access&&r3.account.tokens.refresh)
  }finally{await mock.close()}
})

test('百度上传 0 字节、1 字节、9MB 多分片，下载逐字节一致，覆盖与秒传、onBytes 准确',async()=>{
  const mock=await startBaiduMock(),dir=await tempDir()
  try{
    const p=baidu.create({fetch,credentials:mock.credentials,account:mock.account(),endpoints:mock.endpoints})
    const cases=[['empty.bin',Buffer.alloc(0)],['one.bin',Buffer.from('A')],['big.bin',randomBytes(9*1024*1024+137)]]
    for(const [name,data] of cases){
      const src=path.join(dir,'src-'+name),dst=path.join(dir,'dst-'+name)
      await fs.writeFile(src,data)
      let upBytes=0,dnBytes=0
      await p.put('ws/objects/'+name,src,{onBytes:n=>{upBytes+=n}})
      assert.equal(upBytes,data.length,'上传字节计数一致 '+name)
      await p.get('ws/objects/'+name,dst,{onBytes:n=>{dnBytes+=n}})
      assert.equal(dnBytes,data.length,'下载字节计数一致 '+name)
      assert.ok((await fs.readFile(dst)).equals(data),'内容逐字节一致 '+name)
    }
    assert.equal(mock.count('superfile2'),1+1+3,'0/1/9MB 应共上传 5 个分片')

    // overwrite=false 同名应报错；overwrite=true 应替换内容
    const v1=path.join(dir,'r1.json'),v2=path.join(dir,'r2.json'),out=path.join(dir,'r-out.json')
    await fs.writeFile(v1,'{"v":1}');await fs.writeFile(v2,'{"v":2,"more":"ok"}')
    await p.put('ws/repo.json',v1)
    await assert.rejects(p.put('ws/repo.json',v2,{overwrite:false}),/已有同名文件/)
    await p.put('ws/repo.json',v2,{overwrite:true})
    await p.get('ws/repo.json',out)
    assert.equal(await fs.readFile(out,'utf8'),'{"v":2,"more":"ok"}')

    // 相同内容上传到新路径应触发秒传（不增加 superfile2 次数）
    const beforeSuper=mock.count('superfile2')
    await p.put('ws/objects/big-copy.bin',path.join(dir,'src-big.bin'))
    assert.equal(mock.count('superfile2'),beforeSuper)

    const info=await p.info()
    assert.equal(info.name,mock.netdiskName)
    assert.ok(info.total>0&&info.used>9*1024*1024)
  }finally{await mock.close();await fs.rm(dir,{recursive:true,force:true})}
})

test('百度列目录分页、不存在目录返回空数组、批量删除与忽略不存在项',async()=>{
  const mock=await startBaiduMock({maxLimit:25,maxDelete:10}),dir=await tempDir()
  try{
    const p=baidu.create({fetch,credentials:mock.credentials,account:mock.account(),endpoints:mock.endpoints,listLimit:25})
    assert.deepEqual(await p.list('not-exist'),[])
    for(let i=0;i<60;i++)mock.seed(p.root+'/many/f'+String(i).padStart(3,'0')+'.bin',Buffer.from('x'+i))
    const list=await p.list('many')
    assert.equal(list.length,60)
    assert.equal(list[0].name,'f000.bin')
    assert.equal(list[59].name,'f059.bin')
    await p.remove(['many/f000.bin','many/f001.bin','many/not-there.bin'])
    assert.equal((await p.list('many')).length,58)
    await assert.rejects(p.get('many/f000.bin',path.join(dir,'miss')),e=>e.code==='notfound')
  }finally{await mock.close();await fs.rm(dir,{recursive:true,force:true})}
})

test('百度令牌过期自动刷新并保存新 refresh_token，频控 31034 / 500 自动重试，取消抛 cancel',async()=>{
  const mock=await startBaiduMock(),dir=await tempDir()
  try{
    let saved=null
    const initial=mock.account()
    const oldRefresh=initial.tokens.refresh
    const p=baidu.create({fetch,credentials:mock.credentials,account:initial,saveAccount:async a=>{saved=a},endpoints:mock.endpoints})
    mock.expire(initial.tokens.access)
    const info=await p.info()
    assert.equal(info.name,mock.netdiskName)
    assert.ok(saved,'刷新后必须调用 saveAccount')
    assert.notEqual(saved.tokens.refresh,oldRefresh,'必须保存轮换后的 refresh_token')
    assert.notEqual(saved.tokens.access,initial.tokens.access)

    // 注入 31034 和 HTTP 500，确认重试后成功
    mock.fault('precreate','31034',1)
    mock.fault('create','500',1)
    const f=path.join(dir,'retry.txt')
    await fs.writeFile(f,'retry-ok')
    await p.put('retry/a.txt',f)
    const out=path.join(dir,'retry-out.txt')
    await p.get('retry/a.txt',out)
    assert.equal(await fs.readFile(out,'utf8'),'retry-ok')

    // 取消信号
    const ac=new AbortController()
    ac.abort()
    await assert.rejects(p.put('retry/b.txt',f,{signal:ac.signal}),e=>e.code==='cancel')
    await assert.rejects(p.list('retry',{signal:ac.signal}),e=>e.code==='cancel')
  }finally{await mock.close();await fs.rm(dir,{recursive:true,force:true})}
})

test('备份引擎与百度驱动联调：加密增量备份、再备份、校验与恢复',async()=>{
  const mock=await startBaiduMock(),top=await tempDir()
  try{
    const ws=path.join(top,'ws'),space=randomUUID()
    await fs.mkdir(path.join(ws,'_木录数据','记录'),{recursive:true})
    await fs.writeFile(path.join(ws,'_木录数据','工作区.json'),JSON.stringify({format:1,space}))
    await fs.writeFile(path.join(ws,'_木录数据','记录','a.json'),JSON.stringify({id:'1',name:'测试项目'}))
    await fs.writeFile(path.join(ws,'说明.txt'),'百度云加密备份测试')
    const p=baidu.create({fetch,credentials:mock.credentials,account:mock.account(),endpoints:mock.endpoints})
    const tmpDir=path.join(top,'tmp'),cacheDir=path.join(top,'cache')
    const {keys}=await engine.initRepo(p,space,'BaiduPass123!',tmpDir)
    const r1=await engine.backup({provider:p,keys,space,tmpDir,cacheDir},{root:ws,device:'Win测试',keep:5})
    assert.ok(r1.files>=3)
    const r2=await engine.backup({provider:p,keys,space,tmpDir,cacheDir},{root:ws,device:'Win测试',keep:5})
    assert.equal(r2.changed,0)
    const v=await engine.verify({provider:p,keys,space,tmpDir,cacheDir},{})
    assert.equal(v.missing,0)
    const restored=path.join(top,'restored')
    const res=await engine.restore({provider:p,keys,space,tmpDir,cacheDir},{snapshot:r2.snapshot,target:restored})
    assert.deepEqual(res.errors,[])
    assert.equal(await fs.readFile(path.join(restored,'说明.txt'),'utf8'),'百度云加密备份测试')
  }finally{await mock.close();await fs.rm(top,{recursive:true,force:true})}
})
