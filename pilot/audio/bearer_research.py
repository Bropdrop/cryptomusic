"""CM-HMAC-R1. A PUBLIC laboratory fixture. No operational value or merchant endpoint."""
import argparse
import datetime as dt
from hashlib import sha256
import hmac
import json
from pathlib import Path
import struct
import subprocess as sp
from tempfile import TemporaryDirectory

import numpy as np
from scipy.io import wavfile

import render
from transport import adaptive, rs, w

KEY = b'PUBLIC RESEARCH ONLY - anyone can compute this tag'
TERMS = struct.Struct('>BBBHHI')
PROFILE = 0x31
EPOCH = dt.date(1970, 1, 1)


def tag(data):
    return hmac.digest(KEY, b'CM-HMAC-R1\0' + data, 'sha256')[:16]


def packet():
    days = (dt.date(2027, 1, 1) - EPOCH).days
    body = TERMS.pack(PROFILE, 7, 2, 300, days, 1001)
    return body + tag(body)


def check(raw):
    if len(raw) != 27 or not hmac.compare_digest(raw[-16:], tag(raw[:-16])):
        raise ValueError('invalid demonstration tag')
    version, merchant, offer, cents, days, serial = TERMS.unpack(raw[:-16])
    if version != PROFILE:
        raise ValueError('unexpected profile')
    return dict(merchant_index=merchant, offer_index=offer, cents=cents,
                expires_utc_midnight=str(EPOCH+dt.timedelta(days=days)), shared_serial=serial)


def carrier(raw):
    data = [n for b in raw for n in (b >> 4, b & 15)] + [0]
    words = [rs._encode_block(data[i:i+11]) for i in range(0, 55, 11)]
    sequence = list(w.PREAMBLE) + [n for pair in zip(*words) for n in pair]
    assert len(sequence) == 87
    x = render.backing(30)
    for i, note in enumerate(sequence):
        render.play(x, 1.8 + i*w.SLOT, w.DUR[note & 1], w.PITCH[note >> 1], .18, 'lead')
    return np.int16(30000 * x / np.max(np.abs(x)))


def recover(path):
    body, info = adaptive.decode_audio(path, 75, lambda _: 75)
    words = [rs._decode_block(body[i::5]) for i in range(5)]
    data = [n for word, _ in words for n in word]
    if data[-1]:
        raise ValueError('invalid pad')
    raw = w.bytes_from_symbols(data[:-1])
    return raw, dict(start_s=info['start_seconds'], corrected=sum(n for _, n in words),
                     terms=check(raw))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--wav', help='optional research WAV output')
    args = parser.parse_args()
    expected = packet()
    with TemporaryDirectory() as directory:
        path = args.wav or directory + '/fixture.wav'
        wavfile.write(path, w.SR, carrier(expected))
        decoded, evidence = recover(path)
        assert decoded == expected
        changed = bytearray(decoded)
        changed[4] ^= 1
        try:
            check(changed)
        except ValueError:
            evidence['altered_terms_rejected'] = True
        else:
            raise AssertionError('altered terms accepted')
        evidence.update(profile='CM-HMAC-R1', kind='public synthetic research fixture only',
                        command='python pilot/audio/bearer_research.py', bytes=len(decoded),
                        revision=sp.check_output(['git', 'rev-parse', 'HEAD'], cwd=render.HERE,
                                                 text=True).strip(),
                        reserved_s=26.25, packet_hex=decoded.hex(),
                        wav_sha256=sha256(Path(path).read_bytes()).hexdigest())
        print(json.dumps(evidence, indent=2))



if __name__ == '__main__':
    main()
