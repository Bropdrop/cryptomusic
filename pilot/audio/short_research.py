"""CM-ID-2X fixed-clock research experiment. Never imported by the app."""
import binascii
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import subprocess as sp
from tempfile import TemporaryDirectory

import numpy as np
from scipy import signal
from scipy.io import wavfile

from render import CAMPAIGN, HERE, SR, play
from transport import encode, rs, w
from trials import decode_media, mix, overlap, transcode

PROFILE = 0x12
SLOT = .150
NOTES = 12 + 15 * ((9*2 + 10)//11)
RESERVED = NOTES*SLOT + .075
assert NOTES == 42 and RESERVED == 6.375
SEED = 2112


def packet(identifier):
    data = bytes([PROFILE]) + identifier
    return data + binascii.crc_hqx(data, 0xffff).to_bytes(2, 'big')


def read(pcm):
    """Single lock over the entire clip, nominal pitch and time only."""
    audio = signal.resample_poly(pcm.astype(float), 80, 441)
    # A 40 ms Hann projection every 5 ms at 8 kHz.
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(audio, 160), 320)[::40]
    freqs = np.array([w.freq(note) for note in w.PITCH])
    phase = np.outer(np.arange(320) / 8000, freqs)
    strengths = abs(frames @ (np.hanning(320)[:,None]*np.exp(-2j*np.pi*phase)))
    period = round(SLOT/.005)
    candidates = np.arange(len(frames)-NOTES*period)
    if not len(candidates):
        return {'reason':'truncated', 'id':None}
    starts = candidates[:,None] + np.arange(NOTES)*period
    heads = strengths[starts+6]
    pitch = np.argmax(heads, axis=-1)
    peak = np.max(heads, axis=-1)
    tails = strengths[starts+18, pitch]
    ratio = tails / np.maximum(1e-8, peak)
    notes = 2*pitch + (ratio > .45)
    matches = (notes[:,:12] == w.PREAMBLE) & (peak[:,:12] > 1e-6)
    # Choose timing solely from the preamble and pulse shape.
    scores = matches.sum(axis=1)
    if scores.max() < 10:
        return {'reason':'sync', 'id':None}
    lock = int(np.argmax(scores + .1*np.mean(np.minimum(1,peak[:,:12]),axis=1)))
    info = {'start_s':lock*.005, 'id':None, 'reason':None}
    data = notes[lock,12:].tolist()
    try:
        a, x = rs._decode_block(data[::2])
        b, y = rs._decode_block(data[1::2])
    except ValueError:
        return {**info, 'reason':'RS'}
    raw = w.bytes_from_symbols(a+b)
    if raw[9:] != b'\0\0' or raw[:9] != packet(raw[1:7]):
        return {**info, 'reason':'profile/padding/CRC'}
    return {**info, 'id':raw[1:7].hex().upper(), 'edits':x+y}


def generate(directory):
    rng = np.random.default_rng(SEED)
    samples = SR*8
    talk = np.resize(decode_media(HERE/'voices'/'conversation.wav'), samples)
    music = decode_media(HERE/'side-b-15-music.wav')[:samples]
    voice = decode_media(HERE/'side-b-15-voice.wav')[:samples]
    for i in range(5):
        identifier = bytes.fromhex(CAMPAIGN) if i==0 else rng.bytes(6)
        start = rng.uniform(.20, 1.35)
        assert start + RESERVED < 8
        x = music + voice
        for j,note in enumerate([*w.PREAMBLE,*encode(packet(identifier))]):
            play(x, start+j*SLOT, w.DUR[note & 1]/2, w.PITCH[note >> 1], .125, 'lead')
        source = directory/'short.wav'
        wavfile.write(source, SR, np.rint(32767*x.clip(-1,1)).astype(np.int16))
        pcm = decode_media(source)
        yield identifier, 'clean', pcm
        yield identifier, 'MP3 128k', transcode(directory,source,'libmp3lame','128k','mp3',1)
        yield identifier, 'white SIR 0 dB', mix(pcm,rng.normal(size=samples),0)
        yield identifier, 'synthetic speech SIR 0 dB', mix(pcm,talk,0)
        yield identifier, 'in-band music SIR 0 dB', mix(pcm,overlap(8,i),0)
        for speed in (99,101):
            yield identifier, f'pitch and speed x{speed/100}', signal.resample_poly(pcm,100,speed)
    yield None,'silence',np.zeros(samples)
    yield None,'speech',talk
    yield None,'music and voice',music+voice


def main():
    rows = []
    scores = Counter()
    with TemporaryDirectory() as temp:
        for identifier, condition, pcm in generate(Path(temp)):
            samples = pcm.astype('<f4')
            result = read(samples)
            expected = identifier.hex().upper() if identifier is not None else None
            if expected and result['id']==expected:
                scores[condition] += 1
            rows.append(dict(condition=condition, expected=expected, **result,
                             sha256_pcm_f32le=sha256(samples.tobytes()).hexdigest()))
    report = dict(profile='CM-ID-2X', method='offline fixed clock, synthetic, research only',
                  revision=sp.check_output(['git','rev-parse','HEAD'],cwd=HERE,text=True).strip(),
                  command='OPENBLAS_NUM_THREADS=1 python pilot/audio/short_research.py',
                  inputs_manifest=sha256((HERE/'manifest.json').read_bytes()).hexdigest(),
                  seed=SEED, slot_s=SLOT, reserved_s=RESERVED, notes=NOTES,
                  positive_trials=sum(r['expected'] is not None for r in rows),
                  recovered=sum(scores.values()), recovered_per_five=scores,
                  incorrect_ids=sum(bool(r['id'] and r['id']!=r['expected']) for r in rows),
                  negative_trials=sum(r['expected'] is None for r in rows),
                  negative_accepts=sum(r['expected'] is None and r['id'] is not None for r in rows),
                  rows=rows)
    print(json.dumps(report,indent=2))


if __name__ == '__main__':
    main()
