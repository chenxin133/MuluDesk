'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os')
const {randomBytes,randomUUID}=require('node:crypto')
const webdav=require('../core/cloud/providers/webdav.cjs')
const engine=require('../core/cloud/engine.cjs')
const {startWebDavMock}=require('./mocks/webdav-server.cjs')

test('WebDAV XML 多状态解析兼容多种命名空间并过滤非 200 属性',()=>{
  const xml=`<?xml version="1.0" encoding="utf-8"?>
  <multistatus xmlns="DAV:">
    <response>
      <href>/dav/%E6%9C%A8%E5%BD%95/</href>
      <propstat><prop><resourcetype><collection/></resourcetype><quota-used-bytes>100</quota-used-bytes><quota-available-bytes>900</quota-available-bytes></prop><status>HTTP/1.1 200 OK</status></propstat>
      <propstat><prop><getcontentlength>999999</getcontentlength></prop><status>HTTP/1.1 404 Not Found</status></propstat>
    </response>
    <response>
      <href>/dav/%E6%9C%A8%E5%BD%95/repo.json</href>
      <propstat><prop><resourcetype/><getcontentlength>42</getcontentlength><getlastmodified>Thu, 31 Dec 2026 04:00:00 GMT</getlastmodified></prop><status>HTTP/1.1 200 OK</status></propstat>
    </response>
  </multistatus>`
  const items=webdav.parseMultistatus(xml)
  assert.equal(items.length,2)
  assert.equal(items[0].dir,true)
  assert.equal(items[0].size,0)
  assert.equal(items[0].quotaUsed,100)
  assert.equal(items[0].quotaAvail,900)
  assert.equal(items[1].dir,false)
  assert.equal(items[1].size,42)
  assert.ok(items[1].mtime>0)
})

test('WebDAV Basic 认证连接校验、错误区分、空文件、并发建目录、409 恢复与 503 重试',async()=>{
  const mock=await startWebDavMock({prefix:'/dav/百度网盘',username:'u@test.cn',password:'pw-123',failNextPut:1})
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'mulu-webdav-'))
  try{
    // 错误密码 -> auth
    await assert.rejects(webdav.connect({url:mock.baseUrl,username:'u@test.cn',password:'wrong'}),e=>e.code==='auth')
    // 不存在的目录 -> config
    await assert.rejects(webdav.connect({url:mock.baseUrl+'/不存在',username:'u@test.cn',password:'pw-123'}),e=>e.code==='config')
    // 正确连接
    const account=await webdav.connect({url:mock.baseUrl,username:'u@test.cn',password:'pw-123',folder:'木录备份',label:'OpenList 百度'})
    assert.equal(account.provider,'webdav')
    assert.equal(account.name,'OpenList 百度')

    const drv=webdav.create({account,retryDelay:10})
    const info=await drv.info()
    assert.equal(info.name,'OpenList 百度')
    assert.equal(info.total,10*1024*1024*1024)
    assert.deepEqual(await drv.list(''),[])

    // 空文件 + 并发上传到嵌套新目录（首传触发一次 503 自动重试）
    const empty=path.join(tmp,'empty.bin'),f1=path.join(tmp,'a.bin'),f2=path.join(tmp,'b.bin')
    await fs.writeFile(empty,'')
    const dataA=randomBytes(64*1024),dataB=randomBytes(12*1024)
    await fs.writeFile(f1,dataA);await fs.writeFile(f2,dataB)
    let uploaded=0
    await Promise.all([
      drv.put('sp1/objects/empty.bin',empty,{onBytes:n=>{uploaded+=n}}),
      drv.put('sp1/objects/a.bin',f1,{onBytes:n=>{uploaded+=n}}),
      drv.put('sp1/objects/b.bin',f2,{onBytes:n=>{uploaded+=n}})
    ])
    assert.equal(uploaded,dataA.length+dataB.length)

    // 外部删除目录后，put 遇到 409 应清缓存重建目录并成功
    for(const d of [...mock.dirs])if(d.includes('sp1'))mock.dirs.delete(d)
    for(const fp of [...mock.files.keys()])if(fp.includes('sp1'))mock.files.delete(fp)
    await drv.put('sp1/objects/a.bin',f1,{overwrite:true})
    const listed=await drv.list('sp1/objects')
    assert.deepEqual(listed.map(x=>x.name),['a.bin'])
    assert.equal(listed[0].size,dataA.length)

    // 下载并校验字节与进度
    const out=path.join(tmp,'down.bin')
    let got=0
    await drv.get('sp1/objects/a.bin',out,{onBytes:n=>{got+=n}})
    assert.equal(got,dataA.length)
    assert.ok((await fs.readFile(out)).equals(dataA))
    await assert.rejects(drv.get('sp1/objects/missing.bin',out),e=>e.code==='notfound')

    // 删除（含已不存在文件应忽略）
    await drv.remove(['sp1/objects/a.bin','sp1/objects/missing.bin'])
    assert.deepEqual(await drv.list('sp1/objects'),[])
  }finally{
    await mock.close()
    await fs.rm(tmp,{recursive:true,force:true})
  }
})

test('WebDAV Digest（SHA-256）认证与 stale nonce 轮换',async()=>{
  const mock=await startWebDavMock({prefix:'/dav/nas',username:'nasuser',password:'naspass',authMode:'digest',digestAlgorithm:'SHA-256'})
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'mulu-webdav-digest-'))
  try{
    const account=await webdav.connect({url:mock.baseUrl,username:'nasuser',password:'naspass',folder:''})
    const drv=webdav.create({account,retryDelay:10})
    const src=path.join(tmp,'hello.txt'),dst=path.join(tmp,'out.txt')
    await fs.writeFile(src,'Digest 测试正文')
    await drv.put('sub/hello.txt',src)
    mock.rotateNonce() // 模拟服务端 nonce 过期（stale=true），驱动应自动重协商
    await drv.get('sub/hello.txt',dst)
    assert.equal(await fs.readFile(dst,'utf8'),'Digest 测试正文')
  }finally{
    await mock.close()
    await fs.rm(tmp,{recursive:true,force:true})
  }
})

test('WebDAV 驱动完整跑通加密增量备份、分段上传、核验、恢复与清理',async()=>{
  const mock=await startWebDavMock({prefix:'/dav/夸克网盘',username:'openlist',password:'secret'})
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'mulu-webdav-engine-'))
  const ws=path.join(tmp,'ws'),out=path.join(tmp,'restored')
  try{
    const space=randomUUID()
    await fs.mkdir(path.join(ws,'_木录数据','记录'),{recursive:true})
    await fs.writeFile(path.join(ws,'_木录数据','工作区.json'),JSON.stringify({format:1,space}))
    await fs.writeFile(path.join(ws,'_木录数据','记录','r1.json'),'{"ok":true}')
    await fs.writeFile(path.join(ws,'样区.md'),'# 样区\n样本数 106\n')
    await fs.writeFile(path.join(ws,'大文件.bin'),randomBytes(1.6*1024*1024))

    const account=await webdav.connect({url:mock.baseUrl,username:'openlist',password:'secret',folder:'木录备份'})
    const provider=webdav.create({account,partSize:512*1024,retryDelay:10})
    const ctx=extra=>({provider,space,tmpDir:path.join(tmp,'tmp'),cacheDir:path.join(tmp,'cache'),smallSize:256*1024,packSize:64*1024,...extra})
    const {keys}=await engine.initRepo(provider,space,'WebDavPass2026!',path.join(tmp,'tmp'))

    const b1=await engine.backup(ctx({keys}),{root:ws,device:'测试机',keep:2})
    assert.ok(b1.uploaded>1.6*1024*1024)
    // 确认云端无明文内容
    for(const [fp,f] of mock.files)if(fp.includes('/objects/')){
      assert.ok(!f.data.includes(Buffer.from('样本数')))
    }
    // 修改小文件做增量备份
    await fs.writeFile(path.join(ws,'样区.md'),'# 样区\n样本数 128\n')
    const b2=await engine.backup(ctx({keys}),{root:ws,device:'测试机',keep:2})
    assert.equal(b2.changed,1)
    assert.ok(b2.uploaded<100000,'增量备份不应重复上传 1.6 MB 大文件')

    const v=await engine.verify(ctx({keys}),{})
    assert.equal(v.missing,0)
    const repos=await engine.listRepos(provider)
    assert.equal(repos.length,1);assert.equal(repos[0].space,space);assert.equal(repos[0].count,2)

    const snaps=await engine.snapshots(ctx({keys}))
    const r=await engine.restore(ctx({keys}),{snapshot:snaps[0].name,target:out})
    assert.deepEqual(r.errors,[])
    assert.equal(await fs.readFile(path.join(out,'样区.md'),'utf8'),'# 样区\n样本数 128\n')
    assert.ok((await fs.readFile(path.join(out,'大文件.bin'))).equals(await fs.readFile(path.join(ws,'大文件.bin'))))
  }finally{
    await mock.close()
    await fs.rm(tmp,{recursive:true,force:true})
  }
})
