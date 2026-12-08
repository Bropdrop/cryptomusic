#!/usr/bin/env python3
"""Reproduce WOLFSONIC-001 validation against the supplied demo artifacts."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

import numpy as np
from scipy.io import wavfile
from scipy import signal
from cryptography.exceptions import InvalidTag
from wolfsonic import (load_key, seal, unseal, symbols, make_midi, read_midi,
                       render, read_audio, verify_manifest, ChaCha20Poly1305, SR)

ROOT=Path(__file__).resolve().parent
EXPECTED=b'Freedom through mathematics'
key=load_key(ROOT/'demo_key.hex')
pub=load_key(ROOT/'signing_public_key.hex')
original=read_midi(ROOT/'cipher_no_1.mid')
results=[]

def test(name,fn,expected_failure=None,characterization=False):
    try:
        detail=fn()
        if expected_failure:
            outcome='FAIL: unexpectedly accepted'
        else:
            outcome='PASS'
    except Exception as e:
        detail=type(e).__name__+(': '+str(e) if str(e) else '')
        if expected_failure and isinstance(e,expected_failure): outcome='PASS (rejected)'
        else: outcome='FAIL'
    if characterization:
        outcome='OBSERVED RECOVERY' if outcome=='PASS' else 'OBSERVED FAILURE'
    results.append({'test':name,'result':outcome,'detail':detail})
    print(f'{outcome:19s} {name}: {detail}',flush=True)

def check_frame(frame):
    assert frame==original,'decoded frame differs from original MIDI'
    assert unseal(frame,key)==EXPECTED
    return 'exact 60-byte frame and 27-byte message'

def check_audio(path):
    f,detail=read_audio(path,True)
    check_frame(f)
    return detail

def write_float(path,x,sr=SR):
    wavfile.write(path,sr,np.int16(np.clip(x,-1,1)*32767))

def run():
    test('MIDI exact recovery',lambda: check_frame(read_midi(ROOT/'cipher_no_1.mid')))
    test('WAV exact recovery',lambda:check_audio(ROOT/'cipher_no_1.wav'))
    test('wrong key (MIDI)',lambda:unseal(read_midi(ROOT/'cipher_no_1.mid'),bytes([key[0]^1])+key[1:]),InvalidTag)
    test('wrong key (WAV)',lambda:unseal(read_audio(ROOT/'cipher_no_1.wav'),bytes([key[0]^1])+key[1:]),InvalidTag)
    test('signed manifest',lambda: f"{len(verify_manifest(ROOT,pub)['files'])} file hashes and signature verified")
    def nonce_test():
        a=seal(EXPECTED,key); b=seal(EXPECTED,key)
        assert a[5:17]!=b[5:17] and a!=b and unseal(a,key)==unseal(b,key)==EXPECTED
        return 'distinct random nonces and ciphertext; same authenticated plaintext'
    test('fresh encryption',nonce_test)
    def roundtrip_misc():
        for msg in (b'', 'WOLFSONIC 🐺 — 音楽'.encode()):
            assert unseal(seal(msg,key),key)==msg
        return 'empty and UTF-8 payloads'
    test('additional payloads (crypto layer)',roundtrip_misc)
    with tempfile.TemporaryDirectory() as tmp:
        tmp=Path(tmp)
        changed=bytearray(original); changed[23]^=0x10; changed=bytes(changed)
        assert sum(a!=b for a,b in zip(symbols(changed),symbols(original)))==1
        make_midi(changed,tmp/'changed.mid'); render(changed,tmp/'changed.wav')
        def tampered_midi():
            f=read_midi(tmp/'changed.mid'); assert f==changed; return unseal(f,key)
        def tampered_audio():
            f=read_audio(tmp/'changed.wav'); assert f==changed; return unseal(f,key)
        test('one ciphertext-note change (MIDI)',tampered_midi,InvalidTag)
        test('one ciphertext-note change (WAV)',tampered_audio,InvalidTag)
        for name in ('manifest.json','manifest.sig','cipher_no_1.mid','cipher_no_1.wav','cipher_no_1.mp3'):
            shutil.copyfile(ROOT/name,tmp/name)
        def tampered_file():
            with (tmp/'cipher_no_1.wav').open('ab') as f: f.write(b'alteration')
            return verify_manifest(tmp,pub)
        test('signed file alteration',tampered_file,ValueError)
        sr,x=wavfile.read(ROOT/'cipher_no_1.wav'); x=x.astype(float)/32768
        mono=x.mean(axis=1)
        for snr in (20,10,0):
            rng=np.random.default_rng(987+snr); noise=rng.normal(size=x.shape)
            noise*=np.sqrt(np.mean(x*x)/np.mean(noise*noise))*10**(-snr/20)
            path=tmp/f'noise{snr}.wav'; write_float(path,x+noise)
            test(f'white noise, nominal {snr} dB SNR',lambda p=path:check_audio(p),characterization=(snr==0))
        path=tmp/'delay.wav'; write_float(path,np.pad(x,((round(.47*sr),0),(0,0))))
        test('470 ms additional leading silence',lambda:check_audio(path))
        path=tmp/'mono16.wav'; write_float(path,signal.resample_poly(mono,160,441),16000)
        test('16 kHz mono resampling',lambda:check_audio(path))
        # Synthetic room model, not a microphone recording.
        room=mono.copy()
        for sec,amp in ((.035,.20),(.082,.10),(.135,.045)):
            k=round(sec*sr); room[k:]+=amp*mono[:-k]
        room=signal.sosfilt(signal.butter(2,[180,3800],btype='bandpass',fs=sr,output='sos'),room)
        path=tmp/'room.wav'; write_float(path,room)
        test('simulated room + speaker bandpass',lambda:check_audio(path))
        if shutil.which('ffmpeg'):
            path=tmp/'mp3decoded.wav'
            subprocess.run(['ffmpeg','-v','error','-y','-i',str(ROOT/'cipher_no_1.mp3'),str(path)],check=True)
            test('128 kbps MP3 transcode',lambda:check_audio(path))
            p=tmp/'compressed64.mp3'
            subprocess.run(['ffmpeg','-v','error','-y','-i',str(ROOT/'cipher_no_1.wav'),'-codec:a','libmp3lame','-b:a','64k',str(p)],check=True)
            subprocess.run(['ffmpeg','-v','error','-y','-i',str(p),str(path)],check=True)
            test('64 kbps MP3 transcode',lambda:check_audio(path))
        else:
            results.append({'test':'MP3 tests','result':'SKIP','detail':'ffmpeg unavailable'})
        # Fixed-clock limitation: 1% slower playback without decoder clock recovery.
        path=tmp/'slow.wav'; write_float(path,signal.resample_poly(x,101,100,axis=0))
        test('1% playback stretch',lambda:check_audio(path),characterization=True)
        path=tmp/'truncated.wav'; write_float(path,x[:len(x)//2])
        test('truncated WAV',lambda:read_audio(path),ValueError)
        path=tmp/'silence.wav'; write_float(path,np.zeros(sr*8))
        test('silence',lambda:read_audio(path),ValueError)
    output={'protocol':'WOLFSONIC-001/v1','payload_bytes':len(EXPECTED),
            'frame_bytes':len(original),'carrier_notes':len(symbols(original)),
            'duration_seconds':len(x)/sr,'signing_public_key_sha256':hashlib.sha256(pub).hexdigest(),
            'results':results}
    (ROOT/'test_results.json').write_text(json.dumps(output,indent=2)+'\n')
    required=[r for r in results if not r['result'].startswith(('OBSERVED','SKIP'))]
    print(f"Required checks: {sum(r['result'].startswith('PASS') for r in required)}/{len(required)} passed")
    return int(any(not r['result'].startswith('PASS') for r in required))

if __name__=='__main__': raise SystemExit(run())
