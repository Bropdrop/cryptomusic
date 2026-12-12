// Real browser, isolated demo, no phone or human participants. From root: node pilot/browser-tests.mjs
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {once} from 'node:events'
import {chromium} from 'playwright'
import axe from 'axe-core'
import {PNG} from 'pngjs'
import jsQR from 'jsqr'

const root=fileURLToPath(new URL('../',import.meta.url))
const home=mkdtempSync(join(tmpdir(),'cm-ui-'))
const opts={cwd:root,env:{...process.env,CM_MODE:'demo',CM_HOME:home,CM_ORIGIN:''}}
const python=process.env.PYTHON || join(root,'.venv/bin/python')
const id='53B10C0FFEE1'
const record={category:'scripted software and real-time digital MP3 injection, no physical trials',
  command:'node pilot/browser-tests.mjs',commit:execFileSync('git',['rev-parse','HEAD'],opts).toString().trim(),
  started:new Date().toISOString(),sha256:{},environment:{node:process.version,axe:axe.version,mode:'demo',workers:4},
  layouts:[],passes:[],violations:[],errors:[]}
for(const file of ['pilot/browser-tests.mjs','pilot/package-lock.json','pilot/audio/side-b-15.mp3',
  ...execFileSync('git',['ls-files','pilot/static','pilot/*.py','pilot/migrations'],opts)
    .toString().trim().split('\n').filter(p=>p.startsWith('pilot/static/')||p.startsWith('pilot/migrations/')||/^pilot\/\w+\.py$/.test(p))]){
  record.sha256[file]=createHash('sha256').update(readFileSync(join(root,file))).digest('hex')
}
const pass=label=>{console.log('PASS',label);record.passes.push(label)}
let server,browser,origin
async function launch() {
  execFileSync(python,['-m','pilot.manage','init'],opts)
  server=spawn(python,['-m','gunicorn','-w','4','-b','127.0.0.1:0','pilot.app:app'],opts)
  let logs=''
  server.stderr.on('data',d=>logs+=d)
  for(let n=0;n<100;n++){
    const ready=logs.match(/Listening at: (http:\/\/127\.0\.0\.1:\d+)/)
    if(ready){origin=ready[1];break}
    if(server.exitCode!=null)throw Error(logs)
    await new Promise(r=>setTimeout(r,100))
  }
  assert(origin,logs)
  browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium'})
  record.environment.chromium=browser.version()
}
async function page(path='/'){
  const p=await browser.newPage({viewport:{width:360,height:800},hasTouch:true,isMobile:true})
  p.setDefaultTimeout(8500)
  p.on('pageerror',e=>record.errors.push(e.message))
  await p.goto(origin+path)
  await p.waitForSelector('#mode:text("Demo")')
  return p
}
async function audit(p,screen){
  await p.evaluate(()=>document.fonts.ready)
  for(const width of [320,360,394,768,1280]){
    await p.setViewportSize({width,height:820})
    const scroll=await p.evaluate(()=>document.documentElement.scrollWidth)
    record.layouts.push({screen,width,scroll})
    assert.equal(scroll,width,screen+' overflow at '+width)
  }
  await p.setViewportSize({width:360,height:800})
  if(!await p.evaluate(()=>!!window.axe)) await p.evaluate(axe.source)
  const issues=await p.evaluate(async()=>{
    const {violations}=await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})
    return violations.map(v=>({id:v.id,impact:v.impact,targets:v.nodes.map(n=>n.target)}))
  })
  for(const issue of issues)record.violations.push({screen,...issue})
}
async function decode(locator){
  const image=PNG.sync.read(await locator.screenshot())
  return jsQR(new Uint8ClampedArray(image.data),image.width,image.height)?.data
}
async function loseReply(p,route){
  const requests=[]
  await p.route('**/api/'+route,async intercepted=>{
    requests.push(intercepted.request().postDataJSON())
    if(requests.length>1)return intercepted.continue()
    const response=await intercepted.fetch()
    assert.equal((await response.json()).outcome,'success')
    await intercepted.abort('connectionreset')
  })
  return Object.assign(()=>{assert.equal(requests.length,2);assert.deepEqual(requests[1],requests[0])}, {attempts:()=>requests.length})
}
async function code(p){return (await p.innerText('.credential')).replace(/\s/g,'')}
async function go(p,path,ready){await p.goto(origin+path);await p.waitForSelector(ready)}
async function main(){
  await launch()
  const user=await page()
  await user.waitForSelector('#demo')
  await audit(user,'Listener')
  await user.click('#listen')
  await user.waitForSelector('.bad')
  assert.match(await user.innerText('.bad'),/microphone|Chrome/)
  pass('Microphone denied or unavailable, recover with the digital alternative')
  const before=Date.now()
  await user.click('#demo')
  await user.waitForSelector('#claim',{timeout:23000})
  record.digitalClickToOfferMs=Date.now()-before
  assert.match(await user.innerText('main'),/Side B Coffee/)
  assert.equal((await (await user.request.get(origin+'/api/wallet')).json()).coupon,null)
  await audit(user,'Detected offer')
  pass('Play exported MP3 through the streaming listener, display terms before any reservation')
  const claim=await loseReply(user,'claim')
  await user.click('#claim')
  await user.waitForSelector('#retry')
  assert.match(await user.innerText('main'),/pending/i)
  // Drop the live refresh too. The confirmed response must still become an offline wallet.
  await user.route('**/api/wallet',r=>r.abort(),{times:1})
  await user.click('#retry')
  const first=await code(user)
  assert.match(await user.innerText('main'),/Offline copy/)
  claim()
  assert.match(first,/^[A-Z2-7]{26}$/)
  assert.equal(await decode(user.locator('.qr svg')),first)
  pass('Drop a committed claim reply, retry unchanged, scan the wallet QR and compare manual code')
  await user.evaluate(()=>navigator.serviceWorker.ready)
  await user.context().setOffline(true)
  await user.reload()
  await user.waitForSelector('.credential')
  assert.equal(await code(user),first)
  assert.match(await user.innerText('main'),/Offline copy/)
  assert.equal(await user.locator('#cancel').count(),0)
  await user.context().setOffline(false)
  await user.waitForSelector('#cancel')
  await audit(user,'Reserved wallet')
  pass('Reload offline from the cached shell and wallet, then reconnect to the service')
  await go(user,'/c?id='+id,'#existing')
  await user.click('#existing')
  assert.equal(await code(user),first)
  const other=await page('/play')
  await other.click('summary')
  assert.equal(await decode(other.locator('.qr svg').first()),origin+'/listen')
  assert.equal(await decode(other.locator('.qr svg').last()),origin+'/c?id='+id)
  await audit(other,'Speaker and entry codes')
  await go(other,'/c?id=000000000000','.bad')
  assert.equal(await other.locator('#claim').count(),0)
  await other.click('#manual')
  await other.fill('input[name=id]',id)
  await other.click('#manualForm button')
  await other.click('#claim')
  assert.notEqual(await code(other),first)
  await other.click('#cancel')
  await other.click('#confirm')
  await other.click('#again')
  await other.click('#claim')
  await other.waitForSelector('.credential')
  pass('Both entry QRs, unregistered ID rejection, repeat capture, distinct sessions, cancellation and explicit reclaim')
  const till=await page('/merchant')
  await till.click('#login')
  await till.fill('#code',first)
  await audit(till,'Merchant validation')
  await till.click('#validate')
  await till.waitForSelector('#coffee')
  assert(await till.isDisabled('#redeem'))
  await till.check('#coffee')
  await audit(till,'Purchase attestation')
  const redeem=await loseReply(till,'redeem')
  await till.click('#redeem')
  await till.waitForSelector('#retry')
  assert.match(await till.innerText('main'),/pending/i)
  await till.reload()
  await till.waitForSelector('#reconcile')
  assert.equal(redeem.attempts(),1)
  await till.click('#reconcile')
  await till.waitForSelector('#next')
  redeem()
  await audit(till,'Redemption receipt')
  await till.click('#next')
  await till.fill('#code',first)
  await till.click('#validate')
  await till.waitForSelector('.bad')
  assert.match(await till.innerText('.bad'),/Already used/)
  await go(user,'/wallet','text=Redeemed')
  assert.equal(await user.locator('.credential').count(),0)
  pass('Attested purchase, pending merchant response recovered across reload, second spend refused and wallet updated')
  const manager=await page('/campaign')
  await manager.click('#login')
  await manager.waitForSelector('#settings')
  await audit(manager,'Reporting')
  await manager.click('#settings')
  const concurrent=await manager.request.post(origin+'/api/config',{
    data:{action:'edit',quantity:75,key:'separate-manager-1'}
  })
  assert.equal((await concurrent.json()).outcome,'success')
  await manager.fill('[name=cap]','35.00')
  await manager.fill('[name=duration]','5')
  await manager.click('#save')
  await manager.waitForSelector('text=Campaign settings saved')
  await manager.click('#pause')
  await manager.waitForSelector('text=Resume claims')
  const third=await page('/c?id='+id)
  await third.waitForSelector('text=New claims are paused')
  await manager.click('#pause')
  await manager.waitForSelector('text=Pause claims')
  const report=await (await manager.request.get(origin+'/api/export.json')).json()
  const c=report.campaign
  assert.equal(c.reserved,1)
  assert.equal(c.redeemed,1)
  assert.equal(c.quantity,75,'Saving the open form must not restore a stale stock limit')
  assert.equal(c.remaining,8)
  assert.equal(c.remaining_cents,2800)
  assert.equal(c.lifetime_minutes,5)
  assert.equal(report.totals.coupon_issued,3)
  assert.equal(report.totals.coupon_redeemed,1)
  assert.equal(report.totals.allocation_released,1)
  assert.equal(report.sources.digital.coupon_redeemed,1)
  assert.equal(report.counts.candidate_decoded,1)
  assert(!JSON.stringify(report).includes(first))
  const csv=await (await manager.request.get(origin+'/api/export.csv')).text()
  assert.match(csv,/coupon_redeemed,server,1,1/)
  await manager.click('#settings')
  await manager.click('#revoke')
  await manager.click('#confirm')
  await manager.waitForSelector('text=Campaign withdrawn')
  await go(other,'/wallet','text=Withdrawn')
  assert.equal(await other.locator('.credential').count(),0)
  pass('Manager setup, pause/resume, JSON and CSV accounting, explicit revocation and customer status')
  assert.deepEqual(record.errors,[])
  assert.deepEqual(record.violations,[])
  pass('No horizontal overflow in eight screens at five widths and no automated axe A/AA rule violations in sampled states')
}
try{
  await main()
  record.passed=true
} finally {
  console.log(JSON.stringify(record.violations))
  if(record.passed)writeFileSync(join(root,'pilot/results/browser.json'),JSON.stringify(record,null,2)+'\n')
  await browser?.close()
  if(server?.exitCode===null){server.kill();await once(server,'exit')}
  rmSync(home,{recursive:true,force:true})
}
