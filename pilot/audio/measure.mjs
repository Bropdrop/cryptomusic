// No expected answers cross this boundary. Each message is a fresh listener.
import {readSync} from 'node:fs';
import {Decoder} from '../static/decoder.mjs';

function read(bytes) {
  const buffer = Buffer.alloc(bytes);
  for (let i = 0; i < bytes;) {
    const received = readSync(0, buffer, i, bytes - i, null);
    if (!received) {
      if (!i) return null;
      throw Error('truncated input');
    }
    i += received;
  }
  return buffer;
}

for (;;) {
  const header = read(8);
  if (!header) break;
  const rate = header.readUInt32LE(0);
  const bytes = read(header.readUInt32LE(4));
  const x = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
  const decoder = new Decoder(rate);
  const candidates = [];
  // Same block size as decoder-worklet.js. Continue for evidence on both frames.
  for (let i = 0; i < x.length; i += 2048) {
    const chunk = x.subarray(i, i + 2048);
    const n = i + chunk.length;
    for (const candidate of decoder.push(chunk, n === x.length)) {
      candidates.push({...candidate, detectedAt: n / rate});
    }
  }
  console.log(JSON.stringify(candidates));
}
