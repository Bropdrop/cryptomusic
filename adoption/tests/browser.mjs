// Real-time Chromium, virtual input only, with the network taken offline after load.
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {readFileSync,writeFileSync,mkdtempSync,rmSync,mkdirSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(new URL('../../pay/package.json',import.meta.url))
const {chromium} = require('playwright')
const root=fileURLToPath(new URL('../../',import.meta.url))
const file=join(root,'adoption/dist/Cryptomusic-Try.html')
const sha = data=>createHash('sha256').update(data).digest('hex')
const wav=readFileSync(join(root,'pay/journey/played.wav'))
const hz=wav.readUInt32LE(24)
const mic=Buffer.concat([wav.subarray(0,44), Buffer.alloc(2*hz), wav.subarray(44), Buffer.alloc(6*hz)])
mic.writeUInt32LE(mic.length-8,4)
mic.writeUInt32LE(mic.length-44,40)
const tmp=mkdtempSync(join(tmpdir(),'cm-virtual-'))
const captures=process.env.CM_SHOTS
const input=join(tmp,'mic.wav')
writeFileSync(input,mic)
const report={scope:'Chromium digital samples and virtual microphone only. No physical or wallet trial.',
  utc:new Date().toISOString(),node:process.version,html_sha256:sha(readFileSync(file)),virtual_wav_sha256:sha(mic),
  command:'node adoption/tests/browser.mjs',checks:[],errors:[],externalRequests:0}
const server=spawn('python3',['adoption/serve.py','--port','0'],{cwd:root})
let browser
try{
  const host=(await once(server.stdout,'data'))[0].toString().trim()
  assert.match(host,/^http:\/\/127\.0\.0\.1:\d+\/$/)
  browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium',
    args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+input+'%noloop']})
  report.browser=browser.version()
  async function open(url,deny=false) {
    const context=await browser.newContext({viewport:{width:390,height:844}})
    const page=await context.newPage()
    page.on('pageerror',e=>report.errors.push(e.message))
    page.on('console',m=>{ if(m.type()==='error' && !m.text().includes('404')) console.error(m.text().slice(0,160)) })
    page.on('request',request=>{ if(/^https?:/.test(request.url()) && !request.url().startsWith(host)) report.externalRequests++ })
    await page.addInitScript(deny=>{
      window.tracks=[]
      const media=navigator.mediaDevices, get=media.getUserMedia.bind(media)
      media.getUserMedia=async (...args)=>{
        if(deny) throw new DOMException('Denied test','NotAllowedError')
        const stream=await get(...args)
        tracks.push(...stream.getTracks())
        return stream
      }
    },deny)
    await page.goto(url)
    await page.evaluate(()=>document.fonts.ready)
    await context.setOffline(true)
    page.setDefaultTimeout(3500)
    return page
  }
  const shot=async(page,name)=>{
    if(!captures) return
    mkdirSync(captures,{recursive:true})
    await page.screenshot({path:join(captures,name+'.png'),fullPage:true})
  }
  const check=label=>{report.checks.push(label);console.error('ok',label)}
  const widthOK=async page=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  const local=await open(host)
  for(const width of [320,360,390,768,1280]){
    await local.setViewportSize({width,height:840})
    await widthOK(local)
    await shot(local,'ready-'+width)
  }
  check('Local server at widths 320, 360, 390, 768 and 1280')
  await local.click('#guide')
  assert(await local.isVisible('#help'))
  await local.keyboard.press('Escape')
  await local.click('#silent')
  assert.match(await local.innerText('#status'),/Digital match/)
  await local.click('summary')
  assert((await local.innerText('#terms')).includes(JSON.parse(readFileSync(join(root,'pay/journey/journey.json'))).receipt.hash))
  check('Offline signature and original transaction hash')
  await local.setViewportSize({width:360,height:800})
  await widthOK(local)
  await shot(local,'verified')
  await local.click('#silent')
  assert.match(await local.innerText('#outcome'),/2 digital matches/)
  assert.match(await local.innerText('#verdict'),/1 distinct/)
  assert.match(await local.innerText('#sub'),/status is still captured/)
  assert.equal(await local.evaluate(()=>tracks.length),0)
  check('Silent replay with no microphone')
  await local.click('#play')
  await local.click('#stop')
  assert.match(await local.innerText('#status'),/Stopped/)
  check('Playback cancellation')
  await local.close()

  const denied=await open(host,true)
  await denied.click('#listen')
  await denied.getByText(/permission denied/).waitFor()
  await denied.click('#silent')
  assert.match(await denied.innerText('#status'),/Digital match/)
  check('Simulated microphone denial and recovery')
  await denied.close()
  const receiver=await open(host)
  await receiver.click('#listen')
  await receiver.waitForSelector('body.listening')
  await shot(receiver,'listening')
  await receiver.waitForSelector('#record:not([hidden])',{timeout:32000})
  assert.match(await receiver.innerText('#status'),/Microphone match/)
  assert.deepEqual(await receiver.evaluate(()=>tracks.map(t=>t.readyState)),['ended'])
  check('Virtual microphone match and track release')
  await receiver.click('#listen')
  await receiver.waitForSelector('body.listening')
  await receiver.click('#stop')
  assert.deepEqual(await receiver.evaluate(()=>tracks.map(t=>t.readyState)),['ended','ended'])
  check('Microphone cancellation and track release')
  await receiver.click('#listen')
  await receiver.waitForSelector('body.listening')
  await receiver.evaluate(()=>dispatchEvent(new Event('pagehide')))
  assert.deepEqual(await receiver.evaluate(()=>tracks.map(t=>t.readyState)),['ended','ended','ended'])
  check('Page exit cleanup')
  const pending=receiver.waitForEvent('download')
  await receiver.click('#export')
  const log=JSON.parse(readFileSync(await (await pending).path()))
  assert.deepEqual(log.attempts.map(x=>x.outcome),['verified','stopped','background'])
  assert(!/0x[0-9a-f]{10}|signedBytes|samples|passphrase/i.test(JSON.stringify(log)))
  report.virtualMicLog=log
  check('Export retains success and cancellation without addresses or raw media')
  await receiver.close()

  const sender=await open(host)
  await sender.click('#play')
  await sender.waitForSelector('body.playing')
  await sender.waitForSelector('#record:not([hidden])',{timeout:26000})
  assert.match(await sender.innerText('#status'),/Digital match/)
  assert.equal(await sender.evaluate(()=>tracks.length),0)
  check('Full playback and digital review')
  assert.equal(report.externalRequests,0)
  assert.deepEqual(report.errors,[])
  report.passed=true
} catch (error) {
  report.passed=false
  report.errors.push(error.message)
  process.exitCode=1
} finally {
  await browser?.close()
  server.kill()
  rmSync(tmp,{recursive:true,force:true})
  console.log(JSON.stringify(report,null,2))
}
