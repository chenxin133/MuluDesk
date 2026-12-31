'use strict'
// 网盘请求的公共层：超时、退避重试、取消、统一错误。各网盘驱动只关心自己的接口格式。
class CloudError extends Error{
  // code: auth 需要重新授权 · quota 空间不足 · rate 频率限制 · network 网络 · notfound 不存在 · config 凭据或参数 · remote 服务端其他错误 · cancel 已取消
  constructor(code,message,detail){super(message);this.code=code;this.detail=detail}
}
const sleep=(ms,signal)=>new Promise((ok,fail)=>{
  if(signal?.aborted)return fail(new CloudError('cancel','已取消'))
  const t=setTimeout(()=>{signal?.removeEventListener('abort',stop);ok()},ms)
  const stop=()=>{clearTimeout(t);fail(new CloudError('cancel','已取消'))}
  signal?.addEventListener('abort',stop,{once:true})
})
const retryable=res=>res.status===408||res.status===429||res.status>=500
function delayFor(attempt,res){
  const after=Number(res?.headers?.get?.('retry-after'))
  if(after>0&&after<120)return after*1000
  return Math.min(30000,1000*2**attempt)+Math.floor(Math.random()*400)
}
/**
 * 发送请求。body 必须可重复发送（Buffer、字符串、URLSearchParams、FormData），以便重试。
 * shouldRetry(res) 返回 true 时按退避重试（若需读取响应体请自行 res.clone() 并读完）；网络错误默认重试。
 */
async function request(fetchImpl,url,{method='GET',headers={},body,signal,timeout=120000,retries=4,shouldRetry=retryable}={}){
  let last
  for(let attempt=0;;attempt++){
    if(signal?.aborted)throw new CloudError('cancel','已取消')
    const timer=AbortSignal.timeout(timeout)
    const combined=signal?AbortSignal.any([signal,timer]):timer
    let res
    try{res=await fetchImpl(url,{method,headers,body,signal:combined,redirect:'follow'})}
    catch(e){
      if(signal?.aborted)throw new CloudError('cancel','已取消')
      last=new CloudError('network',timer.aborted?'网盘响应超时':'无法连接网盘：'+(e.cause?.code||e.message),e)
      if(attempt>=retries)throw last
      await sleep(delayFor(attempt),signal);continue
    }
    if(attempt<retries&&await shouldRetry(res)){
      await res.body?.cancel?.().catch(()=>{})
      await sleep(delayFor(attempt,res),signal);continue
    }
    return res
  }
}
async function json(res){
  const text=await res.text()
  try{return text?JSON.parse(text):{}}catch{throw new CloudError('remote','网盘返回了无法识别的内容（HTTP '+res.status+'）',text.slice(0,300))}
}
const form=obj=>new URLSearchParams(Object.entries(obj).filter(([,v])=>v!=null).map(([k,v])=>[k,typeof v==='object'?JSON.stringify(v):String(v)]))
module.exports={CloudError,request,json,form,sleep}
