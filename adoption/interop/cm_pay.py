"""Independent CM-PAY-1 codec for clean, slot-aligned WAVs. Python 3.10+."""

import argparse
from array import array
from functools import lru_cache
import hashlib
import io
import json
import math
from pathlib import Path
import sys
import wave
from zlib import crc32

RATE = 44100
SLOT = 3969
COUNT = 196
SAMPLES = (COUNT + 2) * SLOT
SYNC = (0x000, 0x541, 0xA82, 0xE43, 0x226, 0x960,
        0x467, 0xB75, 0x7C3, 0xCAD, 0x14C, 0xFBB)
PITCHES = ((67, 69, 71, 72, 74, 76, 77, 79),
           (81, 83, 84, 86, 88, 89, 91, 93),
           tuple(range(94, 102)), tuple(range(102, 110)))
MAGIC = b"CMPY\x01"


def mul(a, b):
    """Polynomial multiplication in GF(256), with shift-and-reduce."""
    result = 0
    while b:
        if b & 1:
            result ^= a
        b >>= 1
        a <<= 1
        if a & 256:
            a ^= 0x11D
    return result


def power(a, n):
    result = 1
    while n:
        if n & 1:
            result = mul(result, a)
        a = mul(a, a)
        n >>= 1
    return result


def evaluate(poly, x):
    y = 0
    for c in poly:
        y = mul(y, x) ^ c
    return y


ROOTS = tuple(power(2, i) for i in range(28))


def protect(data):
    if len(data) != 110:
        raise ValueError("Expected one 110-byte block.")
    g = [1]
    for root in ROOTS:
        g = [a ^ mul(root, b) for a, b in zip(g + [0], [0] + g)]
    w = bytearray(data) + bytes(28)
    for i in range(110):
        factor = w[i]
        for j, c in enumerate(g):
            w[i + j] ^= mul(factor, c)
    return bytes(data) + bytes(w[-28:])


def solve(matrix, rhs):
    """Gauss-Jordan elimination over the same field. Skip singular systems."""
    n = len(rhs)
    rows = [r + [v] for r, v in zip(matrix, rhs)]
    for j in range(n):
        pivot = next((k for k in range(j, n) if rows[k][j]), None)
        if pivot is None:
            return None
        rows[j], rows[pivot] = rows[pivot], rows[j]
        scale = power(rows[j][j], 254)
        rows[j] = [mul(scale, x) for x in rows[j]]
        for i, row in enumerate(rows):
            if i != j and row[j]:
                rows[i] = [x ^ mul(row[j], y) for x, y in zip(row, rows[j])]
    return [row[-1] for row in rows]


def recover(word):
    """Peterson-Gorenstein-Zierler decoder, at most 14 byte substitutions."""
    if len(word) != 138:
        raise ValueError("Expected one 138-byte word.")
    s = [evaluate(word, x) for x in ROOTS]
    if not any(s):
        return bytes(word[:110])
    sites = [power(2, 137 - p) for p in range(138)]
    for v in range(1, 15):
        # S_i = sum(e_j * X_j**i). Solve the recurrence for the monic
        # degree-v polynomial whose roots X_j identify the damaged bytes.
        c = solve([s[i:i + v] for i in range(v)], s[v:2 * v])
        if c is None:
            continue
        poly = [1] + c[::-1]
        positions = [i for i, x in enumerate(sites) if evaluate(poly, x) == 0]
        if len(positions) != v:
            continue
        amplitudes = solve([[power(sites[p], i) for p in positions]
                            for i in range(v)], s[:v])
        if amplitudes is None:
            continue
        fixed = bytearray(word)
        for p, delta in zip(positions, amplitudes):
            fixed[p] ^= delta
        if protect(fixed[:110]) == fixed:
            return bytes(fixed[:110])
    raise ValueError("Uncorrectable codeword.")


def whiten(stream):
    state = 0x534F4E47
    for b in stream:
        state ^= (state << 13) & 0xFFFFFFFF
        state ^= state >> 17
        state ^= (state << 5) & 0xFFFFFFFF
        yield b ^ (state & 255)


def frame(payload):
    if not isinstance(payload, bytes) or not 1 <= len(payload) <= 210:
        raise ValueError("Supply 1 to 210 bytes.")
    data = MAGIC + bytes([len(payload)]) + payload.ljust(210, b"\0")
    return data + crc32(data).to_bytes(4, "big")


def chords(data):
    """Map a complete 220-byte frame to the 196 sounded slots."""
    pairs = zip(protect(data[:110]), protect(data[110:]))
    packed = bytes(whiten(b for pair in pairs for b in pair))
    bits = int.from_bytes(packed, "big")
    return SYNC + tuple((bits >> shift) & 4095 for shift in range(2196, -1, -12))


def unpack(notes):
    notes = tuple(notes)
    if len(notes) != COUNT or notes[:12] != SYNC:
        raise ValueError("Missing CM-PAY-1 preamble or incomplete frame.")
    bits = 0
    for note in notes[12:]:
        if not 0 <= note < 4096:
            raise ValueError("Invalid chord.")
        bits = (bits << 12) | note
    interleaved = bytes(whiten(bits.to_bytes(276, "big")))
    data = recover(interleaved[::2]) + recover(interleaved[1::2])
    n = data[5]
    if data[:5] != MAGIC or not 1 <= n <= 210 or any(data[6 + n:216]):
        raise ValueError("Invalid header, length or padding.")
    if crc32(data[:216]) != int.from_bytes(data[216:], "big"):
        raise ValueError("CRC mismatch.")
    return data[6:6 + n]


def frequency(midi):
    return 440 * 2 ** ((midi - 69) / 12)


@lru_cache(maxsize=32)
def tone(band, index):
    # Independent unaccompanied carrier. No additional instruments or accents.
    omega = math.tau * frequency(PITCHES[band][index]) / RATE
    peak = (7000, 5200, 3500, 2400)[band]
    samples = array("h")
    for i in range(SLOT):
        ms = i * 1000 / RATE
        gain = min(1, ms / 5, max(0, (74 - ms) / 12))
        samples.append(round(peak * gain * math.sin(omega * i)))
    return samples


def wav(pcm):
    if len(pcm) != 2 * SAMPLES:
        raise ValueError("Wrong PCM length.")
    stream = io.BytesIO()
    with wave.open(stream, "wb") as w:
        w.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        w.writeframes(pcm)
    return stream.getvalue()


def encode(payload):
    """Return a complete mono WAV as bytes."""
    silence = array("h", [0]) * SLOT
    pcm = silence[:]
    for note in chords(frame(payload)):
        voices = [tone(b, (note >> (3 * b)) & 7) for b in range(4)]
        pcm.extend(map(sum, zip(*voices)))
    pcm.extend(silence)
    if sys.byteorder != "little":
        pcm.byteswap()
    return wav(pcm.tobytes())


def read_pcm(blob):
    try:
        with wave.open(io.BytesIO(blob), "rb") as w:
            if w.getparams()[:4] != (1, 2, RATE, SAMPLES):
                raise ValueError("Expected aligned 17.82 s mono PCM16 at 44100 Hz.")
            data = w.readframes(SAMPLES)
    except (wave.Error, EOFError) as exc:
        raise ValueError("Invalid WAV.") from exc
    if len(data) != 2 * SAMPLES:
        raise ValueError("Truncated PCM.")
    return data


def goertzel(window, coefficient):
    last = prev = 0.0
    for sample in window:
        last, prev = sample + coefficient * last - prev, last
    return last * last + prev * prev - coefficient * last * prev


def analyse(blob):
    """Goertzel bank on the steady portion of each known slot."""
    samples = array("h", read_pcm(blob))
    if sys.byteorder != "little":
        samples.byteswap()
    hann = [.5 - .5 * math.cos(math.tau * i / 599) for i in range(600)]
    banks = [[2 * math.cos(math.tau * frequency(m) * 4 / RATE) for m in band]
             for band in PITCHES]
    notes = []
    for slot in range(1, COUNT + 1):
        start = SLOT * slot + 330
        window = [x * h for x, h in zip(samples[start:start + 2400:4], hann)]
        note = 0
        for band, coeffs in enumerate(banks):
            energies = [goertzel(window, k) for k in coeffs]
            note |= energies.index(max(energies)) << (3 * band)
        notes.append(note)
    return tuple(notes)


def decode(blob):
    """Return opaque bytes or raise ValueError. Never interprets payloads."""
    return unpack(analyse(blob))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="mode", required=True)
    commands.add_parser("inspect").add_argument("wav", type=Path)
    render = commands.add_parser("render")
    render.add_argument("input", type=Path, help="Synthetic binary fixture")
    render.add_argument("output", type=Path, help="New WAV path")
    args = parser.parse_args()
    try:
        if args.mode == "inspect":
            blob = args.wav.read_bytes()
            payload = decode(blob)
        else:
            with args.input.open("rb") as f:
                payload = f.read(211)
            blob = encode(payload)
            with args.output.open("xb") as f:
                f.write(blob)
        print(json.dumps(dict(profile="CM-PAY-1", payload_bytes=len(payload),
                              payload_sha256=hashlib.sha256(payload).hexdigest(),
                              wav_sha256=hashlib.sha256(blob).hexdigest())))
    except (ValueError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
