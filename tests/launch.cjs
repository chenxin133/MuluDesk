const {_electron}=require('playwright-core')
const path=require('node:path'),fs=require('node:fs/promises')
const root=path.resolve(__dirname,'..')
async function openApp(options={}){
  const profile=path.resolve(root,'.checks',options.profile||'preview')
  const report=path.resolve(root,'.checks','reports')
  await fs.mkdir(profile,{recursive:true});await fs.mkdir(report,{recursive:true})
  const env={...process.env,MULU_TEST_DATA:profile,...(options.env||{})}
  delete env.ELECTRON_RUN_AS_NODE
  const exe=options.exe||process.env.MULU_TEST_EXE
  const app=await _electron.launch({
    executablePath:exe||require('electron'),args:exe?[]:[root],env,timeout:45000
  })
  const issues=[]
  try{
    const page=await app.firstWindow({timeout:25000})
    page.on('pageerror',e=>{console.log('PAGE ERROR',e.message);issues.push(e.message)})
    page.on('console',m=>{if(['error','warning'].includes(m.type())){console.log('CONSOLE',m.type(),m.text().slice(0,450));if(m.type()==='error')issues.push(m.text().slice(0,300))}})
    const resize=(w,h)=>app.evaluate(({BrowserWindow},[w,h])=>{const win=BrowserWindow.getAllWindows()[0];win.setContentSize(w,h)},[w,h])
    await resize(...(options.size||[1390,850]))
    page.setDefaultTimeout(10000)
    const shot=async name=>{await page.waitForTimeout(350);await page.screenshot({path:path.join(report,name+'.png')})}
    await page.waitForLoadState('domcontentloaded')
    await page.locator('.sidebar').waitFor({timeout:15000}).catch(async e=>{
      console.log('启动页',await page.locator('body').innerText());await shot('startupFailure');throw e
    })
    return {app,page,issues,profile,report,resize,shot}
  }catch(e){await app.close();throw e}
}
module.exports={openApp}
if(require.main===module)(async()=>{
  const {app,page,shot}=await openApp()
  try{
    console.log((await page.locator('body').innerText()).slice(0,580))
    if(process.argv.includes('--capture')){
      await shot('home')
      await page.locator('.project-card').first().click()
      await page.waitForTimeout(700)
      await shot('board')
    }
  }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
