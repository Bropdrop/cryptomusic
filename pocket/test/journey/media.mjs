// Read the actual browser downloads and displayed QR. A file-backed input
// exercises media plumbing only. Nothing here connects to a real microphone.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {PNG} from 'pngjs'
import jsQR from 'jsqr'
import {decode} from '../../../pay/src/sound.js'

export const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
export async function download(page,selector){
  const [d]=await Promise.all([page.waitForEvent('download'),page.click(selector)])
  const bytes=readFileSync(await d.path())
  await d.delete()
  return bytes
}

export function wavBytes(wav,fixture=false){
  assert.equal(wav.toString('ascii',0,4),'RIFF')
  assert.equal(wav.toString('ascii',8,12),'WAVE')
  assert.equal(wav.readUInt16LE(20),1)
  assert.equal(wav.readUInt16LE(22),1)
  assert.equal(wav.readUInt32LE(24),44100)
  assert.equal(wav.readUInt16LE(34),16)
  assert.equal(wav.toString('ascii',36,40),'data')
  const pcm=wav.subarray(44)
  if(!fixture)assert.equal(pcm.length,2*44100*17.82)
  const samples=new Float32Array(pcm.length/2)
  for(let i=0;i<samples.length;i++)samples[i]=pcm.readInt16LE(2*i)/32768
  const bytes=decode(samples,44100)
  assert(bytes,'WAV decoder found no complete packet')
  return Buffer.from(bytes)
}

export function microphoneInput(wav,path){
  // Add silence for browser startup, without editing the embedded waveform.
  const padded=Buffer.concat([wav.subarray(0,44),Buffer.alloc(44100*2),wav.subarray(44),Buffer.alloc(3*44100*2)])
  padded.writeUInt32LE(padded.length-8,4)
  padded.writeUInt32LE(padded.length-44,40)
  assert(padded.subarray(44+88200,-3*88200).equals(wav.subarray(44)))
  writeFileSync(path,padded,{mode:0o600})
  return {inputSha256:sha(padded),sourceSha256:sha(wav),leadSeconds:1,tailSeconds:3}
}

export async function packet(page,label,dir){
  const qr=await page.locator('#qr svg').screenshot()
  const {data,width,height}=PNG.sync.read(qr)
  const decoded=jsQR(new Uint8ClampedArray(data),width,height)?.data
  assert(decoded && /^PC1\.[A-Za-z0-9_-]+$/.test(decoded),'QR did not contain a Pocket Change packet')
  const bytes=Buffer.from(decoded.slice(4),'base64url')
  const wav=await download(page,'#wav')
  const recovered=wavBytes(wav)
  assert(bytes.equals(recovered),'Displayed QR and downloaded WAV disagree')
  if(dir){
    writeFileSync(join(dir,label+'.wav'),wav,{mode:0o600})
    writeFileSync(join(dir,label+'.png'),qr,{mode:0o600})
  }
  return {qr,bytes,wav,summary:{bytes:bytes.length,seconds:17.82,rate:44100,
    sha256:sha(bytes),wavSha256:sha(wav),qrPngSha256:sha(qr),qrTextBytes:decoded.length,
    samePacket:true}}
}

export async function instrument(page){
  await page.addInitScript(()=>{
    const media=navigator.mediaDevices
    const get=media.getUserMedia.bind(media)
    const tracks=[]
    window.__journeyTracks=()=>tracks.map(({actual,settings})=>({state:actual.readyState,settings}))
    media.getUserMedia=async constraints=>{
      const stream=await get(constraints)
      for(const actual of stream.getAudioTracks()){
        const {sampleRate,channelCount,echoCancellation,autoGainControl,noiseSuppression}=actual.getSettings()
        tracks.push({actual,settings:{sampleRate,channelCount,echoCancellation,autoGainControl,noiseSuppression}})
      }
      return stream
    }
    const play=AudioBufferSourceNode.prototype.start
    window.__journeyAudio=[]
    AudioBufferSourceNode.prototype.start=function(...args) {
      const result=play.apply(this,args)
      if(this.buffer)window.__journeyAudio.push({rate:this.buffer.sampleRate,samples:this.buffer.length})
      return result
    }
  })
}
