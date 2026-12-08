#!/usr/bin/env python3
"""WOLFSONIC-001: authenticated ciphertext carried by original music.

Protocol v1: fixed slot clock, diatonic pitch + binary duration, no FEC.
MIDI uses channel 0 as the carrier; audio uses the audible high-register lead.
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import struct

import mido
import numpy as np
from scipy import signal
from scipy.io import wavfile
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives import serialization

MAGIC = b'WS\x01'
PITCH = (72, 74, 76, 77, 79, 81, 83, 84)  # C5 to C6
PREAMBLE = (0, 15, 4, 11, 6, 9, 2, 13, 8, 7, 10, 5)
SLOT = 0.30
DUR = (0.12, 0.24)
LEAD_IN = 0.30
SR = 44100
ASR = 16000
MAX_PLAINTEXT = 4096


def seal(message, key, *, extra_aad=b''):
    if len(message) > MAX_PLAINTEXT:
        raise ValueError('message too long')
    nonce = os.urandom(12)
    header = MAGIC + struct.pack('>H', len(message) + 16)
    return header + nonce + ChaCha20Poly1305(key).encrypt(nonce, message, header + extra_aad)


def frame_size(header):
    if len(header) < 5 or header[:3] != MAGIC:
        raise ValueError('invalid frame header')
    n = struct.unpack('>H', header[3:5])[0]
    if not 16 <= n <= MAX_PLAINTEXT + 16:
        raise ValueError('invalid ciphertext length')
    return 17 + n


def unseal(frame, key, *, extra_aad=b''):
    if len(frame) != frame_size(frame[:5]):
        raise ValueError('incomplete or excess frame')
    return ChaCha20Poly1305(key).decrypt(frame[5:17], frame[17:], frame[:5] + extra_aad)


def symbols(frame):
    return list(PREAMBLE) + [v for b in frame for v in (b >> 4, b & 15)]


def bytes_from_symbols(s):
    if len(s) % 2:
        raise ValueError('incomplete byte')
    return bytes((s[i] << 4) | s[i+1] for i in range(0, len(s), 2))


def frame_from_symbols(s):
    if tuple(s[:len(PREAMBLE)]) != PREAMBLE:
        raise ValueError('preamble mismatch')
    raw = bytes_from_symbols(s[len(PREAMBLE):])
    if len(raw) != frame_size(raw[:5]):
        raise ValueError('invalid frame size')
    return raw


def freq(note):
    return 440 * 2 ** ((note-69)/12)


def arrangement(n):
    """Return accompaniment notes (start slot, duration slots, MIDI pitch, velocity, channel)."""
    # Dm9 – Fmaj7 – Cmaj9 – G6: intentionally sparse under the ciphertext melody.
    chords = [(38, (53,57,60,64)), (41,(53,57,60,64)),
              (36,(52,55,59,62)), (43,(50,55,59,64))]
    bars = math.ceil(n/8)
    for bar in range(bars):
        root, chord = chords[bar % 4]
        base = bar*8
        for p in chord:
            yield base, 7.8, p, 43, 1
        for pos, p in [(0, root), (3,root+12), (4,root), (7,root+7)]:
            yield base+pos, 0.8, p, 68 if pos in (0,4) else 48, 2
        for pos, p in enumerate((chord[0],chord[2],chord[1],chord[3],chord[2],chord[1],chord[3],chord[1])):
            yield base+pos, 0.65, p, 47 if pos in (0,4) else 34, 3


def make_midi(frame, path, *, accompaniment=arrangement, title='WOLFSONIC-001 | Cipher No. 1'):
    s = symbols(frame)
    midi = mido.MidiFile(type=1, ticks_per_beat=480)
    meta = midi.add_track(title)
    meta.append(mido.MetaMessage('set_tempo', tempo=600000))
    meta.append(mido.MetaMessage('time_signature', numerator=4, denominator=4))
    meta.append(mido.MetaMessage('key_signature', key='C'))
    notes = [(i, DUR[v&1]/SLOT, PITCH[v>>1], 91 if i%4==0 else 78, 0) for i,v in enumerate(s)]
    notes.extend(accompaniment(len(s)))
    for channel, name, program in [(0,'Cipher carrier',11),(1,'Glass pad',89),(2,'Bass',33),(3,'Arpeggio',10)]:
        track = midi.add_track(name)
        track.append(mido.Message('program_change', channel=channel, program=program))
        events = []
        for start, dur, pitch, velocity, ch in notes:
            if ch != channel:
                continue
            a = round((start+LEAD_IN/SLOT)*240)
            b = round((start+dur+LEAD_IN/SLOT)*240)
            events += [(a,1,pitch,velocity),(b,0,pitch,0)]
        t = 0
        for at, on, pitch, vel in sorted(events):
            track.append(mido.Message('note_on' if on else 'note_off',channel=channel,note=pitch,velocity=vel,time=at-t))
            t = at
    midi.save(path)


def read_midi_carrier(path):
    """Read channel-0 carrier notes in slot order, including the preamble."""
    midi = mido.MidiFile(path)
    if midi.ticks_per_beat <= 0:
        raise ValueError('unsupported MIDI clock')
    active = None
    notes = []
    t = 0
    for msg in midi:
        t += msg.time
        if msg.type not in ('note_on','note_off') or msg.channel != 0:
            continue
        if msg.type == 'note_on' and msg.velocity:
            if active is not None or msg.note not in PITCH:
                raise ValueError('invalid carrier note')
            active = (t,msg.note)
        else:
            if active is None or active[1] != msg.note:
                raise ValueError('invalid carrier note ending')
            start,pitch = active
            dur = t-start
            bit = int(abs(dur-DUR[1]) < abs(dur-DUR[0]))
            if abs(dur-DUR[bit]) > 0.012:
                raise ValueError('invalid carrier duration')
            if abs(start-(LEAD_IN+len(notes)*SLOT)) > 0.012:
                raise ValueError('invalid carrier timing')
            notes.append((PITCH.index(pitch)<<1)|bit)
            active = None
    if active is not None:
        raise ValueError('unterminated carrier')
    return notes


def read_midi(path):
    return frame_from_symbols(read_midi_carrier(path))


def envelope(t,d,attack,release):
    return np.minimum(1,t/attack)*np.clip((d-t)/release,0,1)


def render(frame,path, *, accompaniment=arrangement):
    s = symbols(frame)
    total = LEAD_IN + math.ceil(len(s)/8)*8*SLOT + 1.2
    x = np.zeros((round(total*SR),2),dtype=np.float64)
    rng = np.random.default_rng(401)

    def add(start,d,pitch,amp,kind,pan):
        start = round(start*SR)
        n = min(round(d*SR),len(x)-start)
        if n<=0: return
        t = np.arange(n)/SR
        f = freq(pitch)
        phase = 2*np.pi*f*t
        if kind=='lead':
            y = (np.sin(phase) + .20*np.sin(2*phase)*np.exp(-5*t)+.08*np.sin(3*phase)*np.exp(-10*t))
            y *= envelope(t,d,.008,.017)*(.78+.22*np.exp(-4*t))
        elif kind=='pad':
            y = (np.sin(phase+.3)+.21*np.sin(phase*1.002+1.2)) * envelope(t,d,.18,.22)
            if 2*f<430: y += .11*np.sin(2*phase)*envelope(t,d,.18,.22)
        elif kind=='bass':
            y = (np.sin(phase)+.22*np.sin(2*phase)+.10*np.sin(3*phase))*envelope(t,d,.012,.08)*np.exp(-2.6*t)
        else:
            y = np.sin(phase)*envelope(t,d,.009,.035)*np.exp(-10*t)
            if 2*f<470: y += .15*np.sin(2*phase)*envelope(t,d,.009,.035)*np.exp(-15*t)
        x[start:start+n,0] += amp*y*math.sqrt((1-pan)/2)
        x[start:start+n,1] += amp*y*math.sqrt((1+pan)/2)

    for i,v in enumerate(s):
        add(LEAD_IN+i*SLOT,DUR[v&1],PITCH[v>>1],.36 if i%4==0 else .31,'lead',.03)
    for start,d,p,vel,ch in accompaniment(len(s)):
        kind={1:'pad',2:'bass',3:'arp'}[ch]
        amp={1:.075,2:.20,3:.08}[ch]*vel/60
        pan={1:(p%4-1.5)*.29,2:0,3:-.45 if int(start)%2 else .45}[ch]
        add(LEAD_IN+start*SLOT,d*SLOT,p,amp,kind,pan)
    # A soft synthesized kick and brushed percussion, with no external samples.
    for i in range(math.ceil(len(s)/8)*8):
        at=round((LEAD_IN+i*SLOT)*SR)
        n=round(.12*SR); t=np.arange(n)/SR
        if i%4 in (0,2):
            z=.13*np.sin(2*np.pi*(48*t+6*(1-np.exp(-30*t))))*np.exp(-38*t)
            x[at:at+n] += z[:,None]
        if i%2:
            z=rng.standard_normal(n)
            z=signal.sosfilt(signal.butter(2,[3400,8500],fs=SR,btype='bandpass',output='sos'),z)*.018*np.exp(-65*t)
            x[at:at+n] += z[:,None]
    # Very light stereo room reflections. Preserve the direct carrier.
    for delay, gain in ((.041,.045),(.079,.025)):
        k=round(delay*SR)
        x[k:] += gain*x[:-k,::-1].copy()
    x *= .90/max(1,np.max(np.abs(x)))
    wavfile.write(path,SR,np.int16(np.clip(x,-1,1)*32767))


def audio_input(path):
    sr, x = wavfile.read(path)
    if np.issubdtype(x.dtype,np.integer):
        if x.dtype==np.uint8: x=(x.astype(float)-128)/128
        else: x=x.astype(float)/max(abs(np.iinfo(x.dtype).min),np.iinfo(x.dtype).max)
    else: x=x.astype(float)
    if x.ndim==2: x=x.mean(axis=1)
    if sr!=ASR:
        g=math.gcd(sr,ASR); x=signal.resample_poly(x,ASR//g,sr//g)
    return x


def sync(x):
    # The high-band amplitude envelope matches a public short/long preamble.
    # Search the first two seconds for the onset; no original recording needed.
    length=round(len(PREAMBLE)*SLOT*ASR)
    source=x[:length+2*ASR]
    if len(source)<length: raise ValueError('audio shorter than preamble')
    y=signal.sosfiltfilt(signal.butter(5,[475,1120],fs=ASR,btype='bandpass',output='sos'),source)
    k=round(.01*ASR)
    env=np.sqrt(np.maximum(0,signal.fftconvolve(y*y,np.ones(k)/k,mode='same')))
    template=np.zeros(length)
    for i,v in enumerate(PREAMBLE):
        start=round(i*SLOT*ASR); d=DUR[v&1]; n=round(d*ASR); t=np.arange(n)/ASR
        template[start:start+n]=envelope(t,d,.008,.017)*(.78+.22*np.exp(-4*t))
    template -= template.mean()
    corr=signal.fftconvolve(env,template[::-1],mode='valid')
    sq=signal.fftconvolve(env**2,np.ones(length),mode='valid')
    sm=signal.fftconvolve(env,np.ones(length),mode='valid')
    norm=np.sqrt(np.maximum(1e-18,sq-sm**2/length))*np.linalg.norm(template)
    scores=corr/norm
    i=int(np.argmax(scores))
    if scores[i]<.45: raise ValueError('carrier sync not found')
    return i/ASR,float(scores[i])


def read_audio(path,details=False):
    x=audio_input(path)
    start,score=sync(x)
    freqs=np.array([freq(p) for p in PITCH])
    def amps(t0,t1):
        a=round(t0*ASR); b=round(t1*ASR)
        if a<0 or b>len(x): raise ValueError('truncated audio')
        data=x[a:b]; w=np.hanning(len(data)); t=np.arange(len(data))/ASR
        return np.abs(np.exp(-2j*np.pi*freqs[:,None]*t)@(data*w))/w.sum()*2
    def decode(i):
        t=start+i*SLOT
        early=amps(t+.025,t+.105)
        pitch=int(np.argmax(early))
        if early[pitch]<.01: raise ValueError('carrier signal too weak')
        late=amps(t+.175,t+.225)[pitch]
        ratio=late/early[pitch]
        return (pitch<<1)|int(ratio>.35)
    pre=[decode(i) for i in range(len(PREAMBLE))]
    if tuple(pre)!=PREAMBLE: raise ValueError('audio preamble mismatch')
    offset=len(PREAMBLE)
    raw=[decode(i) for i in range(offset,offset+10)]
    size=frame_size(bytes_from_symbols(raw))
    raw.extend(decode(i) for i in range(offset+10,offset+size*2))
    frame=bytes_from_symbols(raw)
    return (frame,{'sync_seconds':round(start,5),'sync_score':round(score,4),'carrier_notes':offset+size*2}) if details else frame


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def signed_manifest(folder, names, frame):
    folder=Path(folder)
    key=Ed25519PrivateKey.generate()
    pub=key.public_key().public_bytes(serialization.Encoding.Raw,serialization.PublicFormat.Raw)
    data={'protocol':'WOLFSONIC-001/v1','frame_sha256':hashlib.sha256(frame).hexdigest(),
          'files':{name:sha(folder/name) for name in names},'signing_public_key_hex':pub.hex()}
    blob=(json.dumps(data,indent=2,sort_keys=True)+'\n').encode()
    (folder/'manifest.json').write_bytes(blob)
    (folder/'manifest.sig').write_text(key.sign(blob).hex()+'\n')
    (folder/'signing_public_key.hex').write_text(pub.hex()+'\n')
    return hashlib.sha256(pub).hexdigest()


def verify_manifest(folder, pinned_pub):
    folder=Path(folder); blob=(folder/'manifest.json').read_bytes()
    Ed25519PublicKey.from_public_bytes(pinned_pub).verify(bytes.fromhex((folder/'manifest.sig').read_text()),blob)
    data=json.loads(blob)
    if data['signing_public_key_hex']!=pinned_pub.hex(): raise ValueError('public key mismatch')
    for name,digest in data['files'].items():
        if sha(folder/name)!=digest: raise ValueError('file hash mismatch: '+name)
    return data


def load_key(path):
    return bytes.fromhex(Path(path).read_text().strip())


def main():
    p=argparse.ArgumentParser(description=__doc__); sub=p.add_subparsers(dest='cmd',required=True)
    e=sub.add_parser('encode'); e.add_argument('--message',required=True); e.add_argument('--key',required=True); e.add_argument('--out',required=True)
    d=sub.add_parser('decode'); d.add_argument('input'); d.add_argument('--key',required=True)
    k=sub.add_parser('keygen'); k.add_argument('output')
    v=sub.add_parser('verify'); v.add_argument('folder'); v.add_argument('--public-key',required=True)
    a=p.parse_args()
    if a.cmd=='keygen':
        fd=os.open(a.output,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        with os.fdopen(fd,'w') as f: f.write(ChaCha20Poly1305.generate_key().hex()+'\n')
    elif a.cmd=='encode':
        folder=Path(a.out); folder.mkdir(parents=True,exist_ok=False)
        frame=seal(a.message.encode(),load_key(a.key))
        make_midi(frame,folder/'cipher_no_1.mid'); render(frame,folder/'cipher_no_1.wav')
        fp=signed_manifest(folder,['cipher_no_1.mid','cipher_no_1.wav'],frame)
        print('Signing public-key SHA-256 (pin independently):',fp)
    elif a.cmd=='decode':
        path=Path(a.input)
        frame=read_midi(path) if path.suffix.lower() in ('.mid','.midi') else read_audio(path)
        print(unseal(frame,load_key(a.key)).decode('utf-8'))
    else:
        data=verify_manifest(a.folder,load_key(a.public_key)); print('PASS:',len(data['files']),'file hashes and Ed25519 signature')

if __name__=='__main__': main()
