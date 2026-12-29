const basename=s=>(s||'').split('/').at(-1)
const dirname=s=>(s||'').split('/').slice(0,-1).join('/')
const ext=s=>basename(s).includes('.')?basename(s).split('.').at(-1).toLowerCase():''
function stem(s) {
  let n=basename(s).replace(/\.[^.]+$/,'').normalize('NFKC')
  let prev
  do {
    prev=n
    n=n.replace(/[-_\s.]+$/,'')
      .replace(/(?:[-_\s.(【]*(?:(?:v(?:er(?:sion)?)?|rev)\s*\d+(?:[._]\d+)*|(?:19|20)\d{2}[-年._]?(?:0?[1-9]|1[012])[-月._]?(?:0?[1-9]|[12]\d|3[01])日?|第[0-9一二三四五六七八九十]+[版稿]|初稿|初版|终稿|定稿|最终稿|终版|最终版|校核版|校核稿|提交版|报审版|报审稿|报批稿|送审稿|送审版|审查稿|评审稿|讨论稿|征求意见稿|修改稿|修改版|修订稿|修订版|正式版|修改|副本|copy|final|draft)\s*[)】]?|\(\d+\))$/i,'')
  }while(n!==prev)
  return n.trim()
}
function suggestions(files,groups=[]) {
  const used=new Set(groups.flatMap(g=>g.versions.map(v=>v.path)))
  const buckets=new Map()
  for(const f of files){
    if(f.dir||used.has(f.path))continue
    const n=stem(f.name)
    if(n.length<2||!ext(f.name))continue
    const key=JSON.stringify([dirname(f.path),n.toLowerCase(),ext(f.name)])
    if(!buckets.has(key))buckets.set(key,{name:n,versions:[]})
    buckets.get(key).versions.push({path:f.path,mtime:f.mtime,size:f.size})
  }
  return [...buckets.values()].filter(b=>b.versions.length>1).map(b=>({...b,versions:b.versions.sort((a,b)=>a.mtime-b.mtime||a.path.localeCompare(b.path,'zh-CN',{numeric:true}))}))
}
function libraryGuess(path) {
  const name=basename(path).replace(/\.[^.]*$/,'')
  const code=name.match(/(?:GB|DB\d{2,6}|CH|JGJ?|HJ|DL|SL|NY|LY|CJJ|JT|JC|DZ|HY|TD|QX|T[/_-]?[A-Z]+)(?:[\/_ -]?T)?\s*\d+(?:\.\d+)?[—– -]\d{2,4}/i)?.[0]
  const type=code?'规范标准':/^(tiff?|jpeg|jpg|png|webp|bmp)$/i.test(ext(path))?'影像资料':/模板/.test(name)?'报告模板':'数据资料'
  return {name:name.replace(code||'','').replace(/^[-_ ]+/,'')||name,path,type,code:(code||'').replace(/^GB[ _-]?T/i,'GB/T').replace(/[—–]/,'-'),status:code?'待核实':'',category:''}
}
const templates=[
  ['遥感科研','立项/数据准备/算法研发/验证分析/成果交付/验收归档','01 项目依据|02 原始资料|03 处理与分析|04 验证记录|05 成果交付'],
  ['技术投标','商机跟进/标书编制/内部审查/投标/归档','01 招标文件|02 资格材料|03 技术方案|04 商务报价|05 审核记录|06 递交文件'],
  ['工程设计','洽谈/方案/初步设计/施工图/实施/验收','01 委托资料|02 调查记录|03 设计文件|04 评审|05 成果'],
  ['装修','量房/方案/预算/施工/验收/售后','01 现场|02 方案|03 报价|04 施工|05 竣工'],
  ['设备制造','需求/设计/采购/装配/调试/验收','01 需求|02 设计|03 采购|04 装配|05 验收'],
  ['电力工程','可研/初设/施工图/施工/验收/投运/结算','01 可研|02 设计|03 实施|04 验收|05 结算'],
  ['银行业务','接洽/尽调/审批/合同/贷后管理','01 客户|02 财务|03 尽调|04 审批|05 合同'],
  ['个人资料','收集/整理/归档','01 待整理|02 常用资料|03 已归档'],
  ['通用项目','筹备/进行中/评审/已完成','01 输入|02 过程|03 交付']
].map(([name,s,f])=>({name,stages:s.split('/'),folders:f.split('|')}))
module.exports={basename,dirname,ext,stem,suggestions,templates,libraryGuess}
