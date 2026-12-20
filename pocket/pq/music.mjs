// CM-PC-AIR-2. A new, single-message musical transport for arbitrary bytes.
// No signature, payment, encryption, key, expected packet or database input.
import {getBytes,sha256} from 'ethers'

const RATE=48000, N=2048, SYMBOL=2400, EDGE=28800, TONES=80, GROUP=52, GROUPS=8
const LENGTH=SYMBOL*GROUP*GROUPS+2*EDGE
const COUNT=32, CHUNK=160, HEADER=23, DATA=HEADER+CHUNK, PARITY=72, WORD=DATA+PARITY
const TAU=2*Math.PI
export const profile=Object.freeze({id:'CM-PC-AIR-2',sampleRate:RATE,samples:LENGTH,seconds:LENGTH/RATE,
  maxBytes:COUNT*CHUNK,fragments:COUNT,wordBytes:WORD,headerBytes:HEADER,parityBytes:PARITY})

// Reed–Solomon and CRC routines adapted from pay/src/sound.js.
// This profile uses RS(255,183), independently interleaved across 32 words.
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

const tag=[67,77,65,50]
const same=(a,b)=>a.length===b.length && a.every((x,i)=>x===b[i])
const session=bytes=>getBytes(sha256(bytes)).slice(0,8)
export function split(input){
  if(!(input instanceof Uint8Array)||input.length<1||input.length>profile.maxBytes)
    throw RangeError('CM-PC-AIR-2 accepts 1 to 5,120 bytes.')
  const id=session(input)
  return Array.from({length:COUNT},(_,index)=>{
    const raw=new Uint8Array(DATA)
    const view=new DataView(raw.buffer)
    const part=input.subarray(index*CHUNK,(index+1)*CHUNK)
    raw.set(tag)
    raw.set(id,4)
    raw[12]=index
    raw[13]=COUNT
    view.setUint16(14,input.length)
    view.setUint16(16,part.length)
    raw.set(part,19)
    view.setUint32(DATA-4,crc32(raw.subarray(0,DATA-4)))
    return protect(raw)
  })
}

// Bound the work before correcting records. Accept reordered words and at
// most eight identical repeats. Reassembly has no state across calls.
export function assemble(words){
  if(!Array.isArray(words)||words.length<COUNT||words.length>COUNT+8)return null
  const parts=new Map()
  let id,length
  for(const item of words){
    if(!(item instanceof Uint8Array)||item.length!==WORD)return null
    const word=new Uint8Array(item)
    if(!correct(word))return null
    const v=new DataView(word.buffer)
    if(!same(word.subarray(0,4),tag)||word[13]!==COUNT||word[18]!==0||
        v.getUint32(DATA-4)!==crc32(word.subarray(0,DATA-4)))return null
    const index=word[12],total=v.getUint16(14),size=v.getUint16(16)
    if(index>=COUNT||!total||total>profile.maxBytes||
        size!==Math.max(0,Math.min(CHUNK,total-index*CHUNK))||
        word.subarray(19+size,DATA-4).some(Boolean))return null
    const stamp=word.subarray(4,12)
    id??=stamp
    length??=total
    if(!same(stamp,id)||total!==length)return null
    if(parts.has(index)&&!same(parts.get(index),word))return null
    parts.set(index,word)
  }
  if(parts.size!==COUNT)return null
  const out=new Uint8Array(COUNT*CHUNK)
  for(const [index,word] of parts)out.set(word.subarray(19,DATA-4),index*CHUNK)
  const message=out.slice(0,length)
  return same(session(message),id)?message:null
}

// Public deterministic phase scrambling keeps the spectrum varied even on
// padding. The 64-bit session label only detects incoherent reassembly.
function whiten(x){
  let state=0x43a219d1
  for(let i=0;i<x.length;i++){
    state^=state<<13
    state^=state>>>17
    state^=state<<5
    x[i]^=state&255
  }
  return x
}
function interleave(words){
  const bytes=new Uint8Array(COUNT*WORD)
  for(let c=0;c<WORD;c++)for(let j=0;j<COUNT;j++)bytes[c*COUNT+j]=words[(j+7*c)%COUNT][c]
  return whiten(bytes)
}
function deinterleave(bytes){
  const words=Array.from({length:COUNT},()=>new Uint8Array(WORD))
  whiten(bytes)
  for(let c=0;c<WORD;c++)for(let j=0;j<COUNT;j++)words[(j+7*c)%COUNT][c]=bytes[c*COUNT+j]
  return assemble(words)
}

const rev=new Uint16Array(N),cos=new Float64Array(N/2),sin=new Float64Array(N/2)
for(let i=0;i<N;i++){
  rev[i]=(rev[i>>1]>>1)|((i&1)<<10)
  if(i<N/2){cos[i]=Math.cos(TAU*i/N);sin[i]=Math.sin(TAU*i/N)}
}
// Unscaled radix-2 FFT. The transmitter synthesizes the real half of
// positive-frequency bins. The receiver only compares successive phases.
function fft(re,im,sign){
  for(let i=0;i<N;i++){
    const j=rev[i]
    if(i<j){
      let t=re[i];re[i]=re[j];re[j]=t
      t=im[i];im[i]=im[j];im[j]=t
    }
  }
  for(let m=1;m<N;m*=2){
    for(let base=0;base<N;base+=2*m){
      for(let j=0;j<m;j++){
        const a=base+j,b=a+m,p=j*N/(2*m)
        const c=cos[p],s=sign*sin[p]
        const x=c*re[b]-s*im[b],y=c*im[b]+s*re[b]
        re[b]=re[a]-x;im[b]=im[a]-y
        re[a]+=x;im[a]+=y
      }
    }
  }
}

// Original 11-bar score at 120 BPM. Bass, syncopated keys, a short call and
// response melody and kick all sit below the data band.
function score(pcm){
  const chords=[[45,52,55,60],[41,48,52,57],[43,50,53,59],[40,47,50,55],
    [38,45,48,53],[41,48,52,57],[43,50,53,59],[40,47,52,56],
    [45,52,55,60],[41,48,52,57],[45,52,57,60]]
  const lines=[[69,72,76,74,72],[69,65,69,72,69],[67,71,74,79,74],[76,74,71,67,64],
    [65,69,72,77,76],[72,69,65,69,72],[74,71,67,71,74],[76,71,68,65,64],
    [69,72,76,81,79],[77,76,72,69,65],[69,72,76,72,69]]
  function key(beat,note,duration,volume){
    const begin=Math.round(beat*RATE/2),count=Math.round(duration*RATE/2)
    const freq=440*2**((note-69)/12)
    const w=TAU*freq/RATE
    for(let j=0;j<count && begin+j<pcm.length;j++){
      const env=Math.min(1,j/240,(count-j)/1300)*Math.exp(-2.2*j/count)
      pcm[begin+j]+=volume*env*(Math.sin(w*j)+(freq<500?.23*Math.sin(2*w*j):0))
    }
  }
  for(let i=0;i<chords.length;i++){
    const base=4*i,[root,...voices]=chords[i]
    for(const t of [0,1.75,2.5])key(base+t,root-(t===1.75?5:12),1.35,.18)
    for(const t of [0,.75,2,3.25])voices.forEach((n,j)=>key(base+t+j*.04,n,.8,.075))
    ;[0,.75,1.5,2.25,3].forEach((t,j)=>key(base+t,lines[i][j],j===4?1:.69,.16))
    for(const t of [0,1.5,2,3.5])for(let j=0;j<5400;j++){
      const x=j/RATE
      pcm[(base+t)*RATE/2+j]+=.14*Math.sin(TAU*(62*x+1.9*(1-Math.exp(-49*x))))*Math.exp(-38*x)
    }
  }
}
const SWEEP=2304, MARK=9600, LAST=LENGTH-EDGE+MARK
const tone=new Float64Array(SWEEP),quadrature=new Float64Array(SWEEP)
for(let j=0;j<SWEEP;j++){
  const phi=TAU*j/RATE*(1400+1900*j/SWEEP)
  const env=Math.min(1,j/128,(SWEEP-j)/128)
  tone[j]=Math.cos(phi)*env
  quadrature[j]=Math.sin(phi)*env
}
const gray=[0,1,3,2]
const xaxis=[1,0,-1,0],yaxis=[0,1,0,-1]
const bin=i=>60+2*i
export function encode(bytes){
  const body=interleave(split(bytes))
  const pcm=new Float32Array(LENGTH),phases=new Uint8Array(TONES)
  const re=new Float64Array(N),im=new Float64Array(N)
  let offset=0
  for(let t=0;t<GROUP*GROUPS;t++){
    re.fill(0);im.fill(0)
    for(let q=0;q<TONES;q++){
      const k=(q+13*t)%TONES
      if(t%GROUP===0)phases[k]=((k+3)*17+(k*k>>3)+t)&3
      else {
        const bits=(body[offset+(q>>2)]>>(6-2*(q%4)))&3
        phases[k]=(phases[k]+gray[bits])&3
      }
      re[bin(k)]=xaxis[phases[k]]
      im[bin(k)]=yaxis[phases[k]]
    }
    if(t%GROUP!==0)offset+=TONES/4
    fft(re,im,1)
    const at=EDGE+t*SYMBOL
    for(let j=0;j<SYMBOL;j++){
      const edge=Math.min(1,j/96,(SYMBOL-j)/96)
      pcm[at+j]=.014*edge*re[(j+N-(SYMBOL-N))%N]
    }
  }
  if(offset!==body.length)throw Error('Internal profile length mismatch')
  score(pcm)
  for(const start of [MARK,LAST])for(let i=0;i<SWEEP;i++)pcm[start+i]+=.3*tone[i]
  let peak=.001
  for(const x of pcm)peak=Math.max(peak,Math.abs(x))
  for(let i=0;i<pcm.length;i++)pcm[i]*=.91/peak
  return {samples:pcm,rate:RATE}
}
function sample(input,t){
  const i=Math.floor(t),frac=t-i
  return (input[i]??0)*(1-frac)+(input[i+1]??0)*frac
}
function locate(x,min,max){
  let position=-1,best=0
  const first=Math.max(0,Math.floor(min)),last=Math.min(x.length-SWEEP,Math.ceil(max))
  for(let p=first;p<=last;p+=4){
    let real=0,imag=0
    for(let i=0;i<SWEEP;i+=4){
      const y=x[p+i]
      real+=tone[i]*y
      imag+=quadrature[i]*y
    }
    const power=real*real+imag*imag
    if(power>best){position=p;best=power}
  }
  if(position<0)return -1
  let energy=0
  for(let i=0;i<SWEEP;i+=4)energy+=x[position+i]**2
  return best>.025*(SWEEP/4)*energy?position:-1
}

export function decode(samples,rate){
  if(!(samples instanceof Float32Array) || !Number.isInteger(rate) || rate<12000 || rate>96000 ||
    samples.length<rate*21 || samples.length>rate*32)return null
  for(const y of samples)if(!Number.isFinite(y))return null
  const x=rate===RATE?samples:Float32Array.from({length:Math.floor(samples.length*RATE/rate)},(_,i)=>sample(samples,i*rate/RATE))
  const span=LAST-MARK
  const start=locate(x,0,x.length-.965*span-SWEEP)
  if(start<0)return null
  const end=locate(x,start+.965*span,start+1.035*span)
  if(end<0)return null
  const scale=(end-start)/span
  const re=new Float64Array(N),im=new Float64Array(N)
  const a=new Float64Array(TONES),b=new Float64Array(TONES)
  const body=new Uint8Array(COUNT*WORD)
  let offset=0
  for(let t=0;t<GROUP*GROUPS;t++){
    const at=start+(EDGE-MARK+t*SYMBOL+(SYMBOL-N)/2)*scale
    if(at<0 || at+N*scale>=x.length)return null
    for(let j=0;j<N;j++)re[j]=sample(x,at+j*scale)
    im.fill(0)
    fft(re,im,-1)
    for(let q=0;q<TONES;q++){
      const k=(q+13*t)%TONES,j=bin(k)
      const dot=re[j]*a[k]+im[j]*b[k]
      const cross=im[j]*a[k]-re[j]*b[k]
      if(t%GROUP!==0){
        const turn=Math.abs(dot)>Math.abs(cross)?(dot>0?0:2):(cross>0?1:3)
        body[offset+(q>>2)]|=gray[turn]<<(6-2*(q%4))
      }
      a[k]=re[j];b[k]=im[j]
    }
    if(t%GROUP!==0)offset+=TONES/4
  }
  return deinterleave(body)
}
