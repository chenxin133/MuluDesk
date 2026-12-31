'use strict'
// 备份加密：口令经 scrypt 派生密钥，解开随机主密钥；每个对象用 HKDF 派生独立子密钥，按 1 MB 分段 AES-256-GCM。
// 分段 nonce = 计数器 + 末段标记，可识别截断、调换和篡改。网盘只看到随机名称和密文。
const crypto=require('node:crypto'),fsp=require('node:fs/promises'),native=require('node:fs')
const MAGIC=Buffer.from('MULUENC1'),HEADER=32,CHUNK=1<<20,TAG=16
const FORMAT='mulu-backup/1'
const KDF={N:1<<17,r:8,p:1}
const b64=b=>Buffer.from(b).toString('base64'),unb64=s=>Buffer.from(String(s||''),'base64')
function scrypt(password,salt,{N,r,p}){
  return new Promise((ok,fail)=>crypto.scrypt(String(password).normalize('NFC'),salt,32,{N,r,p,maxmem:512*1024*1024},(e,k)=>e?fail(e):ok(k)))
}
const hkdf=(key,salt,info)=>Buffer.from(crypto.hkdfSync('sha256',key,salt,Buffer.from(info),32))
function seal(key,plain,aad){
  const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv)
  c.setAAD(aad)
  const body=Buffer.concat([c.update(plain),c.final()])
  return Buffer.concat([iv,body,c.getAuthTag()])
}
function unseal(key,box,aad){
  if(box.length<28)throw Error('密文不完整')
  const d=crypto.createDecipheriv('aes-256-gcm',key,box.subarray(0,12))
  d.setAAD(aad);d.setAuthTag(box.subarray(box.length-16))
  return Buffer.concat([d.update(box.subarray(12,box.length-16)),d.final()])
}
function derive(master){
  return {master,enc:hkdf(master,Buffer.alloc(0),'mulu-backup enc'),mac:hkdf(master,Buffer.alloc(0),'mulu-backup mac')}
}
function checkPassword(password){
  if(typeof password!=='string'||[...password].length<8)throw Error('备份密码至少 8 位')
  if(password.length>256)throw Error('备份密码过长')
}
async function wrap(master,password,space){
  checkPassword(password)
  const salt=crypto.randomBytes(16),kek=await scrypt(password,salt,KDF)
  return {kdf:{name:'scrypt',...KDF,salt:b64(salt)},key:b64(seal(kek,master,Buffer.from('mulu-repo:'+space)))}
}
async function createRepo(password,space){
  const master=crypto.randomBytes(32)
  return {repo:{format:FORMAT,space,created:new Date().toISOString(),...await wrap(master,password,space)},keys:derive(master)}
}
async function unlock(repo,password){
  if(repo?.format!==FORMAT)throw Error('无法识别的备份格式，可能需要更新木录')
  const {name,N,r,p,salt}=repo.kdf||{}
  if(name!=='scrypt'||![N,r,p].every(Number.isInteger)||N>1<<20||r>32||p>16)throw Error('备份密钥参数无效')
  const kek=await scrypt(password,unb64(salt),{N,r,p})
  let master
  try{master=unseal(kek,unb64(repo.key),Buffer.from('mulu-repo:'+repo.space))}catch{throw Error('备份密码不正确')}
  return derive(master)
}
const rewrap=async(repo,keys,password)=>({...repo,...await wrap(keys.master,password,repo.space),changed:new Date().toISOString()})
const fromMaster=hex=>derive(Buffer.from(hex,'hex'))
// 对象名只由内容摘要和本仓库的 MAC 密钥决定：相同内容自动去重，网盘无法据此推断内容。
const objectName=(keys,hash)=>crypto.createHmac('sha256',keys.mac).update('obj:'+hash).digest('hex').slice(0,48)+'.bin'
const encryptedSize=n=>HEADER+n+TAG*Math.max(1,Math.ceil(n/CHUNK))
function segmentKey(keys,header){
  if(header.length<HEADER||!header.subarray(0,8).equals(MAGIC))throw Error('不是木录备份对象')
  return hkdf(keys.enc,header.subarray(8,24),'mulu-backup object')
}
function nonce(counter,final){const n=Buffer.alloc(12);n.writeUInt32BE(counter,7);n[11]=final?1:0;return n}
function sealSegment(key,header,counter,plain,final){
  const c=crypto.createCipheriv('aes-256-gcm',key,nonce(counter,final));c.setAAD(header)
  return Buffer.concat([c.update(plain),c.final(),c.getAuthTag()])
}
function openSegment(key,header,counter,box,final){
  try{
    const d=crypto.createDecipheriv('aes-256-gcm',key,nonce(counter,final));d.setAAD(header)
    d.setAuthTag(box.subarray(box.length-TAG))
    return Buffer.concat([d.update(box.subarray(0,box.length-TAG)),d.final()])
  }catch{throw Error('备份数据校验失败，文件可能已损坏或被改动')}
}
function newHeader(keys){
  const header=Buffer.concat([MAGIC,crypto.randomBytes(16),Buffer.alloc(8)])
  return {header,key:segmentKey(keys,header)}
}
function encryptBuffer(keys,plain){
  const {header,key}=newHeader(keys),out=[header]
  const count=Math.max(1,Math.ceil(plain.length/CHUNK))
  for(let i=0;i<count;i++)out.push(sealSegment(key,header,i,plain.subarray(i*CHUNK,(i+1)*CHUNK),i===count-1))
  return Buffer.concat(out)
}
function decryptBuffer(keys,box){
  const header=box.subarray(0,HEADER),key=segmentKey(keys,header),out=[]
  if(box.length<HEADER+TAG)throw Error('备份数据不完整')
  for(let pos=HEADER,i=0;pos<box.length;i++){
    const len=Math.min(CHUNK+TAG,box.length-pos)
    out.push(openSegment(key,header,i,box.subarray(pos,pos+len),pos+len===box.length))
    pos+=len
  }
  return Buffer.concat(out)
}
const abortCheck=signal=>{if(signal?.aborted){const e=Error('已取消');e.code='cancel';throw e}}
// 流式加密到新文件，同时计算明文 SHA-256。source 为可异步迭代的 Buffer 流。
async function encryptStream(keys,source,dest,{signal,onBytes}={}){
  const {header,key}=newHeader(keys),hash=crypto.createHash('sha256')
  const out=await fsp.open(dest,'wx')
  let size=0,counter=0,pending=Buffer.alloc(0)
  try{
    await out.write(header)
    for await(const buf of source){
      abortCheck(signal)
      hash.update(buf);size+=buf.length;onBytes?.(buf.length)
      pending=pending.length?Buffer.concat([pending,buf]):buf
      while(pending.length>CHUNK){await out.write(sealSegment(key,header,counter++,pending.subarray(0,CHUNK),false));pending=pending.subarray(CHUNK)}
    }
    await out.write(sealSegment(key,header,counter,pending,true))
    await out.sync()
  }finally{await out.close()}
  return {hash:hash.digest('hex'),size}
}
// 流式解密：write(buf) 由调用方写到目标位置；返回明文摘要与大小，由调用方与清单比对。
async function decryptFile(keys,src,write,{signal}={}){
  const handle=await fsp.open(src,'r'),hash=crypto.createHash('sha256')
  let size=0
  try{
    const total=(await handle.stat()).size
    if(total<HEADER+TAG)throw Error('备份数据不完整')
    const header=Buffer.alloc(HEADER)
    await handle.read(header,0,HEADER,0)
    const key=segmentKey(keys,header),buf=Buffer.alloc(CHUNK+TAG)
    for(let pos=HEADER,i=0;pos<total;i++){
      abortCheck(signal)
      const len=Math.min(CHUNK+TAG,total-pos)
      const {bytesRead}=await handle.read(buf,0,len,pos)
      if(bytesRead!==len)throw Error('读取备份数据失败')
      const plain=openSegment(key,header,i,buf.subarray(0,len),pos+len===total)
      hash.update(plain);size+=plain.length
      await write(plain)
      pos+=len
    }
  }finally{await handle.close()}
  return {hash:hash.digest('hex'),size}
}
const sha256=buf=>crypto.createHash('sha256').update(buf).digest('hex')
const fileStream=(file,start,end)=>native.createReadStream(file,{start,end,highWaterMark:CHUNK})
module.exports={FORMAT,CHUNK,createRepo,unlock,rewrap,fromMaster,checkPassword,objectName,encryptedSize,encryptBuffer,decryptBuffer,encryptStream,decryptFile,sha256,fileStream}
