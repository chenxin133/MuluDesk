'use strict'
const path=require('node:path')
const os=require('node:os')
const fs=require('node:fs/promises')
const {execFile}=require('node:child_process')
const {promisify}=require('node:util')
const {readSmall}=require('./paths.cjs')
const {safeZip}=require('./documents.cjs')
const officeExt=/^\.(docx?|xls[x]?|ppt[x]?)$/i
const limit=128*1024*1024
let previous=Promise.resolve()

// Native print layout is opt-in. Never pass a user path to a command interpreter.
// Provide Office with a local read-only copy, with macros and external refresh disabled.
function checkNative(bytes,ext){
  if(!officeExt.test(ext))throw Error('原版式仅支持 DOC、DOCX、XLS、XLSX、PPT 和 PPTX。含宏格式请使用内置预览')
  if(bytes.length>limit)throw Error('文件超过 128 MB，请用系统程序打开')
  if(ext.endsWith('x')){
    let count=0
    const parts=safeZip(bytes,n=>{
      if(++count>30000)throw Error('文档部件过多')
      if(/(?:vbaProject\.bin|\/(?:activeX|macroSheets|externalLinks|queryTables)\/|xl\/connections\.xml)/i.test(n))
        throw Error('文档内含宏、活动控件或外部连接，无法使用原版式。请使用内置预览')
      return /\.rels$|^\[Content_Types\]\.xml$|^word\/document\.xml$/i.test(n)
    },72*1024*1024)
    if(!parts['[Content_Types].xml'])throw Error('Office 文件不完整，请使用内置预览')
    for(const [name,data] of Object.entries(parts)){
      const text=Buffer.from(data).toString('utf8')
      if(/macroEnabled|macrosheet|vbaProject/i.test(text)&&name==='[Content_Types].xml')throw Error('原版式不处理含宏文档')
      if(name.endsWith('.rels')&&Array.from(text.matchAll(/<Relationship\b[^>]*>/gi),m=>m[0]).some(
        tag=>/TargetMode\s*=\s*["']External["']/i.test(tag)&&!/\/hyperlink["']/i.test(tag)))
        throw Error('文档有外部数据或模板链接，请使用内置预览')
      if(name==='word/document.xml'&&/\b(?:DDEAUTO|INCLUDETEXT|INCLUDEPICTURE)\b/i.test(text))throw Error('文档含动态外部内容，请使用内置预览')
    }
  }
}
async function convert(bytes,ext){
  ext=ext.toLowerCase()
  checkNative(bytes,ext)
  if(process.platform!=='win32')throw Error('此操作需要 Windows 和本机 Microsoft Office')
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'MuluOffice-'))
  const input=path.join(dir,'document'+ext),out=path.join(dir,'print.pdf')
  try{
    await fs.writeFile(input,bytes,{flag:'wx'})
    const script=await fs.readFile(path.join(__dirname,'office.ps1'),'utf8')
    const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
    try{
      await promisify(execFile)(exe,['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',script],{
        windowsHide:true,timeout:90000,cwd:dir,
        env:{...process.env,MULU_OFFICE_INPUT:input,MULU_OFFICE_OUTPUT:out}})
    }catch(e){
      const detail=String(e.stderr||'').trim().split(/\r?\n/)[0].slice(0,240)
      throw Error(e.killed?'转换超过 90 秒，请检查 Office 有无等待处理的提示。':
        '无法生成原版式。请确认已安装并激活相应 Office 应用，文档未加密且能正常打开。'+(detail?' '+detail:''))
    }
    const pdf=await readSmall(out,limit)
    if(pdf.subarray(0,5).toString()!=='%PDF-')throw Error('未生成有效 PDF，建议使用内置预览')
    return pdf
  }finally{
    for(const name of [input,out])await fs.unlink(name).catch(()=>{})
    await fs.rmdir(dir).catch(()=>{})
  }
}
function toPdf(bytes,ext){
  const next=previous.then(()=>convert(bytes,ext))
  previous=next.catch(()=>{})
  return next
}
module.exports={checkNative,toPdf}
