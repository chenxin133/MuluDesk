const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os')
const {Store}=require('../core/store.cjs')
const {link,reference,referencedBy,rewritePaths,headings,family}=require('../core/knowledge.cjs')
const {bin,undelete,importPages}=require('../core/knowledge-store.cjs')
const {format}=require('../core/knowledge-export.cjs')
const {Packer,Document}=require('docx')
const {unzipSync}=require('fflate')
const note=(id,parent='')=>({id,kind:'note',name:id,parent,body:''})
async function setup(t){
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'mulu-page-'))
  const root=path.join(tmp,'资料'),vault=path.join(tmp,'外部仓库')
  await fs.mkdir(root);await fs.mkdir(vault)
  const s=await Store.open(root,'A',true)
  t.after(async()=>{
    await s.serial
    if(path.dirname(tmp)===os.tmpdir()&&path.basename(tmp).startsWith('mulu-page-'))await fs.rm(tmp,{recursive:true,force:true,maxRetries:3})
  })
  return {tmp,s,vault}
}
test('提及按 ID 识别，同名不会串联，兼容旧页面并跳过代码',()=>{
  const a=note('a'),b={...note('b'),name:'张三'},c={...note('c'),name:'张三'}
  a.body=link('note',b.id,'@张三')+'　`'+link('note','c','@张三')+'`'
  assert.ok(referencedBy(a,b));assert.ok(!referencedBy(a,c))
  assert.ok(referencedBy(a,{...b,name:'已改名'}))
  a.body='请核对 @张三。'
  assert.ok(referencedBy(a,b));assert.ok(!referencedBy(a,{...b,name:'张'}))
  assert.equal(reference('javascript:example'),undefined)
  assert.equal(reference('#mulu/file/%xyz'),undefined)
})
test('附件与文件夹路径改变后更新链接，不修改示例代码',()=>{
  const p='图册/样区(1) #.png',img=link('file',p,'样区',true),folder=link('folder','图册','@图册')
  const result=rewritePaths([img,'`'+img+'`',folder].join('\n\n'),s=>s.replace('图册','备份'))
  assert.equal(result,[link('file',p.replace('图册','备份'),'样区',true),'`'+img+'`',link('folder','备份','@图册')].join('\n\n'))
  assert.deepEqual([2,3,4,3,2,2].map(headings()),['1','1.1','1.1.1','1.2','2','3'])
})
test('目录防循环，回收站整组恢复，30 天后仍可核对历史',async t=>{
  const {s}=await setup(t)
  const rows=[note('a'),note('b','a'),note('c','b')]
  await s.commit(rows.map(data=>({data})),'首版')
  assert.equal(family(s.rows(),'a').size,3)
  await assert.rejects(s.commit([{data:{...s.row('a'),parent:'c'}}],'循环'),/自己或子页面/)
  await s.commit(s.rows().map(r=>({id:r.id,heads:r._heads,data:null})),'删除')
  const group=bin(s)[0]
  assert.equal(group.count,3);assert.equal(group.root,'a')
  const old=s.tips.get('a')[0].op
  const date=old.at
  old.at=new Date(Date.now()-31*86400000).toISOString()
  assert.equal(bin(s).length,0);assert.equal(s.history('a').length,2)
  old.at=date
  await undelete(s,group.id)
  assert.equal(s.row('c').parent,'b');assert.equal(bin(s).length,0)
  await assert.rejects(undelete(s,group.id),/已恢复/)
})
test('导入只复制明确选择的仓库内引用，忽略配置、联接、跨界路径及代码示例',async t=>{
  const {tmp,s,vault}=await setup(t)
  await fs.writeFile(path.join(tmp,'外部.txt'),'不导入')
  await fs.mkdir(path.join(vault,'.obsidian'))
  await fs.writeFile(path.join(vault,'.obsidian','配置.md'),'不导入')
  await fs.symlink(tmp,path.join(vault,'联接'),'junction')
  const text='---\ntags: [甲, 乙]\n---\n\n[[附录]]\n\n![[图.png]]\n\n[附件](材料.pdf)\n\n[外部](../外部.txt)\n\n`[[附录]]`'
  for(const [p,value] of Object.entries({'说明.md':text,'附录.md':'[[说明]]','图.png':'模拟图','材料.pdf':'模拟附件','其他.txt':'不复制'}))await fs.writeFile(path.join(vault,p),value)
  assert.equal(await importPages(s,{folder:vault},async()=>false),null)
  assert.deepEqual(await fs.readdir(s.root),['_木录数据'])
  const r=await importPages(s,{folder:vault},async()=>true)
  assert.equal(r.count,2);assert.equal(r.assets,2);assert.equal(r.unresolved,1)
  const [main,other]=['说明','附录'].map(name=>s.rows().find(n=>n.name===name))
  assert.ok(referencedBy(main,other));assert.ok(referencedBy(other,main))
  assert.ok(main.body.includes('`[[附录]]`')&&main.body.includes('../外部.txt'))
  assert.equal(main.paths.length,2)
  assert.equal(await fs.readFile(path.join(vault,'说明.md'),'utf8'),text)
  assert.equal(await fs.readFile(path.join(s.root,main.paths[0]),'utf8'),'模拟图')
})
test('Word 与打印内容生成真表格、提示框和勾选框，不执行原始 HTML',async t=>{
  const {s}=await setup(t)
  const n={...note('a'),body:'# 汇总\n\n| 指标 | 数值 |\n|---|---|\n| 数量 | 12 |\n\n> [!TIP]\n> 核对来源\n\n- [x] 通过\n\n<script>alert(1)</script>'}
  const {html,word}=await format(s,n)
  assert.ok(html.includes('<table>')&&html.includes('☑')&&html.includes('提示')&&!html.includes('<script>')&&!html.includes('[!TIP]'))
  const zip=unzipSync(await Packer.toBuffer(new Document({sections:[{children:word}]})))
  assert.match(Buffer.from(zip['word/document.xml']).toString(),/<w:tbl>.*数量.*<\/w:tbl>/s)
})
