// CM-PAY-1. A musical byte transport only. It neither signs nor submits anything.
export const MAX_SECONDS = 25;
export const MAX_BYTES = 210;
const RATE = 44100, SLOT = .09, RATE_SLOT = 3969, TAU = Math.PI * 2;
const PREAMBLE = [0x000, 0x541, 0xa82, 0xe43, 0x226, 0x960, 0x467, 0xb75, 0x7c3, 0xcad, 0x14c, 0xfbb];
const BANDS = [
  [67,69,71,72,74,76,77,79], [81,83,84,86,88,89,91,93],
  [94,95,96,97,98,99,100,101], [102,103,104,105,106,107,108,109]
].map(notes => notes.map(midi => 440 * 2 ** ((midi-69)/12)));
const DATA = 110, PARITY = 28, WORD = DATA + PARITY, SLOTS = 196;

// Shortened systematic RS(138,110), GF(256), polynomial x^8+x^4+x^3+x^2+1.
const exp = new Uint8Array(510), log = new Uint8Array(256);
for (let i=0, n=1; i<255; i++) {
  exp[i] = exp[i+255] = n;
  log[n] = i;
  n <<= 1;
  if (n & 256) n ^= 0x11d;
}
const mul = (x,y) => x && y ? exp[log[x]+log[y]] : 0;
const inv = x => exp[255-log[x]];
const generator = [1];
for (let i=0; i<PARITY; i++) {
  generator.push(0);
  for (let j=i+1; j>0; j--) generator[j] ^= mul(exp[i], generator[j-1]);
}

function protect(data) {
  const w = new Uint8Array(WORD);
  w.set(data);
  for (let i=0; i<DATA; i++) {
    const c = w[i];
    for (let j=1; j<=PARITY; j++) w[i+j] ^= mul(c, generator[j]);
  }
  w.set(data);
  return w;
}

function syndromes(w) {
  const s = new Uint8Array(PARITY);
  for (let i=0; i<s.length; i++) {
    let v = 0;
    for (const symbol of w) v = mul(v,exp[i]) ^ symbol;
    s[i] = v;
  }
  return s;
}

function correct(w) {
  const s = syndromes(w);
  if (!s.some(Boolean)) return true;
  // Berlekamp-Massey, ascending locator coefficients.
  let a = new Uint8Array(PARITY+1), b = a.slice(), l = 0, step = 1, base = 1;
  a[0] = b[0] = 1;
  for (let n=0; n<PARITY; n++) {
    let d = s[n];
    for (let j=1; j<=l; j++) d ^= mul(a[j],s[n-j]);
    if (!d) { step++; continue; }
    const old = a.slice(), factor = mul(d,inv(base));
    for (let i=step; i<=PARITY; i++) a[i] ^= mul(factor,b[i-step]);
    if (2*l <= n) {
      l = n+1-l;
      b = old;
      base = d;
      step = 1;
    } else step++;
  }
  if (!l || 2*l > PARITY) return false;
  const sites = [];
  for (let i=0; i<WORD; i++) {
    let z = 0;
    for (let j=l; j>=0; j--) z = mul(z,exp[255-(WORD-1-i)]) ^ a[j];
    if (!z) sites.push(i);
  }
  if (sites.length !== l) return false;
  // Solve for the error magnitudes using the first l syndrome equations.
  const rows = sites.map((_,i) => [...sites.map(p=>exp[(i*(WORD-1-p))%255]),s[i]]);
  for (let i=0; i<l; i++) {
    if (!rows[i][i]) return false;
    const scale = inv(rows[i][i]);
    for (let j=i; j<=l; j++) rows[i][j] = mul(scale,rows[i][j]);
    for (let k=0; k<l; k++) if (i!==k) {
      const factor = rows[k][i];
      for (let j=i; j<=l; j++) rows[k][j] ^= mul(factor,rows[i][j]);
    }
  }
  sites.forEach((p,i)=>{ w[p] ^= rows[i][l]; });
  return !syndromes(w).some(Boolean);
}

function crc32(data) {
  let c = -1;
  for (const v of data) {
    c ^= v;
    for (let i=0; i<8; i++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
  }
  return ~c >>> 0;
}

// Public whitening prevents long unison runs on padded or mostly-zero messages.
function whiten(x) {
  let state = 0x534f4e47;
  for (let i=0; i<x.length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    x[i] ^= state & 255;
  }
  return x;
}

const magic = [67,77,80,89,1];
function score(bytes) {
  const frame = new Uint8Array(2*DATA);
  frame.set([...magic,bytes.length]);
  frame.set(bytes,6);
  new DataView(frame.buffer).setUint32(216,crc32(frame.subarray(0,216)));
  const left = protect(frame.subarray(0,DATA)), right = protect(frame.subarray(DATA));
  const packed = whiten(Uint8Array.from({length:2*WORD},(_,i)=>(i%2 ? right : left)[i>>1]));
  const notes = [...PREAMBLE];
  for (let i=0; i<packed.length; i+=3) {
    notes.push((packed[i]<<4) | (packed[i+1]>>4), ((packed[i+1]&15)<<8) | packed[i+2]);
  }
  return notes;
}

function unpack(notes) {
  const raw = new Uint8Array(2*WORD);
  for (let i=0, k=0; i<notes.length; i+=2) {
    raw[k++] = notes[i]>>4;
    raw[k++] = (notes[i]<<4) | (notes[i+1]>>8);
    raw[k++] = notes[i+1];
  }
  whiten(raw);
  const frame = new Uint8Array(2*DATA);
  for (let k=0; k<2; k++) {
    const word = raw.filter((_,i)=>i%2===k);
    if (!correct(word)) return null;
    frame.set(word.subarray(0,DATA),k*DATA);
  }
  const n = frame[5];
  if (!n || n>MAX_BYTES || magic.some((v,i)=>v!==frame[i]) || frame.subarray(n+6,216).some(Boolean)) return null;
  if (new DataView(frame.buffer).getUint32(216)!==crc32(frame.subarray(0,216))) return null;
  return frame.slice(6,6+n);
}

const pitch = (chord,b) => chord >> (3*b) & 7;

export function encode(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length>MAX_BYTES) {
    throw new RangeError('Use between 1 and 210 bytes of payment data.');
  }
  const samples = new Float32Array((SLOTS+2)*RATE_SLOT);
  const palette = BANDS.map((values,b)=>values.map(freq=>{
    const note = new Float32Array(RATE_SLOT);
    for (let i=0; i<note.length; i++) {
      const t = i/RATE;
      const gate = Math.min(1,t/.005,Math.max(0,(.074-t)/.012));
      note[i] = [.259,.17,.119,.091][b]*Math.sin(TAU*freq*t)*gate*(.83+.17*Math.exp(-44*t));
    }
    return note;
  }));
  score(bytes).forEach((chord,k)=>{
    const at = (k+1)*RATE_SLOT;
    for (let b=0; b<4; b++) {
      const note = palette[b][pitch(chord,b)];
      const level = k%4===0 ? 1 : k%2===0 ? .91 : .84;
      for (let i=0; i<note.length; i++) samples[at+i] += level*note[i];
    }
  });
  // A syncopated bass and low velvet chords occupy a separate register.
  const changes = [[41,48,52,57],[43,50,53,59],[40,47,50,55],[45,48,52,55],
    [38,45,48,53],[36,43,47,52]];
  function key(start,midi,length,amp) {
    const hz = 440 * 2 ** ((midi-69)/12), at = Math.round(start*RATE_SLOT);
    for (let i=0; i<length*RATE_SLOT && i+at<samples.length; i++) {
      const t = i/RATE;
      const gate = Math.min(1,t/.009,(length*SLOT-t)/.06);
      samples[at+i] += amp*Math.sin(TAU*hz*t)*gate*Math.exp(-2*t);
    }
  }
  for (let i=0; i<12; i++) {
    const [root,...chord] = changes[i%6], at = 1+16*i;
    key(at,root,5,.19);
    key(at+6,root+12,2,.13);
    key(at+8,root+7,5,.17);
    key(at+14,root+12,2,.12);
    chord.forEach((n,j)=>{key(at+.25*j,n,9,.057);key(at+10+.2*j,n,5,.047);});
  }
  key(193,36,5,.17);
  return {samples, rate:RATE};
}

// Decimate into an analysis rate of about 11–12 kHz. All timing is in seconds.
function prepare(input, rate) {
  const stride = Math.max(1, Math.floor(rate/11000));
  const n = Math.floor(Math.min(input.length,rate*MAX_SECONDS)/stride);
  const x = new Float32Array(n);
  let prior = 0, y = 0;
  for (let i=0; i<n; i++) {
    let v = 0;
    for (let k=0; k<stride; k++) v += input[i*stride+k];
    v /= stride;
    y = v-prior+.83*y;
    x[i] = y;
    prior = v;
  }
  return {x, fs:rate/stride};
}

// 1024-point Hann spectrum, cyclic twiddles and bit reversal shared by all windows.
const N = 1024;
const rev = new Uint16Array(N), cs = new Float64Array(N), sn = new Float64Array(N);
for (let i=0; i<N; i++) {
  rev[i] = (rev[i>>1]>>1) | ((i&1)<<9);
  cs[i] = Math.cos(TAU*i/N);
  sn[i] = -Math.sin(TAU*i/N);
}

function analyser(x,fs) {
  const r = new Float64Array(N), q = new Float64Array(N);
  const len = Math.min(N,Math.round(.056*fs));
  const window = Float64Array.from({length:len},(_,i)=>.5-.5*Math.cos(TAU*i/(len-1)));
  return (center,powers)=>{
    const first = Math.round(center*fs-len/2);
    q.fill(0);
    r.fill(0);
    for (let i=0; i<len; i++) r[rev[i]] = window[i]*(x[first+i]||0);
    for (let half=1; half<N; half*=2) {
      const stride = N/(2*half);
      for (let start=0; start<N; start+=2*half) {
        for (let j=0; j<half; j++) {
          const i = j+start, k = j*stride, u = i+half;
          const a = r[u]*cs[k]-q[u]*sn[k], b = r[u]*sn[k]+q[u]*cs[k];
          r[u] = r[i]-a; q[u] = q[i]-b;
          r[i] += a; q[i] += b;
        }
      }
    }
    let chord = 0;
    for (let b=0; b<4; b++) {
      let best = 0, winner = -1;
      for (let j=0; j<8; j++) {
        const k = BANDS[b][j]*N/fs, span = Math.max(.56,k*.022);
        for (let i=Math.ceil(k-span); i<=k+span; i++) {
          const power = r[i]*r[i]+q[i]*q[i];
          if (powers && power>powers[8*b+j]) powers[8*b+j] = power;
          if (power>best) {best=power;winner=j;}
        }
      }
      if (winner<0) return -1;
      chord |= winner << (3*b);
    }
    return chord;
  };
}

function locate(read, duration) {
  const end = Math.floor((duration-SLOTS*SLOT*.976+.10)*100);
  const guesses = Array.from({length:end+106},(_,i)=>read(i*.01));
  let best = 31, center = null, ties = 0;
  for (let i=0; i<=end; i++) {
    for (const speed of [.98, .99, 1, 1.01, 1.02]) {
      let votes = 0;
      for (let j=0; j<PREAMBLE.length; j++) {
        const seen = guesses[i+Math.round(9*j*speed)];
        if (seen<0) continue;
        for (let b=0; b<4; b++) votes += pitch(seen,b)===pitch(PREAMBLE[j],b);
      }
      // A wide plateau of exact matches is normal. Use its centre rather
      // than the early edge when selecting the nearest envelope cycle.
      if (votes>best) {best=votes;center=i*.01;ties=1;}
      else if (votes===best && ties && Math.abs(center-i*.01)<.08) {
        center += (i*.01-center)/(++ties);
      }
    }
  }
  return center;
}

// The carrier pulses have a gap every slot. Fit the rate and phase of that
// envelope over the full song instead of extrapolating the short preamble.
function clock(x,fs,coarse) {
  const first = Math.round((coarse+.1)*fs), hop = Math.round(.0025*fs);
  const n = Math.floor(Math.min(16.9*fs,x.length-first)/hop);
  const env = new Float64Array(n);
  let mean = 0;
  for (let i=0; i<n; i++) {
    let energy = 0;
    for (let j=0; j<hop; j++) energy += x[first+i*hop+j]**2;
    mean += env[i] = Math.sqrt(energy/hop);
  }
  mean /= n;
  let best = 0, start, period;
  for (let d=-108; d<=108; d++) {
    const p = SLOT + d*.00002;
    const h = TAU*hop/fs/p, c = Math.cos(h), s = Math.sin(h);
    let a = 1, b = 0, re = 0, im = 0;
    for (const value of env) {
      re += (value-mean)*a; im += (value-mean)*b;
      const next = a*c-b*s;
      b = a*s+b*c;
      a = next;
    }
    const power = re*re+im*im;
    if (power>best) {
      best = power;
      period = p;
      const phase = (first+hop/2)/fs + Math.atan2(im,re)*p/TAU;
      start = phase+Math.round((coarse-phase)/p)*p;
    }
  }
  return {start,period};
}

// Different speakers and reflections can attenuate individual notes.
// Estimate each pitch's strong level across the clip, then rank per band.
// The public whitening sequence helps spread energy over all 32 pitches.
function equalize(matrix) {
  const scales = new Float64Array(32);
  for (let j=0; j<32; j++) {
    const column = Float64Array.from(matrix, row=>row[j]).sort();
    scales[j] = column[Math.floor(.94*column.length)];
  }
  for (let i=0; i<32; i+=8) {
    const floor = .045*Math.max(...scales.subarray(i,i+8)) + 1e-20;
    for (let k=i; k<i+8; k++) scales[k] += floor;
  }
  return matrix.map(row=>{
    let chord = 0;
    for (let i=0; i<32; i+=8) {
      let best = 0, index = 0;
      for (let k=0; k<8; k++) {
        const score = row[i+k]/scales[i+k];
        if (score>best) { best=score; index=k; }
      }
      chord |= index << (3*i/8);
    }
    return chord;
  });
}

export function decode(samples,rate) {
  if (!(samples instanceof Float32Array) || !Number.isFinite(rate) || rate<11000 ||
      rate>96000 || samples.length<rate*17.1) return null;
  const {x,fs} = prepare(samples,rate);
  const read = analyser(x,fs);
  const coarse = locate(read,x.length/fs);
  if (coarse===null) return null;
  const {start,period} = clock(x,fs,coarse);
  if (!(start>=0) || start+(SLOTS-1)*period+.02>x.length/fs) return null;
  for (const delta of [0,.01,-.009,.018]) {
    const notes = [], matrix = [];
    for (let j=PREAMBLE.length; j<SLOTS; j++) {
      const powers = new Float64Array(32);
      notes.push(read(start+delta+j*period,powers));
      matrix.push(powers);
    }
    const bytes = unpack(notes) || unpack(equalize(matrix));
    if (bytes) return bytes;
  }
  return null;
}
