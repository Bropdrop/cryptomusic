// Actual request, EIP-3009 order and merchant acknowledgement packets from
// fresh test accounts. Compare only *after* the channel decoder returns.
// No key export, saved signed bytes, public RPC or microphones.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {cpus} from 'node:os'
import {getBytes,hexlify} from 'ethers'
import jsQR from 'jsqr'
import qrcode from 'qrcode-generator'
import {decode} from '../../pay/src/sound.js'
import {parseQR,qrText,parseWav,wav} from '../src/transport.js'
import {parseRequest,parseAuthorization,parseStatus} from '../src/wire.js'
import {config,fixture} from './audio-fixture.mjs'

const sha=data=>createHash('sha256').update(data).digest('hex')
const files=['src/transport.js','src/wire.js','../pay/src/sound.js','test/audio-fixture.mjs',
  'test/audio-measure.mjs','package-lock.json']
const report={
  scope:'Digital PCM and raster QR on the same signed messages. No network, settlement, physical path or human timing.',
  command:'node pocket/test/audio-measure.mjs',at:new Date().toISOString(),
  node:process.version,cpu:cpus()[0].model,config,
  sources:Object.fromEntries(files.map(file=>[file,sha(readFileSync(new URL('../'+file,import.meta.url)))])),
  carrier:'CM-PAY-1',protocol:'CM-PC-1',sampleRate:44100,samples:785862,
  frame:{messageSlot:210,header:6,crc:4,rsParity:56,protected:276,chordSlots:184,opening:12,guards:2,slotMs:90},
  sessions:[],rows:[],conditions:{},negativeSeconds:0
}
const ms=start=>Math.round((performance.now()-start)*100)/100
let seed=298347
function random(){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0
  return seed/4294967296
}
function rms(samples){
  let power=0
  for(const x of samples)power+=x*x
  return Math.sqrt(power/samples.length)
}
const noise=n=>Float32Array.from({length:n},()=>random()*2-1)
function song(n){
  const tones=[523,659,784,988,880,587,659,784]
  return Float32Array.from({length:n},(_,i)=>{
    const note=i/44100/.18
    const t=(note%1)*.18
    const phase=2*Math.PI*tones[Math.floor(note)%tones.length]*t
    return Math.min(1,t/.01)*Math.exp(-7*t)*(Math.sin(phase)+.48*Math.sin(2*phase)+.3*Math.sin(3*phase))
  })
}
function mix(source,bed,snr){
  const level=rms(source)/(rms(bed)*10**(snr/20))
  return source.map((x,i)=>Math.min(1,Math.max(-1,x+bed[i]*level)))
}
function resample(samples,ratio){
  return Float32Array.from({length:Math.floor(samples.length*ratio)},(_,i)=>{
    const position=i/ratio, j=Math.floor(position)
    return samples[j]*(1+j-position)+(samples[j+1]??0)*(position-j)
  })
}
function delayed(samples,rate,seconds){
  const start=Math.round(seconds*rate)
  const audio=new Float32Array(samples.length+start)
  audio.set(samples,start)
  return audio
}
const recipes={
  pcm16:x=>[x],
  mono48kPlus2s:x=>[delayed(resample(x,48000/44100),48000,2),48000],
  mono16k:x=>[resample(x,16000/44100),16000],
  lead6s:x=>[delayed(x,44100,6)],
  gain002:x=>[x.map(y=>y*.02)],
  clip4x:x=>[x.map(y=>Math.min(1,Math.max(-1,4*y)))],
  noise12:x=>[mix(x,noise(x.length),12)],
  music12:x=>[mix(x,song(x.length),12)],
  music0:x=>[mix(x,song(x.length),0)],
  speed102:x=>[resample(x,1/1.02)],
  missing1s:x=>[x.slice().fill(0,7*44100,8*44100)],
  missing3s:x=>[x.slice().fill(0,7*44100,10*44100)],
  late1s:x=>[x.slice(44100)],
  stopped14s:x=>[x.slice(0,14*44100)]
}
const totals={exact:0,miss:0,wrong:0,reject:0}
function trial(session,kind,condition,pcm,expected,rate=44100){
  const t=performance.now()
  const output=decode(pcm,rate)
  const decodeMs=ms(t)
  const result=output?(expected && Buffer.from(expected).equals(output)?'exact':'wrong'):(expected?'miss':'reject')
  const row={session,kind,condition,rate,samples:pcm.length,inputSha256:sha(pcm),decodeMs,
    result,outputSha256:output?sha(output):null}
  report.rows.push(row)
  const counts=report.conditions[condition]??={...totals}
  counts[result]++
  if(!expected)report.negativeSeconds+=pcm.length/rate
  return output
}
function optical(text){
  const code=qrcode(0,'M')
  code.addData(text,'Byte')
  code.make()
  const n=code.getModuleCount(), side=(n+8)*5
  const image=new Uint8ClampedArray(4*side*side).fill(255)
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(code.isDark(y,x)){
    for(let dy=0;dy<5;dy++)for(let dx=0;dx<5;dx++){
      const p=4*((5*y+20+dy)*side+5*x+20+dx)
      image[p]=image[p+1]=image[p+2]=0
    }
  }
  return {n,side,image}
}
for(let i=0;i<5;i++){
  const signingMs={}
  const messages=await fixture(signingMs)
  const session={index:i,signingMs,requestId:messages.request.id,authId:messages.authorization.id,messages:[]}
  report.sessions.push(session)
  const read=(kind,bytes)=>{
    const hex=hexlify(bytes)
    if(kind==='request')return parseRequest(config,hex)
    if(kind==='authorization')return parseAuthorization(config,messages.request,hex)
    return parseStatus(config,messages.request,messages.authorization,hex)
  }
  for(const [kind,msg] of Object.entries(messages)){
    const bytes=getBytes(msg.hex)
    const t=performance.now()
    const file=await wav(msg.hex).arrayBuffer()
    const makeAudioMs=ms(t)
    const pcm=parseWav(file)
    const item={kind,bytes:bytes.length,padding:210-bytes.length,messageSha256:sha(bytes),wavSha256:sha(new Uint8Array(file)),
      makeAudioMs,wavBytes:file.byteLength,seconds:pcm.samples.length/pcm.rate}
    session.messages.push(item)
    assert.equal(item.seconds,17.82)
    for(const [condition,recipe] of Object.entries(recipes)){
      const [samples,rate]=recipe(pcm.samples)
      const recovered=trial(i,kind,condition,samples,bytes,rate)
      if(condition==='pcm16'){
        item.cleanDecodeMs=report.rows.at(-1).decodeMs
        item.cleanSignatureValid=!!recovered && read(kind,recovered).id===msg.id
      }
      if(condition==='stopped14s')item.interrupted=!recovered
    }
    const qrStart=performance.now()
    const text=qrText(msg.hex)
    const {n,side,image}=optical(text)
    const makeQrMs=ms(qrStart)
    const decodeStart=performance.now()
    const result=jsQR(image,side,side,{inversionAttempts:'dontInvert'})
    const scanned=result?parseQR(result.data):null
    const decodeQrMs=ms(decodeStart)
    const exact=scanned && Buffer.from(bytes).equals(scanned)
    item.qr={chars:text.length,modules:n,side,makeQrMs,decodeQrMs,exact:!!exact,signatureValid:!!exact && read(kind,scanned).id===msg.id}
    item.interruptionRecoveredBySameQR=item.interrupted && item.qr.signatureValid
  }
}
for(let i=0;i<2;i++){
  const n=25*44100
  for(const [condition,samples] of Object.entries({
    silence:new Float32Array(n),noise:noise(n),otherMusic:song(n),
    singleTone:Float32Array.from({length:n},(_,j)=>.2*Math.sin(2*Math.PI*(440+100*i)*j/44100))
  }))trial(i,'negative',condition,samples,null)
}
const rows=report.sessions.flatMap(s=>s.messages)
const count=key=>rows.filter(key).length
function quantiles(values){
  values.sort((a,b)=>a-b)
  return {n:values.length,p50:values[Math.ceil(values.length*.5)-1],p95:values[Math.ceil(values.length*.95)-1]}
}
const summarize=rows=>rows.reduce((o,row)=>{o[row.result]++;return o},{...totals})
report.summary={
  messages:rows.length,signal:summarize(report.rows.filter(r=>r.kind!=='negative')),
  negatives:summarize(report.rows.filter(r=>r.kind==='negative')),cleanSigned:count(m=>m.cleanSignatureValid),
  qrSigned:count(m=>m.qr.signatureValid),interrupted:count(m=>m.interrupted),
  sameQrFallback:count(m=>m.interruptionRecoveredBySameQR),
  signingMs:Object.fromEntries(['setup','request','authorization','status'].map(phase=>
    [phase,quantiles(report.sessions.map(s=>s.signingMs[phase]))])),
  soundPlaybackSeconds3Steps:Math.round(100*report.sessions[0].messages.reduce((n,m)=>n+m.seconds,0))/100,
  soundMakeMs:quantiles(rows.map(m=>m.makeAudioMs)),cleanDecodeMs:quantiles(rows.map(m=>m.cleanDecodeMs)),
  qrMakeMs:quantiles(rows.map(m=>m.qr.makeQrMs)),qrRasterDecodeMs:quantiles(rows.map(m=>m.qr.decodeQrMs))
}
console.log(JSON.stringify(report,null,2))
if(report.summary.cleanSigned!==rows.length || report.summary.qrSigned!==rows.length ||
    report.summary.signal.wrong || report.summary.negatives.wrong)process.exitCode=1
