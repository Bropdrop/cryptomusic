// The browser owns every sample and video frame. These operations produce
// bytes or text only. They never navigate, sign or submit a payment.
import jsQR from 'jsqr'
import {encode, MAX_SECONDS} from './sound.js'

const FIRST_CHECK = 17.8
const RETRY_SECONDS = 0.7
const SCAN_SECONDS = 30
const issue = code => Object.assign(new Error(code), {code})
let cancelActive

export function stop() {
  cancelActive?.()
}

// One operation at a time. Run cleanup before settling, including when a
// permission prompt outlives cancellation and the stream arrives late.
function run(signal, errorCode, start) {
  stop()
  return new Promise((resolve, reject) => {
    let done = false, timer
    const cleanups = []
    function finish(code, result) {
      if (done) return
      done = true
      cancelActive = null
      clearTimeout(timer)
      for (const clean of cleanups.reverse()) {
        try { clean() } catch { /* Keep releasing the remaining resources. */ }
      }
      if (code) reject(issue(code))
      else resolve(result)
    }
    const cancel = () => finish('stopped')
    const background = () => finish('background')
    const visibility = () => { if (document.hidden) background() }
    if (signal?.aborted) return cancel()
    if (document.hidden) return background()
    cancelActive = cancel
    signal?.addEventListener('abort', cancel)
    window.addEventListener('pagehide', background)
    document.addEventListener('visibilitychange', visibility)
    cleanups.push(() => {
      signal?.removeEventListener('abort', cancel)
      window.removeEventListener('pagehide', background)
      document.removeEventListener('visibilitychange', visibility)
    })
    const task = {
      get done() { return done },
      clean(fn) { if (done) fn(); else cleanups.push(fn) },
      fail: code => finish(code),
      success: result => finish(null, result),
      deadline(seconds, expire = () => finish('timeout')) {
        clearTimeout(timer)
        timer = setTimeout(expire, seconds * 1000)
      }
    }
    task.deadline(30)
    // Start synchronously in the tap handler so browsers can unlock audio.
    start(task).catch(error => {
      if (['NotAllowedError','SecurityError'].includes(error.name)) finish('denied')
      else if (error.name === 'NotFoundError') finish('unsupported')
      else finish(typeof error.code === 'string' ? error.code : errorCode)
    })
  })
}

async function streamFor(task, constraints, errorCode) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw issue('unsupported')
  const stream = await navigator.mediaDevices.getUserMedia(constraints)
  const tracks = stream.getTracks()
  task.clean(() => tracks.forEach(t => t.stop()))
  for (const t of tracks) t.onended = () => task.fail(errorCode)
  return stream
}

async function audioContext(task) {
  if (!window.AudioContext) throw issue('unsupported')
  const context = new AudioContext()
  task.clean(() => {
    if (context.state !== 'closed') context.close().catch(() => {})
  })
  await context.resume()
  return context
}

function decoder(task, receive) {
  if (!window.Worker) throw issue('unsupported')
  const worker = new Worker('/pay/listen-worker.js', {type:'module'})
  task.clean(() => worker.terminate())
  worker.onmessageerror = worker.onerror = () => task.fail('audio_error')
  worker.onmessage = ({data}) => {
    if (task.done) return
    if (data.error) task.fail('audio_error')
    else if (data.bytes instanceof Uint8Array) task.success(data.bytes)
    else receive()
  }
  return (samples, rate) => worker.postMessage({samples,rate}, [samples.buffer])
}

function rms(samples) {
  let energy = 0
  for (let i = 0; i < samples.length; i++) energy += samples[i] ** 2
  return Math.sqrt(energy / (samples.length || 1))
}

export function listen({signal, onStart, onProgress} = {}) {
  return run(signal, 'audio_error', async task => {
    if (!window.isSecureContext || !window.AudioWorkletNode) throw issue('unsupported')
    const context = await audioContext(task)
    if (task.done) return
    if (!context.audioWorklet) throw issue('unsupported')
    await context.audioWorklet.addModule('/pay/input-worklet.js')
    if (task.done) return
    const stream = await streamFor(task, {audio:{
      channelCount:1, echoCancellation:false, noiseSuppression:false, autoGainControl:false
    }}, 'audio_error')
    if (task.done) return
    const source = context.createMediaStreamSource(stream)
    const node = new AudioWorkletNode(context, 'payment-input', {channelCount:1, channelCountMode:'explicit'})
    const rate = context.sampleRate
    const pcm = new Float32Array(Math.ceil(rate * MAX_SECONDS))
    let count = 0, sent = 0, busy = false, ended = false
    // Never queue full recordings. If the decoder is busy, skip intermediate
    // snapshots and send the latest one as soon as it becomes available.
    const submit = decoder(task, () => {
      busy = false
      if (ended && sent === count) task.fail('no_request')
      else check()
    })
    function check() {
      const next = sent ? sent + rate * RETRY_SECONDS : rate * FIRST_CHECK
      if (busy || (!ended && count < next)) return
      busy = true
      sent = count
      submit(pcm.slice(0, count), rate)
    }
    function release() {
      if (ended) return
      ended = true
      stream.getTracks().forEach(t => t.stop())
      node.port.close()
      source.disconnect()
      node.disconnect()
    }
    task.clean(release)
    function complete() {
      release()
      if (count < rate * FIRST_CHECK) return task.fail('timeout')
      if (!busy && sent === count) return task.fail('no_request')
      task.deadline(5) // A final decode may finish after the microphone closes.
      check()
    }
    node.onprocessorerror = () => task.fail('audio_error')
    node.port.onmessage = ({data}) => {
      if (task.done || ended) return
      const chunk = data.subarray(0, pcm.length-count)
      pcm.set(chunk, count)
      count += chunk.length
      onProgress?.(count/rate, MAX_SECONDS, rms(chunk))
      if (task.done) return
      if (count === pcm.length) complete()
      else check()
    }
    source.connect(node).connect(context.destination)
    task.deadline(MAX_SECONDS, complete)
    const {sampleRate,channelCount,echoCancellation,autoGainControl,noiseSuppression} = stream.getAudioTracks()[0].getSettings()
    onStart?.({rate,seconds:MAX_SECONDS,settings:{sampleRate,channelCount,echoCancellation,autoGainControl,noiseSuppression}})
  })
}

export function play(bytes, {signal, onStart, onProgress} = {}) {
  return run(signal, 'audio_error', async task => {
    const context = await audioContext(task)
    if (task.done) return
    const {samples,rate} = encode(bytes)
    const buffer = context.createBuffer(1, samples.length, rate)
    buffer.copyToChannel(samples, 0)
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(context.destination)
    source.onended = () => task.success()
    const start = context.currentTime
    source.start()
    const timer = setInterval(() => {
      const t = Math.min(buffer.duration, context.currentTime - start)
      const end = Math.floor(t * rate)
      onProgress?.(t, buffer.duration, rms(samples.subarray(Math.max(0,end-2048),end)))
    }, 50)
    task.clean(() => {
      clearInterval(timer)
      source.stop()
      source.disconnect()
    })
    task.deadline(buffer.duration + 3)
    onStart?.({rate,seconds:buffer.duration,settings:{}})
  })
}

// Little-endian, mono PCM16. Encode the same signal used by live playback.
export function wav(bytes) {
  const {samples,rate} = encode(bytes)
  const data = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(data)
  const label = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset+i, text.charCodeAt(i))
  }
  const u32 = (i,n) => view.setUint32(i,n,true)
  const u16 = (i,n) => view.setUint16(i,n,true)
  label(0,'RIFF')
  u32(4,data.byteLength-8)
  label(8,'WAVEfmt ')
  u32(16,16)
  u16(20,1)
  u16(22,1)
  u32(24,rate)
  u32(28,rate*2)
  u16(32,2)
  u16(34,16)
  label(36,'data')
  u32(40,data.byteLength-44)
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44+2*i, Math.round(value*32767), true)
  }
  return new Blob([data],{type:'audio/wav'})
}

export function readAudio(file, {signal} = {}) {
  return run(signal, 'file_error', async task => {
    if (!window.OfflineAudioContext) throw issue('unsupported')
    if (!file?.size || file.size>16*1024*1024) throw issue('file_error')
    const bytes = await file.arrayBuffer()
    if (task.done) return
    const header = new DataView(bytes)
    if (bytes.byteLength<44 || header.getUint32(0)!==0x52494646 || header.getUint32(8)!==0x57415645) {
      throw issue('file_error')
    }
    const buffer = await new OfflineAudioContext(1,1,44100).decodeAudioData(bytes)
    if (task.done) return
    if (buffer.duration>MAX_SECONDS || buffer.numberOfChannels>2) throw issue('file_error')
    const mono = new Float32Array(buffer.length)
    for (let c=0; c<buffer.numberOfChannels; c++) {
      const samples = buffer.getChannelData(c)
      for (let i=0; i<mono.length; i++) mono[i] += samples[i]/buffer.numberOfChannels
    }
    const submit = decoder(task, () => task.fail('no_request'))
    submit(mono, buffer.sampleRate)
  })
}

export function scanQR({video, signal, onStart} = {}) {
  return run(signal, 'camera_error', async task => {
    if (!video) throw issue('unsupported')
    const stream = await streamFor(task, {video:{facingMode:{ideal:'environment'}}}, 'camera_error')
    if (task.done) return
    let timer
    task.clean(() => {
      clearTimeout(timer)
      video.pause()
      video.srcObject = null
    })
    video.muted = true
    video.playsInline = true
    video.srcObject = stream
    task.deadline(SCAN_SECONDS)
    await video.play()
    if (task.done) return
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 720 / Math.max(video.videoWidth,video.videoHeight))
    const width = canvas.width = Math.max(1,Math.round(video.videoWidth*scale))
    const height = canvas.height = Math.max(1,Math.round(video.videoHeight*scale))
    const ctx = canvas.getContext('2d',{willReadFrequently:true})
    function scan() {
      if (task.done) return
      try {
        ctx.drawImage(video,0,0,width,height)
        const frame = ctx.getImageData(0,0,width,height)
        const result = jsQR(frame.data,width,height,{inversionAttempts:'dontInvert'})
        if (result?.data) return task.success(result.data)
      } catch { return task.fail('camera_error') }
      timer = setTimeout(scan,180)
    }
    onStart?.({seconds:SCAN_SECONDS,settings:{width,height}})
    scan()
  })
}
