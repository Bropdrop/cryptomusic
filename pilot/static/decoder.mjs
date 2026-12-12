// CM-ID-1. The decoder has no campaign list, expected bytes or keys. All
// estimates come from the signal and the public WOLFSONIC note alphabet.
const PREAMBLE = [0, 15, 4, 11, 6, 9, 2, 13, 8, 7, 10, 5];
const HZ = [72, 74, 76, 77, 79, 81, 83, 84].map(n => 440 * 2 ** ((n - 69) / 12));
export const LIMIT = 35;

// Same GF(16) syndrome table as codec_v2.py. A packed entry holds up to two
// (position, xor delta) pairs. Zero syndrome, with no edits, costs nothing.
function mul(a, b) {
  let x = 0;
  while (b) {
    if (b & 1) x ^= a;
    b >>= 1;
    a <<= 1;
    if (a & 16) a ^= 0x13;
  }
  return x;
}

function syndrome(word) {
  let s = 0;
  for (const root of [2, 4, 8, 3]) {
    let x = 0;
    for (const v of word) x = mul(root, x) ^ v;
    s = (s << 4) | x;
  }
  return s;
}

function makeTable() {
  const table = new Uint16Array(65536);
  const singles = [];
  for (let i = 0; i < 15; i++) {
    for (let d = 1; d < 16; d++) {
      const e = (i << 4) | d;
      const word = Array(15).fill(0);
      word[i] = d;
      const s = syndrome(word);
      table[s] = e;
      for (const [s2, e2] of singles) {
        if ((e2 >> 4) !== i) table[s ^ s2] = (e << 8) | e2;
      }
      singles.push([s, e]);
    }
  }
  return table;
}

let corrections;
export function unpack(body) {
  if (body.length !== 30) throw new Error('Expected two complete RS words');
  const data = [];
  let corrected = 0;
  for (let i = 0; i < 2; i++) {
    const word = body.filter((_, j) => (j & 1) === i);
    const s = syndrome(word);
    if (s) {
      corrections ??= makeTable();
      let pair = corrections[s];
      if (!pair) return {id: null, reason: 'uncorrectable', corrected: null};
      while (pair) {
        word[(pair >> 4) & 15] ^= pair & 15;
        pair >>= 8;
        corrected++;
      }
    }
    data.push(...word.slice(0, 11));
  }
  if (data.slice(18).some(x => x !== 0)) return {id: null, corrected, reason: 'padding'};
  const bytes = Array.from({length: 9}, (_, i) => (data[i * 2] << 4) | data[i * 2 + 1]);
  if (bytes[0] !== 0x11) return {id: null, corrected, reason: 'profile'};
  let crc = 0xffff;
  for (const byte of bytes.slice(0, 7)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = ((crc << 1) ^ ((crc & 0x8000) ? 0x1021 : 0)) & 65535;
  }
  if (crc !== bytes[7] * 256 + bytes[8]) return {id: null, corrected, reason: 'crc'};
  const id = bytes.slice(1, 7).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return {id, corrected, reason: null};
}

// Feature grid. Each 10 ms hop looks at a 50 ms Hann window. A Goertzel
// bank tests the eight pitches at a range of common playback-speed shifts.
// Bin 8 holds the local peak, bin 9 the strongest pitch's index.
const WIDTH = 10;
function analyse(samples, offset, window, block, banks, hop) {
  for (let i = 0; i < block.length; i++) block[i] = window[i] * samples[offset + i];
  for (const {coeff, grid} of banks) {
    const base = hop * WIDTH;
    let peak = 0, pitch = 0;
    for (let p = 0; p < 8; p++) {
      const c = coeff[p];
      let a = 0, b = 0;
      for (let i = 0; i < block.length; i++) {
        const next = block[i] + c * a - b;
        b = a;
        a = next;
      }
      const power = Math.sqrt(Math.max(0, a * a + b * b - c * a * b));
      grid[base + p] = power;
      if (power > peak) {
        peak = power;
        pitch = p;
      }
    }
    grid[base + 8] = peak;
    grid[base + 9] = pitch;
  }
}

// t is in 10 ms hops. Compensate for the 25 ms from window start to centre.
function index(t) {
  return WIDTH * Math.max(0, Math.round(t - 2.5));
}

function preamble({grid, speed}, start) {
  const period = 30 / speed;
  let matches = 0, score = 0;
  for (let i = 0; i < PREAMBLE.length; i++) {
    const t = start + i * period;
    const v = PREAMBLE[i], pitch = v >> 1;
    const head = index(t + 0.2 * period);
    if (grid[head + 8] > 1e-6 && grid[head + 9] === pitch) {
      const strength = grid[head + 8];
      const ratio = grid[index(t + period * 0.63) + pitch] / strength;
      const gap = grid[index(t + period * 0.92) + pitch] / strength;
      matches += Number((ratio > 0.45) === Boolean(v & 1));
      score += 1 + Math.min(1, strength) * 0.2 - Math.min(1, gap)
        - Math.min(1, Math.abs(ratio - 0.88 * (v & 1)));
    }
    if (i + 1 - matches > 3) return -Infinity;
  }
  return score + matches;
}

// Within a coarse lock, refine clock phase and speed on the pulse shape of
// *all* 42 notes. The data pitches and lengths are unknown. Prefer energy
// through the head and a genuine gap at each slot boundary.
function timing(grid, start, period) {
  let score = 0;
  for (let i = 0; i < 42; i++) {
    const t = start + i * period;
    const h = index(t + period * 0.2);
    const peak = grid[h + 8] + 1e-8;
    const pitch = i < 12 ? PREAMBLE[i] >> 1 : grid[h + 9];
    const level = phase => Math.min(1, grid[index(t + period * phase) + pitch] / peak);
    score += level(0.1) + level(0.30) + level(0.2) - level(0.92);
    if (i < 12) score += (PREAMBLE[i] & 1 ? 1 : -1) * level(0.63);
  }
  return score;
}

function readFrame(candidate, available) {
  const {grid, speed} = candidate.bank;
  let best = -Infinity, start, period;
  for (let drift = -9; drift <= 9; drift++) {
    const p = 30 / (speed + drift / 1000);
    for (let s = candidate.start - 4; s <= candidate.start + 4; s++) {
      if (s + 42 * p > available) continue;
      const value = timing(grid, s, p);
      if (value > best) {
        start = s;
        period = p;
        best = value;
      }
    }
  }
  if (best === -Infinity) return null;
  const durations = [[], []], notes = [];
  for (let i = 0; i < 42; i++) {
    const t = start + i * period;
    const sum = (pitch, centre) => {
      const c = t + centre * period;
      return grid[index(c - 2) + pitch] + grid[index(c) + pitch] + grid[index(c + 2) + pitch];
    };
    let peak = -1, pitch;
    for (let p = 0; p < 8; p++) {
      const value = sum(p, 0.2);
      if (value > peak) {
        pitch = p;
        peak = value;
      }
    }
    const ratio = sum(pitch, 0.63) / (peak + 1e-8);
    if (i < 12) durations[PREAMBLE[i] & 1].push(ratio);
    else notes.push({pitch, ratio});
  }
  const [short, long] = durations.map(a => a.sort((x, y) => x - y)[Math.floor(a.length / 2)]);
  const threshold = Math.min(0.72, Math.max(0.22, (short + long) / 2));
  const body = notes.map(({pitch, ratio}) => pitch * 2 + Number(ratio > threshold));
  return {
    startSec: start / 100, endSec: (start + 42 * period) / 100,
    speed: 30 / period, ...unpack(body)
  };
}

// One instance per listening window. Batch and live use the same state
// machine. Buffers belong to the instance and are dropped at the end.
export class Decoder {
  constructor(sampleRate) {
    if (!Number.isFinite(sampleRate) || sampleRate < 4000) throw new Error('Unsupported sample rate');
    this.stride = Math.max(1, Math.floor(sampleRate / 8000));
    this.rate = sampleRate / this.stride;
    this.samples = new Float32Array(Math.ceil(this.rate * LIMIT));
    this.block = new Float32Array(Math.round(this.rate * 0.05));
    this.window = this.block.map((_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (this.block.length - 1)));
    this.banks = Array.from({length: 11}, (_, i) => {
      const speed = (95 + i) / 100;
      return {
        speed, coeff: HZ.map(f => 2 * Math.cos(2 * Math.PI * f * speed / this.rate)),
        grid: new Float32Array(LIMIT * 100 * WIDTH)
      };
    });
    this.count = this.partial = this.sum = this.hop = this.scan = 0;
    this.pending = [];
  }

  push(audio, final = false) {
    // Box average to about 8 kHz, preserving fractional hop timing.
    for (let i = 0; i < audio.length && this.count < this.samples.length; i++) {
      this.sum += audio[i];
      if (++this.partial === this.stride) {
        this.samples[this.count++] = this.sum / this.stride;
        this.sum = this.partial = 0;
      }
    }
    let offset;
    while ((offset = Math.round(this.hop * this.rate / 100)) + this.block.length <= this.count) {
      analyse(this.samples, offset, this.window, this.block, this.banks, this.hop++);
    }
    // De-duplicate clock and start hypotheses before reading any payload.
    for (; this.scan + 380 < this.hop; this.scan++) {
      for (const bank of this.banks) {
        const score = preamble(bank, this.scan);
        if (!Number.isFinite(score)) continue;
        const last = this.pending.at(-1);
        const peak = {bank, score, start: this.scan};
        if (!last || this.scan - last.start > 30) this.pending.push(peak);
        else if (score > last.score) this.pending[this.pending.length - 1] = peak;
      }
    }
    const available = this.count * 100 / this.rate;
    const reports = [];
    while (this.pending.length) {
      const next = this.pending[0];
      if (!final && next.start + 1260 / next.bank.speed + 17 > available) break;
      const report = readFrame(this.pending.shift(), available);
      if (report) reports.push(report);
    }
    return reports;
  }
}

export function decode(mono, sampleRate) {
  return new Decoder(sampleRate).push(mono, true);
}
