import {decode} from '../../pay/src/sound.js'
import {parseQR,qrText,wav,parseWav} from '../src/transport.js'
import {hexlify,keccak256} from 'ethers'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'

export const routes=[
  {request:'QR',authorization:'WAV',status:'QR'},
  {request:'WAV',authorization:'WAV',status:'WAV'},
  {request:'WAV',authorization:'interrupted WAV then QR',status:'WAV'}
]
export async function wrap(message,via) {
  const data={via}
  if(via!=='QR'){
    const full=Buffer.from(await wav(message.hex).arrayBuffer())
    const size=14*44100*2
    const bytes=via==='WAV'?full:full.subarray(0,44+size)
    bytes.writeUInt32LE(bytes.length-8,4)
    bytes.writeUInt32LE(bytes.length-44,40)
    data.wav=bytes.toString('base64')
  }
  if(via!=='WAV')data.qr=qrText(message.hex)
  return data
}
export async function receive(book,data,kind,id) {
  const attempt={id:randomUUID(),channel:data.via,message:kind,at:Date.now(),outcome:'received'}
  let bytes
  if(data.wav){
    const raw=Uint8Array.from(Buffer.from(data.wav,'base64'))
    const {samples,rate}=parseWav(raw.buffer)
    if(data.qr){
      assert.equal(samples.length,14*rate)
      assert(!decode(samples,rate))
      attempt.interruptedAtSeconds=14
    }else bytes=decode(samples,rate)
  }
  if(data.qr)bytes=parseQR(data.qr)
  assert(bytes)
  attempt.digest=keccak256(bytes)
  return book.receive(hexlify(bytes),kind,id,attempt)
}
