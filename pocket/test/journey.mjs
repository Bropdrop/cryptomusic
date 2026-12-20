// An offline payer and an online merchant. All state changes go through the real UI.
// Only the host's POST response is fault-injected, after Anvil actually accepted the payment.
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync,readdirSync} from 'node:fs'
import {createRequire} from 'node:module'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {getAddress,keccak256} from 'ethers'
import {observer,invoice,approval,status} from './journey/observe.mjs'
import {download,instrument,microphoneInput,packet,sha,wavBytes} from './journey/media.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const require=createRequire(import.meta.url)
const cache=mkdtempSync(join(tmpdir(),'pocket-journey-'))
const fakeInput=join(cache,'input.wav')
const images=process.env.POCKET_SHOTS?resolve(process.env.POCKET_SHOTS):null
if(images)mkdirSync(images,{recursive:true,mode:0o700})
const viewport={width:390,height:844}
const qrFirst=process.argv.includes('--qr-first')
const epoch=performance.now()
const elapsed=start=>Math.round(performance.now()-start)
const now=()=>new Date().toISOString()
const result={
  scope:'Fresh local Anvil. Two separate Chromium profiles. Payer offline emulation. Real wallet signatures. File-backed virtual input. No physical devices, public transaction or participants.',
  command:'node pocket/test/journey.mjs --record'+(qrFirst?' --qr-first':''),started:now(),node:process.version,platform:process.platform,
  firstCompletedAuthorization:qrFirst?'QR image following interrupted playback':'Chromium file-backed microphone',
  viewport,deviceScaleFactor:2,playwright:require('playwright/package.json').version,
  axe:require('axe-core/package.json').version,chainId:31337,
  sha256:{},screens:[],sequence:[],probes:[],media:{},durationsMs:{},
  rpc:{broadcasts:[],payerOfflineMethods:[],payerReconnectMethods:[]},checks:[],failures:[]
}
const paths=['package-lock.json','package.json','server.mjs','test/journey.mjs','../pay/src/sound.js',
  '../pay/src/listen-worker.js','../pay/src/input-worklet.js','../pay/lab/LabUSD.sol',
  '../pilot/static/vendor/dm-sans.woff2','../pilot/static/vendor/bricolage-grotesque.woff2']
for(const dir of ['src','lab','test/journey'])
  paths.push(...readdirSync(join(root,dir),{recursive:true}).filter(f=>/\.(js|mjs|sol|svg|css|html|png|json|webmanifest)$/.test(f)).map(f=>dir+'/'+f))
for(const path of paths.sort())result.sha256[path]=sha(readFileSync(join(root,path)))
try{
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()
  result.checkout=git('rev-parse','HEAD')
  result.inputChanges=git('status','--porcelain','--untracked-files=all','--',...paths).split('\n').filter(Boolean)
}catch{ /* An unpacked archive retains the input hashes. */ }

let phase='start',offline=false,backOnline=false,browser,app,origin,dropped=false
const unexpected=[]
const timings=result.durationsMs
const step=name=>{
  phase=name
  result.sequence.push({step:name,ms:elapsed(epoch),utc:now(),payerOffline:offline})
  console.log(name)
}
const until=async(fn,limit=14000)=>{
  const start=performance.now()
  while(!await fn()){
    if(elapsed(start)>limit)throw Error('Timeout at '+phase)
    await wait(80)
  }
}
const stage=async(page,value,timeout=12000)=>page.locator('#app[data-stage="'+value+'"]').waitFor({timeout})
const click=(page,selector)=>page.locator(selector).first().click()
const text=page=>page.locator('body').innerText()
async function boot(){
  const portServer=createServer()
  await new Promise((ok,bad)=>portServer.once('error',bad).listen(0,'127.0.0.1',ok))
  const port=portServer.address().port
  await new Promise(ok=>portServer.close(ok))
  origin='http://127.0.0.1:'+port
  app=spawn(process.execPath,['server.mjs','--lab'],{cwd:root,detached:true,stdio:['ignore','ignore','inherit'],
    env:{HOME:process.env.HOME,PATH:process.env.PATH,PORT:String(port),HOST:'127.0.0.1'}})
  await until(async()=>{
    if(app.exitCode!==null)throw Error('Local lab exited during startup')
    try{return (await fetch(origin+'/pocket/lab')).ok}catch{return false}
  },35000)
  browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',
    args:['--disable-background-networking','--disable-sync','--disable-component-update',
      '--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+fakeInput+'%noloop']})
  result.chromium=browser.version()
}
function terminate(){
  if(!app?.pid)return
  try{process.kill(-app.pid,'SIGTERM')}catch{}
  app=null
}
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{terminate();process.exit(1)})
process.once('exit',terminate)

// Never expose a passphrase, vault ciphertext, full authorization or raw signed
// transaction in the browser harness's persisted report.
async function journal(page){
  return page.evaluate(()=>{
    const name=Object.keys(localStorage).find(k=>k.startsWith('pc1:'))
    if(!name)return null
    const store=JSON.parse(localStorage.getItem(name))
    return {address:store.vault.address,balance:store.balance,orders:store.history.map(row=>({
      id:row.request.id,issuedAt:row.request.issuedAt,created:row.created,authorization:row.auth?.id,
      approvedAt:row.approvedAt,deliveries:row.deliveries,hash:row.submission?.hash,
      submissionTries:row.submission?.attempts?.length,reports:row.reports.map(r=>r.id),
      states:row.observations.map(r=>r.status),localAttempts:row.attempts.length
    }))}
  })
}
async function order(page){
  const {orders}=await journal(page)
  assert.equal(orders.length,1)
  return orders[0]
}
async function open(role){
  const context=await browser.newContext({viewport,deviceScaleFactor:2,hasTouch:true,isMobile:true,
    permissions:['microphone'],timezoneId:'UTC',locale:'en-CA'})
  const page=await context.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror',err=>unexpected.push({phase,role,error:err.name}))
  await instrument(page)
  context.on('request',req=>{
    const url=new URL(req.url())
    if(/^https?:$/.test(url.protocol)&&url.origin!==origin)unexpected.push({phase,role,error:'external HTTP request'})
    if(role==='payer'&&url.pathname==='/pocket/rpc'&&req.method()==='POST'){
      const method=req.postDataJSON().method
      if(offline)result.rpc.payerOfflineMethods.push(method)
      if(backOnline)result.rpc.payerReconnectMethods.push(method)
    }
  })
  if(role==='merchant'){
    await context.route(url=>url.origin===origin&&url.pathname==='/pocket/rpc',async route=>{
      const req=route.request()
      const payload=req.postDataJSON()
      if(payload?.method!=='eth_sendRawTransaction')return route.continue()
      try{
        const hash=keccak256(payload.params[0])
        const saved=await order(page)
        assert.equal(saved.hash,hash)
        assert.equal(saved.submissionTries,1)
        assert.equal(result.rpc.broadcasts.length,0)
        const before=performance.now()
        const response=await route.fetch({maxRedirects:0})
        assert.equal((await response.json()).result,hash)
        result.rpc.broadcasts.push({time:now(),hash,savedBeforeSending:true,accepted:true,droppedReply:true})
        timings.localRpcAccept=elapsed(before)
        dropped=true
        return route.abort('failed')
      }catch(err){
        unexpected.push({phase,role,error:'Broadcast verification '+err.name})
        return route.abort('failed')
      }
    })
  }
  await page.goto(origin+'/pocket/lab')
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
  await page.evaluate(()=>document.fonts.ready)
  if(role==='payer')await screen(page,'welcome')
  const pass=randomBytes(24).toString('base64url')
  const unlock=async(target=page)=>{
    await target.fill('#pass',pass)
    await click(target,'#unlock')
    await target.locator('#activity').first().waitFor()
  }
  await unlock()
  const address=getAddress((await journal(page)).address)
  await click(page,'#fund')
  await until(async()=> (await journal(page)).balance?.units==='5000000')
  async function reopen(){
    await page.reload()
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
    await unlock()
    assert.equal((await journal(page)).address,address)
    await click(page,'#activity')
    await click(page,'[data-order]')
  }
  return {page,context,address,reopen,unlock}
}

async function probe(page,expectOnline){
  const observed=await page.evaluate(async()=>{
    let reachable=false
    try{
      // Unique, non-cacheable OPTIONS. Any HTTP response counts as connectivity.
      await fetch('/pocket/rpc?probe='+crypto.randomUUID(),{cache:'no-store',method:'OPTIONS',signal:AbortSignal.timeout(3000)})
      reachable=true
    }catch{}
    return {navigatorOnline:navigator.onLine,reachable,controlled:!!navigator.serviceWorker.controller}
  })
  result.probes.push({phase,utc:now(),...observed})
  assert.equal(observed.navigatorOnline,expectOnline)
  assert.equal(observed.reachable,expectOnline)
  assert.equal(observed.controlled,true)
}
const axe=readFileSync(require.resolve('axe-core/axe.min.js'),'utf8')
async function screen(page,name,check=true,focus=null){
  await page.evaluate(async()=>{await document.fonts.ready;window.scrollTo(0,0)})
  if(focus)await page.locator(focus).first().scrollIntoViewIfNeeded()
  await wait(110)
  const save={name,ms:elapsed(epoch),stage:await page.locator('#app').getAttribute('data-stage')}
  if(images){
    assert.equal(await page.locator('input[type=password]:visible').evaluateAll(nodes=>nodes.filter(t=>t.value).length),0)
    await page.screenshot({path:join(images,name+'.png')})
  }
  if(check){
    save.widths={}
    for(const width of [320,360,412,390]){
      await page.setViewportSize({width,height:viewport.height})
      save.widths[width]=await page.evaluate(async()=>{
        await document.fonts.ready
        return document.documentElement.scrollWidth
      })
    }
    await page.evaluate(axe)
    save.axeViolations=await page.evaluate(async()=>{
      const report=await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})
      return report.violations.map(v=>({id:v.id,impact:v.impact,targets:v.nodes.map(n=>n.target)}))
    })
    if(save.axeViolations.length||Object.entries(save.widths).some(([w,s])=>s>Number(w)))console.error(JSON.stringify(save))
  }
  result.screens.push(save)
}

async function importFile(page,buffer,mimeType){
  const name=mimeType==='image/png'?'packet.png':'packet.wav'
  await page.setInputFiles('#file',{name,mimeType,buffer})
}

async function purchaseReceipt(page,key){
  const bytes=await download(page,'#receipt')
  const receipt=JSON.parse(bytes)
  assert.equal(receipt.format,'CM-PC-1 receipt')
  assert.equal(receipt.testOnly,true)
  assert.equal(receipt.request.id,result.invoice.request)
  assert.equal(receipt.request.invoice,result.invoice.invoice)
  assert.equal(receipt.authorization.id,result.authorization.id)
  assert.equal(receipt.transactionHash,result.report.hash)
  assert.equal(receipt.request.amountUnits,1_000_000)
  assert.equal(receipt.request.feePayer,'merchant')
  assert.equal(receipt.merchantReported.at(-1)?.id,result.report.id)
  assert.equal(receipt.merchantReported.at(-1)?.status,'finalized')
  assert(!/privateKey|passphrase|signature"|ciphertext|"raw"|"hex"|0x[a-f0-9]{66,}/i.test(bytes.toString()),'Receipt leaked payload')
  result[key]=receipt
  return receipt
}

async function deliver(page,packetData,mime,key,expectedStage,previousDeliveries){
  const started=performance.now()
  await importFile(page,mime==='image/png'?packetData.qr:packetData.wav,mime)
  await page.waitForFunction(expected=>{
    const key=Object.keys(localStorage).find(k=>k.startsWith('pc1:'))
    return JSON.parse(localStorage.getItem(key))?.history[0]?.deliveries===expected
  },previousDeliveries+1)
  await stage(page,expectedStage)
  timings[key]=elapsed(started)
}
const wav='audio/wav',png='image/png'
const stopped=page=>page.locator('#stop').waitFor({state:'hidden',timeout:32000})

// Reuse the settled wallets only after the checkout proof has finished. Both
// payer tabs have the same localStorage journal and signing identity.
async function sameOriginRace(payer,merchant,chain,settled){
  step('Separate post-checkout test of two simultaneous outgoing approvals')
  const p=payer.page,m=merchant.page
  const twin=await payer.context.newPage()
  twin.setDefaultTimeout(12000)
  await twin.goto(origin+'/pocket/lab')
  await payer.unlock(twin)
  assert.equal((await journal(twin)).address,payer.address)
  const pending=[]
  for(const target of [p,twin]){
    await click(m,'#home')
    await click(m,'#get')
    await stage(m,'requested')
    const screenshot=await m.locator('#qr svg').screenshot()
    await click(target,'#home')
    await click(target,'#pay')
    await importFile(target,screenshot,png)
    await stage(target,'review')
    pending.push((await journal(target)).orders[0].id)
  }
  assert.notEqual(...pending)
  await Promise.all([p,twin].map(tab=>click(tab,'#approve')))
  const relevant=journal=>journal.orders.filter(o=>pending.includes(o.id))
  const authorized=journal=>relevant(journal).filter(o=>o.authorization)
  await until(async()=>authorized(await journal(p)).length>=1)
  await until(async()=>await p.locator('#alert').isVisible() || await twin.locator('#alert').isVisible())
  const declined=await p.locator('#alert').isVisible()?p:twin
  assert.match(await declined.locator('#alert').innerText(),/another payment|already authorized/i)
  const final=await journal(p)
  assert.deepEqual(final.orders,(await journal(twin)).orders)
  assert.equal(relevant(final).length,2)
  assert.equal(authorized(final).length,1)
  assert.equal(result.rpc.broadcasts.length,1)
  assert.deepEqual(await chain.snapshot(),settled)
  result.sameOriginRace={trials:1,tabs:2,freshInvoices:2,approved:1,blocked:1,additionalBroadcasts:0,
    balancesAndNoncesUnchanged:true}
  await twin.close()
}

async function run(){
  await boot()
  step('Provision two disposable local accounts')
  const setup=performance.now()
  const [payer,merchant]=await Promise.all([open('payer'),open('merchant')])
  const p=payer.page,m=merchant.page
  const chain=observer(origin,payer.address,merchant.address)
  assert.notEqual(payer.address,merchant.address)
  const before=result.before=await chain.snapshot()
  assert.equal(before.payer.units,'5000000')
  assert.equal(before.merchant.units,'5000000')
  assert.equal((await journal(p)).orders.length,0)
  assert.equal((await journal(m)).orders.length,0)
  assert.equal((await p.evaluate(()=>window.__journeyTracks())).length,0)
  result.cache=await p.evaluate(async()=>{
    const names=await caches.keys()
    const found=names.find(n=>n.startsWith('cm-pocket-'))
    const cache=await caches.open(found)
    return {name:found,paths:(await cache.keys()).map(r=>new URL(r.url).pathname).sort()}
  })
  for(const asset of ['lab','lab.webmanifest','app.js','listen-worker.js','input-worklet.js'])
    assert(result.cache.paths.includes('/pocket/'+asset))
  result.installation=await p.evaluate(async()=>{
    const manifestURL=document.querySelector('link[rel=manifest]').href
    const manifest=await (await fetch(manifestURL)).json()
    const icons=[]
    for(const i of manifest.icons){
      const img=await createImageBitmap(await (await fetch(new URL(i.src,manifestURL))).blob())
      icons.push(img.width+'x'+img.height)
      img.close()
    }
    return {secure:window.isSecureContext,display:manifest.display,start:manifest.start_url,icons,
      manifest:new URL(manifestURL).pathname}
  })
  assert.deepEqual(result.installation,{secure:true,display:'standalone',start:'/pocket/lab',
    icons:['192x192','512x512'],manifest:'/pocket/lab.webmanifest'})
  await probe(p,true)
  timings.provision=elapsed(setup)
  await screen(p,'payer-home')
  await screen(m,'merchant-home',false)
  if(qrFirst){
    await click(m,'#settings')
    await click(m,'#field')
    await m.fill('#f-receiver','Chromium file-backed virtual input')
    await m.fill('#f-timing','Software only')
    await click(m,'#conditions')
    await click(m,'#consent')
    await click(m,'#done')
  }
  step('Disconnect payer before creating invoice')
  await payer.context.setOffline(true)
  offline=true
  const since=Date.now()
  await probe(p,false)
  await screen(p,'payer-offline')
  const enabled=await m.evaluate(()=>navigator.onLine)
  assert(enabled)
  assert.equal((await journal(p)).orders.length,0)
  step('Merchant creates signed request')
  const issue=performance.now()
  await click(m,'#get')
  await stage(m,'requested')
  timings.createRequest=elapsed(issue)
  await screen(m,'merchant-request')
  const request=await packet(m,'request',images)
  result.media.request=request.summary
  const requestFacts=result.invoice=invoice(request.bytes,merchant.address)
  assert.equal(requestFacts.request,(await order(m)).id)
  assert(requestFacts.issuedAt>=Math.floor(since/1000))
  assert((await order(m)).created>=since)
  step('Receive merchant request while offline')
  await click(p,'#pay')
  await screen(p,'payer-receive')
  await deliver(p,request,png,'requestQrImage','review',0)
  assert.equal((await order(p)).id,requestFacts.request)
  assert.equal((await order(p)).authorization,undefined)
  await screen(p,'payer-review')
  assert((await text(p)).toLowerCase().includes(merchant.address.toLowerCase()),'Review must include full recipient')
  // Return to Home and receive the same request again from its WAV.
  await click(p,'#home')
  await click(p,'#pay')
  await deliver(p,request,wav,'requestWavFile','review',1)
  assert.equal((await order(p)).id,requestFacts.request)
  await probe(p,false)
  step('Explicitly approve the exact amount with the device signer')
  await screen(p,'payer-approve',false,'#approve')
  const approvalAt=performance.now()
  await click(p,'#approve')
  await stage(p,'signed')
  timings.signAndRender=elapsed(approvalAt)
  await screen(p,'payer-signed')
  const payment=await packet(p,'authorization',images)
  result.media.authorization=payment.summary
  const verified=approval(payment.bytes,requestFacts,payer.address)
  result.authorization={id:verified.id,nonce:verified.nonce,calldataDigest:keccak256(verified.input),signer:payer.address}
  const signed=await order(p)
  assert.equal(signed.authorization,verified.id)
  assert(signed.approvedAt>=since)
  assert.equal(signed.hash,undefined)
  assert.equal(result.rpc.broadcasts.length,0)
  step('Interrupt playback and reopen offline')
  await click(p,'#play')
  await p.waitForFunction(()=>window.__journeyAudio.length===1)
  await wait(520)
  await screen(p,'payer-stopping',false)
  await click(p,'#stop')
  await stopped(p)
  await payer.reopen()
  await stage(p,'signed')
  await probe(p,false)
  assert.equal((await order(p)).approvedAt,signed.approvedAt)
  result.storedSigningTime=signed.approvedAt
  const afterRestart=await packet(p,'restored',images)
  assert(afterRestart.wav.equals(payment.wav))
  assert(afterRestart.bytes.equals(payment.bytes))
  assert.equal(await p.locator('#approve').count(),0)
  result.checks.push('Offline reload, unlock and Activity restored the exact approved WAV and QR without another signature.')
  if(qrFirst){
    step('Continue interrupted delivery using the displayed authorization QR')
    await click(m,'#receive')
    await screen(m,'merchant-receive')
    await deliver(m,afterRestart,png,'authorizationQrImage','captured',0)
    assert.equal((await order(m)).authorization,verified.id)
    await screen(m,'merchant-captured')
    assert.equal(result.rpc.broadcasts.length,0)
    assert.deepEqual(await chain.snapshot(),before)
  }
  step('Deliver the saved approval through a file-backed Chromium microphone')
  result.virtual=microphoneInput(payment.wav,fakeInput)
  await click(m,'#receive')
  if(!qrFirst)await screen(m,'merchant-receive')
  const listening=performance.now()
  await click(m,'#listen')
  await m.waitForFunction(()=>window.__journeyTracks().some(t=>t.state==='live'))
  timings.microphoneStart=elapsed(listening)
  await wait(650)
  const transmitting=performance.now()
  await click(p,'#play')
  await p.waitForFunction(()=>window.__journeyAudio.length===1)
  await wait(1800)
  await screen(m,'merchant-listening',false)
  await screen(p,'payer-playing',false)
  await Promise.all([
    (async()=>{
      if(!images)return
      for(let i=1;i<=4;i++){
        await wait(Math.max(0,1800+3400*i-elapsed(transmitting)))
        await Promise.all([screen(m,'merchant-listening-'+i,false),screen(p,'payer-playing-'+i,false)])
      }
    })(),
    stopped(p).then(()=>{timings.payerPlayback=elapsed(transmitting)}),
    stopped(m).then(()=>{timings.merchantMicrophone=elapsed(listening)})
  ])
  result.virtual.tracks=await m.evaluate(()=>window.__journeyTracks())
  result.virtual.player=await p.evaluate(()=>window.__journeyAudio)
  assert.equal(result.virtual.tracks.length,1)
  assert.equal(result.virtual.tracks[0].state,'ended')
  assert.deepEqual(result.virtual.player,[{rate:44100,samples:785862}])
  result.virtual.recovered=(await order(m)).deliveries===(qrFirst?2:1)
  if(!result.virtual.recovered)throw Error('Microphone missed the file-backed payload')
  await stage(m,'captured')
  assert.equal((await order(m)).authorization,verified.id)
  if(qrFirst){
    await click(m,'#settings')
    await click(m,'#field')
    const captured=await download(m,'#recording')
    assert(wavBytes(captured,true).equals(payment.bytes))
    const log=JSON.parse(await download(m,'#export'))
    assert.equal(log.receipts[0].authorization.id,verified.id)
    assert(log.attempts.some(a=>a.channel==='microphone'&&a.outcome==='accepted'&&a.conditions.timing==='Software only'))
    await click(m,'#discard')
    assert.equal(await m.locator('#recording').count(),0)
    result.virtual.explicitOptIn={fieldLog:true,wavMatched:true,discarded:true,sha256:sha(captured)}
    await click(m,'#activity')
    await click(m,'[data-order]')
  }
  if(!qrFirst){
    await screen(m,'merchant-captured')
    assert.deepEqual(await chain.snapshot(),before)
    step('Repeat the same approval by QR')
    await click(m,'#receive')
    await deliver(m,afterRestart,png,'authorizationQrImage','captured',1)
    assert.equal((await order(m)).authorization,verified.id)
  }
  await probe(p,false)
  assert.equal(result.rpc.broadcasts.length,0)
  step('Review merchant gas terms and submit with a lost response')
  const quoting=performance.now()
  await click(m,'#quote')
  await m.locator('#submit:enabled').waitFor()
  timings.merchantQuote=elapsed(quoting)
  await screen(m,'merchant-quote',true,'#submit')
  assert.equal(result.rpc.broadcasts.length,0)
  const submit=performance.now()
  await click(m,'#submit')
  await stage(m,'unresolved')
  await until(async()=>(await order(m)).states.includes('unresolved'))
  timings.signSubmitLostReply=elapsed(submit)
  assert(dropped,'Expected response loss after successful RPC')
  const hash=result.rpc.broadcasts[0].hash
  assert.equal((await order(m)).hash,hash)
  await screen(m,'merchant-uncertain')
  step('Reconnect merchant UI to its saved operation and reconcile')
  await merchant.reopen()
  await stage(m,'unresolved')
  assert.equal((await order(m)).hash,hash)
  const recover=performance.now()
  await click(m,'#check')
  await stage(m,'finalized')
  timings.merchantReconcile=elapsed(recover)
  assert.equal((await order(m)).hash,hash)
  assert.equal((await order(m)).submissionTries,1)
  const after=result.after=await chain.snapshot()
  await screen(m,'merchant-finalized')
  step('Replay the same WAV after settlement')
  await click(m,'#receive')
  await deliver(m,payment,wav,'authorizationWavFile','finalized',2)
  const replayed=await order(m)
  assert.equal(replayed.authorization,verified.id)
  assert.equal(replayed.hash,hash)
  assert.equal(replayed.submissionTries,1)
  assert.deepEqual(await chain.snapshot(),after)
  assert.equal(await m.locator('#submit').count(),0)
  assert.equal(result.rpc.broadcasts.length,1)
  result.replay={sameAuthorization:true,sameInvoice:true,sameSubmission:true,deliveryCount:replayed.deliveries,
    unchangedBalancesAndNonces:true}
  await screen(m,'merchant-replayed',false)
  step('Merchant signs a return status while the payer is still offline')
  const issuingReport=performance.now()
  await click(m,'#report')
  await m.locator('#qr svg').waitFor()
  timings.merchantReport=elapsed(issuingReport)
  const report=await packet(m,'status',images)
  result.media.status=report.summary
  result.report=status(report.bytes,requestFacts,verified,hash)
  await screen(m,'merchant-status')
  step('Import return status offline and retain merchant provenance')
  await probe(p,false)
  await click(p,'#receive')
  await deliver(p,report,qrFirst?wav:png,qrFirst?'statusWavFile':'statusQrImage','reported',2)
  await screen(p,'payer-reported')
  assert.match(await text(p),/merchant[ -]report/i)
  assert.equal((await order(p)).reports[0],result.report.id)
  result.firstStatusSource=qrFirst?'WAV':'QR image'
  await click(p,'#receive')
  await deliver(p,report,qrFirst?png:wav,qrFirst?'statusQrImage':'statusWavFile','reported',3)
  assert.deepEqual((await order(p)).reports,[result.report.id])
  await payer.reopen()
  await stage(p,'reported')
  await probe(p,false)
  const unverified=await purchaseReceipt(p,'offlineReceipt')
  assert.equal(unverified.provenance,'merchant report only')
  assert.deepEqual(unverified.networkObservations,[])
  assert.equal(unverified.stage,'reported')
  assert.deepEqual(result.rpc.payerOfflineMethods,[])
  assert.equal((await journal(p)).balance.units,'5000000')
  await screen(p,'payer-offline-reloaded',false)
  timings.disconnectedIncludingTests=Date.now()-since
  step('Reconnect payer and check actual network state')
  await payer.context.setOffline(false)
  offline=false
  backOnline=true
  await probe(p,true)
  const checking=performance.now()
  await click(p,'#check')
  await stage(p,'finalized')
  timings.payerReconcile=elapsed(checking)
  const current=await purchaseReceipt(p,'verifiedReceipt')
  assert.equal(current.stage,'finalized')
  assert.equal(current.provenance,'local network check')
  assert.deepEqual(current.merchantReported,unverified.merchantReported)
  assert.equal(current.networkObservations.at(-1).status,'finalized')
  assert(result.rpc.payerReconnectMethods.includes('eth_getTransactionReceipt'))
  await screen(p,'payer-verified')
  step('Independent observer checks canonical transfer, replay and merchant fee')
  const settled=await chain.snapshot()
  assert.deepEqual(settled,after)
  result.observer=await chain.inspect(hash,verified,before,settled)
  assert.equal(result.observer.feeWei,result.report.feeWei)
  assert.equal(result.observer.feeWei,current.networkObservations.at(-1).executionFeeWei)
  assert.equal(result.observer.blockHash,current.networkObservations.at(-1).blockHash)
  assert.equal(result.rpc.broadcasts.length,1)
  await click(p,'#activity')
  await screen(p,'payer-activity')
  assert.equal(await p.locator('[data-order]').count(),1)
  result.checks.push('Merchant paid the measured execution fee. Payer token balance fell by exactly 1,000,000 units and native balance did not change.',
    'One verified Transfer, one consumed authorization and one merchant nonce increment across QR, virtual microphone and WAV delivery.',
    'Payer received and persisted a signed merchant report before reconnecting and subsequently verified network observations separately.')
  await click(p,'#settings')
  await screen(p,'settings')
  await click(p,'#field')
  await screen(p,'field')
  assert.equal(await p.locator('#recording').count(),0)
  const field=JSON.parse(await download(p,'#export'))
  assert.equal(field.receipts[0].authorization.id,verified.id)
  assert(field.attempts.some(a=>a.channel==='sound'&&a.outcome==='stopped'))
  assert(field.attempts.some(a=>a.channel==='sound'&&a.outcome==='played'))
  result.fieldAttemptCount=field.attempts.length
  if(qrFirst)await sameOriginRace(payer,merchant,chain,settled)
  assert.deepEqual(unexpected,[])
  result.noExternalHttp=true
  result.uiIssues=result.screens.filter(s=>s.axeViolations?.length||Object.entries(s.widths||{}).some(([w,v])=>v>Number(w))).map(s=>s.name)
  assert.deepEqual(result.uiIssues,[])
}

try{
  await run()
  result.passed=true
  console.log('Offline journey verified.')
}catch(err){
  result.passed=false
  result.failures.push({phase,error:err.name,virtual:result.virtual?.recovered})
  console.error('Failed at',phase,err.name,err.stack?.split('\n').filter(s=>s.includes('test/journey')).slice(-4))
  if(unexpected.length)console.error(unexpected)
  if(images&&browser)for(const [i,c] of browser.contexts().entries()){
    const p=c.pages()[0]
    if(p&&!p.isClosed()&&!(await p.locator('input[type=password]:visible').count())){
      await p.screenshot({path:join(images,'failed-'+i+'.png'),fullPage:true}).catch(()=>{})
    }
  }
  process.exitCode=1
}finally{
  await browser?.close()
  terminate()
  rmSync(cache,{recursive:true,force:true})
  result.finished=now()
  if(images)writeFileSync(join(images,'run.json'),JSON.stringify(result,null,2)+'\n')
  if(process.argv.includes('--record')){
    const file=result.passed?(qrFirst?'journey-qr-first.json':'journey.json'):'journey-failed-'+Date.now()+'.json'
    writeFileSync(join(root,'results',file),JSON.stringify(result,null,2)+'\n')
  }
}
