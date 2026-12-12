"""CM-ID-1 reference codec. No campaign registry, key, or expected answer here."""
import binascii
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import adaptive
import codec_v2 as rs
import wolfsonic as w

PROFILE = 0x11
RESERVED = 12.75


def packet(identifier):
    if len(identifier) != 6:
        raise ValueError('identifier must occupy six bytes')
    prefix = bytes([PROFILE]) + identifier
    return prefix + binascii.crc_hqx(prefix, 0xffff).to_bytes(2, 'big')


def encode(raw):
    if len(raw) != 9:
        raise ValueError('expected nine bytes')
    data = [n for b in raw for n in (b >> 4, b & 15)] + [0] * 4
    words = [rs._encode_block(data[i:i+11]) for i in (0, 11)]
    return [n for column in zip(*words) for n in column]


def verify(symbols):
    if len(symbols) != 30:
        raise ValueError('incorrect symbol count')
    a, left = rs._decode_block(symbols[::2])
    b, right = rs._decode_block(symbols[1::2])
    raw = w.bytes_from_symbols(a + b)
    if any(raw[9:]) or raw[:9] != packet(raw[1:7]):
        raise ValueError('profile, CRC or padding mismatch')
    return raw[1:7].hex().upper(), left + right


def read(path):
    # Single recovery, for checking individual frames against the legacy DSP.
    symbols, info = adaptive.decode_audio(path, 30, lambda _: 30, max_sync_seconds=35)
    identifier, edits = verify(symbols)
    return dict(id=identifier, edits=edits, start=info['start_seconds'])


if __name__ == '__main__':
    for path in sys.argv[1:]:
        print(path, read(path))
