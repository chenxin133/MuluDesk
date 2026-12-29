const test=require('node:test')
const assert=require('node:assert/strict')
const {libraryGuess,standardCode,libraryTypes,typeOf,categoryTree,inCategory,categoryPath,libraryConfig}=require('../core/library.cjs')
const {validate}=require('../core/store.cjs')

test('规范编号：国标、推荐、地方、团体、企业、行业及两位年份',()=>{
  const cases=[
    ['GB 50016-2014 建筑设计防火规范.pdf','GB 50016-2014','国家标准'],
    ['GBT 50001-17 房屋建筑制图统一标准.pdf','GB/T 50001-17','国家标准'],
    ['GB-T 2260-2007.pdf','GB/T 2260-2007','国家标准'],
    ['GB_T 1234-2024 检测方法.pdf','GB/T 1234-2024','国家标准'],
    ['gb50352-2019民用建筑设计统一标准.pdf','GB 50352-2019','国家标准'],
    ['DB33_T 1234-2021 浙江某规程.pdf','DB33/T 1234-2021','地方标准'],
    ['DB33T1234-21 地方.pdf','DB33/T 1234-21','地方标准'],
    ['T_CECS 123-2020 团体.pdf','T/CECS 123-2020','团体标准'],
    ['Q_GDW 1799.1-2013 安规.pdf','Q/GDW 1799.1-2013','企业标准'],
    ['JGJT 98-2010 砌筑砂浆.pdf','JGJ/T 98-2010','行业标准'],
    ['SL 44—2006 水利水电工程设计洪水.pdf','SL 44-2006','行业标准'],
    ['ＧＢ　５００１６－２０１４.pdf','GB 50016-2014','国家标准']
  ]
  for(const [file,code,category] of cases){
    const g=libraryGuess(file)
    assert.equal(g.code,code,file)
    assert.equal(g.type,'规范标准',file)
    assert.equal(g.category,category,file)
    assert.equal(g.status,'待核实',file)
    assert.ok(g.name&&(g.name===code||!g.name.includes(code)),file)
  }
  assert.equal(standardCode('Test 12-2020 notes'),null)
  assert.equal(standardCode('会议纪要 2024-05'),null)
})

test('没有编号按名称和扩展名归类，已废止自动标上',()=>{
  const g=libraryGuess('CJJ 37-2012 城市道路工程设计规范（已废止）.pdf')
  assert.equal(g.status,'废止');assert.equal(g.name,'城市道路工程设计规范')
  assert.deepEqual([libraryGuess('某市规划管理办法.docx').type,libraryGuess('某市规划管理办法.docx').category],['规范标准','政策法规'])
  assert.equal(libraryGuess('变电站设计技术规定.docx').category,'技术规定')
  assert.equal(libraryGuess('数据处理方法.docx').type,'收集的数据')
  assert.equal(libraryGuess('可研报告模板.docx').type,'报告模板')
  assert.deepEqual([libraryGuess('DJI_0012.JPG').type,libraryGuess('DJI_0012.JPG').category],['影像资料','航拍'])
  assert.equal(libraryGuess('范围.shp').category,'GIS 数据')
  assert.deepEqual([libraryGuess('资料库/影像资料/现场照片/东岸/a.jpg').type,libraryGuess('资料库/影像资料/现场照片/东岸/a.jpg').category],['影像资料','现场照片/东岸'])
})

test('类型可覆盖、隐藏、自定义，旧类型名按别名归入',()=>{
  const rows=[
    {kind:'libtype',id:'lt-place',name:'地点与案例',hidden:true},
    {kind:'libtype',id:'custom1',name:'材料小样',categories:['石材','木材/实木'],fields:[{name:'单价',kind:'number'},{name:'等级',kind:'select',options:'A、B'}],order:20},
    {kind:'item',id:'a',name:'旧数据',type:'数据资料'},
    {kind:'item',id:'b',name:'合同',type:'合同范本'}
  ]
  const types=libraryTypes(rows)
  assert.ok(!types.some(t=>t.id==='lt-place'))
  const custom=types.find(t=>t.id==='custom1')
  assert.deepEqual(custom.fields[1].options,['A','B'])
  assert.equal(typeOf(rows[2],types).name,'收集的数据')
  assert.equal(typeOf(rows[3],types).implicit,true)
  const tree=categoryTree(custom,[{category:'木材/实木/橡木'}])
  assert.equal(tree.find(n=>n.name==='木材').children[0].children[0].path,'木材/实木/橡木')
  assert.equal(categoryPath('a / b / c / d / e'),'a/b/c/d')
  assert.ok(inCategory({category:'木材/实木'},'木材'))
  assert.ok(!inCategory({category:'木材料'},'木材'))
  assert.equal(libraryConfig([]).importMode,'move')
})

test('资料类型、资料库设置、随手记和项目动态可以保存',()=>{
  for(const d of [
    {id:'t1',kind:'libtype',name:'制度文件',fields:[],categories:[]},
    {id:'library-settings',kind:'library',name:'资料库设置',folder:'共享/资料库',importMode:'copy'},
    {id:'s1',kind:'scratch',name:'随手记'},{id:'j1',kind:'journal',name:'动态',project:'p1'},
    {id:'i1',kind:'item',name:'资料',fields:{单价:'12'}}
  ])assert.equal(validate(d).id,d.id)
  assert.throws(()=>validate({id:'t2',kind:'libtype',name:'x',fields:'bad'}))
  assert.throws(()=>validate({id:'library-settings',kind:'library',name:'x',folder:'../外面'}))
})
