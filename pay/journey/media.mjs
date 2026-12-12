// Decode only from samples. The expected hash is supplied separately by our observer.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {keccak256} from 'ethers'
import jsQR from 'jsqr'
import {PNG} from 'pngjs'
import {decode} from '../src/sound.js'

export const sha = data => createHash('sha256').update(data).digest('hex')
export const readQR = bytes => {
  const {data, width, height} = PNG.sync.read(bytes)
  return jsQR(new Uint8ClampedArray(data), width, height)?.data
}

function pcm(input, seek = []) {
  return execFileSync('ffmpeg', ['-v','error','-nostdin','-i','pipe:0',...seek,
    '-vn','-ac','1','-ar','44100','-f','f32le','pipe:1'],
  {input,maxBuffer:12_000_000})
}

export function readSignal(input, seek) {
  const raw = pcm(input, seek)
  const samples = new Float32Array(raw.buffer,raw.byteOffset,raw.byteLength/4)
  const message = decode(samples,44100)
  if (!message) throw new Error('The signal contained no decodable message')
  return {samples:samples.length,seconds:samples.length/44100,sample_rate:44100,
    raw_bytes:message.length, sha256:sha(message),hash:keccak256(message)}
}

// Add silence to allow for device startup. Preserve all original PCM bytes, in order.
export function microphoneFile(file) {
  const original = readFileSync(file)
  assert.equal(original.toString('ascii',0,4),'RIFF')
  assert.equal(original.toString('ascii',8,12),'WAVE')
  let data, fmt
  for (let pos=12; pos<original.length-7; ) {
    const kind = original.toString('ascii',pos,pos+4)
    const len = original.readUInt32LE(pos+4)
    if (kind === 'fmt ') fmt = original.subarray(pos+8,pos+8+len)
    if (kind === 'data') data = original.subarray(pos+8,pos+8+len)
    pos += 8 + len + len%2
  }
  assert.equal(fmt.readUInt16LE(0),1)
  assert.equal(fmt.readUInt16LE(2),1)
  assert.equal(fmt.readUInt32LE(4),44100)
  assert.equal(fmt.readUInt16LE(14),16)
  const lead = Buffer.alloc(44100*2)
  const tail = Buffer.alloc(44100*2*3)
  const padded = Buffer.concat([Buffer.alloc(44),lead,data,tail])
  padded.write('RIFF',0)
  padded.writeUInt32LE(padded.length-8,4)
  padded.write('WAVEfmt ',8)
  padded.writeUInt32LE(16,16)
  fmt.copy(padded,20,0,16)
  padded.write('data',36)
  padded.writeUInt32LE(padded.length-44,40)
  assert(padded.subarray(44+lead.length,44+lead.length+data.length).equals(data))
  return {padded,proof:{method:'Chromium fake audio capture, once, 1s silence + original mono s16 PCM + 3s silence',
    source_sha256:sha(original), source_pcm_sha256:sha(data), input_sha256:sha(padded),
    source_bytes:original.length,pcm_bytes:data.length}}
}
