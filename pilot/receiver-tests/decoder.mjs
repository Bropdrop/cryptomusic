// Test vectors from pilot.audio.transport.encode, independent of the ad.
import {strict as assert} from 'node:assert';
import {Decoder, decode, unpack} from '../static/decoder.mjs';

const preamble = [0,15,4,11,6,9,2,13,8,7,10,5];
const valid = [1,4,1,5,10,6,11,12,12,0,13,15,14,9,15,0,1,0,2,0,3,0,12,9,2,10,1,12,12,8];
const crc = [1,4,1,5,10,6,11,12,12,0,13,15,14,8,15,0,1,0,2,0,3,0,12,1,2,5,1,15,12,14];
const other = [1,4,2,5,10,6,11,12,12,0,13,15,14,9,15,0,1,0,2,0,3,0,8,9,9,10,15,12,11,8];
assert.throws(() => unpack(valid.slice(1)));
assert.equal(unpack(crc).reason, 'crc');
assert.equal(unpack(other).reason, 'profile');
const damaged = [...valid];
for (const n of [0,1,6,7]) damaged[n] ^= 12;
assert.deepEqual(unpack(damaged), {id:'ABCDEF123456', corrected:4, reason:null});

function render(x, start, rate, speed, body) {
  [ ...preamble, ...body ].forEach((v, slot) => {
    const offset = Math.round((start + slot * 0.3 / speed) * rate);
    const f = speed * 440 * 2 ** (([72,74,76,77,79,81,83,84][v >> 1]-69)/12);
    for (let i = 0; i < rate * 0.12 * (1 + (v & 1)) / speed; i++) {
      x[offset + i] = 0.16 * Math.sin(2 * Math.PI * i * f / rate);
    }
  });
}
const rate = 16000;
const x = new Float32Array(30 * rate);
render(x, 0.413, rate, 0.98, crc);
render(x, 15.413, rate, 1.02, damaged);
const batch = decode(x, rate);
assert.deepEqual(batch.map(r => [r.reason, r.id, r.corrected]), [['crc',null,0],[null,'ABCDEF123456',4]]);
const stream = new Decoder(rate);
const live = [];
for (let off = 0; off < x.length; off += 1707) live.push(...stream.push(x.subarray(off, off + 1707)));
assert.deepEqual(live, batch);
assert.deepEqual(decode(x.subarray(4 * rate, 12 * rate), rate), []);
assert.deepEqual(decode(new Float32Array(35 * rate), rate), []);
console.log(JSON.stringify({command:'node pilot/receiver-tests/decoder.mjs', node:process.version,
  category:'software, synthetic PCM only', corruptThenValid: batch,
  checks:['short_body','crc','profile','four_substitutions','alternate_id','batch_equals_chunked','truncated','silence']}, null, 2));
