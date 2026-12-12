"""Offline CM-ID-1 trials using the same streaming decoder as the listener."""
import binascii
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import struct
import subprocess as sp
from tempfile import TemporaryDirectory

import numpy as np
from scipy import signal
from scipy.io import wavfile

import render
from render import CAMPAIGN, HERE, SR
from transport import encode, packet, read, w

SEED = 12092026
OUT = HERE.parent / 'results' / 'audio.json'


def decode_media(path):
    return np.frombuffer(sp.check_output(['ffmpeg', '-v', 'error', '-i', path,
        '-ar', str(SR), '-ac', '1', '-f', 'f32le', '-']), '<f4')


def transcode(temp, path, codec, bitrate, ext, passes):
    for i in range(passes):
        target = temp/f'transcode-{i}.{ext}'
        sp.run(['ffmpeg', '-y', '-v', 'error', '-i', path, '-c:a',
                codec, '-b:a', bitrate, target], check=True)
        path = target
    return decode_media(path)


def overlap(seconds, offset):
    """Independent major-scale mallet phrases intentionally occupy the same octave."""
    x = np.zeros(SR*seconds)
    pitches = (72, 76, 79, 81, 84, 83, 77, 74, 76, 77, 81, 79)
    for n, t in enumerate(np.arange(0, seconds, .26)):
        render.play(x, t, .23, pitches[(n+offset) % len(pitches)], .32, 'lead')
    return x


def mix(signal, bed, db):
    # Signal-to-interference ratio over the complete mono file, then avoid clipping.
    x = signal + bed*np.std(signal)/(np.std(bed)*10**(db/20))
    return x/max(1, np.max(np.abs(x))/.95)


def shifted(x, start):
    n = round(SR * start)
    return x[n:] if n >= 0 else np.pad(x, (-n, 0))


def transforms(temp, seconds, x, rng):
    wav = HERE/f'side-b-{seconds}.wav'
    yield 'gain -40 dB', .01*x, SR
    yield 'gain +12 dB hard clipped', np.clip(10**.6*x, -1, 1), SR
    yield 'linear amplitude ramp 1 to 0.08', x*np.linspace(1, .08, len(x)), SR
    yield '44.1 to 48 kHz', signal.resample_poly(x, 160, 147), 48000
    yield '44.1 to 16 kHz', signal.resample_poly(x, 160, 441), 16000
    for speed in (96, 99, 101, 104):
        yield f'pitch and speed x{speed/100}', signal.resample_poly(x, 100, speed), SR
    yield 'MP3 96k x3', transcode(temp, wav, 'libmp3lame', '96k', 'mp3', 3), SR
    yield 'AAC 96k', transcode(temp, wav, 'aac', '96k', 'm4a', 1), SR
    yield 'Opus 48k', transcode(temp, wav, 'libopus', '48k', 'opus', 1), SR
    beds = {
        'white noise': rng.normal(size=len(x)),
        'TTS conversation': np.resize(decode_media(HERE/'voices'/'conversation.wav'), len(x)),
        'in-band mallet melody': overlap(seconds, 2),
    }
    for label, bed in beds.items():
        for db in (12, 0, -6):
            yield f'{label} SIR {db} dB', mix(x, bed, db), SR


def negatives(rng):
    """60 thirty-second synthetic windows. Deterministic silence is repeated."""
    talk = np.resize(decode_media(HERE/'voices'/'conversation.wav'), 30*SR)
    instrumental = decode_media(HERE/'side-b-30-music.wav')
    for i in range(15):
        yield 'silence', np.zeros(30*SR)
        yield 'white noise', rng.normal(0, .03+.01*i, len(talk)).clip(-1, 1)
        yield 'TTS speech', np.roll(talk, round(i*.23*SR))
        yield 'non-carrier music', mix(instrumental, overlap(30, i), i-7)


def inputs(temp):
    rng = np.random.default_rng(SEED)
    raw = packet(bytes.fromhex(CAMPAIGN))
    ref = temp/'ref.wav'
    w.render(w.bytes_from_symbols(encode(raw)), ref)
    sr, audio = wavfile.read(ref)
    wavfile.write(ref, sr, audio[:sr*15])
    yield 'reference', 'legacy arranger cropped to 15s', decode_media(ref), SR, {}, CAMPAIGN
    for seconds in (15, 30):
        fmt = dict(seconds=seconds)
        wav = HERE/f'side-b-{seconds}.wav'
        x = decode_media(wav)
        assert len(x) == seconds*SR
        yield 'exports', 'WAV', x, SR, fmt, CAMPAIGN
        yield 'exports', 'MP3', decode_media(wav.with_suffix('.mp3')), SR, fmt, CAMPAIGN
        for name, pcm, rate in transforms(temp, seconds, x, rng):
            yield 'transforms', name, pcm, rate, fmt, CAMPAIGN
        times = [-2, 0, .50, 1.7, 1.8, 1.85, 1.9, 2, 5, 10, 14]
        if seconds == 30:
            times += [15, 16.1, 16.2, 16.25, 16.3, 16.4, 17, 20, 25, 29]
        for t in times:
            yield 'offsets', 'grid', shifted(x, t), SR, dict(**fmt, offset=t), CAMPAIGN
        # Paired 30-second comparison. Remove only the second data stem.
        if seconds == 30:
            single = x.copy()
            k = int(15*SR)
            single[k:] -= decode_media(HERE/'side-b-30-data.wav')[k:]
        for t in np.round(rng.uniform(0, seconds, 40), 4):
            args = dict(**fmt, offset=float(t))
            yield 'random', 'master', shifted(x, t), SR, args, CAMPAIGN
            if seconds == 30:
                yield 'ablation', 'second lead muted', shifted(single, t), SR, args, CAMPAIGN
    for name, pcm in negatives(rng):
        yield 'negatives', name, pcm, SR, {}, None
    # Distinguish rejected frames, unrelated valid identifiers and ordinary negatives.
    prefix = bytes([0xFF]) + raw[1:7]
    corrupted = raw[:-1] + bytes([raw[-1] ^ 1])
    unsupported = prefix + binascii.crc_hqx(prefix, 0xffff).to_bytes(2, 'big')
    for name, test, expected in [
            ('invalid CRC', corrupted, None),
            ('unsupported profile', unsupported, None),
            ('valid unregistered ID', packet(bytes.fromhex('DEADBEEF1234')), 'DEADBEEF1234')]:
        yield 'controls', name, render.lead(15, [1.8], test), SR, {}, expected


def run(proc, row):
    group, label, pcm, rate, options, expected = row
    raw = pcm.astype('<f4').tobytes()
    proc.stdin.write(struct.pack('<II', rate, len(raw)))
    proc.stdin.write(raw)
    proc.stdin.flush()
    candidates = json.loads(proc.stdout.readline())
    # Compare only after recovery. Score the first valid candidate, as in receiver.js.
    first = next((c for c in candidates if c['id']), None)
    actual = first['id'] if first else None
    return dict(group=group, label=label, **options, samples=len(pcm), rate=rate,
                sha256_float32le=sha256(raw).hexdigest(), candidates=candidates,
                expected=expected, actual=actual, match=actual == expected,
                incorrect_ids=[c['id'] for c in candidates if c['id'] and c['id'] != expected],
                wrong_registry_match=actual == CAMPAIGN and expected != CAMPAIGN,
                acquisition_s=first['detectedAt'] if first else None)


def summarize(rows):
    durations = [r['acquisition_s'] for r in rows if r['match'] and r['actual']]
    candidates = [c for r in rows for c in r['candidates']]
    return dict(trials=len(rows), matching_expected=sum(r['match'] for r in rows),
                input_seconds=round(sum(r['samples']/r['rate'] for r in rows), 3),
                candidates=len(candidates), rejected=Counter(c['reason'] for c in candidates if not c['id']),
                accepted_ids=sum(bool(c['id']) for c in candidates),
                accepted_windows=sum(bool(r['actual']) for r in rows),
                incorrect_ids=sum(len(r['incorrect_ids']) for r in rows),
                wrong_registry_matches=sum(r['wrong_registry_match'] for r in rows),
                acquisition_min_p50_max_s=np.round(np.percentile(durations, [0, 50, 100]), 3).tolist()
                if durations else None)


def main():
    info = json.loads((HERE/'manifest.json').read_text())
    for name, digest in info['sha256'].items():
        assert sha256((HERE/name).read_bytes()).hexdigest() == digest, f'Modified asset {name}'
    source = [HERE/'trials.py', HERE/'render.py', HERE/'transport.py', HERE/'measure.mjs',
              HERE.parent/'static'/'decoder.mjs', HERE/'manifest.json']
    report = dict(kind='synthetic, no speaker, microphone, user interface or service',
                  git_head=sp.check_output(['git', 'rev-parse', 'HEAD'], cwd=HERE, text=True).strip(),
                  inputs={str(p.relative_to(HERE.parent)):sha256(p.read_bytes()).hexdigest() for p in source},
                  command='python pilot/audio/trials.py', seed=SEED, engine=info['engine'],
                  node=sp.check_output(['node', '-v'], text=True).strip(), chunk=2048,
                  wrong_offers_shown=None, python_reference=[], summary={}, rows=[])
    with TemporaryDirectory() as directory, sp.Popen(
            ['node', HERE/'measure.mjs'], stdin=sp.PIPE, stdout=sp.PIPE) as proc:
        temp = Path(directory)
        for i, row in enumerate(inputs(temp)):
            if i % 25 == 0:
                print(i, row[0], flush=True)
            result = run(proc, row)
            report['rows'].append(result)
            if result['group'] in ('reference', 'exports'):
                path = temp/'pcm.wav'
                wavfile.write(path, row[3], row[2].astype('f'))
                report['python_reference'].append({'trial':i, **read(path)})
        proc.stdin.close()
        if proc.wait() != 0:
            raise RuntimeError('streaming measurement failed')
    rows = report['rows']
    for group in sorted(set(r['group'] for r in rows)):
        subset = [r for r in rows if r['group'] == group]
        report['summary'][group] = summarize(subset)
        for seconds in (15, 30):
            short = [r for r in subset if r.get('seconds') == seconds]
            if short and short != subset:
                report['summary'][f'{group}_{seconds}'] = summarize(short)
    OUT.write_text(json.dumps(report, indent=2)+'\n')
    print(json.dumps(report['summary'], indent=2))
    assert all(r['match'] for r in rows if r['group'] in ('reference','exports','controls'))
    assert all(r['id'] == CAMPAIGN for r in report['python_reference'])
    assert not any(r['incorrect_ids'] for r in rows)


if __name__ == '__main__':
    main()
