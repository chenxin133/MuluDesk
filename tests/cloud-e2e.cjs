'use strict'
// Electron 端到端测试：覆盖全部 4 种网盘/备份目标——
// WebDAV（真实 HTTP PROPFIND/MKCOL/PUT/GET/DELETE 经 Electron session.fetch）、
// 本机同步文件夹（真实磁盘目录）、百度网盘（二维码模拟）和 Google Drive（回环 PKCE 模拟），
// 完整走通连接、Windows safeStorage 加密保存、AES-256 加密增量备份、核验、跨电脑恢复、窄窗和深色布局检查。
const assert=require('node:assert/strict')
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os')
const {openApp}=require('./launch.cjs')
const {startBaiduMock}=require('./mocks/baidu-server.cjs')
const {startGDriveMock}=require('./mocks/gdrive-server.cjs')
const {startWebDavMock}=require('./mocks/webdav-server.cjs')

;(async()=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'mulu-cloud-e2e-'))
  const ws=path.join(tmp,'正式工作区')
  const restoreWebdav=path.join(tmp,'恢复_WebDAV')
  const restoreLocal=path.join(tmp,'恢复_本机同步')
  const restoreBaidu=path.join(tmp,'恢复_百度')
  const restoreGdrive=path.join(tmp,'恢复_谷歌')
  const localDisk=path.join(tmp,'百度同步空间模拟')
  const credsFile=path.join(tmp,'creds.json')
  const endpointsFile=path.join(tmp,'endpoints.json')
  for(const d of [ws,restoreWebdav,restoreLocal,restoreBaidu,restoreGdrive,localDisk])await fs.mkdir(d,{recursive:true})
  await fs.writeFile(path.join(ws,'样区记录.md'),'# 样区调查\n样本数 106\n')

  const webdavMock=await startWebDavMock({prefix:'/dav/百度网盘',username:'openlist',password:'dav-secret'})
  const baiduMock=await startBaiduMock({deviceScript:['authorization_pending','ok']})
  const gdriveMock=await startGDriveMock()
  await fs.writeFile(credsFile,JSON.stringify({baidu:baiduMock.credentials,gdrive:gdriveMock.credentials}))
  await fs.writeFile(endpointsFile,JSON.stringify({baidu:baiduMock.endpoints,gdrive:gdriveMock.endpoints}))

  const profileName='cloud-e2e-'+Date.now()
  const {app,page,issues,shot,resize}=await openApp({
    profile:profileName,
    env:{MULU_CLOUD_CREDENTIALS:credsFile,MULU_CLOUD_ENDPOINTS:endpointsFile,MULU_CLOUD_NO_BROWSER:'1'}
  })
  const by=(sel,text)=>page.locator(sel).filter({hasText:text}).first()
  const checkLayout=async name=>{
    await page.waitForTimeout(260)
    await shot(name)
    const bad=await page.evaluate(()=>[...document.querySelectorAll('.page,.tray,.tray-card,.modal,.modal-body,.cloud-providers')].filter(el=>el.scrollWidth>el.clientWidth+4).map(el=>[el.className,el.scrollWidth,el.clientWidth]))
    assert.deepEqual(bad,[],name+' 不应出现横向溢出：'+JSON.stringify(bad))
  }
  async function setDialogFolder(folder){
    await app.evaluate(({dialog},p)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[p]})},folder)
  }
  async function autoConfirm(){
    await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:0})})
  }
  try{
    // 1. 切换到测试工作区（非体验空间）
    await autoConfirm()
    await setDialogFolder(ws)
    await page.locator('.sidebar .workspace').click()
    await by('.modal button','选择本机同步目录').click()
    await page.waitForTimeout(500)
    assert.ok((await page.locator('.sidebar .workspace').innerText()).includes('正式工作区'),'已切到正式工作区')

    // 2. 从设置页进入 同步与历史 → 网盘与备份
    await page.locator('.sidebar .settings-trigger').click()
    await by('button','配置网盘备份').click()
    await page.getByText('网盘加密增量备份').waitFor()
    await checkLayout('cloud-initial')

    // 3. 添加 WebDAV 服务（验证 Electron session.fetch 支持 PROPFIND / MKCOL / PUT / GET）
    await by('.cloud-card button','添加 WebDAV 服务').click()
    await page.locator('.modal').waitFor()
    await by('.modal [role="tab"]','OpenList / AList').click()
    await checkLayout('cloud-webdav-modal')
    const wdInputs=page.locator('.modal input')
    await wdInputs.nth(0).fill(webdavMock.baseUrl)
    await wdInputs.nth(1).fill(webdavMock.username)
    await wdInputs.nth(2).fill(webdavMock.password)
    await wdInputs.nth(3).fill('木录备份')
    await wdInputs.nth(4).fill('OpenList 百度网盘')
    await by('.modal button','测试并连接').click()
    await page.locator('.modal').waitFor({state:'detached',timeout:15000})
    await page.getByText('WebDAV 网盘 · OpenList 百度网盘').waitFor()
    console.log('WEBDAV CONNECT OK')

    // 设置 WebDAV 加密密码并执行首次 + 增量备份 + 核验 + 恢复
    await by('button','输入密码解锁').click()
    await page.locator('.modal').waitFor()
    const wpw=page.locator('.modal input[type="password"]')
    await wpw.nth(0).fill('WebDavPass2026!')
    await wpw.nth(1).fill('WebDavPass2026!')
    await by('.modal button','确认并初始化').click()
    await page.locator('.modal').waitFor({state:'detached'})
    await page.getByText('AES-256 已解锁').waitFor()

    await by('button','立即备份').click()
    await page.locator('.cloud-snap-row').first().waitFor({timeout:20000})
    await fs.writeFile(path.join(ws,'样区记录.md'),'# 样区调查\n样本数 118\n')
    await by('button','立即备份').click()
    await page.waitForFunction(()=>document.querySelectorAll('.cloud-snap-row').length===2,{timeout:20000})
    await by('button','核验最新一份').click()
    await page.getByText('完整性核验通过').waitFor({timeout:15000})
    await checkLayout('cloud-webdav-backed-up')

    await setDialogFolder(restoreWebdav)
    await page.locator('.cloud-snap-row').nth(1).getByRole('button',{name:'恢复到空文件夹'}).click()
    await page.getByText('恢复完成').waitFor({timeout:20000})
    assert.equal(await fs.readFile(path.join(restoreWebdav,'样区记录.md'),'utf8'),'# 样区调查\n样本数 106\n')
    console.log('WEBDAV BACKUP + INCREMENTAL + VERIFY + RESTORE OK')

    // 4. 测试本机或同步文件夹（配合百度网盘客户端同步空间）
    await setDialogFolder(localDisk)
    await by('.cloud-card button','选择目录').click()
    await page.getByText('本机目录 · '+localDisk).waitFor()
    await by('button','输入密码解锁').click()
    await page.locator('.modal').waitFor()
    const lpw=page.locator('.modal input[type="password"]')
    await lpw.nth(0).fill('LocalSync2026!')
    await lpw.nth(1).fill('LocalSync2026!')
    await by('.modal button','确认并初始化').click()
    await page.locator('.modal').waitFor({state:'detached'})
    await by('button','立即备份').click()
    await page.locator('.cloud-snap-row').first().waitFor({timeout:20000})
    await by('button','核验最新一份').click()
    await page.getByText('完整性核验通过').waitFor({timeout:15000})
    await setDialogFolder(restoreLocal)
    await page.locator('.cloud-snap-row').first().getByRole('button',{name:'恢复到空文件夹'}).click()
    await page.getByText('恢复完成').waitFor({timeout:20000})
    assert.equal(await fs.readFile(path.join(restoreLocal,'样区记录.md'),'utf8'),'# 样区调查\n样本数 118\n')
    console.log('LOCAL SYNC BACKUP + VERIFY + RESTORE OK')

    // 5. 连接百度网盘（二维码授权自动轮询）并切换使用
    await by('.cloud-card button','连接 百度网盘').click()
    await page.locator('.modal').waitFor()
    const qrSrc=await page.locator('.cloud-qr').getAttribute('src').catch(()=>null)
    assert.ok(qrSrc&&qrSrc.startsWith('data:image/png;base64,'),'二维码应通过主进程转为 data URL 显示')
    await page.locator('.modal').waitFor({state:'detached',timeout:15000})
    const bdCard=page.locator('.cloud-card').filter({has:page.locator('.cloud-card-head b',{hasText:/^百度网盘$/})})
    await bdCard.getByRole('button',{name:'使用'}).click()
    await page.getByText('百度网盘 · '+baiduMock.netdiskName).waitFor()
    console.log('BAIDU AUTH OK')

    await by('button','输入密码解锁').click()
    await page.locator('.modal').waitFor()
    const pwInputs=page.locator('.modal input[type="password"]')
    await pwInputs.nth(0).fill('MuluCloud2026!')
    await pwInputs.nth(1).fill('MuluCloud2026!')
    await by('.modal button','确认并初始化').click()
    await page.locator('.modal').waitFor({state:'detached'})
    await by('button','立即备份').click()
    await page.locator('.cloud-snap-row').first().waitFor({timeout:20000})
    await fs.writeFile(path.join(ws,'样区记录.md'),'# 样区调查\n样本数 128\n')
    await by('button','立即备份').click()
    await page.waitForFunction(()=>document.querySelectorAll('.cloud-snap-row').length===2,{timeout:20000})
    await by('button','核验最新一份').click()
    await page.getByText('完整性核验通过').waitFor({timeout:15000})
    await setDialogFolder(restoreBaidu)
    await page.locator('.cloud-snap-row').nth(1).getByRole('button',{name:'恢复到空文件夹'}).click()
    await page.getByText('恢复完成').waitFor({timeout:20000})
    assert.equal(await fs.readFile(path.join(restoreBaidu,'样区记录.md'),'utf8'),'# 样区调查\n样本数 118\n')
    console.log('BAIDU BACKUP + INCREMENTAL + VERIFY + RESTORE OK')

    // 6. 测试 Google Drive 回环 + PKCE 授权、加密备份、核验与恢复
    await by('.cloud-card button','连接 Google Drive').click()
    await page.locator('.modal').waitFor()
    await by('.modal button','复制登录链接').click()
    const authUrl=await app.evaluate(({clipboard})=>clipboard.readText())
    assert.ok(authUrl.startsWith(gdriveMock.endpoints.accounts),'应获取到 Google OAuth 链接：'+authUrl)
    const cbRes=await fetch(authUrl,{redirect:'follow'})
    assert.equal(cbRes.status,200)
    await page.locator('.modal').waitFor({state:'detached',timeout:15000})
    const gdCard=page.locator('.cloud-card').filter({has:page.locator('.cloud-card-head b',{hasText:/^Google Drive$/})})
    await gdCard.getByRole('button',{name:'使用'}).click()
    await page.getByText('Google Drive · '+gdriveMock.email).waitFor()
    console.log('GDRIVE AUTH OK')

    await by('button','输入密码解锁').click()
    await page.locator('.modal').waitFor()
    const gpw=page.locator('.modal input[type="password"]')
    await gpw.nth(0).fill('GooglePass2026!')
    await gpw.nth(1).fill('GooglePass2026!')
    await by('.modal button','确认并初始化').click()
    await page.locator('.modal').waitFor({state:'detached'})
    await by('button','立即备份').click()
    await page.locator('.cloud-snap-row').first().waitFor({timeout:20000})
    await by('button','核验最新一份').click()
    await page.getByText('完整性核验通过').waitFor({timeout:15000})
    await setDialogFolder(restoreGdrive)
    await page.locator('.cloud-snap-row').first().getByRole('button',{name:'恢复到空文件夹'}).click()
    await page.getByText('用木录打开恢复后的工作区').waitFor({timeout:20000})
    assert.equal(await fs.readFile(path.join(restoreGdrive,'样区记录.md'),'utf8'),'# 样区调查\n样本数 128\n')
    console.log('GDRIVE BACKUP + VERIFY + RESTORE OK')

    // 7. 检查窄窗（1040x670）与深色主题下的界面排版
    await checkLayout('cloud-gdrive-restored')
    await resize(1040,670)
    await checkLayout('cloud-narrow')
    await page.locator('.sidebar .settings-trigger').click()
    await by('.switch button','深色').click()
    await by('button','管理网盘备份').click()
    await checkLayout('cloud-dark')
    await page.locator('.sidebar .settings-trigger').click()
    await by('.switch button','明亮').click()
    await resize(1390,850)

    // 8. 跨电脑恢复弹窗：切到 WebDAV 账号查找并解密快照列表
    await by('button','管理网盘备份').click()
    await by('button','恢复其他备份').click()
    await page.locator('.modal').waitFor()
    await page.locator('.modal select').selectOption({label:'WebDAV 网盘 · OpenList 百度网盘'})
    await by('.modal button','查找备份').click()
    await page.locator('.cloud-repo-item').first().waitFor({timeout:10000})
    await page.locator('.modal input[type="password"]').fill('WebDavPass2026!')
    await by('.modal button','查看快照').click()
    await page.locator('.modal .cloud-snap-row').first().waitFor({timeout:10000})
    await checkLayout('cloud-restore-other')
    await page.keyboard.press('Escape')

    // 9. 打开应用凭据弹窗检查
    await by('button','应用凭据').click()
    await page.locator('.modal').waitFor()
    await checkLayout('cloud-credentials')
    await page.keyboard.press('Escape')

    assert.equal(issues.length,0,'运行过程不应有页面或控制台错误：'+issues.join('\n'))
    console.log('CLOUD E2E OK')
  }catch(e){
    await shot('cloud-e2e-failure').catch(()=>{})
    console.error(e);process.exitCode=1
  }finally{
    await app.close()
    await webdavMock.close()
    await baiduMock.close()
    await gdriveMock.close()
    await fs.rm(tmp,{recursive:true,force:true}).catch(()=>{})
  }
})().catch(e=>{console.error(e);process.exitCode=1})
