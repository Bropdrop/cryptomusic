// Adapted from PAY-001 listen.js. Import the existing CM-PAY-1 algorithm
// unchanged. A transport never navigates, signs or submits recovered bytes.
import jsQR from 'jsqr'
import qrcode from 'qrcode-generator'
import { encode, MAX_SECONDS, MAX_BYTES } from '../../pay/src/sound.js'

export const duration = 17.82
const messages = {
  denied:'Permission denied. Allow access in site settings or use a saved file.',
  unsupported:'This browser needs HTTPS and media support. Try a saved file.',
  stopped:'Stopped. You can try again with the same payment.',
  background:'Stopped when the app left the foreground. Try again.',
  audio_error:'Audio unavailable. Check your speaker or microphone or use QR.',
  camera_error:'Camera unavailable. Select a QR image or use sound.',
  timeout:'Time ran out. Try again from the start or switch transport.',
  no_request:'No complete message heard. Listen before starting playback or use QR.',
  file_error:'Choose a complete 16-bit PCM WAV up to 25 seconds long.',
  image_error:'Choose a clear PNG or JPEG of the complete QR, including the white border.',
  qr_error:'Use a complete Pocket Change QR.',
  packet_error:'This message is outside the supported 1–210 byte range.'
}
const issue = code => Object.assign(new Error(messages[code]), {code})
const prefix = 'PC1.'
function packet(input) {
  if (typeof input==='string' && input.length<=2+MAX_BYTES*2 && /^0x(?:[a-f0-9]{2})+$/i.test(input)) {
    return Uint8Array.from(input.slice(2).match(/../g),hex=>parseInt(hex,16))
  }
  if (!(input instanceof Uint8Array) || !input.length || input.length>MAX_BYTES) throw issue('packet_error')
  return new Uint8Array(input)
}

// Fixed prefix and canonical unpadded Base64url. No dereferencing or URLs.
export function qrText(input) {
  return prefix+btoa(String.fromCharCode(...packet(input))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
}
export function parseQR(text) {
  if (typeof text!=='string' || text.length>prefix.length+Math.ceil(4*MAX_BYTES/3) ||
      !text.startsWith(prefix) || !/^[A-Za-z0-9_-]+$/.test(text.slice(prefix.length))) throw issue('qr_error')
  const payload = text.slice(prefix.length).replaceAll('-','+').replaceAll('_','/')
  let binary
  try { binary=atob(payload) } catch { throw issue('qr_error') }
  const bytes = Uint8Array.from(binary,x=>x.charCodeAt(0))
  if (!bytes.length || qrText(bytes)!==text) throw issue('qr_error')
  return bytes
}
export function qrSvg(input) {
  const qr = qrcode(0,'M')
  qr.addData(qrText(input),'Byte')
  qr.make()
  return qr.createSvgTag({cellSize:6, margin:24, scalable:true})
    .replace('<svg ', '<svg role="img" aria-label="Pocket Change QR" shape-rendering="crispEdges" ')
}

function pcm16(samples,rate) {
  const data = new ArrayBuffer(44+samples.length*2)
  const view = new DataView(data)
  const u32 = (offset,x) => view.setUint32(offset,x,true)
  const u16 = (offset,x) => view.setUint16(offset,x,true)
  const marker = (offset,name) => new Uint8Array(data).set(new TextEncoder().encode(name),offset)
  marker(0,'RIFF')
  u32(4,data.byteLength-8)
  marker(8,'WAVEfmt ')
  u32(16,16)
  u16(20,1)
  u16(22,1)
  u32(24,rate)
  u32(28,2*rate)
  u16(32,2)
  u16(34,16)
  marker(36,'data')
  u32(40,samples.length*2)
  for(let i=0;i<samples.length;i++)view.setInt16(44+2*i,Math.round(Math.max(-1,Math.min(1,samples[i]))*32767),true)
  return new Blob([data],{type:'audio/wav'})
}
export function wav(input) {
  const {samples,rate}=encode(packet(input))
  return pcm16(samples,rate)
}

// Reject unbounded or compressed audio before decoding. Skip ordinary RIFF
// metadata, accept just one fmt chunk and one aligned PCM16 audio chunk.
export function parseWav(data) {
  const invalid = () => { throw issue('file_error') }
  if (!(data instanceof ArrayBuffer) || data.byteLength<44 || data.byteLength>12*1024*1024) invalid()
  const view = new DataView(data)
  const tag = offset=>view.getUint32(offset)
  const u16 = offset=>view.getUint16(offset,true)
  const u32 = offset=>view.getUint32(offset,true)
  if (tag(0)!==0x52494646 || tag(8)!==0x57415645 || u32(4)+8!==data.byteLength) invalid()
  let channels,rate,at,size,chunks=0
  for(let p=12;p<data.byteLength;) {
    if (++chunks>128 || p+8>data.byteLength) invalid()
    const id=tag(p),len=u32(p+4)
    p+=8
    if (p+len+(len&1)>data.byteLength) invalid()
    if (id===0x666d7420) {
      if (rate || len<16 || u16(p)!==1 || u16(p+14)!==16) invalid()
      channels=u16(p+2)
      rate=u32(p+4)
      if ((channels!==1 && channels!==2) || rate<11000 || rate>96000 ||
          u16(p+12)!==channels*2 || u32(p+8)!==rate*channels*2) invalid()
    } else if(id===0x64617461) {
      if (at || !rate || !len || len%(2*channels)) invalid()
      at=p
      size=len
    }
    p+=len+(len&1)
  }
  if (!at || size/(2*channels)>rate*MAX_SECONDS) invalid()
  const samples = new Float32Array(size/(2*channels))
  for(let i=0;i<samples.length;i++) {
    for(let c=0;c<channels;c++) samples[i]+=view.getInt16(at+2*(i*channels+c),true)/(32768*channels)
  }
  return {samples,rate}
}

let cancelActive
export function stop() { cancelActive?.() }

// Always clean up on success, error, timeout, abort, background and new input.
// A delayed permission grant after abort still releases all arriving tracks.
function run({signal}={},fallback,start) {
  stop()
  return new Promise((resolve,reject)=>{
    let done=false,timer
    const cleanups=[]
    function finish(code,result) {
      if (done) return
      done=true
      cancelActive=null
      clearTimeout(timer)
      for(const clean of cleanups.reverse()) {
        try { clean() } catch { /* Keep releasing remaining resources. */ }
      }
      if(code) reject(issue(code))
      else resolve(result)
    }
    const cancel=()=>finish('stopped')
    const background=()=>finish('background')
    const visibility=()=>{ if (document.hidden) background() }
    if(signal?.aborted) return cancel()
    if(document.hidden) return background()
    cancelActive=cancel
    signal?.addEventListener('abort',cancel)
    window.addEventListener('pagehide',background)
    document.addEventListener('visibilitychange',visibility)
    cleanups.push(()=>{
      signal?.removeEventListener('abort',cancel)
      window.removeEventListener('pagehide',background)
      document.removeEventListener('visibilitychange',visibility)
    })
    const task={
      get done(){ return done },
      clean(fn){ if(done)fn(); else cleanups.push(fn) },
      fail:code=>finish(code),
      success:result=>finish(null,result),
      deadline(seconds,expire=()=>finish('timeout')) {
        clearTimeout(timer)
        timer=setTimeout(expire,seconds*1000)
      }
    }
    task.deadline(30)
    // Unlock Web Audio in the original user gesture before yielding.
    start(task).catch(err=>{
      if(['NotAllowedError','SecurityError'].includes(err.name)) finish('denied')
      else if(err.name==='NotFoundError') finish('unsupported')
      else finish(Object.hasOwn(messages,err.code)?err.code:fallback)
    })
  })
}
async function streamFor(task,constraints,failure) {
  if(!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)throw issue('unsupported')
  const stream=await navigator.mediaDevices.getUserMedia(constraints)
  const tracks=stream.getTracks()
  task.clean(()=>tracks.forEach(track=>track.stop()))
  for(const track of tracks)track.onended=()=>task.fail(failure)
  return stream
}
async function startAudio(task) {
  if(!window.AudioContext)throw issue('unsupported')
  const context=new AudioContext()
  task.clean(()=>{ if(context.state!=='closed')context.close().catch(()=>{}) })
  await context.resume()
  return context
}
function decoder(task,miss) {
  if(!window.Worker)throw issue('unsupported')
  const worker=new Worker(new URL('./listen-worker.js',import.meta.url),{type:'module'})
  task.clean(()=>worker.terminate())
  worker.onmessageerror=worker.onerror=()=>task.fail('audio_error')
  worker.onmessage=({data})=>{
    if(task.done)return
    if(data.error)task.fail('audio_error')
    else if(data.bytes instanceof Uint8Array)task.success(data.bytes)
    else miss()
  }
  return (samples,rate)=>worker.postMessage({samples,rate},[samples.buffer])
}
function rms(samples) {
  let power=0
  for(let i=0;i<samples.length;i++)power+=samples[i]**2
  return Math.sqrt(power/Math.max(1,samples.length))
}

export function readAudio(file,opts={}) {
  return run(opts,'file_error',async task=>{
    if (!file?.size || file.size>12*1024*1024)throw issue('file_error')
    const data=await file.arrayBuffer()
    if(task.done)return
    const {samples,rate}=parseWav(data)
    const submit=decoder(task,()=>task.fail('no_request'))
    submit(samples,rate)
  })
}
export function play(input,opts={}) {
  const bytes=packet(input)
  return run(opts,'audio_error',async task=>{
    const context=await startAudio(task)
    if(task.done)return
    const {samples,rate}=encode(bytes)
    const buffer=context.createBuffer(1,samples.length,rate)
    buffer.copyToChannel(samples,0)
    const source=context.createBufferSource()
    source.buffer=buffer
    source.connect(context.destination)
    source.onended=()=>task.success()
    const start=context.currentTime
    source.start()
    const timer=setInterval(()=>{
      const t=Math.min(buffer.duration,context.currentTime-start)
      const end=Math.floor(t*rate)
      opts.onProgress?.(t,buffer.duration,rms(samples.subarray(Math.max(0,end-2048),end)))
    },60)
    task.clean(()=>{
      clearInterval(timer)
      source.stop()
      source.disconnect()
    })
    task.deadline(buffer.duration+3)
    opts.onStart?.({rate,seconds:buffer.duration,settings:{}})
  })
}
export function listen(opts={}) {
  return run(opts,'audio_error',async task=>{
    if(!window.isSecureContext || !window.AudioWorkletNode)throw issue('unsupported')
    const context=await startAudio(task)
    if(task.done)return
    const rate=context.sampleRate
    if(!context.audioWorklet || rate<11000 || rate>96000)throw issue('unsupported')
    await context.audioWorklet.addModule(new URL('./input-worklet.js',import.meta.url))
    if(task.done)return
    const stream=await streamFor(task,{audio:{channelCount:1,
      echoCancellation:false,noiseSuppression:false,autoGainControl:false}},'audio_error')
    if(task.done)return
    const source=context.createMediaStreamSource(stream)
    const node=new AudioWorkletNode(context,'payment-input',{channelCount:1,channelCountMode:'explicit'})
    const pcm=new Float32Array(Math.ceil(rate*MAX_SECONDS))
    let count=0,sent=0,busy=false,ended=false
    // One decode at a time. Transfer snapshots, never queue audio windows.
    const submit=decoder(task,()=>{
      busy=false
      if(ended && sent===count)task.fail('no_request')
      else check()
    })
    function check() {
      if(busy || (!ended && count<(sent?sent+rate*.7:rate*17.8)))return
      busy=true
      sent=count
      submit(pcm.slice(0,count),rate)
    }
    function release() {
      if(ended)return
      ended=true
      stream.getTracks().forEach(t=>t.stop())
      node.port.close()
      source.disconnect()
      node.disconnect()
      // Set only by an explicit consenting field tester. Default is no recording.
      if(opts.onRecording && count)opts.onRecording(pcm16(pcm.subarray(0,count),rate))
    }
    task.clean(release)
    function complete() {
      release()
      if(count<rate*17.8)return task.fail('timeout')
      if(!busy && sent===count)return task.fail('no_request')
      task.deadline(5)
      check()
    }
    node.onprocessorerror=()=>task.fail('audio_error')
    node.port.onmessage=({data})=>{
      if(task.done || ended)return
      const chunk=data.subarray(0,pcm.length-count)
      pcm.set(chunk,count)
      count+=chunk.length
      opts.onProgress?.(count/rate,MAX_SECONDS,rms(chunk))
      if(task.done)return
      if(count===pcm.length)complete()
      else check()
    }
    source.connect(node).connect(context.destination)
    task.deadline(MAX_SECONDS,complete)
    const {sampleRate,channelCount,echoCancellation,autoGainControl,noiseSuppression}=stream.getAudioTracks()[0].getSettings()
    opts.onStart?.({rate,seconds:MAX_SECONDS,settings:{sampleRate,channelCount,echoCancellation,autoGainControl,noiseSuppression}})
  })
}

// jsQR runs locally on a small canvas. Never log frames or navigate scanned text.
function scanner(width,height,limit) {
  if(!width || !height)throw issue('image_error')
  const canvas=document.createElement('canvas')
  const ratio=Math.min(1,limit/Math.max(width,height))
  const w=canvas.width=Math.max(1,Math.round(width*ratio))
  const h=canvas.height=Math.max(1,Math.round(height*ratio))
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  return source=>{
    ctx.fillStyle='white'
    ctx.fillRect(0,0,w,h)
    ctx.drawImage(source,0,0,w,h)
    const frame=ctx.getImageData(0,0,w,h)
    const code=jsQR(frame.data,w,h,{inversionAttempts:'dontInvert'})
    return code?.data ? parseQR(code.data) : null
  }
}
export function scanQR({video,signal,onStart,onProgress}={}) {
  return run({signal},'camera_error',async task=>{
    if(!video)throw issue('unsupported')
    const stream=await streamFor(task,{video:{facingMode:{ideal:'environment'}}},'camera_error')
    if(task.done)return
    let timer
    task.clean(()=>{
      clearTimeout(timer)
      video.pause()
      video.srcObject=null
    })
    video.muted=true
    video.playsInline=true
    video.srcObject=stream
    const seconds=30
    task.deadline(seconds)
    await video.play()
    if(task.done)return
    const width=video.videoWidth,height=video.videoHeight
    const read=scanner(width,height,960)
    const start=performance.now()
    function scan() {
      if(task.done)return
      try {
        onProgress?.((performance.now()-start)/1000,seconds,0)
        if(task.done)return
        const result=read(video)
        if(result)return task.success(result)
      } catch(err) { return task.fail(err.code==='qr_error'?'qr_error':'camera_error') }
      timer=setTimeout(scan,180)
    }
    onStart?.({seconds,settings:{width,height}})
    scan()
  })
}

// Bound decoded pixel count before browser allocation, including EXIF JPEGs.
function imageBounds(data) {
  const v=new DataView(data)
  const check=(w,h)=>w>0 && h>0 && w<=8192 && h<=8192 && w*h<=20_000_000
  if(v.byteLength<24)return false
  if(v.getUint32(0)===0x89504e47 && v.getUint32(4)===0x0d0a1a0a &&
      v.getUint32(8)===13 && v.getUint32(12)===0x49484452) {
    return check(v.getUint32(16),v.getUint32(20))
  }
  if(v.getUint16(0)!==0xffd8)return false
  let p=2
  for(let i=0;i<256 && p+9<=data.byteLength;i++){
    if(v.getUint8(p++)!==0xff)return false
    const kind=v.getUint8(p++)
    const length=v.getUint16(p)
    if(length<2 || p+length>data.byteLength)return false
    if([0xc0,0xc1,0xc2].includes(kind))return length>=8 && check(v.getUint16(p+5),v.getUint16(p+3))
    p+=length
  }
  return false
}
export function readQR(file,opts={}) {
  return run(opts,'image_error',async task=>{
    if(!file?.size || file.size>12*1024*1024)throw issue('image_error')
    if(!imageBounds(await file.arrayBuffer()))throw issue('image_error')
    if(task.done)return
    const image=await createImageBitmap(file)
    task.clean(()=>image.close())
    if(task.done)return
    const result=scanner(image.width,image.height,1600)(image)
    if(!result)throw issue('image_error')
    task.success(result)
  })
}
