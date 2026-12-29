const path=require('node:path')
const fs=require('node:fs/promises')
const {exists,META}=require('./paths.cjs')
const {Store}=require('./store.cjs')
const {templates}=require('./rules.cjs')
const {makeFile,ensureDirectories,fingerprints}=require('./files.cjs')
function day(offset=0){const d=new Date();d.setDate(d.getDate()+offset);return d.toLocaleDateString('sv-SE')}
async function demo(root,device){
  await fs.mkdir(root,{recursive:true})
  const first=!(await exists(path.join(root,META)))
  const store=await Store.open(root,device,first)
  if(!first)return store
  const pA='01 模拟项目_Alpha',pB='02 模拟项目_Beta',pC='03 模拟项目_Gamma',pD='04 模拟项目_Delta'
  const project=(id,name,code,client,owner,progress,start,end,template,stage,folder,color,more={})=>({
    kind:'project',id,name,code,client,owner,progress,start:day(start),due:day(end),type:templates[template].name,stages:templates[template].stages,
    stage:templates[template].stages[stage],roots:[folder],color,...more
  })
  const a=pA+'/02 阶段成果/模拟方案报告_v1.md',b=pA+'/02 阶段成果/模拟方案报告_送审稿.md'
  const geo=pA+'/01 基础资料/模拟范围.geojson',survey=pA+'/01 基础资料/模拟采样表.csv',meeting=pA+'/03 评审交付/模拟评审纪要.md'
  const policy='共享资料/模拟记录填写规范.md',note='模拟方案报告'
  const boundary={type:'Polygon',coordinates:[[[100.01,30.01],[100.02,30.08],[100.09,30.09],[100.11,30.02],[100.01,30.01]]]}
  await ensureDirectories(root,[pA+'/01 基础资料',pA+'/02 阶段成果',pA+'/03 评审交付',pB+'/01 原始资料',pB+'/02 过程记录',pC,pD,'共享资料','收件箱'])
  const examples=[
    [a,'# 模拟方案报告（随机示例 v1）\n\n本文件为自动生成的随机模拟文本，仅用于演示版本管理。\n\n## 背景说明\n\n模拟条目 A-01 与占位数据记录。\n\n## 结论\n\n待复核。'],
    [b,'# 模拟方案报告（随机示例 送审稿）\n\n本文件为自动生成的随机模拟文本，仅用于演示版本管理与差异对比。\n\n## 背景说明\n\n补充了模拟采样表与随机时间戳说明。\n\n## 结论\n\n按虚拟分区汇总模拟结果，已附占位范围及复查记录。\n\n## 交付清单\n\n- 模拟范围\n- 模拟采样表\n- 模拟方案报告'],
    [survey,'编号,经度,纬度,备注\nMOCK-01,100.035,30.042,随机模拟点位A\nMOCK-02,100.068,30.059,随机模拟点位B\n'],
    [geo,JSON.stringify({type:'FeatureCollection',features:[{type:'Feature',geometry:boundary,properties:{name:'随机模拟样区'}}]},null,2)],
    [meeting,'# 模拟评审纪要\n\n- 补充随机样点记录表。\n- 核对模拟报告与占位边界数据的日期。\n- 确认定稿后，连同演示附件一起打包交付。'],
    [policy,'# 模拟记录填写规范\n\n本文件为随机生成的演示资料。每条模拟记录需附编号、占位坐标和日期。'],
    [pB+'/01 原始资料/模拟台账.csv','编号,类别,状态\nM01,示例类A,进行中\nM02,示例类B,待核对'],
    [pC+'/模拟需求清单.txt','随机模拟建设计划。占位清单与演示方案待确认。'],
    [pD+'/模拟交付说明.md','本地项目资料管理功能演示文件（随机生成）。'],
    ['收件箱/模拟待归档清单.txt','随机生成的待归档演示文件，可在案头收件箱中分送到任意模拟项目。']
  ]
  for(const [rel,content] of examples)await makeFile(root,rel,content)
  const versions=await fingerprints(root,[a,b],true)
  versions[1].status='送审'
  const rows=[
    project('demo-a','【模拟】星云公园绿地规划','MOCK-001','虚构示范单位A','模拟成员A',75,-46,5,0,4,pA,'#2b5b84',{pinned:true,address:'虚构示例区 A',geometry:boundary}),
    project('demo-b','【模拟】青禾社区书屋改造','MOCK-002','虚构示范单位B','模拟成员B',48,-25,17,0,2,pB,'#3a6b5c',{pinned:true,geometry:{type:'Point',coordinates:[100.14,30.06]}}),
    project('demo-c','【模拟】云杉创客空间搭建','MOCK-003','虚构合作方C','模拟成员C',32,-10,28,2,1,pC,'#b06a2c'),
    project('demo-d','【模拟】微光展厅视觉方案','MOCK-004','虚构示范单位D','模拟成员A',58,-15,8,1,2,pD,'#6e5693'),
    {id:'report',kind:'group',project:'demo-a',name:note,versions,final:b},
    {id:'subject',kind:'node',project:'demo-a',type:'topic',name:'模拟成果复核',body:'演示交付前核对的三项占位内容',color:'#6e5693'},
    {id:'ref',kind:'node',project:'demo-a',type:'file',name:'模拟采样表.csv',path:survey,anchor:'subject'},
    {id:'sticky',kind:'node',project:'demo-a',type:'card',name:'模拟评审补充',body:'演示便笺：统一模拟数据日期，确认报告与附件版本一致。',anchor:'subject',color:'#b06a2c'},
    {id:'reviewlink',kind:'link',project:'demo-a',name:'核对',from:'sticky',to:'f:'+b,color:'#9c6d36'},
    {id:'task1',kind:'task',project:'demo-a',name:'核对模拟方案报告与附件',owner:'模拟成员A',start:day(-2),due:day(),priority:'高',path:b,progress:70,steps:[{name:'确认模拟边界',done:true},{name:'核对演示日期',done:false}]},
    {id:'task2',kind:'task',project:'demo-a',name:'打包交付模拟审定成果',owner:'模拟成员A',start:day(1),due:day(4),priority:'中',progress:0,depends:'task1'},
    {id:'task3',kind:'task',project:'demo-b',name:'整理模拟台账记录',owner:'模拟成员B',start:day(-1),due:day(2),priority:'中',progress:30},
    {id:'task4',kind:'task',project:'demo-d',name:'确认模拟交付文件清单',owner:'模拟成员C',start:day(),due:day(3),priority:'高',progress:10},
    {id:'task5',kind:'task',project:'demo-a',name:'补充模拟样点表',done:true,progress:100,due:day(-3),doneDate:day(-3),owner:'模拟成员A'},
    {id:'review',kind:'review',name:'模拟成果内部评审',project:'demo-a',date:day(-5),result:'修改后通过',stage:'验证分析',attendees:'模拟成员A（汇报）、模拟成员B（复核）',body:'演示意见：交付前核对模拟样点表与边界文件。',path:meeting},
    {id:'manual',kind:'item',type:'规范标准',name:'模拟记录填写规范',category:'技术规定',status:'现行',code:'MOCK-STD-01',source:'虚构演示组',effective:day(-120),path:policy,projects:['demo-a','demo-b']},
    {id:'manual-old',kind:'item',type:'规范标准',name:'模拟记录填写规范（旧版）',category:'技术规定',status:'被替代',replacement:'manual',code:'MOCK-STD-00',source:'虚构演示组',effective:day(-900),projects:['demo-c'],body:'演示：被替代的旧版，引用它的项目会提示换成新版。'},
    {id:'site',kind:'item',type:'收集的数据',name:'随机模拟样区范围',category:'GIS 数据',path:geo,geometry:boundary,projects:['demo-a']},
    {id:'case',kind:'item',type:'地点与案例',name:'模拟对标案例：虚构滨水公园',category:'对标案例',address:'虚构地点',body:'没有文件也能先记名称和地址，以后再附上文件。',tags:'模拟、案例'},
    {id:'knowledge',kind:'note',name:'模拟成果交付检查清单',body:'# 模拟交付前检查\n\n1. 核对虚拟测区与演示日期，保留原始副本。\n2. 确认送审稿与定稿关系。\n3. 使用版本页的「打包交付」，核对清单。\n\n## 复查\n\n若文件被外部软件改写，可以在版本页重新校验。',project:'demo-a',path:meeting,tags:'交付、模拟'},
    {id:'member-a',kind:'person',name:'模拟成员A',org:'虚构演示组',role:'项目负责人',category:'内部人员',projects:['demo-a','demo-d']},
    {id:'member-b',kind:'person',name:'模拟成员B',org:'虚构演示组',role:'技术复核',category:'内部人员',projects:['demo-a','demo-b']},
    {id:'member-c',kind:'person',name:'模拟成员C',org:'虚构合作方C',role:'技术联络',category:'合作单位',projects:['demo-c','demo-d']},
    {id:'desk',kind:'inbox',name:'模拟待归档清单.txt',path:'收件箱/模拟待归档清单.txt'}
  ]
  await store.commit(rows.map(data=>({data})),'载入模拟示例项目')
  return store
}
module.exports={demo,day}
