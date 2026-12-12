// No RPC, public network, persistent wallet or microphone. Never save signed bytes.
// Run from pay/ after npm ci. Publish every trial, including misses and controls.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {cpus} from 'node:os'
import {Wallet, Interface, getBytes, keccak256, Transaction} from 'ethers'
import {encode, decode, MAX_SECONDS} from '../src/sound.js'

const digest = data => createHash('sha256').update(data).digest('hex')
const SEED = 11073
let state = SEED
function random() {
  state = (Math.imul(state,1664525)+1013904223)>>>0
  return state/4294967296
}
function rms(x) {
  let power = 0
  for (let i=0; i<x.length; i++) power += x[i]*x[i]
  return Math.sqrt(power/x.length)
}
function noise(n) {
  return Float32Array.from({length:n},()=>random()+random()+random()+random()-2)
}

// Independent synthetic accompaniment. The high lead competes in the data band.
function music(n,rate) {
  const x = new Float32Array(n)
  const notes = [523,659,784,988,880,659,587,784,698,523,587,698]
  for (let i=0; i<n; i++) {
    const slot = i/rate/.18
    const t = (slot%1)*.18
    const phase = 2*Math.PI*notes[Math.trunc(slot)%notes.length]*t
    const melody = Math.sin(phase)+.48*Math.sin(2*phase)+.3*Math.sin(3*phase)
    x[i] = melody*Math.min(1,t/.01)*Math.exp(-7*t) + .3*Math.sin(2*Math.PI*131*i/rate)
  }
  return x
}

function transform(source, options) {
  const {rate=44100, offset=0, speed=1, drift=0, gain=1, echo=[], snr, cover, loss,
         ceiling=1, lowpass, highpass} = options
  const start = Math.round(rate*offset)
  const n = Math.ceil(source.length*rate/(44100*speed))
  const voice = new Float32Array(n)
  // Linear interpolation. Drift sweeps symmetrically over this fixed duration.
  for (let i=0; i<n; i++) {
    const position = i/n
    const t = source.length*(position+drift*(position*position-position))
    const j = Math.floor(t)
    voice[i] = gain*((1-(t-j))*source[j]+(t-j)*(source[j+1]||0))
  }
  const signal = voice.slice()
  for (const [seconds,level] of echo) {
    const delay = Math.round(seconds*rate)
    for (let i=delay; i<n; i++) signal[i] += level*voice[i-delay]
  }
  if (lowpass) {
    const a = 1-Math.exp(-2*Math.PI*lowpass/rate)
    const b = 1-Math.exp(-2*Math.PI*highpass/rate)
    let l=0,m=0,h=0
    for (let i=0; i<n; i++) {
      l += a*(signal[i]-l)
      m += a*(l-m)
      h += b*(m-h)
      signal[i] = m-h
    }
  }
  const samples = new Float32Array(start+n+Math.round(rate*.12))
  samples.set(signal,start)
  if (snr!=null) {
    const bed = cover ? music(samples.length,rate) : noise(samples.length)
    const scale = rms(signal)/(rms(bed.subarray(start,start+n))*10**(snr/20))
    for (let i=0; i<samples.length; i++) samples[i] += scale*bed[i]
  }
  if (loss) samples.fill(0,start+Math.round(rate*7),start+Math.round(rate*(7+loss)))
  for (let i=0; i<samples.length; i++) {
    samples[i] = Math.max(-ceiling,Math.min(ceiling,samples[i]))
  }
  return {samples,rate}
}

const echo = [[.024,.56],[.052,.45],[.081,.33],[.102,.24],[.145,.20],[.196,.15]]
const plan = {
  original:null, rate48:{rate:48000},rate16:{rate:16000},
  quiet:{gain:.02},loud_clipped:{gain:4},headroom:{ceiling:.08},
  slow:{speed:.98}, fast:{speed:1.02}, clock_sweep:{drift:.005},
  noise12:{snr:12}, noise0:{snr:0}, noise_minus6:{snr:-6},
  music12:{snr:12,cover:true}, music0:{snr:0,cover:true},
  erased_1s:{loss:1}, echoes:{echo,lowpass:4400,highpass:350,snr:15},
  // Stress cases deliberately exceed the intended operating region.
  stress_erase:{loss:3}, stress_music:{snr:-6,cover:true}, stress_clock:{speed:1.05},
  stress_late:{late:1.1}
}
const rows = [], inputs = []
function trial(group,condition,fixture,{samples,rate},expected,settings) {
  const before = performance.now()
  const recovered = decode(samples,rate)
  const ms = Math.round((performance.now()-before)*10)/10
  const outcome = recovered ? (expected && Buffer.from(expected).equals(recovered) ? 'exact' : 'wrong')
    : expected ? 'miss' : 'reject'
  rows.push({group,condition,fixture,settings,rate,samples:samples.length,
    sha256_float_pcm:digest(samples),outcome,decoded_sha256:recovered&&digest(recovered),ms})
}

const erc20 = new Interface(['function transfer(address,uint256) returns (bool)'])
async function signed(nonce) {
  // Single-use offline signer, no RPC or funded address. Both public addresses
  // are random. The repeating tests intentionally use different signatures.
  const signer = Wallet.createRandom()
  const recipient = Wallet.createRandom().address
  const data = erc20.encodeFunctionData('transfer',[recipient,1_000_000n])
  const tx = await signer.signTransaction({
    chainId:31337, type:2, nonce, data, to:'0x1000000000000000000000000000000000000001',
    gasLimit:65000n, maxFeePerGas:1000000000n, maxPriorityFeePerGas:50000000n, value:0n
  })
  const decoded = Transaction.from(tx)
  if (decoded.from!==signer.address || decoded.hash!==keccak256(tx)) throw Error('Invalid fixture')
  return getBytes(tx)
}

for (let i=0; i<6; i++) {
  const isTx = i<4
  const bytes = isTx ? await signed(i) : Uint8Array.from({length:i===4?190:210},(_,j)=>j*19+i)
  const source = encode(bytes)
  inputs.push({i,kind:isTx?'signed local type 2':'synthetic bytes',size:bytes.length,
    sha256:digest(bytes),transaction_hash:isTx?keccak256(bytes):null,source_sha256:digest(source.samples)})
  for (const [name,recipe] of Object.entries(plan)) {
    const options = recipe && {...recipe,offset:Number((.5+random()*5.7).toFixed(5))}
    const sample = !recipe ? source : recipe.late ?
      {rate:source.rate,samples:source.samples.slice(Math.round(recipe.late*source.rate))}
      : transform(source.samples,options)
    if (recipe?.late) delete options.offset
    trial(name.startsWith('stress_')?'stress':'positive',name,i,sample,bytes,options)
  }
}
for (let i=0; i<4; i++) {
  const rate = i%2 ? 44100 : 48000
  const n = MAX_SECONDS*rate
  for (const [name,samples] of [
    ['silence', new Float32Array(n)],
    ['noise', noise(n)],
    ['music', music(n,rate)],
    ['constant', Float32Array.from({length:n},(_,j)=>.2*Math.sin(2*Math.PI*(440+75*i)*j/rate))]
  ]) trial('negative',name,i,{samples,rate},null)
}
function summary(list) {
  const result = {windows:list.length,exact:0,miss:0,reject:0,wrong:0}
  for (const row of list) result[row.outcome]++
  return result
}
const grouped = key => Object.fromEntries([...new Set(rows.map(r=>r[key]))]
  .map(value=>[value,summary(rows.filter(r=>r[key]===value))]))
console.log(JSON.stringify({
  protocol:'CM-PAY-1',method:'Synthetic audio only. No devices, network requests or transfers.',
  command:'cd pay && node tests/measure-sound.mjs',commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
  environment:{node:process.version,cpu:cpus()[0].model,arch:process.arch,platform:process.platform},
  sha256:Object.fromEntries(['src/sound.js','tests/measure-sound.mjs','package-lock.json']
    .map(name=>[name,digest(readFileSync(new URL('../'+name,import.meta.url)))])),
  seed:SEED,inputs,group:grouped('group'),conditions:grouped('condition'),
  negative_seconds:rows.filter(r=>r.group==='negative').reduce((n,r)=>n+r.samples/r.rate,0),rows
},null,2))
if (rows.some(row=>row.outcome==='wrong' || row.condition==='original' && row.outcome!=='exact')) process.exitCode=1
