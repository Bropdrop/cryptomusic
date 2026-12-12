// Offline test adapter for synthetic vectors. No payment or network APIs.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { encode, decode } from '../../pay/src/sound.js';

const input = readFileSync(0);
const frames = 785862;
switch (process.argv[2]) {
  case 'encode': {
    const { samples, rate } = encode(input);
    if (rate !== 44100 || samples.length !== frames) throw Error('Unexpected timing');
    const pcm = Buffer.alloc(2 * frames);
    samples.forEach((x, i) => pcm.writeInt16LE(Math.round(x * 32767), i * 2));
    process.stdout.write(pcm);
    break;
  }
  case 'decode': {
    if (input.length !== 2 * frames) throw Error('Unexpected PCM length');
    const samples = new Float32Array(frames);
    for (let i = 0; i < frames; i++) samples[i] = input.readInt16LE(2 * i) / 32768;
    const payload = decode(samples, 44100);
    if (!payload) throw Error('No valid frame');
    console.log(JSON.stringify({
      size: payload.length,
      sha256: createHash('sha256').update(payload).digest('hex')
    }));
    break;
  }
  default:
    throw Error('Use encode or decode via test_interop.py');
}
