// CM-PC-AIR-2 software measurements. No network calls or external devices.
import assert from 'node:assert/strict'
import test from 'node:test'
import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash,randomBytes} from 'node:crypto'
import {cpus} from 'node:os'
import {Wallet} from 'ethers'
import {profile,split,assemble,encode,decode} from '../pq/music.mjs'
import * as secure from '../pq/secure.mjs'
import {createRequest,authorize} from '../src/wire.js'
import {LOCAL as config} from '../src/rail.js'

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const RATE=profile.sampleRate
const stress=process.env.POCKET_PQ_AUDIO==='1'
const sources=['pq/music.mjs','pq/secure.mjs','src/rail.js','src/wire.js',
  'test/pq-audio.test.mjs','package-lock.json']
const file=name=>new URL('../'+name,import.meta.url)
const output={
  profile,scope:'Fresh signed CM-PC-PQ-2 request and encrypted authorization. Digital transforms only. No RPC, ledger, phones, microphone or living participants.',
  command:'POCKET_PQ_AUDIO=1 node --test pocket/test/pq-audio.test.mjs',
  at:new Date().toISOString(),node:process.version,openssl:process.versions.openssl,cpu:cpus()[0].model,
  sourceSHA256:Object.fromEntries(sources.map(k=>[k,sha(readFileSync(file(k)))])),sessions:[],conditions:{},trials:[]
}
function mark(start){return Number((performance.now()-start).toFixed(2))}
function pcmWav({samples,rate}){
  assert.equal(samples.length,1056000)
  assert.equal(rate,48000)
  const wav=Buffer.alloc(44+samples.length*2)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length-8,4)
  wav.write('WAVEfmt ',8)
  wav.writeUInt32LE(16,16)
  wav.writeUInt16LE(1,20)
  wav.writeUInt16LE(1,22)
  wav.writeUInt32LE(rate,24)
  wav.writeUInt32LE(rate*2,28)
  wav.writeUInt16LE(2,32)
  wav.writeUInt16LE(16,34)
  wav.write('data',36)
  wav.writeUInt32LE(wav.length-44,40)
  for(let i=0;i<samples.length;i++)wav.writeInt16LE(Math.round(samples[i]*32767),44+i*2)
  return wav
}
function read(wav){
  assert.equal(wav.readUInt32LE(40),wav.length-44)
  const samples=new Float32Array((wav.length-44)/2)
  for(let i=0;i<samples.length;i++)samples[i]=wav.readInt16LE(44+2*i)/32768
  return samples
}

test('CM-PC-AIR-2 reassembles reordered and repeat fragments, checks bounds and rejects mixed sessions',()=>{
  for(const length of [1,160,161,4626,4781,5120]){
    const bytes=randomBytes(length)
    const parts=split(bytes)
    assert.equal(parts.length,32)
    assert(parts.every(w=>w.length===255))
    assert(bytes.equals(assemble(parts.reverse().concat(parts.slice(0,8)))))
    assert.equal(assemble(parts.concat(parts.slice(0,9))),null)
    assert.equal(assemble(parts.slice(1)),null)
    assert.equal(assemble([parts[1],...parts.slice(1)]),null)
    assert.equal(assemble([split(randomBytes(length))[31],...parts.slice(1)]),null)
  }
  for(const x of [new Uint8Array(0),new Uint8Array(5121),'text',null])assert.throws(()=>encode(x))
  for(const x of [[],null,Array(32).fill(new Uint8Array(256))])assert.equal(assemble(x),null)
})
test('CM-PC-AIR-2 corrects 36 symbol errors per word and rejects a chosen pattern beyond that radius',()=>{
  const bytes=Uint8Array.from({length:5120},(_,i)=>(17*i+23)&255)
  const words=split(bytes)
  for(const word of words)for(let i=0;i<36;i++)word[7*i]^=1+i
  assert(Buffer.from(bytes).equals(assemble(words)))
  words[0][254]^=188
  assert.equal(assemble(words),null)
})
test('CM-PC-AIR-2 bounds signal duration, sample rates and non-finite values',()=>{
  const raw=new Float32Array(RATE*22)
  assert.equal(decode(raw.subarray(0,RATE*20),RATE),null)
  assert.equal(decode(new Float32Array(RATE*33),RATE),null)
  assert.equal(decode(raw,10000),null)
  assert.equal(decode(raw,Infinity),null)
  raw[9]=NaN
  assert.equal(decode(raw,RATE),null)
})

let state=8857
function noise(n){
  return Float32Array.from({length:n},()=>{
    state=(Math.imul(state,1664525)+1013904223)>>>0
    return state/2147483648-1
  })
}
function mix(samples,snr){
  const bed=noise(samples.length)
  let signal=0,interference=0
  for(let i=0;i<samples.length;i++){signal+=samples[i]**2;interference+=bed[i]**2}
  const level=Math.sqrt(signal/interference)/10**(snr/20)
  return samples.map((x,i)=>Math.max(-1,Math.min(1,x+level*bed[i])))
}
function stretch(samples,factor){
  return Float32Array.from({length:Math.floor(samples.length*factor)},(_,i)=>{
    const t=i/factor,j=Math.floor(t)
    return samples[j]*(1+j-t)+(samples[j+1]??0)*(t-j)
  })
}
function compress(wav,codec,rate,format){
  const ff=(input,...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-i','pipe:0',...args,'pipe:1'],
    {input,maxBuffer:8_000_000})
  const packed=ff(wav,'-c:a',codec,'-b:a',rate,'-f',format)
  const raw=ff(packed,'-ac','1','-ar','48000','-f','f32le')
  const pcm=new Float32Array(raw.length/4)
  for(let i=0;i<pcm.length;i++)pcm[i]=raw.readFloatLE(i*4)
  return pcm
}
function delay(x){
  const y=new Float32Array(x.length+RATE*3)
  y.set(x,RATE*2)
  return y
}
const cases={
  lead2Tail1:x=>[delay(x)],
  convert44k:x=>[stretch(x,44100/RATE),44100],
  convert16k:x=>[stretch(x,16000/RATE),16000],
  gain002:x=>[x.map(y=>y*.02)],
  speed098:x=>[stretch(x,1/.98)],
  speed102:x=>[stretch(x,1/1.02)],
  echo12p5ms:x=>[x.map((y,i)=>y+.30*(x[i-600]||0))],
  noise12:x=>[mix(x,12)],
  noise0:x=>[mix(x,0)],
  clip016:x=>[x.map(y=>Math.max(-.16,Math.min(.16,y)))],
  clip004:x=>[x.map(y=>Math.max(-.04,Math.min(.04,y)))],
  mute1s:x=>[x.slice().fill(0,5*RATE,6*RATE)],
  mute3s:x=>[x.slice().fill(0,5*RATE,8*RATE)],
  late500ms:x=>[x.slice(RATE/2)],
  cut500ms:x=>[x.slice(0,-RATE/2)],
  mp3_128k:(_,wav)=>[compress(wav,'libmp3lame','128k','mp3')],
  aac_128k:(_,wav)=>[compress(wav,'aac','128k','adts')],
  aac_32k:(_,wav)=>[compress(wav,'aac','32k','adts')]
}
function trial(index,leg,name,expected,samples,rate=RATE){
  const begin=performance.now()
  const bytes=decode(samples,rate)
  const decodeMs=mark(begin)
  const result=bytes?(expected&&expected.equals(bytes)?'exact':'wrong'):(expected?'miss':'reject')
  const totals=output.conditions[name]??={exact:0,miss:0,wrong:0,reject:0}
  totals[result]++
  output.trials.push({index,leg,name,rate,samples:samples.length,result,decodeMs,
    inputPcmSha256:sha(samples),outputSha256:bytes?sha(bytes):null})
  return bytes
}
function handoff(index,leg,expected,log){
  const start=performance.now()
  const wav=pcmWav(encode(expected))
  const wavMs=mark(start)
  const samples=read(wav)
  const bytes=trial(index,leg,'PCM16',expected,samples)
  assert(bytes&&expected.equals(bytes),'Unexpected WAV recovery')
  log[leg]={payloadBytes:expected.length,sha256:sha(expected),wavBytes:wav.length,wavSha256:sha(wav),wavMs}
  if(stress)for(const [name,transform] of Object.entries(cases)){
    const [pcm,rate]=transform(samples,wav)
    trial(index,leg,name,expected,pcm,rate)
  }
  return bytes
}
test('Fresh signed request and sealed EIP-3009 response both recover through actual PCM16 bytes',async()=>{
  if(stress)output.ffmpeg=execFileSync('ffmpeg',['-version'],{encoding:'utf8'}).split('\n')[0]
  for(let i=0;i<(stress?2:1);i++){
    const m=Wallet.createRandom(),p=Wallet.createRandom()
    const merchant=secure.generateIdentity(),payer=secure.generateIdentity()
    const pins=secure.enroll({from:p.address,to:m.address,payerKey:payer.publicKey,merchantKey:merchant.publicKey})
    const request=await createRequest(config,m)
    const session=secure.createRequest({config,pins,merchant,request})
    try{
      const log={requestId:request.id}
      const packet=handoff(i,'signedRequest',session.packet,log)
      const reviewed=secure.reviewRequest({config,pins,packet})
      assert.equal(request.id,reviewed.id)
      const auth=await authorize(config,reviewed,p)
      const envelope=secure.seal({config,pins,payer,packet,auth})
      const recovered=handoff(i,'encryptedResponse',envelope,log)
      const opened=session.open(recovered)
      try {
        assert.equal(opened.auth.id,auth.id)
        log.authorizationId=opened.auth.id
        log.authenticated=true
        output.sessions.push(log)
      } finally {opened.authorization.fill(0)}
    }finally{session.close()}
  }
  if(stress){
    for(const [name,pcm] of Object.entries({silence:new Float32Array(profile.samples),
      noise:noise(profile.samples),tone:Float32Array.from({length:profile.samples},(_,j)=>.2*Math.sin(2*Math.PI*440*j/RATE))})){
      trial(-1,'negative',name,null,pcm)
    }
    const rows=output.trials.filter(r=>r.leg!=='negative')
    output.summary={windows:rows.length,exact:rows.filter(r=>r.result==='exact').length,
      missed:rows.filter(r=>r.result==='miss').length,incorrect:rows.filter(r=>r.result==='wrong').length,
      negativeSeconds:3*profile.seconds,negativeRejected:output.trials.filter(r=>r.result==='reject').length}
    writeFileSync(file('results/pq-audio.json'),JSON.stringify(output,null,2)+'\n')
    assert(output.trials.every(t=>t.result!=='wrong'))
  }
})
