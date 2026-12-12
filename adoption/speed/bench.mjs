// Node 24, offline. Only the archived digital playback and the existing codec.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import os from 'node:os'
import { performance } from 'node:perf_hooks'
import { encode, decode, MAX_BYTES } from '../../pay/src/sound.js'

const read = path => readFileSync(new URL(path, import.meta.url))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const wav = read('../../pay/journey/played.wav')
if (wav.toString('ascii', 8, 16) !== 'WAVEfmt ' || wav.readUInt32LE(16) !== 16 ||
    wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== 1 ||
    wav.readUInt16LE(34) !== 16 || wav.toString('ascii', 36, 40) !== 'data' ||
    wav.readUInt32LE(40) !== wav.length - 44) throw Error('Expected archived mono PCM16')
const pcm = wav.subarray(44)
const rate = wav.readUInt32LE(24)
const samples = new Float32Array(pcm.length / 2)
for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(2 * i) / 32768

// Obtain the encoder input only by decoding the file. No expected answers in decode().
const payload = decode(samples, rate)
const archive = read('../../pay/journey/journey.json')
const { signal, submissions } = JSON.parse(archive)
const valid = bytes => bytes?.length === signal.raw_bytes && sha(bytes) === signal.sha256
if (!valid(payload) || sha(payload) !== submissions[0].raw_sha256 ||
    sha(wav) !== signal.source_sha256) throw Error('Archive consistency check failed')

// Same PCM16 quantization as pay/src/listen.js. Score outside the timed calls.
function exactPCM(output) {
  if (output?.rate !== rate || output.samples.length !== samples.length) return false
  for (let i = 0; i < samples.length; i++) {
    const q = Math.round(Math.max(-1, Math.min(1, output.samples[i])) * 32767)
    if (q !== pcm.readInt16LE(2 * i)) return false
  }
  return true
}

function stats(values) {
  values.sort((a, b) => a - b)
  const q = p => +values[Math.ceil(values.length * p) - 1].toFixed(3)
  return { min:+values[0].toFixed(3), p50:q(.50), p95:q(.95), max:q(1) }
}

function benchmark(run, check) {
  const warmups = 10, attempts = 100, cpu = [], wall = []
  let warmupFailures = 0, failures = 0
  for (let i = -warmups; i < attempts; i++) {
    const before = process.threadCpuUsage()
    const start = performance.now()
    let value
    try { value = run() } catch { value = null }
    const elapsed = performance.now() - start
    const { user, system } = process.threadCpuUsage(before)
    const exact = check(value)
    if (i < 0) {
      if (!exact) warmupFailures++
      continue
    }
    wall.push(elapsed)
    cpu.push((user + system) / 1000)
    if (!exact) failures++
  }
  if (failures || warmupFailures) process.exitCode = 1
  return { warmups, warmupFailures, attempts, failures, threadCpuMs:stats(cpu), wallMs:stats(wall) }
}

// One possible shortened frame would remove only zero fill. The final chord
// would use up to eight alignment bits. No such encoder is shipped.
function budget(bytes, slotMs, fixed) {
  const protectedBytes = (fixed ? MAX_BYTES : bytes) + 10 + 56
  const slots = 14 + Math.ceil(protectedBytes * 8 / 12)
  return { bytes, fixed, protectedBytes, slots, slotMs, seconds:slots * slotMs / 1000 }
}

const system = {
  node:process.version, v8:process.versions.v8, os:os.type(), kernel:os.release(),
  arch:os.arch(), cpu:os.cpus()[0].model, availableParallelism:os.availableParallelism()
}
const decodeStats = benchmark(() => decode(samples, rate), valid)
const encodeStats = benchmark(() => encode(payload), exactPCM)
const extraBytes = 1088
const frames = Math.ceil((181 + extraBytes) / MAX_BYTES)
console.log(JSON.stringify({
  command:'node adoption/speed/bench.mjs', system,
  scope:'One archived local fixture in memory, serial calls. No physical, network or user trials.',
  sha256:{
    harness:sha(readFileSync(new URL(import.meta.url))), codec:sha(read('../../pay/src/sound.js')),
    archive:sha(archive), playedWav:sha(wav), payload:sha(payload)
  },
  payloadBytes:payload.length, samples:samples.length, rate,
  mediaSeconds:samples.length / rate, networkMs:null,
  decode:decodeStats, encode:encodeStats,
  arithmeticOnly:{
    budgets:[budget(181,90,true), budget(210,90,true), budget(181,90,false),
             budget(210,75,true), budget(181,75,false)],
    extraBytes, baseBytes:181, frames, seconds:frames * samples.length / rate
  }
}, null, 2))
