// Headless software media peripherals in a minimal loopback harness. App PWA
// and EVM interactions are exercised separately. Nothing is broadcast.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {build} from 'esbuild'
import qrcode from 'qrcode-generator'
import {hexlify} from 'ethers'
import {qrText,wav} from '../src/transport.js'
import {fixture} from './audio-fixture.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const work=mkdtempSync(join(tmpdir(),'pc-media-'))
const sha=data=>createHash('sha256').update(data).digest('hex')
const {request,authorization,status}=await fixture()
const files=['src/transport.js','src/listen-worker.js','src/input-worklet.js','src/wire.js',
  '../pay/src/sound.js','../pay/src/listen-worker.js','../pay/src/input-worklet.js',
  'test/audio-fixture.mjs','test/audio-browser.mjs','package-lock.json']
const report={
  scope:'Isolated transport harness. File-backed virtual devices in Chromium. No physical capture or EVM submission.',
  command:'node pocket/test/audio-browser.mjs',at:new Date().toISOString(),node:process.version,
  sources:Object.fromEntries(files.map(file=>[file,sha(readFileSync(join(root,file)))])),tests:[]
}
// YUV4MPEG virtual camera, medium error correction QR with a white margin.
const qr=qrcode(0,'M')
qr.addData(qrText(request.hex),'Byte')
qr.make()
const n=qr.getModuleCount(),pitch=Math.floor(400/n)
const frame=Buffer.alloc(640*480*3/2,128)
frame.fill(235,0,640*480)
for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(qr.isDark(r,c)) {
  const x=Math.floor(320-n*pitch/2)+c*pitch, y=Math.floor(240-n*pitch/2)+r*pitch
  for(let i=0;i<pitch;i++)frame.fill(16,(y+i)*640+x,(y+i)*640+x+pitch)
}
const image=Buffer.concat([Buffer.from('FRAME\n'),frame])
const video=Buffer.concat([Buffer.from('YUV4MPEG2 W640 H480 F30:1 Ip A1:1 C420jpeg\n'),...Array(5).fill(image)])
writeFileSync(join(work,'request.y4m'),video)
const encoded=Buffer.from(await wav(authorization.hex).arrayBuffer())
const rate=encoded.readUInt32LE(24)
const mic=Buffer.concat([encoded.subarray(0,44),Buffer.alloc(2*rate),encoded.subarray(44),Buffer.alloc(4*rate)])
mic.writeUInt32LE(mic.length-8,4)
mic.writeUInt32LE(mic.length-44,40)
writeFileSync(join(work,'auth.wav'),mic)
report.virtual={cameraY4mSha256:sha(video),micWavSha256:sha(mic),leadingSec:1,trailingSec:2,
  requestId:request.id,authorizationId:authorization.id,merchantStatus:'captured'}
const pages=new Map([['/',Buffer.from('<!doctype html><video muted playsinline></video>')]])
for(const name of ['transport','input-worklet','listen-worker']){
  const bundle=await build({entryPoints:[join(root,'src',name+'.js')],target:'es2022',format:'esm',
    bundle:true,write:false,minify:true,platform:'browser'})
  pages.set('/'+name+'.js',bundle.outputFiles[0].contents)
}
const server=createServer((req,res)=>{
  res.writeHead(pages.has(req.url)?200:404,{
    'Content-Security-Policy':"default-src 'self'; worker-src 'self'; img-src 'self' blob:; media-src 'self' blob:",
    'Content-Type':req.url==='/'?'text/html':'text/javascript',
    'Permissions-Policy':'microphone=(self),camera=(self)'
  })
  res.end(pages.get(req.url))
}).listen(0,'127.0.0.1')
await once(server,'listening')
let browser
async function verify(name,fn) {
  const test={name}
  report.tests.push(test)
  const start=performance.now()
  try { await fn(test); test.passed=true }
  catch(err){test.passed=false;test.error=err.message.slice(0,90);process.exitCode=1}
  test.wallMs=Math.round(performance.now()-start)
}
try {
  browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',
    args:['--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+join(work,'auth.wav'),
      '--use-file-for-fake-video-capture='+join(work,'request.y4m')]})
  report.chromium=browser.version()
  const page=await browser.newPage({permissions:['camera','microphone']})
  await page.goto('http://127.0.0.1:'+server.address().port)
  await page.evaluate(async()=>{
    window.media=await import('/transport.js')
    window.tracks=[]
    const native=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia=async constraints=>{
      const stream=await native(constraints)
      tracks.push(...stream.getTracks())
      return stream
    }
    window.outcome=async promise=>{
      try{await promise;return 'success'}catch(e){return e.code}
    }
  })
  await verify('Opt-in virtual microphone, exact bytes, bounded PCM, track release',async t=>{
    const {bytes,metadata,frames,elapsed,ended,diagnostic}=await page.evaluate(async()=>{
      let metadata,frames=0,elapsed=0,recording
      const bytes=await media.listen({
        onStart(info){metadata=info},
        onProgress(t){frames++;elapsed=t},
        onRecording(blob){recording=blob}
      })
      const {samples,rate}=media.parseWav(await recording.arrayBuffer())
      return {bytes:[...bytes],metadata,frames,elapsed,ended:tracks.at(-1).readyState==='ended',
        diagnostic:{samples:samples.length,rate}}
    })
    Object.assign(t,{metadata,frames,elapsed,ended,diagnostic})
    assert(hexlify(Uint8Array.from(bytes))===authorization.hex,'Received authorization differs')
    assert(ended && frames>0 && elapsed<=25 && diagnostic.samples===Math.round(diagnostic.rate*elapsed))
  })
  await verify('Virtual camera resolves a complete signed request and closes',async t=>{
    const {bytes,ended,detached}=await page.evaluate(async()=>{
      const video=document.querySelector('video')
      const bytes=await media.scanQR({video})
      return {bytes:[...bytes],ended:tracks.at(-1).readyState==='ended',detached:!video.srcObject}
    })
    Object.assign(t,{ended,detached})
    assert(ended && detached && hexlify(Uint8Array.from(bytes))===request.hex)
  })
  await verify('QR SVG rendered as PNG and JPEG reads the identical merchant report',async()=>{
    const bytes=await page.evaluate(async hex=>{
      const image=new Image()
      image.src=URL.createObjectURL(new Blob([media.qrSvg(hex)],{type:'image/svg+xml'}))
      await image.decode()
      const canvas=document.createElement('canvas')
      canvas.width=canvas.height=640
      canvas.getContext('2d').drawImage(image,0,0,640,640)
      URL.revokeObjectURL(image.src)
      const outputs=[]
      for(const type of ['image/png','image/jpeg']){
        const file=await new Promise(resolve=>canvas.toBlob(resolve,type,.95))
        outputs.push([...(await media.readQR(file))])
      }
      return outputs
    },status.hex)
    assert(bytes.length===2 && bytes.every(x=>hexlify(Uint8Array.from(x))===status.hex))
  })
  await verify('Cancel with permission in flight releases late camera stream',async()=>{
    const check=await page.evaluate(async()=>{
      const normal=navigator.mediaDevices.getUserMedia
      const initial=tracks.length
      let release
      const gate=new Promise(resolve=>{release=resolve})
      let finished
      const created=new Promise(resolve=>{finished=resolve})
      navigator.mediaDevices.getUserMedia=async opts=>{
        await gate
        const stream=await normal(opts)
        finished()
        return stream
      }
      const result=outcome(media.scanQR({video:document.querySelector('video')}))
      media.stop()
      release()
      await created
      await new Promise(resolve=>setTimeout(resolve,100))
      navigator.mediaDevices.getUserMedia=normal
      return await result==='stopped' && tracks.length>initial && tracks.at(-1).readyState==='ended'
    })
    assert(check)
  })
  await verify('WAV worker reads a complete file, refuses truncated audio',async()=>{
    const {bytes,error}=await page.evaluate(async hex=>{
      const file=media.wav(hex)
      const bytes=await media.readAudio(file)
      return {bytes:[...bytes],error:await outcome(media.readAudio(file.slice(0,-1)))}
    },authorization.hex)
    assert(hexlify(Uint8Array.from(bytes))===authorization.hex)
    assert.equal(error,'file_error')
  })
  await verify('Microphone denied',async()=>{
    assert.equal(await page.evaluate(async()=>{
      const normal=navigator.mediaDevices.getUserMedia
      navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Denied','NotAllowedError')}
      const code=await outcome(media.listen())
      navigator.mediaDevices.getUserMedia=normal
      return code
    }),'denied')
  })
  await verify('Page exit while listening, then playback stopped explicitly',async()=>{
    const outcomes=await page.evaluate(async hex=>{
      const background=await outcome(media.listen({onStart:()=>window.dispatchEvent(new Event('pagehide'))}))
      const stopped=await outcome(media.play(hex,{onProgress:()=>media.stop()}))
      return [background,stopped]
    },authorization.hex)
    assert.deepEqual(outcomes,['background','stopped'])
  })
  await verify('All media tracks ended',async t=>{
    t.tracks=await page.evaluate(()=>tracks.map(t=>[t.kind,t.readyState]))
    assert(t.tracks.length>=4 && t.tracks.every(([,state])=>state==='ended'))
  })
  // A second instance keeps the silence source independent of the positive fixture.
  await browser.close()
  const silence=Buffer.from(mic).fill(0,44)
  writeFileSync(join(work,'silent.wav'),silence)
  report.virtual.silentWavSha256=sha(silence)
  browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium',
    args:['--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+join(work,'silent.wav')]})
  const silent=await browser.newPage({permissions:['microphone']})
  await silent.goto('http://127.0.0.1:'+server.address().port)
  await verify('Silent virtual microphone stops and reports no recovered packet',async t=>{
    const result=await silent.evaluate(async()=>{
      const media=await import('/transport.js')
      const get=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      let stream,code,started,elapsed=0
      navigator.mediaDevices.getUserMedia=async options=>(stream=await get(options))
      try {
        await media.listen({onStart:()=>{started=performance.now()},onProgress:s=>{elapsed=s}})
      } catch (err) { code=err.code }
      return {code,elapsed,reportedMs:performance.now()-started,
        ended:stream.getTracks().every(t=>t.readyState==='ended')}
    })
    Object.assign(t,result)
    assert(['no_request','timeout'].includes(result.code))
    assert(result.elapsed<=25 && result.elapsed>20 && result.reportedMs<31000 && result.ended)
  })
} finally {
  await browser?.close()
  server.close()
  rmSync(work,{recursive:true,force:true})
}
console.log(JSON.stringify(report,null,2))
