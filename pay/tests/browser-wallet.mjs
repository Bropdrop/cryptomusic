// Private lab only. Generate fresh browser wallets, sign through the UI, hand off a
// downloaded WAV and interrupt the submission response after Anvil accepts it.
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {createHash,randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {keccak256} from 'ethers'
import {chromium} from 'playwright'
import {observer} from '../journey/observe.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const require=createRequire(import.meta.url)
const axe=await readFile(require.resolve('axe-core/axe.min.js'),'utf8')
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const inputs=['server.mjs','package-lock.json','lab.mjs','lab/LabUSD.sol','journey/observe.mjs',
  'tests/browser-wallet.mjs',...(await readdir(join(root,'src'))).sort().map(s=>'src/'+s)]
let commit=null
try{
  commit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()
}catch{ /* Source archives retain file digests. */ }
const result={
  started:new Date().toISOString(),
  command:'cd pay && node tests/browser-wallet.mjs --record',
  commit,
  sha256:{}, node:process.version, playwright:require('playwright/package.json').version,
  axe:require('axe-core/package.json').version,
  scope:'Three isolated Chromium profiles. Local Anvil only. File import with a warm service worker, no microphone. Offline emulation after the lab shell loads. Finality simulated. Automated mobile viewport and axe checks cannot establish usability.',
  regression:'In development, offline worker creation failed with /listen-worker.js even though the script was cached. The decoder moved into the service worker scope in da77c14. Offline import below exercises this fix.',
  screens:[],checks:[]
}
for(const name of inputs)result.sha256['pay/'+name]=digest(await readFile(join(root,name)))
const checked=message=>{result.checks.push(message);console.log('PASS',message)}
const dir=await mkdtemp(join(tmpdir(),'pay-wallet-'))
const host=spawn(process.execPath,['server.mjs','--lab'],{
  cwd:root,env:{...process.env,PORT:'0',HOST:'127.0.0.1',TLS_CERT:'',TLS_KEY:''},
  stdio:['ignore','pipe','inherit']
})
const failures=[],writes=[]
let browser,origin,cut=false,dropHash
const textIs=(page,query,value)=>page.waitForFunction(([q,v])=>document.querySelector(q)?.textContent===v,[query,value])
const done=page=>page.locator('#check:enabled').waitFor()
const hashIs=async(page,hash)=>assert.equal(await page.textContent('#hash'),hash)
const noSubmit=async page=>assert.equal(await page.locator('#submit').isVisible(),false)

async function screen(page,name){
  const widths={}
  for(const width of [320,390,412,360]){
    await page.setViewportSize({width,height:780})
    widths[width]=await page.evaluate(async()=>{
      await document.fonts.ready
      return document.documentElement.scrollWidth
    })
  }
  await page.evaluate(axe)
  const violations=await page.evaluate(async()=>{
    const tags=['wcag2a','wcag2aa','wcag21a','wcag21aa']
    const report=await window.axe.run(document,{runOnly:{type:'tag',values:tags}})
    return report.violations.map(v=>({id:v.id,impact:v.impact,targets:v.nodes.map(n=>n.target)}))
  })
  result.screens.push({name,scroll_width_css_px:widths,axe_at_360px:violations})
  if(violations.length||Object.entries(widths).some(([w,s])=>s>Number(w)))console.error(result.screens.at(-1))
}

async function open(role){
  const context=await browser.newContext({viewport:{width:360,height:780},isMobile:true,hasTouch:true})
  const page=await context.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror',err=>failures.push(err.message))
  await context.route('**/*',async route=>{
    const req=route.request(), url=new URL(req.url())
    try{
      assert.equal(url.origin,origin)
      if(req.method()==='POST'){
        assert.ok(['/rpc','/lab/fund'].includes(url.pathname))
        const body=req.postDataJSON()
        if(body.method==='eth_sendRawTransaction'){
          const hash=keccak256(body.params[0])
          writes.push({role,hash})
          assert.equal(role,'recipient')
          assert.equal(hash,dropHash)
          assert.equal(writes.length,1)
          const response=await route.fetch({maxRedirects:0})
          assert.equal((await response.json()).result,hash)
          cut=true
          return route.abort('failed')
        }
        if(cut&&url.pathname==='/rpc')return route.abort('failed')
      }
      return route.continue()
    }catch(err){
      failures.push(err.message)
      return route.abort('failed')
    }
  })
  await page.goto(origin+'/pay/lab')
  await page.locator('#create').waitFor()
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
  if(role==='sender')await screen(page,'welcome')
  const password=randomBytes(24).toString('hex')
  await page.click('#create')
  await page.fill('#pass',password)
  await page.fill('#repeat',password)
  await page.click('#save')
  await textIs(page,'#balance','0')
  const address=await page.textContent('#address')
  const offline=async enabled=>{
    await context.setOffline(enabled)
    await page.waitForFunction(x=>navigator.onLine!==x,enabled)
    await textIs(page,'#connection',enabled?'Offline · Settlement needs a network':'Test funds only')
  }
  async function reopen(disconnect=false){
    await page.reload()
    await page.locator('#unlock').waitFor()
    if(disconnect)await offline(true)
    await page.fill('#pass',password)
    await page.click('#unlock')
    await textIs(page,'#address',address)
    assert.equal(await page.locator('.historyrow').count(),1)
  }
  return {page,address,offline,reopen}
}

async function save(page,id,filename){
  const [download]=await Promise.all([page.waitForEvent('download'),page.click(id)])
  const path=join(dir,filename)
  await download.saveAs(path)
  return path
}

try{
  const [banner]=await once(host.stdout,'data',{signal:AbortSignal.timeout(20000)})
  origin=String(banner).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
  assert.ok(origin&&String(banner).includes('/pay/lab'))
  browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',headless:true})
  result.chromium=browser.version()
  const [sender,recipient,other]=await Promise.all(['sender','recipient','other'].map(open))
  const s=sender.page,r=recipient.page,o=other.page
  const chain=observer(origin,sender.address,recipient.address)
  assert.equal(new Set([sender.address,recipient.address,other.address]).size,3)
  await s.click('#fund')
  await textIs(s,'#balance','5')
  const before=await chain.snapshot()
  assert.equal(before.sender.units,'5000000')
  assert.equal(before.receiver.units,'0')
  checked('Three distinct wallets created through the UI and only the sender funded')
  await screen(s,'wallet')
  await r.click('#receive')
  const request=await r.inputValue('#request')
  assert.ok(request.includes('@31337/transfer?address='+recipient.address+'&uint256=1000000'))
  await screen(r,'receive')
  await s.click('#send')
  await s.fill('#destination',request)
  await s.click('#review')
  await s.locator('#approve').waitFor()
  assert.equal(await s.locator('main code').first().textContent(),recipient.address)
  await screen(s,'approval')
  await s.click('#approve')
  const hash=await s.textContent('#hash')
  assert.match(hash,/^0x[0-9a-f]{64}$/)
  await screen(s,'signed')
  const wav=await save(s,'#download','handoff.wav')
  const bytes=await readFile(wav)
  result.wav={sha256:digest(bytes),bytes:bytes.length}
  await sender.reopen()
  await s.locator('#resume').waitFor()
  await s.click('#send')
  await hashIs(s,hash)
  assert.equal(await s.locator('#approve').count(),0)
  await s.click('#lock')
  checked('Sender reload and Send reopen the same signed payment without signing again')

  await o.click('#receive')
  await o.setInputFiles('#file',wav)
  const refusal=await o.locator('main [role=alert]:visible').textContent()
  assert.match(refusal,/different recipient/)
  await noSubmit(o)
  await o.click('#home')
  assert.equal(await o.locator('.historyrow').count(),0)
  await textIs(o,'#balance','0')
  checked('Different recipient rejected the file without a history entry or submission')

  await recipient.offline(true)
  await r.setInputFiles('#file',wav)
  await hashIs(r,hash)
  await done(r)
  await textIs(r,'#status','Captured')
  await screen(r,'offline capture')
  assert.equal(await chain.receipt(hash),null)
  // The private lab shell must reload online to bind to the current disposable chain.
  // Disconnect again on the unlock screen before accessing any payment history.
  await recipient.offline(false)
  await recipient.reopen(true)
  await textIs(r,'#gas','Balance unavailable')
  await r.click('#history0')
  await hashIs(r,hash)
  await done(r)
  await textIs(r,'#status','Captured')
  assert.equal(writes.length,0)
  assert.deepEqual(await chain.snapshot(),before)
  checked('Offline WAV import and offline unlock after online reload recovered the same hash with no broadcast or balance change')

  await recipient.offline(false)
  await r.click('#check')
  await done(r)
  await textIs(r,'#status','Captured')
  dropHash=hash
  await r.click('#submit')
  await textIs(r,'#status','Awaiting confirmation')
  assert.ok(cut)
  assert.equal((await chain.receipt(hash)).status,'0x1')
  await textIs(r,'#submit','Retry same transaction')
  await screen(r,'response lost')
  await recipient.reopen()
  await r.click('#history0')
  await hashIs(r,hash)
  await textIs(r,'#status','Awaiting confirmation')
  await done(r)
  checked('Suppressed successful RPC response and subsequent reads left an explicit pending state through reload')
  cut=false
  await r.click('#check')
  await textIs(r,'#status','Finalized')
  await done(r)
  await noSubmit(r)
  const settled=await chain.snapshot()
  assert.equal(settled.sender.units,'4000000')
  assert.equal(settled.receiver.units,'1000000')
  result.transfer=await chain.inspect(hash,before,settled)
  checked('Read-only status recovery verified the same transaction and one Transfer event')
  await r.click('#back')
  await textIs(r,'#balance','1')
  await r.click('#receive')
  await r.setInputFiles('#file',wav)
  await textIs(r,'h1','Already captured')
  await hashIs(r,hash)
  await textIs(r,'#status','Finalized')
  await done(r)
  await noSubmit(r)
  await screen(r,'replay')
  await r.click('summary')
  const proof=JSON.parse(await readFile(await save(r,'#export','proof.json'),'utf8'))
  assert.equal(proof.hash,hash)
  assert.equal(proof.source,'file')
  assert.equal(proof.replays,1)
  assert.equal(proof.status.state,'finalized')
  assert.ok(!Object.hasOwn(proof,'raw')&&!Object.hasOwn(proof.status,'raw'))
  await r.click('#back')
  assert.equal(await r.locator('.historyrow').count(),1)
  await textIs(r,'#balance','1')
  await sender.reopen()
  await s.click('#history0')
  await hashIs(s,hash)
  await textIs(s,'#status','Finalized')
  await done(s)
  await s.click('#back')
  await textIs(s,'#balance','4')
  const replay=await chain.snapshot()
  assert.deepEqual(replay,settled)
  assert.deepEqual(writes,[{role:'recipient',hash}])
  assert.deepEqual(failures,[])
  Object.assign(result,{before,settled,after_replay:replay,browser_raw_submissions:writes})
  checked('Same WAV replay showed Already captured with no submit action, one history item, one broadcast and unchanged 4/1 balances')
  for(const s of result.screens){
    for(const [w,width] of Object.entries(s.scroll_width_css_px))assert.ok(width<=Number(w),s.name+' at '+w)
    assert.deepEqual(s.axe_at_360px,[],s.name)
  }
  checked('No viewport overflow across four widths or automated WCAG 2.0/2.1 A/AA axe violations at 360px on sampled screens')
  result.completed=new Date().toISOString()
  if(process.argv.includes('--record')){
    await mkdir(join(root,'results'),{recursive:true})
    await writeFile(join(root,'results/browser-wallet.json'),JSON.stringify(result,null,2)+'\n')
  }
}finally{
  await browser?.close()
  host.kill('SIGTERM')
  await rm(dir,{recursive:true,force:true})
}
