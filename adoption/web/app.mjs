import {createHandoff,profile,reviewCapture} from '../dist/sdk/index.js'
import {listen} from '../../pay/src/listen.js'

const id = name => document.getElementById(name)
const adapter = createHandoff({network:'local', sender:DEMO_TERMS.sender, recipient:DEMO_TERMS.recipient})
const frame = adapter.render(Uint8Array.from(LAB_SAMPLE))
const duration = profile.durationMs/1000
const attempts = []
let sampleRecord = null
const idleHeading = id('heading').innerHTML
const idleIntro = id('sub').textContent
let active = null

// The graphic uses the PCM envelope of the rendered transaction.
for (let radius=78;radius<=162;radius+=2) {
  const line = document.createElementNS('http://www.w3.org/2000/svg','circle')
  line.setAttribute('r',radius)
  line.setAttribute('stroke-width',radius%16===0 ? 1.3 : .65)
  line.setAttribute('opacity',radius%16===0 ? .29 : .14)
  id('grooves').append(line)
}
const bars = 90
let pattern = ''
for (let i=0;i<bars;i++) {
  const at = Math.floor((i+.5)*frame.samples.length/bars)
  // A short slice at each column preserves the gaps between chords.
  const part = frame.samples.subarray(at-640,at+640)
  let sum = 0
  for (const sample of part) sum+=sample*sample
  const height = 1+Math.min(17, 63*Math.sqrt(sum/part.length))
  pattern+='M'+(2.5+i*5)+' '+(20-height)+'v'+(2*height)
}
id('pattern').setAttribute('d',pattern)

const modes = {mic:'Microphone input',play:'Playback · digital check',silent:'Silent · digital check'}
const errors = {
  denied:'Microphone permission denied. Allow it in site settings or run a silent check.',
  unsupported:'Listening needs Chrome with microphone access on trusted HTTPS or localhost. You can still check silently.',
  timeout:'Listening timed out. Keep both devices awake and start the sample just after the receiver is ready.',
  stopped:'Stopped. You can try again whenever you’re ready.',
  background:'Stopped when the page was hidden. Keep this screen open for the full sample.',
  no_request:'No complete sample found. Move closer and play it again from the beginning.',
  mismatch:'This input did not match the signed demo transfer. Try the original sample.',
  playback:'Playback could not finish. Check your audio output or try the silent check.',
  audio_error:'Could not start audio. Use current Chrome with trusted HTTPS, or try a silent check.'
}
function label(text, isError=false) {
  id('status').textContent=text
  id('status').classList.toggle('error',isError)
}
function progress(t,total) {
  const elapsed=Math.min(total,Math.max(0,t))
  id('elapsed').setAttribute('width',450*elapsed/total)
  id('clock').textContent=elapsed.toFixed(1)+' / '+total.toFixed(1)+' s'
}
function begin(source) {
  const entry={source,started:new Date().toISOString()}
  const job={entry, time:performance.now(),controller:new AbortController(),cleanup:()=>{}}
  active=job
  id('actions').hidden=true
  id('busy').hidden=false
  id('record').hidden=true
  id('stop').focus({preventScroll:true})
  id('pattern').setAttribute('d',source==='mic' ? '' : pattern)
  id('mode').textContent=modes[source]
  id('heading').innerHTML=source==='mic'?'Getting <br>ready.':'Playing <br>sample.'
  id('sub').textContent=source==='mic'?'Allow microphone access. Wait for the cue before starting the other device.':'The music carries the signed transfer. This device will check its own digital audio.'
  id('meter').textContent='CM-PAY-1'
  id('track-title').textContent='1 LAB-USDC'
  label(source==='mic'?'Audio stays on this device.':'No funds move.')
  progress(0,source==='mic'?profile.maxSeconds:duration)
  return job
}
function settle(job,result) {
  if(active!==job) return false
  active=null
  job.cleanup()
  job.entry.outcome=result
  job.entry.elapsedMs=Math.round(performance.now()-job.time)
  attempts.push(job.entry)
  document.body.classList.remove('playing','listening')
  id('busy').hidden=true
  id('actions').hidden=false
  id('track-title').textContent='1 LAB-USDC'
  id('record').hidden=false
  id('proof').hidden=true
  id('proof').open=false
  id(job.entry.source==='mic'?'listen':job.entry.source).focus({preventScroll:true})
  return true
}
function fail(job,code) {
  if(!Object.hasOwn(errors,code)) code='audio_error'
  if(!settle(job,code)) return
  id('heading').innerHTML=idleHeading
  id('sub').textContent=idleIntro
  label(errors[code],!['stopped','background'].includes(code))
  id('elapsed').setAttribute('width',0)
  id('clock').textContent=duration+' s'
  id('pattern').setAttribute('d',pattern)
  id('mode').textContent='Signed local sample'
  id('meter').textContent='Stopped'
  id('verdict').textContent='No verified transfer'
  id('outcome').textContent=modes[job.entry.source]+' ended without a match. No funds moved.'
}
function verified(job,payment) {
  if(!payment || payment.hash!==DEMO_TERMS.hash) return fail(job,'mismatch')
  const review=reviewCapture(payment,sampleRecord)
  const repeat=review.repeated
  if(!settle(job,'verified')) return
  sampleRecord={chainId:payment.chainId,hash:payment.hash,status:review.status}
  const mic=job.entry.source==='mic'
  id('heading').innerHTML=repeat?'Same <br>transfer.':'Signature <br>verified.'
  id('sub').textContent=repeat?'Same transfer ID. Its status is still captured. This demo never submits a payment.':
    (mic?'The microphone input':'The digital audio')+' matched the sender, recipient and amount of the signed test transfer.'
  id('play-label').textContent='Play again'
  label((mic?'Microphone match. ':'Digital match. ')+'No funds moved.')
  id('elapsed').setAttribute('width',450)
  if(!mic) id('clock').textContent=duration+' s'
  id('meter').textContent='Matched'
  id('verdict').textContent='1 distinct test transfer'
  const counts=Object.keys(modes).map(source=>attempts.filter(a=>a.outcome==='verified' && a.source===source).length)
  const matches=(n,kind)=>n+' '+kind+(n===1?' match':' matches')
  id('outcome').textContent=matches(counts[1]+counts[2],'digital')+' · '+matches(counts[0],'microphone')+' · 0 network submissions'
  id('proof').hidden=false
  id('terms').replaceChildren()
  const details = {
    'Status':'Captured · no network submission','Transfer ID':payment.hash,'Sender':payment.from,'Recipient':payment.to,
    'Amount':payment.amount+' LAB-USDC', 'Chain':'Local rehearsal · '+payment.chainId,
    'Token':payment.token,'Nonce':payment.nonce,'Signed length':payment.signedBytes().length+' bytes'
  }
  for(const [key,value] of Object.entries(details)){
    const title=document.createElement('dt'),description=document.createElement('dd')
    title.textContent=key
    description.textContent=value
    id('terms').append(title,description)
  }
}
function checkRendered(job) {
  if(active!==job) return
  try { verified(job,adapter.receive(frame.samples,frame.rate)) }
  catch { fail(job,'mismatch') }
}

async function playSample() {
  if(active) return
  const job=begin('play')
  try {
    const context=new AudioContext()
    let source,timer
    const timeout=setTimeout(()=>fail(job,'playback'),25000)
    job.cleanup=()=>{
      clearInterval(timer)
      clearTimeout(timeout)
      if(source) {
        source.onended=null
        try { source.stop() } catch {}
        source.disconnect()
      }
      context.close().catch(()=>{})
    }
    await context.resume()
    if(active!==job) return
    const buffer=context.createBuffer(1,frame.samples.length,frame.rate)
    buffer.copyToChannel(frame.samples,0)
    source=context.createBufferSource()
    source.buffer=buffer
    source.connect(context.destination)
    source.onended=()=>checkRendered(job)
    const started=context.currentTime
    source.start()
    document.body.classList.add('playing')
    timer=setInterval(()=>progress(context.currentTime-started,duration),70)
  } catch { fail(job,'playback') }
}
async function receiveSample() {
  if(active) return
  const job=begin('mic')
  try {
    const bytes=await listen({
      signal:job.controller.signal,
      onStart:({rate})=>{
        if(active!==job) return
        job.entry.sampleRate=rate
        job.entry.readyMs=Math.round(performance.now()-job.time)
        document.body.classList.add('listening')
        id('heading').innerHTML='Play it <br>now.'
        id('sub').textContent='Tap Play sample on the other device. Keep both screens open until the music ends.'
        label('Listening for up to 25 seconds. Audio stays here.')
        id('track-title').textContent='Listening…'
      },
      onProgress:(t,max,rms)=>{
        if(active!==job) return
        progress(t,max)
        // Plot measured energy only. Never show sender data as a capture.
        job.levels ??= Array(bars).fill(0)
        const col=Math.min(bars-1,Math.floor(t/max*bars))
        job.levels[col]=Math.max(job.levels[col],Math.min(18,1+52*rms))
        id('pattern').setAttribute('d',job.levels.slice(0,col+1).map((h,i)=>
          'M'+(2.5+i*5)+' '+(20-h)+'v'+(2*h)).join(''))
      }
    })
    if(active!==job) return
    try { verified(job,adapter.inspect(bytes)) }
    catch { fail(job,'mismatch') }
  } catch (error) { fail(job,error.code) }
}
function cancel(reason) {
  const job=active
  if (!job) return
  job.controller.abort()
  fail(job,reason)
}
document.addEventListener('visibilitychange',()=>{if(document.hidden) cancel('background')})
window.addEventListener('pagehide',()=>cancel('background'))
id('play').onclick=playSample
id('listen').onclick=receiveSample
id('silent').onclick=()=>{ if(!active) checkRendered(begin('silent')) }
id('stop').onclick=()=>cancel('stopped')
id('export').onclick=()=>{
  const report={format:'Cryptomusic Soundcheck 1',scope:'Local demo only. Microphone may be virtual. No chain submission.',attempts}
  const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)+'\n'],{type:'application/json'}))
  const link=document.createElement('a')
  link.download='Cryptomusic-Soundcheck-'+Date.now()+'.json'
  link.href=url
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),2000)
}
function info(credits) {
  cancel('stopped')
  id('help').hidden=credits
  id('credits').hidden=!credits
  id('info-title').textContent=credits?'Credits & licenses':'How it works'
  id('info').showModal()
}
id('guide').onclick=()=>info(false)
id('notices').onclick=()=>info(true)
