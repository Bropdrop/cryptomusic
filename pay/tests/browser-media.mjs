// Software-only real-time Chromium check. No provider, network transaction,
// private key persistence, physical microphone, speaker or camera.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs'
import {createServer} from 'node:http'
import {cpus, tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {getBytes, Interface, Wallet} from 'ethers'
import {chromium} from 'playwright'
import makeQR from 'qrcode-generator'
import {createChain, networks} from '../src/chain.js'
import {wav} from '../src/listen.js'
import {requestText, destination} from '../src/wallet.js'

const root = fileURLToPath(new URL('../',import.meta.url))
const read = path => readFileSync(join(root,path))
const sha256 = input => createHash('sha256').update(input).digest('hex')
const files = ['package-lock.json','src/listen.js','src/listen-worker.js','src/input-worklet.js','src/cache.js',
  'src/sound.js','src/chain.js','src/wallet.js','tests/browser-media.mjs']
const source = Object.fromEntries(files.map(path => [path,sha256(read(path))]))
let commit
try { commit = execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim() } catch { commit = null }

// Generate an ephemeral signed, local-only ERC-20 test transfer. The receiving
// page gets neither expected bytes nor recipient during stream recovery.
const sender = Wallet.createRandom(), recipient = Wallet.createRandom().address
const abi = new Interface(['function transfer(address,uint256) returns (bool)'])
const signed = getBytes(await sender.signTransaction({
  type:2, chainId:networks.local.chainId, nonce:0, to:networks.local.token, gasLimit:65000,
  maxPriorityFeePerGas:1000000, maxFeePerGas:2000000,
  data:abi.encodeFunctionData('transfer',[recipient,1000000])
}))
const inspect = createChain('local', () => { throw Error('Network calls prohibited') }).inspect
function checkSigned(bytes) {
  assert.ok(Buffer.from(bytes).equals(signed),'Signed bytes differed')
  assert.equal(inspect(Uint8Array.from(bytes),recipient,sender.address).amount,'1.000000')
}
const request = requestText(networks.local, recipient)
const encoded = Buffer.from(await wav(signed).arrayBuffer())
const rate = encoded.readUInt32LE(24)
const mic = Buffer.concat([encoded.subarray(0,44),Buffer.alloc(2*rate),encoded.subarray(44),Buffer.alloc(4*rate)])
mic.writeUInt32LE(mic.length-8,4)
mic.writeUInt32LE(mic.length-44,40)
const silence = Buffer.from(mic).fill(0,44)

// Chromium's file camera expects video rather than a single QR image.
function qrVideo() {
  const qr = makeQR(0,'M')
  qr.addData(request)
  qr.make()
  const n = qr.getModuleCount(), pitch = Math.floor(400/n)
  const frame = Buffer.alloc(640*480*3/2,128)
  frame.fill(235,0,640*480)
  for (let r=0; r<n; r++) for (let c=0; c<n; c++) if (qr.isDark(r,c)) {
    const x=Math.floor(320-n*pitch/2)+c*pitch, y=Math.floor(240-n*pitch/2)+r*pitch
    for (let i=0; i<pitch; i++) frame.fill(16,(y+i)*640+x,(y+i)*640+x+pitch)
  }
  const image = Buffer.concat([Buffer.from('FRAME\n'),frame])
  return Buffer.concat([Buffer.from('YUV4MPEG2 W640 H480 F30:1 Ip A1:1 C420jpeg\n'), ...Array(5).fill(image)])
}
const video = qrVideo()
const report = {
  category:'Virtual devices • software only', startedUTC:new Date().toISOString(), commit, sourceSHA256:source,
  command:'cd pay && node tests/browser-media.mjs', node:process.version, cpu:cpus()[0]?.model,
  fixtures:{type:'Fresh unfunded EIP-1559 local test transfer, chain 31337. Nothing submitted.',
    signedLength:signed.length, signedSHA256:sha256(signed), wavSHA256:sha256(encoded),
    rate, leadingSilenceSeconds:1, trailingSilenceSeconds:2, virtualMicSHA256:sha256(mic),
    silenceSHA256:sha256(silence), virtualCameraSHA256:sha256(video)},
  limitations:'Chromium file-backed media devices, forced AudioContext rates and simulated permission failures. No acoustic or optical path, hardware or chain settlement measured.',
  schedule:'Each browser is run separately to avoid concurrent media processing.',
  network:'Production cache worker with minimal test shell, then Playwright offline mode before requesting any media.',
  tests:[]
}
const assets = new Map([
  ['/pay',Buffer.from('<!doctype html><video muted playsinline></video>')],
  ['/pay/input-worklet.js',read('src/input-worklet.js')]
])
for (const id of ['listen','listen-worker']) {
  const bundle = await build({entryPoints:[join(root,'src',id+'.js')], target:'es2022', format:'esm',
    bundle:true, write:false, minify:true, platform:'browser'})
  assets.set('/pay/'+id+'.js',bundle.outputFiles[0].contents)
}
assets.set('/pay/cache.js',read('src/cache.js').toString()
  .replace('__VERSION__','media-test').replace('__FILES__',JSON.stringify([...assets.keys()])))
const requests = []
const server = createServer((req,res) => {
  requests.push([req.method,req.url])
  res.writeHead(assets.has(req.url)?200:404,{
    'Content-Security-Policy':"default-src 'self'; worker-src 'self'; media-src 'self' blob:",
    'Content-Type':req.url==='/pay'?'text/html':'text/javascript',
    'Service-Worker-Allowed':'/pay',
    'Permissions-Policy':'microphone=(self),camera=(self)'
  })
  res.end(assets.get(req.url))
})
const temp = mkdtempSync(join(tmpdir(),'pay-media-'))
async function verify(name,fn) {
  const test={name}
  report.tests.push(test)
  try { await fn(test); test.passed=true }
  catch (err) { test.passed=false; test.assertion=err.message; process.exitCode=1 }
}

async function inBrowser(contextRate,wave,checks) {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',
    args:['--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+join(temp,wave),
      '--use-file-for-fake-video-capture='+join(temp,'qr.y4m')]})
  try {
    report.chromium=browser.version()
    const page=await browser.newPage({permissions:['microphone','camera']})
    await page.addInitScript(rate=>{
      window.AudioContext=class extends AudioContext { constructor(){ super({sampleRate:rate}) } }
      // Retain the last virtual-device snapshot in page memory for timing
      // diagnostics only. No expected content enters the decoder.
      window.Worker=class extends Worker {
        postMessage(message,transfer) {
          window.snapshot=message.samples.slice()
          window.sent=(window.sent||0)+1
          super.postMessage(message,transfer)
        }
      }
      const real=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      window.tracks=[]
      navigator.mediaDevices.getUserMedia=async constraints=>{
        const stream=await real(constraints)
        tracks.push(...stream.getTracks())
        return stream
      }
    },contextRate)
    await page.goto('http://127.0.0.1:'+server.address().port+'/pay')
    await page.evaluate(async()=>{
      await navigator.serviceWorker.register('/pay/cache.js',{scope:'/pay'})
      await navigator.serviceWorker.ready
      if (!navigator.serviceWorker.controller) {
        await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}))
      }
    })
    await page.context().setOffline(true)
    await page.reload()
    await page.evaluate(async()=>{
      if (navigator.onLine) throw Error('Expected an offline receiver')
      window.media=await import('/pay/listen.js')
    })
    await checks(page)
    await verify('Track cleanup '+contextRate+' '+wave,async test=>{
      test.tracks=await page.evaluate(()=>tracks.map(t=>[t.kind,t.readyState]))
      assert.ok(test.tracks.length && test.tracks.every(([,state])=>state==='ended'))
    })
  } finally { await browser.close() }
}

async function stream(page,test,expectedRate,silent=false) {
  const {bytes,...meta}=await page.evaluate(async()=>{
    const result={}
    let start
    try {
      const recovered=await media.listen({
        onStart:info=>{result.start=info; start=performance.now()},
        onProgress:(elapsed,limit,rms)=>{result.samplesSeconds=elapsed; result.peakRMS=Math.max(result.peakRMS||0,rms)}
      })
      result.bytes=Array.from(recovered)
    } catch(e) { result.error=e.code }
    result.wallMs=Math.round(performance.now()-start)
    result.track=tracks.at(-1)?.readyState
    result.snapshots=window.sent||0
    if (window.snapshot) {
      let first=-1, last=-1, gap=0
      for (let i=0; i<snapshot.length; i++) if (Math.abs(snapshot[i])>.001) {
        if (first<0) first=i
        else gap=Math.max(gap,i-last-1)
        last=i
      }
      if (first>=0) result.signalMs={
        onset:Math.round(first*1000/result.start.rate),
        span:Math.round((last-first)*1000/result.start.rate),
        longestInteriorGap:Math.round(gap*1000/result.start.rate)
      }
      window.snapshot=null
    }
    return result
  })
  Object.assign(test,meta)
  assert.equal(meta.start?.rate,expectedRate)
  assert.equal(meta.track,'ended')
  assert.ok(meta.samplesSeconds<=25)
  if (silent) {
    assert.equal(bytes,undefined)
    assert.equal(meta.error,'no_request')
    assert.ok(meta.samplesSeconds>24)
  } else {
    assert.ok(bytes,'No bytes recovered')
    checkSigned(bytes)
    test.exactSignedTransfer=true
  }
}

async function controls(page) {
  await verify('Camera request text',async test=>{
    const result=await page.evaluate(async()=>{
      const video=document.querySelector('video')
      const text=await media.scanQR({video})
      return {text,cleared:!video.srcObject,track:tracks.at(-1).readyState}
    })
    test.cleared=result.cleared
    assert.ok(result.text===request)
    assert.ok(destination(result.text,networks.local,sender.address)===recipient)
    assert.equal(result.track,'ended')
    assert.ok(result.cleared)
  })
  await verify('WAV export and local import',async test=>{
    const bytes=await page.evaluate(async raw=>{
      const file=media.wav(Uint8Array.from(raw))
      return Array.from(await media.readAudio(file))
    },Array.from(signed))
    checkSigned(bytes)
    test.exactSignedTransfer=true
  })
  await verify('Lifecycle and input errors',async test=>{
    test.outcomes=await page.evaluate(async()=>{
      const code=async promise=>promise.then(()=>null,e=>e.code)
      const invalid=await code(media.readAudio(new Blob(['invalid audio'])))
      const stopped=await code(media.play(new Uint8Array([1]),{onStart:media.stop}))
      const camera=await code(media.scanQR({video:document.querySelector('video'),onStart:media.stop}))
      const controller=new AbortController()
      const aborted=await code(media.listen({signal:controller.signal,onStart:()=>controller.abort()}))
      const background=await code(media.listen({onStart:()=>dispatchEvent(new Event('pagehide'))}))
      const real=navigator.mediaDevices.getUserMedia
      let grant
      const lateStream=await real({audio:true})
      navigator.mediaDevices.getUserMedia=async()=>{
        media.stop()
        return new Promise(resolve=>{grant=()=>resolve(lateStream)})
      }
      const late=await code(media.listen())
      grant()
      await new Promise(resolve=>setTimeout(resolve,0))
      const lateTrack=lateStream.getTracks()[0].readyState
      navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Denied','NotAllowedError')}
      const denied=await code(media.listen())
      return {invalid,stopped,camera,aborted,background,late,lateTrack,denied}
    })
    assert.deepEqual(test.outcomes,{invalid:'file_error',stopped:'stopped',camera:'stopped',
      aborted:'stopped',background:'background',late:'stopped',lateTrack:'ended',denied:'denied'})
  })
}

try {
  writeFileSync(join(temp,'mic.wav'),mic)
  writeFileSync(join(temp,'silence.wav'),silence)
  writeFileSync(join(temp,'qr.y4m'),video)
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  await inBrowser(44100,'mic.wav',async page=>{
    await verify('Virtual microphone at 44100 Hz',test=>stream(page,test,44100))
    await controls(page)
  })
  await inBrowser(48000,'mic.wav',async page=>{
    await verify('Virtual microphone at 48000 Hz',test=>stream(page,test,48000))
    await verify('Playback through completion',async test=>{
      Object.assign(test,await page.evaluate(async raw=>{
        const result={}
        await media.play(Uint8Array.from(raw),{onStart:info=>{result.start=info},onProgress:t=>{result.lastTick=t}})
        return result
      },Array.from(signed)))
      assert.ok(test.lastTick>17)
    })
  })
  await inBrowser(48000,'silence.wav',page=>verify('Silence through capture limit',test=>stream(page,test,48000,true)))
  await verify('Static resources only',async test=>{
    test.paths=[...new Set(requests.map(([,url])=>url))].sort()
    assert.ok(requests.every(([method,url])=>method==='GET'&&(assets.has(url)||url==='/favicon.ico')))
  })
} finally {
  server.close()
  rmSync(temp,{recursive:true,force:true})
}
report.tests.sort((a,b)=>a.name.localeCompare(b.name))
report.passed=report.tests.filter(t=>t.passed).length
report.total=report.tests.length
console.log(JSON.stringify(report,null,2))
