#!/usr/bin/env python3
"""Replay 001 and 002 recovery trials with known plaintext and deterministic audio transforms."""
import argparse
from contextlib import contextmanager
from fractions import Fraction
import hashlib
import importlib.metadata
import importlib.util
import json
from pathlib import Path
import platform
import shutil
import subprocess
import tempfile

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
import numpy as np
from scipy import signal
from scipy.io import wavfile

import adaptive
import codec_v2
import wolfsonic as ws

ROOT = Path(__file__).resolve().parent
RATE = 16000
BASE_SOURCE_HASH = 'fd59aa48bdbf03a61341a5b0aef7af8c8faa1c41633c63b5de1458ab17145ae6'
BASE_PUBLIC_KEY_HASH = '5da0a24466c7b2b8577d33bd8e590adb89ff324a13128ba5e0cbac46e977dbd2'
CONTROL_KEY = hashlib.sha256(b'WOLFSONIC-002 PUBLIC repeatable validation fixtures').digest()
CONTROL_MESSAGES = (b'', 'Signal reçu 🐺'.encode())


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_mono(path):
    sr, samples = wavfile.read(path)
    if samples.dtype != np.int16:
        raise ValueError('validation input must be signed 16-bit PCM')
    audio = samples.astype(float) / 32768
    if audio.ndim == 2:
        audio = audio.mean(axis=1)
    ratio = Fraction(RATE, sr)
    return signal.resample_poly(audio, ratio.numerator, ratio.denominator)


def write_pcm(path, audio):
    wavfile.write(path, RATE, np.rint(np.clip(audio, -1, 32767 / 32768) * 32768).astype(np.int16))


def playback_rate(audio, rate):
    """Change both pitch and speed. rate > 1 makes a shorter, higher recording."""
    ratio = 1 / Fraction(str(rate))
    return signal.resample_poly(audio, ratio.numerator, ratio.denominator)


def variable_rate(audio, profile):
    """Interpolate the source at a varying playback rate; preserve a monotonic sample map."""
    output_time = np.arange(int(np.ceil(len(audio) / 0.95))) / RATE
    if profile == 'sine':
        velocity = 1.0 + 0.02 * np.sin(2 * np.pi * output_time / 9.0)
    elif profile == 'ramp':
        fraction = np.minimum(output_time / (len(audio) / RATE), 1.0)
        velocity = 0.98 + 0.04 * fraction
    else:
        raise ValueError('unknown test profile')
    source_position = np.cumsum(velocity) - velocity[0]
    positions = source_position[source_position < len(audio) - 1]
    return np.interp(positions, np.arange(len(audio)), audio)


def tempo_only(source, destination, factor):
    subprocess.run(['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
                    '-i', str(source), '-af', f'atempo={factor}', '-ac', '1', '-ar', str(RATE),
                    '-c:a', 'pcm_s16le', str(destination)], check=True)


def noisy_room(audio, seed):
    # A deterministic synthetic response. White-noise RMS is measured over the
    # filtered waveform before the lead-in is added, and peak normalization avoids clipping.
    dry = signal.sosfilt(signal.butter(3, [220, 3400], btype='bandpass', fs=RATE, output='sos'), audio)
    wet = dry.copy()
    for delay, gain in ((0.032, 0.27), (0.079, 0.15), (0.143, 0.08)):
        lag = round(delay * RATE)
        wet[lag:] += gain * dry[:-lag]
    rng = np.random.default_rng(seed)
    noise = rng.normal(size=len(wet))
    noise *= np.sqrt(np.mean(wet**2) / np.mean(noise**2)) * 10 ** (-12 / 20)
    mixed = wet + noise
    mixed /= max(1.0, np.max(np.abs(mixed)) / 0.9)
    return np.pad(mixed, (round(1.2 * RATE), 0))


def overwrite_notes(audio, data, indexes):
    """Replace full acoustic slots with different pitched notes using an independent sine synth."""
    out = audio.copy()
    for i in indexes:
        nibble = data[i] ^ 6  # Different pitch, same short/long bit.
        sec = ws.LEAD_IN + (len(ws.PREAMBLE) + i) * ws.SLOT
        start = round(sec * RATE)
        stop = round((sec + ws.SLOT) * RATE)
        out[start:stop] = 0.0
        duration = ws.DUR[nibble & 1]
        t = np.arange(round(duration * RATE)) / RATE
        envelope = np.minimum(t / 0.008, 1.0) * np.clip((duration - t) / 0.017, 0, 1)
        tone = np.sin(2 * np.pi * ws.freq(ws.PITCH[nibble >> 1]) * t)
        out[start:start + len(t)] = 0.22 * envelope * tone
    return out


def mute_slots(audio, indexes):
    out = audio.copy()
    for i in indexes:
        sec = ws.LEAD_IN + (len(ws.PREAMBLE) + i) * ws.SLOT
        out[round(sec * RATE):round((sec + ws.SLOT) * RATE)] = 0
    return out


def control_frame(case, plaintext):
    # Restricted to these two public fixtures; deterministic vectors aid independent replay.
    if case not in range(len(CONTROL_MESSAGES)) or plaintext != CONTROL_MESSAGES[case]:
        raise ValueError('invalid public fixture')
    nonce = b'WS02-test-' + case.to_bytes(2, 'big')
    header = ws.MAGIC + (len(plaintext) + 16).to_bytes(2, 'big')
    return header + nonce + ChaCha20Poly1305(CONTROL_KEY).encrypt(nonce, plaintext, header)


def v1_adaptive(path):
    def length(head):
        return ws.frame_size(ws.bytes_from_symbols(head)) * 2
    data, info = adaptive.decode_audio(path, 10, length)
    return ws.bytes_from_symbols(data), info


def v2_audio(path, reference=None):
    data, sync_info = adaptive.decode_audio(path, codec_v2.HEADER_SYMBOLS, codec_v2.encoded_symbol_count)
    frame, correction_info = codec_v2.decode_frame(data)
    info = {'timing': sync_info, 'correction': correction_info}
    if reference is not None:
        if len(data) != len(reference):
            raise AssertionError('wrong outer frame length')
        info['raw_nibble_differences'] = sum(int(a != b) for a, b in zip(data, reference))
    return frame, info


def v2_midi(path):
    frame, correction_info = codec_v2.decode_frame(codec_v2.read_midi_symbols(path))
    return frame, {'correction': correction_info}


def trial(rows, suite, name, method, path, receive, key, frame, message, expectation, transform=None):
    record = {'suite': suite, 'condition': name, 'receiver': method, 'expectation': expectation,
              'input_sha256': digest(path.read_bytes()), 'expected_inner_sha256': digest(frame)}
    if transform is not None:
        record['transform'] = transform
    try:
        decoded, metrics = receive(path)
        record['received_inner_sha256'] = digest(decoded)
        record['metrics'] = metrics
        plaintext = ws.unseal(decoded, key)
        record['outcome'] = 'exact' if decoded == frame and plaintext == message else 'authenticated_other'
    except (ValueError, InvalidTag) as exc:
        record['outcome'] = 'rejected'
        record['rejection'] = type(exc).__name__
        if str(exc):
            record['reason'] = str(exc)
    if expectation == 'observe':
        record['meets_expectation'] = record['outcome'] != 'authenticated_other'
    elif expectation == 'tag_rejection':
        record['meets_expectation'] = record.get('rejection') == 'InvalidTag'
    else:
        record['meets_expectation'] = record['outcome'] == expectation
    rows.append(record)
    print(f"{'OK' if record['meets_expectation'] else 'FAIL'} {suite}/{name} [{method}] {record['outcome']}", flush=True)
    return record


@contextmanager
def working_wav():
    with tempfile.TemporaryDirectory(prefix='wolfsonic-002-validation-') as folder:
        yield Path(folder) / 'capture.wav'


def run_baseline(folder, rows):
    folder = folder.resolve()
    if digest((folder / 'wolfsonic.py').read_bytes()) != BASE_SOURCE_HASH:
        raise ValueError('archived 001 source differs from the reference ZIP')
    spec = importlib.util.spec_from_file_location('archived_wolfsonic', folder / 'wolfsonic.py')
    legacy = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(legacy)
    public = legacy.load_key(folder / 'signing_public_key.hex')
    if digest(public) != BASE_PUBLIC_KEY_HASH:
        raise ValueError('archived release signing key differs from the pinned value')
    manifest = legacy.verify_manifest(folder, public)
    frame = legacy.read_midi(folder / 'cipher_no_1.mid')
    if digest(frame) != manifest['frame_sha256']:
        raise ValueError('001 MIDI reference frame hash mismatch')
    key = legacy.load_key(folder / 'demo_key.hex')
    message = b'Freedom through mathematics'
    if legacy.unseal(frame, key) != message:
        raise ValueError('unexpected 001 reference plaintext')
    source = folder / 'cipher_no_1.wav'
    mono = read_mono(source)

    def both(name, path, transform, old='observe'):
        trial(rows, '001', name, 'fixed', path, lambda p: (legacy.read_audio(p), {}), key,
              frame, message, old, transform)
        trial(rows, '001', name, 'adaptive', path, v1_adaptive, key, frame, message, 'exact', transform)

    with working_wav() as path:
        both('archived_stereo', source, 'original signed file', old='exact')
        # 001 used a 101/100 length multiplier on the original stereo, including its 16-bit write.
        sr, stereo = wavfile.read(source)
        stretched = signal.resample_poly(stereo.astype(float) / 32768, 101, 100, axis=0)
        wavfile.write(path, sr, np.int16(np.clip(stretched, -1, 1) * 32767))
        both('original_101_over_100_stretch', path, 'original 001 test, 1.01× duration, pitch follows rate',
             old='rejected')
        for rate in (0.95, 0.99, 1.01, 1.05):
            write_pcm(path, playback_rate(mono, rate))
            both(f'playback_{rate:.2f}', path, f'16 kHz mono, constant playback rate {rate:.2f}×')
        for rate in (0.97, 1.03):
            tempo_only(source, path, rate)
            both(f'tempo_{rate:.2f}', path, f'FFmpeg atempo {rate:.2f}×, mono, 16 kHz')
        for profile in ('ramp', 'sine'):
            write_pcm(path, variable_rate(mono, profile))
            both('drift_' + profile, path, 'rate ramp 0.98× to 1.02×' if profile == 'ramp'
                 else 'rate oscillates at ±2%, 9 second period')
        write_pcm(path, noisy_room(variable_rate(mono, 'sine'), 20261208))
        both('room_noise_drift', path, '±2% sinusoidal rate, 220–3400 Hz, 3 echoes, 12 dB SNR, 1.2 s added silence; seed 20261208')
    return {'signed_files_verified': sorted(manifest['files']), 'signer_fingerprint_sha256': digest(public),
            'source_code_sha256': digest((folder / 'wolfsonic.py').read_bytes()), 'inner_sha256': digest(frame)}


def run_release(folder, rows):
    midi = folder / 'cipher_no_2.mid'
    source = folder / 'cipher_no_2.wav'
    key = ws.load_key(folder / 'demo_key.hex')
    message = b'We howl in harmony.'
    frame, _ = v2_midi(midi)
    if ws.unseal(frame, key) != message:
        raise ValueError('unexpected 002 demonstration plaintext')
    data = list(codec_v2.encode_frame(frame))
    mono = read_mono(source)
    receive = lambda p: v2_audio(p, data)
    trial(rows, '002', 'clean_midi', 'adaptive+RS', midi, v2_midi, key, frame, message, 'exact')
    trial(rows, '002', 'clean_wav', 'adaptive+RS', source, receive, key, frame, message, 'exact')
    bad_key = bytes([key[0] ^ 1]) + key[1:]
    trial(rows, '002', 'wrong_key', 'adaptive+RS', source, receive, bad_key, frame, message, 'tag_rejection')

    header = codec_v2.HEADER_SYMBOLS
    blocks = (len(data) - header) // 15
    with working_wav() as path:
        duration_indexes = list(range(header + 3, header + 3 + 2 * blocks))
        write_pcm(path, overwrite_notes(mono, data, duration_indexes))
        row = trial(rows, '002', 'two_symbols_per_body_block', 'adaptive+RS', path, receive, key, frame,
                    message, 'exact', f'{len(duration_indexes)} consecutive audio slots replaced with different pitches')
        if row['outcome'] == 'exact' and row['metrics']['raw_nibble_differences'] != len(duration_indexes):
            row['meets_expectation'] = False
            row['reason'] = 'receiver did not observe the intended number of symbol substitutions'

        erased = list(range(header + 2, header + 2 + blocks))
        write_pcm(path, mute_slots(mono, erased))
        trial(rows, '002', 'body_dropout', 'adaptive+RS', path, receive, key, frame, message, 'exact',
              f'{len(erased)} entire consecutive audio slots silenced, including accompaniment')

        indexes = [header + 1 + col * blocks for col in range(3)]
        write_pcm(path, overwrite_notes(mono, data, indexes))
        trial(rows, '002', 'three_errors_one_block', 'adaptive+RS', path, receive, key, frame, message,
              'rejected', f'three acoustically substituted pitches in one body block at post-preamble indexes {indexes}')
        write_pcm(path, overwrite_notes(mono, data, [0, 3]))
        trial(rows, '002', 'two_header_errors', 'adaptive+RS', path, receive, key, frame, message,
              'exact', 'two acoustically substituted header pitches')
        write_pcm(path, noisy_room(variable_rate(mono, 'sine'), 20261209))
        trial(rows, '002', 'room_noise_drift', 'adaptive+RS', path, receive, key, frame, message, 'exact',
              '±2% sinusoidal rate, 220–3400 Hz, 3 echoes, 12 dB SNR, 1.2 s added silence; seed 20261209')
        write_pcm(path, mono[:len(mono)//2])
        trial(rows, '002', 'truncated_audio', 'adaptive+RS', path, receive, key, frame, message,
              'rejected', 'second half removed')
        write_pcm(path, np.zeros(12 * RATE))
        trial(rows, '002', 'silence', 'adaptive+RS', path, receive, key, frame, message, 'rejected')
        counterfeit = bytearray(frame)
        counterfeit[17] ^= 0x20
        midi_altered = path.with_suffix('.mid')
        codec_v2.write_media(bytes(counterfeit), midi_altered, path)
        trial(rows, '002', 'valid_fec_bad_tag_wav', 'adaptive+RS', path, v2_audio, key, frame, message,
              'tag_rejection', 'one ciphertext bit flipped before correct outer error-correction symbols were regenerated')
        trial(rows, '002', 'valid_fec_bad_tag_midi', 'adaptive+RS', midi_altered, v2_midi, key, frame,
              message, 'tag_rejection', 'same freshly encoded altered ciphertext in MIDI')
    return {'inner_sha256': digest(frame), 'carrier_body_codewords': blocks, 'post_preamble_symbols': len(data)}


def run_controls(rows):
    with working_wav() as path:
        midi = path.with_suffix('.mid')
        for case, message in enumerate(CONTROL_MESSAGES):
            frame = control_frame(case, message)
            codec_v2.write_media(frame, midi, path)
            trial(rows, 'vectors', f'vector_{case}_midi', 'adaptive+RS', midi, v2_midi, CONTROL_KEY,
                  frame, message, 'exact', 'deterministic public AEAD test vector')
            mono = read_mono(path)
            rate = (0.95, 1.05)[case]
            write_pcm(path, noisy_room(playback_rate(mono, rate), 90 + case))
            trial(rows, 'vectors', f'vector_{case}_wav', 'adaptive+RS', path, v2_audio, CONTROL_KEY,
                  frame, message, 'exact',
                  f'{len(message)} payload bytes, playback rate {rate}×, simulated room, 12 dB SNR; seed {90+case}')


def json_value(value):
    if isinstance(value, np.generic):
        return value.item()
    if isinstance(value, np.ndarray):
        return value.tolist()
    raise TypeError(type(value).__name__)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline', type=Path, default=ROOT / 'baseline',
                        help='extracted original 001 package (contains signed WAV and original source)')
    parser.add_argument('--release', type=Path, default=ROOT / 'demo', help='directory containing 002 demo')
    parser.add_argument('--suite', choices=('all', 'baseline', 'release', 'vectors'), default='all')
    parser.add_argument('--output', type=Path, help='JSON destination (defaults to a suite-specific file under evidence)')
    args = parser.parse_args()
    if args.suite in ('all', 'baseline') and shutil.which('ffmpeg') is None:
        parser.error('ffmpeg is required for the baseline tempo tests')
    rows = []
    report = {'suite': args.suite, 'results': rows, 'environment': {
        'python': platform.python_version(), 'packages': {
            k: importlib.metadata.version(k) for k in ('numpy', 'scipy', 'mido', 'cryptography')},
        'ffmpeg': (subprocess.check_output(['ffmpeg', '-version'], text=True).splitlines()[0]
                   if shutil.which('ffmpeg') else None)}}
    if args.suite in ('baseline', 'all'):
        report['001_reference'] = run_baseline(args.baseline, rows)
    if args.suite in ('release', 'all'):
        report['002_reference'] = run_release(args.release, rows)
    if args.suite in ('vectors', 'all'):
        run_controls(rows)
    report['summary'] = {'trials': len(rows), 'met_expectation': sum(r['meets_expectation'] for r in rows),
                         'unexpected_authenticated_outputs': sum(r['outcome'] == 'authenticated_other' for r in rows)}
    output_name = 'validation_results.json' if args.suite == 'all' else f'validation_{args.suite}.json'
    output = args.output or ROOT / 'evidence' / output_name
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, indent=2, default=json_value, allow_nan=False) + '\n')
    print(json.dumps(report['summary']))
    return int(any(not r['meets_expectation'] for r in rows))


if __name__ == '__main__':
    raise SystemExit(main())
