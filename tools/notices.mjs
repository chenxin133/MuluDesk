import fs from 'node:fs/promises'
import path from 'node:path'
export async function notices(){
  const inputs=JSON.parse(await fs.readFile('tools/modules.json','utf8'))
  const dirs=new Set(['node_modules/electron'])
  for(const file of inputs){
    const a=file.replaceAll('\\','/').split('/')
    const k=a.lastIndexOf('node_modules')
    if(k>=0)dirs.add(a.slice(0,k+(a[k+1].startsWith('@')?3:2)).join('/'))
  }
  const items=[]
  for(const dir of [...dirs].sort()){
    const manifest=JSON.parse(await fs.readFile(path.join(dir,'package.json'),'utf8'))
    const {name,version,license,repository}=manifest
    const sources=(await fs.readdir(dir,{withFileTypes:true})).filter(f=>f.isFile()&&/^(licen[cs]e|copyright|notice|copying)(\.|-|$)/i.test(f.name))
    const texts=[]
    for(const f of sources)texts.push(await fs.readFile(path.join(dir,f.name),'utf8'))
    if(name==='saxes')texts.push(await fs.readFile('docs/saxes-LICENSE.txt','utf8'))
    if(name==='lerc')texts.push('Copyright 2015-2021 Esri\n'+await fs.readFile('node_modules/pdfjs-dist/LICENSE','utf8'))
    if(!texts.length)throw Error('缺少许可原文 '+name)
    const url=String(repository?.url||repository||manifest.homepage||'https://www.npmjs.com/package/'+name).replace('git+','').replace('git://','https://')
    items.push([name+' '+version+'   '+license,url,...texts].join('\n\n'))
  }
  const intro='木录 / MuluDesk · Third-party notices\n'+items.length+' bundled packages. Each component remains subject to its own terms.\nElectron, Chromium, PDF.js CMaps and fonts also carry their notices and licenses next to their files.\nNatural Earth coastline data via world-atlas, public domain. https://www.naturalearthdata.com/'
  return [intro,...items].join('\n\n'+'='.repeat(78)+'\n\n')
}
