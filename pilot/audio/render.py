"""Compose 'Flip the Cup' in mono for a coffee counter with a single speaker."""
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
import scipy
from scipy import signal
from scipy.io import wavfile

from transport import encode, packet, w, RESERVED

HERE = Path(__file__).resolve().parent
CAMPAIGN = '53B10C0FFEE1'
SR = w.SR
TAU = 2 * np.pi
TAKES = {
    'start': (0.04, 'Open Cryptomusic. Tap Listen.'),
    'offer': (3.85, 'At Side B Coffee, buy a regular or large brewed coffee and get a free oatcake.'),
    'claim': (9.45, 'Claim your coupon. While supplies last.'),
    'repeat': (13.55, 'Missed the tune? Tap Listen now!'),
    'terms': (19.15, 'Check the terms, then tap Claim.'),
    'show': (23.2, 'Show your coupon at checkout.'),
    'brand': (27.9, 'Side B Coffee.'),
}


def filter_band(x, kind, freq, order=4):
    return signal.sosfilt(signal.butter(order, freq, btype=kind, fs=SR, output='sos'), x)


def time(duration):
    return np.arange(round(duration * SR)) / SR


def place(stem, sec, y):
    i = round(sec * SR)
    if i < len(stem):
        stem[i:i+len(y)] += y[:len(stem)-i]


def play(stem, start, d, note, amplitude, instrument):
    t = time(d)
    phase = TAU * w.freq(note) * t
    if instrument == 'key':
        # Electric piano with a detuned second tine and quick hammer transient.
        tone = np.sin(phase + .27*np.sin(phase*2.001)*np.exp(-8*t))
        tone += .32*np.sin(phase*1.003 + .4)
        tone *= np.exp(-2.15*t)*w.envelope(t, d, .006, .09)
    elif instrument == 'bass':
        tone = np.sin(phase)+.29*np.sin(phase*2)+.13*np.sin(phase*3)
        tone *= np.exp(-1.9*t)*w.envelope(t, d, .008, .07)
    elif instrument == 'lead':
        # Rounded wooden mallet with a sustaining fundamental and glassy chime.
        tone = np.sin(phase) * (.72+.28*np.exp(-5*t))
        tone += (.25*np.sin(phase*2) + .18*np.sin(phase*3.003) +
                 .11*np.sin(phase*5.05))*np.exp(-19*t)
        tone *= w.envelope(t, d, .008, .017)
    else:
        tone = np.sin(phase) + .29*np.sin(2*phase)
        tone *= np.exp(-11*t)*w.envelope(t, d, .003, .04)
    place(stem, start, amplitude*tone)


def lead(seconds, starts, raw):
    stem = np.zeros(seconds*SR)
    notes = list(w.PREAMBLE) + encode(raw)
    for start in starts:
        assert start + RESERVED <= seconds
        for i, n in enumerate(notes):
            play(stem, start+i*w.SLOT, w.DUR[n & 1], w.PITCH[n >> 1],
                 (.171, .148, .158, .152)[i % 4], 'lead')
    # Short wood reflections preserve duration cues.
    place(stem, .023, stem*.060)
    place(stem, .048, stem*.034)
    return stem


def backing(seconds):
    # Six bars with a half-bar pickup to the preamble, one variation on the B side.
    score = [
        (38, (53, 57, 60, 64)),   # Dm9
        (43, (53, 57, 59, 64)),   # G13
        (36, (52, 55, 59, 62)),   # Cmaj9
        (33, (48, 55, 59, 64)),   # Am9
        (41, (52, 55, 57, 60)),   # Fmaj9
        (43, (50, 53, 59, 64)),   # G13
    ]
    beat = np.zeros(seconds*SR)
    keys = np.zeros_like(beat)
    bass = np.zeros_like(beat)
    rng = np.random.default_rng(1001)
    for i in range(6 if seconds == 15 else 12):
        start = .60 + 2.40*i
        root, chord = score[i % 6]
        # Lazy backbeat with sixteenth-note swing.
        for q in range(8):
            onset = start + .3*q
            if q in ((0, 3, 5) if i % 2 else (0, 4, 7)):
                t = time(.29)
                kick = np.sin(TAU*(52*t+2.35*(1-np.exp(-44*t))))*np.exp(-17*t)
                place(beat, onset, .245*kick)
            if q in (2, 6):
                t = time(.23)
                snare = filter_band(rng.standard_normal(len(t)), 'bandpass', [2100, 7900])
                snare = .104*snare*np.exp(-22*t)+.12*np.sin(TAU*182*t)*np.exp(-37*t)
                place(beat, onset+.009, snare)
            t = time(.15)
            hat = filter_band(rng.standard_normal(len(t)), 'highpass', 6050)
            hat *= np.exp((-28 if q == 7 else -75)*t)
            place(beat, onset + rng.uniform(.001, .005), (.027 if q%2 else .016)*hat)
            if i > 5 and q % 2:
                place(beat, onset+.18, .013*hat)
        for at, d, pitch, gain in ((0, .695, root, .205), (.93, .26, root+12, .133),
                                   (1.2, .54, root+7, .172), (2.10, .27, root+12, .13)):
            play(bass, start + at, d, pitch, gain, 'bass')
        for at, d, gain in ((0, 1.34, .058), (.91, .37, .028), (1.53, .67, .042)):
            for k, pitch in enumerate(chord):
                play(keys, start + at + k*.009, d, pitch, gain, 'key')
        for k, j in enumerate((1, 3, 2, 0) if i < 6 else (0, 2, 1, 3)):
            play(keys, start+.32+.6*k, .23, chord[j], .064, 'pluck')
        if i % 6 == 5:
            for pitch in (48, 52, 55, 59, 62):
                play(keys, start+1.81, .92, pitch, .041, 'key')
    for pitch in (50, 55, 59, 64):
        play(keys, 0, .55, pitch, .048, 'key')
    for delay, gain in ((.039, .08), (.092, .055), (.45, .07)):
        place(keys, delay, gain*keys)
    # Carve a space around the lead.
    return filter_band(keys, 'lowpass', 433, 8) + bass + beat


def speech(seconds):
    stem = np.zeros(seconds*SR)
    for name, (sec, _) in TAKES.items():
        if sec > seconds or (seconds == 15 and name == 'repeat'):
            continue
        sr, x = wavfile.read(HERE / 'voices' / (name + '.wav'))
        assert sr == 24000
        x = signal.resample_poly(x/32768, 147, 80)
        x = filter_band(x, 'highpass', 80)
        # Leave a little midrange while emphasizing consonants above the carrier.
        x = .28*x + .72*filter_band(x, 'bandstop', [450, 1150])
        x = np.tanh(.31*x / np.std(x))
        place(stem, sec, .145*x/np.std(x))
    return stem


def render(seconds):
    starts = [1.8] if seconds == 15 else [1.8, 16.2]
    raw = packet(bytes.fromhex(CAMPAIGN))
    voice = speech(seconds)
    music = backing(seconds)
    # Ease accompaniment under each spoken line.
    for key, (onset, _) in TAKES.items():
        if seconds == 15 and key == 'repeat':
            continue
        _, take = wavfile.read(HERE / 'voices' / (key+'.wav'))
        duration = len(take) / 24000
        music *= 1-.25*w.envelope(time(seconds)-onset+.1, duration+.2, .12, .16).clip(0, 1)
    stems = {'music': music, 'voice': voice, 'data': lead(seconds, starts, raw)}
    gain = .91 / np.max(np.abs(sum(stems.values())))
    mix = np.zeros(seconds*SR, dtype=np.int32)
    prefix = HERE / f'side-b-{seconds}'
    for key, x in stems.items():
        samples = np.rint(32767*gain*x*w.envelope(time(seconds), seconds, .012, .38)).astype(np.int16)
        wavfile.write(f'{prefix}-{key}.wav', SR, samples)
        mix += samples
    assert abs(mix).max() < 32767
    wavfile.write(f'{prefix}.wav', SR, mix.astype(np.int16))
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', f'{prefix}.wav', '-codec:a',
                    'libmp3lame', '-b:a', '192k', '-metadata', 'artist=Side B Coffee',
                    '-metadata', f'title=Flip the Cup ({seconds}s)', f'{prefix}.mp3'], check=True)
    return dict(seconds=seconds, frames_start_s=starts, frame_reserved_s=RESERVED,
                samples=len(mix), packet_hex=raw.hex(), peak=int(abs(mix).max()),
                voice_cues={k:t for k,t in TAKES.items() if seconds==30 or k in ('start','offer','claim')})


def main():
    tracks = [render(s) for s in [15, 30]]
    manifest = dict(
        title='Flip the Cup', client='Side B Coffee (fictional)', profile='CM-ID-1',
        placement='Counter speaker', command='python pilot/audio/render.py',
        rate=SR, bpm=100, channels=1, bits=16, mp3_kbps=192, tracks=tracks,
        rights='Original composition, copy and synthesis. Local Kokoro-82M v1.0 af_heart TTS (Apache 2.0). See ../docs/audio.md.',
        engine=dict(python=sys.version.split()[0], numpy=np.__version__, scipy=scipy.__version__,
                    ffmpeg=subprocess.check_output(['ffmpeg','-version'],text=True).splitlines()[0]),
        sha256={p.relative_to(HERE).as_posix():sha256(p.read_bytes()).hexdigest()
                for p in sorted(HERE.rglob('*')) if p.suffix in ('.wav', '.mp3')})
    (HERE/'manifest.json').write_text(json.dumps(manifest, indent=2)+'\n')


if __name__ == '__main__':
    main()
