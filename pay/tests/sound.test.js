import test from 'node:test'
import assert from 'node:assert/strict'
import {decode, encode, MAX_BYTES, MAX_SECONDS} from '../src/sound.js'

const payload = n => Uint8Array.from({length:n}, (_,i) => i*19+n)
test('CM-PAY-1 round trips raw bytes at both limits and transaction sizes', () => {
  for (const n of [1, 176, 190, MAX_BYTES]) {
    const data = payload(n)
    const {samples, rate} = encode(data)
    assert.equal(rate,44100)
    assert.equal(samples.length/rate,17.82)
    assert(samples.every(x=>Math.abs(x) <= 1))
    assert.deepEqual(decode(samples,rate),data)
  }
})

test('recovery uses the actual PCM and needs no expected payload', () => {
  const bytes = payload(190)
  const {samples, rate} = encode(bytes)
  // A 1.2 s erased burst spans 13 full slots. Seek after a non-integral offset.
  samples.fill(0, rate * 8, Math.round(rate * 9.2))
  const padded = new Float32Array(MAX_SECONDS*rate)
  padded.set(samples,rate*4+871)
  assert.deepEqual(decode(padded,rate),bytes)
  assert.equal(decode(padded.subarray(0,rate*19),rate),null)
})

test('reject no signal, truncation, cross-message splice and severe loss', () => {
  const {samples, rate} = encode(payload(180))
  const other = encode(payload(181)).samples
  assert.equal(decode(new Float32Array(MAX_SECONDS*rate),rate),null)
  assert.equal(decode(samples.slice(rate*3),rate),null)
  const mixed = samples.slice()
  mixed.set(other.subarray(0,rate*8))
  assert.equal(decode(mixed,rate),null)
  samples.fill(0,rate*4,rate*9)
  assert.equal(decode(samples,rate),null)
  assert.throws(()=>encode(payload(0)),RangeError)
  assert.throws(()=>encode(payload(211)),RangeError)
  assert.throws(()=>encode('0x01'),RangeError)
})
