"""WOLFSONIC-002 outer framing, error correction and musical arrangement.

Each nibble is one audible note. RS(15,11) operates in GF(16) using
x^4+x+1 and generator roots alpha^1 through alpha^4, alpha=2. The first
15 notes after the synchronization preamble form an independent header.
Body codewords are interleaved column-first across the entire message.
"""
from functools import lru_cache
from itertools import combinations
from operator import index

import two_factor
import wolfsonic as original


HEADER_SYMBOLS = 15
DATA_SYMBOLS = 11
CODE_SYMBOLS = 15
HEADER_MAGIC = (5, 7, 5, 3, 0, 2)
MAX_MESSAGE_BYTES = 96
MIN_INNER_BYTES = 33
MAX_INNER_BYTES = MIN_INNER_BYTES + MAX_MESSAGE_BYTES


def _field_product(a, b):
    product = 0
    while b:
        if b & 1:
            product ^= a
        b >>= 1
        a <<= 1
        if a & 16:
            a ^= 0x13
    return product


_MUL = tuple(tuple(_field_product(a, b) for b in range(16)) for a in range(16))
_ROOTS = (2, 4, 8, 3)


def _generator():
    coefficients = [1]
    for root in _ROOTS:
        result = [0] * (len(coefficients) + 1)
        for i, coefficient in enumerate(coefficients):
            result[i] ^= coefficient
            result[i + 1] ^= _MUL[coefficient][root]
        coefficients = result
    return coefficients


_GENERATOR = _generator()


def _nibbles(values):
    result = [index(v) for v in values]
    if any(v < 0 or v > 15 for v in result):
        raise ValueError('carrier symbol outside nibble alphabet')
    return result


def _encode_block(data):
    if len(data) != DATA_SYMBOLS:
        raise ValueError('RS data block must have 11 symbols')
    remainder = list(data) + [0] * (CODE_SYMBOLS - DATA_SYMBOLS)
    for i in range(DATA_SYMBOLS):
        factor = _MUL[remainder[i]]
        for j, coefficient in enumerate(_GENERATOR):
            remainder[i + j] ^= factor[coefficient]
    return list(data) + remainder[DATA_SYMBOLS:]


def _syndrome(word):
    packed = 0
    for root in _ROOTS:
        products = _MUL[root]
        value = 0
        for symbol in word:
            value = products[value] ^ symbol
        packed = (packed << 4) | value
    return packed


@lru_cache(maxsize=1)
def _corrections():
    """Map syndromes to the unique one- or two-symbol error of that syndrome."""
    table = {}
    sites = []
    for pos in range(CODE_SYMBOLS):
        singles = []
        for delta in range(1, 16):
            word = [0] * CODE_SYMBOLS
            word[pos] = delta
            syndrome = _syndrome(word)
            edit = (pos, delta)
            singles.append((syndrome, edit))
            table[syndrome] = (edit,)
        sites.append(singles)
    for left, right in combinations(sites, 2):
        for first, edit1 in left:
            for second, edit2 in right:
                table[first ^ second] = (edit1, edit2)
    return table


def _decode_block(word):
    if len(word) != CODE_SYMBOLS:
        raise ValueError('RS codeword must have 15 symbols')
    syndrome = _syndrome(word)
    if syndrome == 0:
        return word[:DATA_SYMBOLS], 0
    edits = _corrections().get(syndrome)
    if edits is None:
        raise ValueError('uncorrectable Reed-Solomon codeword')
    corrected = list(word)
    for position, delta in edits:
        corrected[position] ^= delta
    return corrected[:DATA_SYMBOLS], len(edits)


def _validate_inner(frame):
    if not MIN_INNER_BYTES <= len(frame) <= MAX_INNER_BYTES:
        raise ValueError('v2 payload must be at most 96 bytes')
    expected = two_factor.frame_size(frame) if frame.startswith(two_factor.MAGIC) else original.frame_size(frame[:5])
    if len(frame) != expected:
        raise ValueError('inner frame length mismatch')


def _blocks_for(frame_bytes):
    return (2 * frame_bytes + DATA_SYMBOLS - 1) // DATA_SYMBOLS


def _read_header(symbols):
    data, edits = _decode_block(_nibbles(symbols))
    if tuple(data[:6]) != HEADER_MAGIC or data[10] != 0:
        raise ValueError('invalid v2 outer header')
    frame_bytes = int.from_bytes(original.bytes_from_symbols(data[6:10]), 'big')
    if not MIN_INNER_BYTES <= frame_bytes <= MAX_INNER_BYTES:
        raise ValueError('v2 inner frame length outside supported bounds')
    return frame_bytes, edits


def _padded_carrier_size(frame_bytes):
    encoded = HEADER_SYMBOLS + _blocks_for(frame_bytes) * CODE_SYMBOLS
    return encoded + encoded % 2


def encoded_symbol_count(header_nibbles):
    """Read the protected 15-symbol header; return size after preamble, including fill."""
    frame_bytes, _ = _read_header(header_nibbles)
    return _padded_carrier_size(frame_bytes)


def encode_frame(inner_frame):
    """Encode an existing authenticated-encryption frame into post-preamble nibbles."""
    _validate_inner(inner_frame)
    frame_bytes = len(inner_frame)
    length = [(frame_bytes >> shift) & 15 for shift in (12, 8, 4, 0)]
    header = _encode_block([*HEADER_MAGIC, *length, 0])
    data = [v for byte in inner_frame for v in (byte >> 4, byte & 15)]
    data.extend([0] * (-len(data) % DATA_SYMBOLS))
    words = [_encode_block(data[i:i + DATA_SYMBOLS]) for i in range(0, len(data), DATA_SYMBOLS)]
    body = [note for column in zip(*words) for note in column]
    outer = header + body
    if len(outer) % 2:
        outer.append(0)  # Transport fill for byte-based synthesis; carries no data.
    return outer


def decode_frame(nibbles):
    """Correct the carrier and return inner frame + stats. Caller must unseal before release."""
    outer = _nibbles(nibbles)
    frame_bytes, header_edits = _read_header(outer[:HEADER_SYMBOLS])
    if len(outer) != _padded_carrier_size(frame_bytes):
        raise ValueError('v2 carrier length mismatch')
    blocks = _blocks_for(frame_bytes)
    body = outer[HEADER_SYMBOLS:HEADER_SYMBOLS + blocks * CODE_SYMBOLS]
    data = []
    edits = []
    for block_index in range(blocks):
        word = body[block_index::blocks]
        corrected, count = _decode_block(word)
        data.extend(corrected)
        edits.append(count)
    if any(data[2 * frame_bytes:]):
        raise ValueError('nonzero RS data padding')
    inner = original.bytes_from_symbols(data[:2 * frame_bytes])
    _validate_inner(inner)
    stats = {
        'body_blocks': blocks,
        'header_corrections': header_edits,
        'body_corrections': sum(edits),
        'corrected_symbols': header_edits + sum(edits),
        'body_blocks_corrected': sum(count > 0 for count in edits),
    }
    return inner, stats


def _arrangement(note_count):
    """Eight bars, with a sparse opening and low-register answer phrases."""
    harmony = (
        (45, (52, 55, 59, 60)),   # Am9
        (41, (52, 53, 57, 60)),   # Fmaj7
        (36, (50, 52, 55, 59)),   # Cmaj9
        (43, (50, 52, 55, 59)),   # G6
        (38, (52, 53, 57, 60)),   # Dm9
        (41, (52, 53, 57, 60)),   # Fmaj7
        (43, (50, 55, 57, 60)),   # Gsus4(add9)
        (36, (52, 55, 57, 60)),   # C6
    )
    bars = (note_count + 7) // 8
    for bar in range(bars):
        root, chord = harmony[bar % len(harmony)]
        if bar == bars - 1:
            root, chord = harmony[-1]
        start = bar * 8
        for pitch in chord:
            yield start, 7.7, pitch, 41, 1
        bass = ((0, root), (4, root + 7)) if bar % 2 == 0 else ((0, root), (3, root + 12), (6, root + 7))
        for beat, pitch in bass:
            yield start + beat, 1.35, pitch, 61 if beat == 0 else 52, 2
        pattern = ((1, 0), (3, 2), (5, 1), (7, 3)) if bar % 2 == 0 else ((0, 3), (2, 2), (3, 1), (5, 2), (6, 0))
        for beat, degree in pattern:
            yield start + beat, 0.75, chord[degree], 46 if beat in (1, 5) else 37, 3


def write_symbols(nibbles, midi_path=None, wav_path=None):
    """Render supplied post-preamble notes, including deliberately changed test notes."""
    if midi_path is None and wav_path is None:
        raise ValueError('request a MIDI or WAV output')
    packed = original.bytes_from_symbols(_nibbles(nibbles))
    if midi_path is not None:
        original.make_midi(packed, midi_path, accompaniment=_arrangement, title='WOLFSONIC-002 | The Returning Howl')
    if wav_path is not None:
        original.render(packed, wav_path, accompaniment=_arrangement)


def write_media(inner_frame, midi_path=None, wav_path=None):
    write_symbols(encode_frame(inner_frame), midi_path, wav_path)


def read_midi_symbols(path):
    symbols = original.read_midi_carrier(path)
    preamble = len(original.PREAMBLE)
    if tuple(symbols[:preamble]) != original.PREAMBLE:
        raise ValueError('MIDI preamble mismatch')
    return symbols[preamble:]
