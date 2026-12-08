"""Press a new puzzle into a fresh directory with python -m track13.press DIRECTORY."""
import argparse
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from scipy import signal
from scipy.interpolate import PchipInterpolator
from scipy.io import wavfile
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305

import codec_v2
import cryptomusic
import encore
import wolfsonic as ws

SR = ws.SR
BEAT = 2 * ws.SLOT
BAR = 4 * BEAT
TAU = 2 * np.pi


def guitar(pitch, duration, *, chord=False, howl=False, cents=0):
    t = np.arange(round(duration * SR)) / SR
    # A picked string starts slightly sharp. The upper partials die out first.
    bend = .11 * np.exp(-32*t) + cents / 100
    if howl:
        # One pick: lean up from A to D, sag, catch the pitch, then let it fall away.
        bend += PchipInterpolator(
            [0, .09, .31, .85, 1.15, 1.64, 2.08, 2.60, 3.02, duration],
            [0, -.18, 1.35, 4.92, 5.10, 4.74, 5.05, 4.91, 3.5, -.7],
        )(t)
        bend += .24 * np.clip((t-.48)/.72, 0, 1) * np.sin(TAU*(4.1*t + .19*t*t))
    phase = TAU * np.cumsum(ws.freq(pitch) * 2**(bend/12)) / SR
    string = np.zeros_like(t)
    for partial in range(1, 10):
        weight = np.sin(.72 * partial) / partial
        string += weight * np.sin(partial*phase) * np.exp(-(.5 + .65*partial)*t)
    if chord:
        # Fifth and octave enter a few milliseconds behind the low string.
        pick = np.maximum(phase - TAU*ws.freq(pitch)*.006, 0)
        string += (.56*np.sin(1.498*pick) + .25*np.sin(2.001*pick)) * np.exp(-2*t)
        if duration < .32:
            string *= np.exp(-9*t)  # Palm on the bridge for the short chugs.
    if howl:
        scrape = np.random.default_rng(113).standard_normal(t.size)
        string += .085 * scrape * np.exp(-62*t)
        bloom = 1 - np.exp(-1.7*t)
        harmonic = .16 + .20*np.exp(-((t-1.38)/.58)**2)
        string += bloom * (.55*np.sin(phase) + harmonic*np.sin(2*phase + .3))
    amp = np.tanh(3.7 * string)
    cab = signal.sosfilt(signal.butter(2, 3100, fs=SR, output="sos"), amp)
    if howl:
        # Roll off the pick's bright edge as feedback catches the bend.
        dark = signal.sosfilt(signal.butter(2, 1500, fs=SR, output="sos"), amp)
        cab += .72 * bloom * (dark - cab)
    release = .64 if howl else min(.075, duration/3)
    return cab * ws.envelope(t, duration, .004, release)


def place(mix, start, mono, level, pan=0):
    i = round(start * SR)
    n = min(len(mix) - i, len(mono))
    if n > 0:
        mix[i:i+n] += (level * mono[:n, None]) * np.sqrt([(1-pan)/2, (1+pan)/2])


def power(mix, start, pitch, length, level):
    for offset, cents, pan in ((0, -3, -.72), (.012, 4, .75)):
        tone = guitar(pitch, length, chord=True, cents=cents)
        place(mix, start + offset, tone, level, pan)


def drums(mix, start, bar, rng, *, last_hit=False):
    # Tune the snare body under the short burst of wire noise.
    t = np.arange(round(.32*SR))/SR
    for beat in ((0,) if last_hit else (0, 2, 2.75)):
        kick = np.sin(TAU*(46*t + 2.7*(1-np.exp(-40*t)))) * np.exp(-18*t)
        place(mix, start + beat*BEAT, kick, .32 if beat in (0, 2) else .19)
    if last_hit:
        return
    for beat in (1, 3):
        wire = signal.sosfilt(signal.butter(2, [950, 7300], fs=SR, btype="bandpass",
                                            output="sos"), rng.normal(size=t.size))
        snare = (.58*wire + .62*np.sin(TAU*(174*t + .85*(1-np.exp(-19*t))))) * np.exp(-20*t)
        place(mix, start + beat*BEAT + .008, snare, .29, -.12)
    for eighth in range(8):
        hat = signal.sosfilt(signal.butter(2, 6900, fs=SR, btype="highpass", output="sos"),
                             rng.normal(size=t.size))
        decay = 16 if bar % 4 == 3 and eighth == 7 else 53
        place(mix, start + eighth*ws.SLOT, hat*np.exp(-decay*t), .07 if eighth%2 else .10, .42)


def master(mix, path, title):
    # Short, crossed room reflections keep transients in front of the stereo image.
    for delay, gain in ((.037, .10), (.063, .065)):
        lag = round(delay*SR)
        mix[lag:] += gain * mix[:-lag, ::-1].copy()
    mix = np.tanh(1.25 * mix)
    with TemporaryDirectory() as tmp:
        wav = Path(tmp) / "mix.wav"
        wavfile.write(wav, SR, np.int16(mix * (23500 / np.max(np.abs(mix)))))
        cryptomusic.ffmpeg(["-i", str(wav), "-c:a", "libmp3lame", "-q:a", "3",
                            "-metadata", f"title={title}", str(path)])


def render_riff(key, path):
    frame = ws.seal(key.hex().encode("ascii"), cryptomusic.key_bytes(encore.DEMO_KEY))
    packed = ws.bytes_from_symbols(codec_v2.encode_frame(frame))
    notes = ws.symbols(packed)
    # The stock synth plays the 002 pitches and durations. Double that line
    # on picked guitar so the notes a listener follows are the actual key.
    with TemporaryDirectory() as tmp:
        wav = Path(tmp) / "carrier.wav"
        ws.render(packed, wav, accompaniment=lambda _: ())
        _, pcm = wavfile.read(wav)
    mix = pcm.astype(np.float32) / 32768 * .83
    rng = np.random.default_rng(13)
    for i, value in enumerate(notes):
        tone = guitar(ws.PITCH[value >> 1], ws.DUR[value & 1])
        place(mix, ws.LEAD_IN + i*ws.SLOT, tone, .17, -.10)
    bars = (len(notes) + 7) // 8
    for bar in range(bars):
        start = ws.LEAD_IN + bar*BAR
        root = (38, 38, 41, 36, 38, 43, 41, 45)[bar % 8]
        drums(mix, start, bar, rng, last_hit=bar == bars-1)
        if bar == bars-1:
            power(mix, start, 38, BAR, .20)
            break
        pattern = ((0, 0, .8), (1.5, 0, .35), (2, 7, .54), (3.25, 0, .42))
        if bar % 2:
            pattern = ((0, 0, .40), (.75, 0, .35), (1.5, 3, .42), (2.5, 0, 1.12))
        for beat, interval, length in pattern:
            power(mix, start + beat*BEAT, root + interval, length*BEAT, .16)
    master(mix, path, "One Last Riff")


def render_encore(path):
    mix = np.zeros((round(8*BAR*SR), 2))
    rng = np.random.default_rng(1313)
    # The opening two-bar call returns over F, then climbs into a long bend.
    calls = (
        ((.5, 62, .68), (1.5, 65, .38), (2.25, 67, 1.30)),
        ((0, 69, .80), (1, 67, .35), (1.5, 65, .65), (2.5, 62, 1.20)),
        ((.5, 65, .68), (1.5, 69, .38), (2.25, 72, 1.30)),
        ((0, 71, .80), (1, 69, .35), (1.5, 67, 1.55)),
        ((0, 62, .65), (1, 65, .44), (1.75, 67, .60), (2.75, 69, .90)),
        ((0, 72, 1.2), (1.5, 74, .68), (2.5, 72, .42), (3.25, 67, .46)),
        ((0, 65, .65), (1, 67, .48)), (),
    )
    for bar, root in enumerate((38, 36, 41, 43, 38, 41, 43, 38)):
        start = bar*BAR
        drums(mix, start, bar, rng, last_hit=bar == 7)
        rhythm = ((0, .30), (.75, .19), (1.5, .24), (2, .82), (3.5, .30))
        if bar in (3, 6, 7):
            rhythm = ((0, 1.25),) if bar == 7 else ((0, .75), (1.5, 1.65))
        for beat, length in rhythm:
            power(mix, start + beat*BEAT, root, length*BEAT, .24)
            t = np.arange(round(length*BEAT*SR))/SR
            phase = TAU*ws.freq(root-12)*t
            bass = (np.sin(phase) + .20*np.sin(2*phase)) * ws.envelope(t, length*BEAT, .008, .06)
            place(mix, start + beat*BEAT, bass, .26)
        for beat, pitch, length in calls[bar]:
            note = guitar(pitch, length*BEAT)
            place(mix, start + beat*BEAT, note, .45, -.10)
            place(mix, start + beat*BEAT + .21, note, .10, .62)

    start = 6*BAR + 2*BEAT
    howl = guitar(69, 8*BAR - start - .22, howl=True)
    place(mix, start, howl, .53)
    for delay, level, pan in ((.22, .13, -.65), (.44, .065, .75)):
        place(mix, start + delay, howl, level, pan)
    mix[-round(.23*SR):] *= np.linspace(1, 0, round(.23*SR))[:, None]
    master(mix, path, "After the Last Car")


def press(directory):
    if directory.exists():
        raise FileExistsError(f"choose a fresh directory: {directory}")
    with TemporaryDirectory(dir=directory.parent) as tmp:
        studio = Path(tmp)
        assets = studio / "release"
        assets.mkdir()
        original = studio / "original.mp3"
        render_encore(original)
        key = ChaCha20Poly1305.generate_key()
        nonce = os.urandom(12)
        mp3 = original.read_bytes()
        (assets / "encore.enc").write_bytes(nonce + ChaCha20Poly1305(key).encrypt(nonce, mp3, None))
        render_riff(key, assets / "riff.mp3")
        if encore.recover(assets) != mp3:
            raise ValueError("the pressing did not reproduce the original MP3")
        assets.rename(directory)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    press(parser.parse_args().directory)
