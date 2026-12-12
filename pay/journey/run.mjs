// Browser-only interaction, plus a read-only JSON-RPC observer on a new local Anvil.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {execFileSync,spawn} from 'node:child_process'
import {mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {createServer} from 'node:net'
import {resolve,join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {getAddress,parseEther} from 'ethers'
import {sha,readQR,readSignal,microphoneFile} from './media.mjs'
import {observer} from './observe.mjs'

const root = fileURLToPath(new URL('../../',import.meta.url))
const work = resolve(process.argv[2] || 'pay-journey')
const images = join(work,'screens')
mkdirSync(work,{mode:0o700})
mkdirSync(images,{mode:0o700})
const viewport = {width:394,height:826}
const run = {cwd:root,encoding:'utf8'}
const cli = (bin,...args) => execFileSync(bin,args,run).trim()
const git = (...args) => cli('git',...args)
const info = {
  type:'Scripted local test payment. Headless Chromium. Virtual microphone. No physical or human trials.',
  time:new Date().toISOString(), command:'node pay/journey/run.mjs NEW_DIRECTORY',
  chain_id:31337, node:process.version, viewport,
  playwright:JSON.parse(readFileSync(join(root,'pay/node_modules/playwright/package.json'))).version,
  os:cli('uname','-srm'), ffmpeg:cli('ffmpeg','-version').split('\n')[0],
  inputs:{}, states:[], stages:[], submissions:[], external_requests:0,
}
try {
  info.checkout=git('rev-parse','HEAD')
  const paths=git('ls-files','--cached','--others','--exclude-standard','pay').split('\n')
  for (const f of paths.filter(s=>/^pay\/(src\/|lab\/LabUSD.sol|lab\.mjs|server|package|journey\/.*\.(mjs|py))/.test(s)))
    info.inputs[f] = sha(readFileSync(join(root,f)))
} catch { /* Archive without git metadata */ }
const scenes = {viewport,taps:{},frames:[]}
const errorNames = []
const browsers = []
let phase = 'setup'
function mark(name) {
  phase = name
  console.log(name)
  info.stages.push(name)
}

async function freePort() {
  const s=createServer()
  await new Promise((ok,bad)=>s.once('error',bad).listen(0,'127.0.0.1',ok))
  const port=s.address().port
  await new Promise(ok=>s.close(ok))
  return port
}
const port = await freePort()
const origin = 'http://127.0.0.1:'+port
const app = spawn(process.execPath,['pay/server.mjs','--lab'],{
  cwd:root, stdio:'ignore', detached:true,
  env:{HOME:process.env.HOME,PATH:process.env.PATH,PORT:String(port),NO_COLOR:'1'}
})
let ended=false
function shutdown() {
  if (ended) return
  ended=true
  try { process.kill(-app.pid,'SIGTERM') } catch {}
}
process.once('exit',shutdown)
for (const sig of ['SIGTERM','SIGINT']) process.once(sig,()=>{shutdown();process.exit(1)})

async function launch(input) {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',
    args:['--disable-background-networking','--disable-sync','--disable-component-update',
      ...(input?['--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+input+'%noloop']:[])]})
  info.browser = browser.version()
  browsers.push(browser)
  return browser
}

async function open(browser,storageState) {
  const context = await browser.newContext({viewport,deviceScaleFactor:1.5,isMobile:true,hasTouch:true,
    timezoneId:'UTC',permissions:['microphone'],storageState,serviceWorkers:'block'})
  // The page may use a local blob URL for a download. Never permit another HTTP destination.
  await context.route('**/*', async route=>{
    const req=route.request()
    const url=new URL(req.url())
    if (url.origin!==origin) {
      info.external_requests++
      return route.abort()
    }
    if (url.pathname==='/rpc' && req.method()==='POST') {
      const calls = [req.postDataJSON()].flat()
      for (const call of calls) if (call.method==='eth_sendRawTransaction')
        info.submissions.push({phase,raw_sha256:sha(Buffer.from(call.params[0].slice(2),'hex'))})
    }
    return route.continue()
  })
  const page=await context.newPage()
  page.on('pageerror',error=>errorNames.push(phase+' '+error.name))
  page.setDefaultTimeout(15000)
  await page.addInitScript(()=>{
    const start=AudioBufferSourceNode.prototype.start
    window.testPlays=[]
    AudioBufferSourceNode.prototype.start=function(...args) {
      const result=start.apply(this,args)
      if (this.buffer) testPlays.push({samples:this.buffer.length,rate:this.buffer.sampleRate})
      return result
    }
    // Observe the browser's actual getUserMedia return without changing samples or settings.
    const get=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    const records=[]
    window.testCapture=()=>records.map(rec=>({state:rec.track.readyState,settings:rec.settings}))
    navigator.mediaDevices.getUserMedia=async opts=>{
      const stream=await get(opts)
      for (const track of stream.getAudioTracks()) {
        const {sampleRate,channelCount,echoCancellation,noiseSuppression,autoGainControl}=track.getSettings()
        records.push({track,settings:{sampleRate,channelCount,echoCancellation,noiseSuppression,autoGainControl}})
      }
      return stream
    }
  })
  await page.goto(origin+'/pay/lab')
  await page.evaluate('document.fonts.ready')
  return page
}

const image=(page,name)=>page.screenshot({path:join(images,name+'.png')})
async function shot(page,name,target) {
  mark(name)
  await page.waitForTimeout(180)
  assert.equal(await page.locator('input[type=password]:visible').count(),0)
  assert.equal(await page.evaluate('document.documentElement.scrollWidth'),viewport.width)
  await page.evaluate('window.scrollTo(0,0)')
  if (target) {
    const ctrl=page.locator(target)
    await ctrl.scrollIntoViewIfNeeded()
    const b=await ctrl.boundingBox()
    scenes.taps[name]=[b.x+b.width/2,b.y+b.height/2]
  }
  await page.waitForTimeout(150)
  await image(page,name)
}

async function create(page) {
  const pass=randomBytes(24).toString('base64url')
  // No traces, password screenshots, persisted passphrases or exported browser state.
  await page.click('#create')
  await page.fill('#pass',pass)
  await page.fill('#repeat',pass)
  await page.click('#save')
  const address=getAddress((await page.locator('#address').innerText()).trim())
  return {pass,address}
}

async function until(condition,limit=15000) {
  const stop=performance.now()+limit
  while (!await condition()) {
    if (performance.now()>stop) throw Error('Timeout at '+phase)
    await wait(80)
  }
}
async function home(page) {
  await page.click('#home')
  await page.locator('#address').waitFor()
}

async function journey() {
  await until(async()=>{
    if(app.exitCode!=null) throw Error('Local service stopped during startup')
    try { return (await fetch(origin+'/pay/lab')).ok } catch { return false }
  },45000)
  const browser=await launch()
  const sender=await open(browser)
  const first=await open(browser)
  mark('fresh wallets')
  const receiveWallet=await create(first)
  const payWallet=await create(sender)
  assert.notEqual(payWallet.address,receiveWallet.address)
  const observe=observer(origin,payWallet.address,receiveWallet.address)
  await sender.click('#fund')
  await until(async()=> (await sender.locator("#balance").innerText()).includes("5"))
  await until(async()=>BigInt((await observe.snapshot()).sender.units)>=1000000n)
  await shot(sender,'funded','#send')
  await shot(first,'receive','#receive')
  await first.click('#receive')
  const request=await first.inputValue('#request')
  const qr=readQR(await first.locator('#requestQR svg').screenshot())
  assert(qr && qr===request)
  assert.equal(request,'ethereum:0x1000000000000000000000000000000000000001@31337/transfer?address='+
    receiveWallet.address+'&uint256=1000000')
  info.request={sha256:sha(request),qr_matches:true,address:receiveWallet.address}
  await shot(first,'request')
  let snapshot=await first.context().storageState({indexedDB:true})
  await first.context().close()
  await sender.click('#send')
  await sender.fill('#destination',qr)
  await shot(sender,'send','#review')
  await sender.click('#review')
  await sender.locator('#approve').waitFor()
  const review=await sender.locator('body').innerText()
  assert(review.includes(receiveWallet.address))
  assert(/1(\.0+)?\s*LAB-USDC/i.test(review))
  const feeValues=[...review.matchAll(/(0\.\d+)\s+lab ETH/gi)].map(m=>parseEther(m[1]))
  assert(feeValues.length>=2 && feeValues[1]>=feeValues[0] && feeValues[0]>0n)
  info.review={full_destination:true,amount:'1.000000',fee_shown:true,
    estimate_wei:String(feeValues[0]),cap_wei:String(feeValues[1])}
  await shot(sender,'review','#approve')
  info.before=await observe.snapshot()
  assert.equal(info.before.receiver.units,'0')
  assert.equal(info.before.sender.units,'5000000')
  await sender.click('#approve')
  await sender.locator('#play').waitFor()
  await shot(sender,'signed','#play')
  const file=join(work,'transfer.wav')
  const [download]=await Promise.all([sender.waitForEvent('download'),sender.click('#download')])
  await download.saveAs(file)
  const {padded,proof}=microphoneFile(file)
  const signal=readSignal(readFileSync(file))
  info.signal={...proof,...signal}
  const input=join(work,'microphone.wav')
  writeFileSync(input,padded,{mode:0o600})
  mark('receiver reopened')
  const receiver=await open(await launch(input),snapshot)
  snapshot=undefined
  await receiver.fill('#pass',receiveWallet.pass)
  await receiver.click('#unlock')
  assert.equal(getAddress((await receiver.locator('#address').innerText()).trim()),receiveWallet.address)
  await receiver.click('#receive')
  await shot(receiver,'ready','#listen')
  const at=performance.now()
  await receiver.click('#listen')
  await until(async()=>await receiver.evaluate(()=>testCapture().length===1))
  const begin=performance.now()
  await wait(900)
  await sender.click('#play')
  const played=performance.now()
  mark('virtual capture')
  while(!await receiver.locator('#submit').isVisible()) {
    const elapsed=(performance.now()-played)/1000
    if (elapsed>36) throw Error('No validated payment')
    const key=String(scenes.frames.length).padStart(3,'0')
    await Promise.all([image(sender,'s-'+key),image(receiver,'r-'+key)])
    scenes.frames.push([+elapsed.toFixed(3),key])
    await wait(175)
  }
  info.listener_elapsed_s=+((performance.now()-at)/1000).toFixed(3)
  info.play_after_track_ms=Math.round(played-begin)
  info.playback=await sender.evaluate(()=>testPlays)
  assert.deepEqual(info.playback,[{samples:signal.samples,rate:signal.sample_rate}])
  info.tracks=await receiver.evaluate(()=>testCapture())
  assert.equal(info.tracks.length,1)
  assert.equal(info.tracks[0].state,'ended')
  assert.equal(info.submissions.length,0)
  assert.equal(await observe.receipt(signal.hash),null)
  assert.deepEqual(await observe.snapshot(),info.before)
  info.before_submit={receipt:null,balances_unchanged:true,submissions:0}
  await shot(receiver,'verified','#submit')
  const submitted=performance.now()
  await receiver.click('#submit')
  await until(async()=>{
    if (!await receiver.locator('#status').isVisible()) return false
    const state=(await receiver.locator('#status').innerText()).trim().toLowerCase()
      .match(/pending|included|confirmed|finalized/)?.[0]
    if (state && !info.states.some(x=>x.state===state)) {
      info.states.push({state,ms:Math.round(performance.now()-submitted)})
      await shot(receiver,state)
    }
    return state==='finalized'
  },60000)
  const shown=(await receiver.locator('#hash').innerText()).trim()
  assert.equal(shown.toLowerCase(),signal.hash)
  assert.equal(info.submissions.length,1)
  assert.equal(info.submissions[0].raw_sha256,signal.sha256)
  info.after=await observe.snapshot()
  info.receipt=await observe.inspect(signal.hash,info.before,info.after)
  assert.equal(info.receipt.max_fee_wei,info.review.cap_wei)
  await home(receiver)
  await receiver.click('#receive')
  mark('file replay')
  await receiver.setInputFiles('#file',file)
  await receiver.locator('#status').waitFor()
  await until(async()=>/finalized/i.test(await receiver.locator('#status').innerText()))
  await shot(receiver,'replay')
  assert(!await receiver.locator('#submit').isVisible())
  assert.equal((await receiver.locator('#hash').innerText()).trim().toLowerCase(),signal.hash)
  info.after_replay=await observe.snapshot()
  assert.deepEqual(info.after_replay,info.after)
  assert.deepEqual(await observe.inspect(signal.hash,info.before,info.after_replay),info.receipt)
  assert.equal(info.submissions.length,1)
  await until(async()=>/finalized/i.test(await sender.locator('#status').innerText()))
  assert.equal((await sender.locator('#hash').innerText()).trim().toLowerCase(),signal.hash)
  info.sender_verified_final=true
  await home(receiver)
  await until(async()=>await receiver.locator('#balance').innerText()==='1')
  await home(sender)
  await until(async()=>await sender.locator('#balance').innerText()==='4')
  await shot(receiver,'credited')
  await shot(sender,'debited')
  assert.equal(info.external_requests,0)
  assert.deepEqual(errorNames,[])
  info.result='passed'
  writeFileSync(join(work,'journey.json'),JSON.stringify(info,null,2)+'\n')
  writeFileSync(join(work,'scenes.json'),JSON.stringify(scenes,null,2)+'\n')
}
try {
  await journey()
  console.log('Local test transfer verified. Report at '+join(work,'journey.json'))
} catch(error) {
  // Playwright call logs may contain typed values. Keep those out of the console.
  console.error('Stopped at '+phase, error.name, String(error.stack).split('\n').filter(s=>s.includes('run.mjs:')).slice(-2))
  if (!phase.includes('wallet')&&!phase.includes('reopened')) {
    console.error(error.message.split('\n')[0].slice(0,110),errorNames)
  }
  process.exitCode=1
} finally {
  await Promise.allSettled(browsers.map(b=>b.close()))
  rmSync(join(work,'microphone.wav'),{force:true})
  shutdown()
}
