import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {createHash,X509Certificate} from 'node:crypto'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {createServer} from 'node:net'
import {setTimeout as delay} from 'node:timers/promises'
const repo=fileURLToPath(new URL('../../',import.meta.url))
const dir=mkdtempSync(join(tmpdir(),'pc-https-'))
const cert=join(dir,'tls')
const server=createServer().listen(0,'127.0.0.1')
await once(server,'listening')
const port=server.address().port
await new Promise(ok=>server.close(ok))
const origin='https://127.0.0.1:'+port
const result={command:'node pocket/test/install.mjs',scope:'Loopback HTTPS, temporary CA verified with curl, exact certificate public key exception in headless Chromium. No Android installation or physical microphone.',profiles:[]}
let host,browser
try{
  execFileSync('python3',['-B','-m','pilot.dev_https','127.0.0.1',cert],{cwd:repo})
  const leaf=new X509Certificate(readFileSync(join(cert,'server.crt')))
  const pin=createHash('sha256').update(leaf.publicKey.export({type:'spki',format:'der'})).digest('base64')
  host=spawn(process.execPath,['pocket/server.mjs','--lab'],{cwd:repo,env:{...process.env,
    TLS_CERT:join(cert,'server.crt'),TLS_KEY:join(cert,'server.key'),HOST:'127.0.0.1',PORT:String(port)}})
  await Promise.race([once(host.stdout,'data'),once(host,'exit').then(()=>{throw Error('HTTPS startup failed')})])
  const options={executablePath:process.env.CHROMIUM||'/usr/bin/chromium',
    args:['--ignore-certificate-errors-spki-list='+pin]}
  for(const route of ['/pocket','/pocket/lab']){
    const url=origin+route
    const content=execFileSync('curl',['-fsS','--noproxy','*','--cacert',join(cert,'test-ca.crt'),url]).toString()
    assert(content.includes('Pocket Change'))
    const context=await chromium.launchPersistentContext(join(dir,route.split('/').at(-1)),{...options,isMobile:true,hasTouch:true,viewport:{width:360,height:740}})
    browser=context.browser()
    result.chromium=browser.version()
    const page=await context.newPage()
    await page.goto(url)
    await page.waitForFunction(()=>navigator.serviceWorker.controller&&document.querySelector('#pass'))
    const observation=await page.evaluate(async()=>{
      const m=await(await fetch(document.querySelector('link[rel=manifest]').href)).json()
      const keys=await caches.keys()
      const requests=await(await caches.open(keys.find(x=>x.startsWith('cm-pocket-')))).keys()
      const paths=requests.map(r=>new URL(r.url).pathname)
      const icons=await Promise.all(m.icons.map(async x=>{
        const bitmap=await createImageBitmap(await(await fetch(x.src)).blob())
        return [bitmap.width,bitmap.height]
      }))
      return {start:m.start_url,display:m.display,icons,paths,secure:isSecureContext,micApi:!!navigator.mediaDevices?.getUserMedia}
    })
    assert.equal(observation.start,route)
    assert(observation.secure&&observation.micApi&&observation.display==='standalone')
    assert.deepEqual(observation.icons,[[192,192],[512,512]])
    assert(!observation.paths.some(p=>p.includes('rpc')||p.includes('fund')))
    for(const file of ['app.js','listen-worker.js','input-worklet.js','style.css'])assert(observation.paths.includes('/pocket/'+file))
    const cdp=await context.newCDPSession(page)
    await cdp.send('Page.enable')
    await delay(350)
    const {installabilityErrors}=await cdp.send('Page.getInstallabilityErrors')
    await cdp.detach()
    await context.setOffline(true)
    await page.reload({waitUntil:'load'})
    await page.locator('#pass').waitFor({timeout:5000})
    await page.waitForFunction(()=>!navigator.onLine&&!!navigator.serviceWorker.controller,null,{timeout:3500}).catch(async()=>console.error(route,await page.evaluate(()=>({offline:!navigator.onLine,controller:!!navigator.serviceWorker.controller}))))
    assert(await page.evaluate(()=>!navigator.onLine&&!!navigator.serviceWorker.controller))
    result.profiles.push({...observation,offlineReload:true,installabilityErrors})
    await context.close()
    browser=null
  }
  console.log(JSON.stringify(result,null,2))
  assert(result.profiles.every(p=>p.installabilityErrors.length===0))
}finally{
  await browser?.close()
  host?.kill()
  rmSync(dir,{recursive:true,force:true})
}
