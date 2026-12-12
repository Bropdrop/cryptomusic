# CM-PAY-1 interoperability kit

[cm_pay.py](cm_pay.py) is a standalone Python 3.10+ implementation. It moves 1–210 opaque bytes through one 17.82-second musical phrase. It uses only the standard library. Copy that file alone to inspect a clean WAV or synthesize an unaccompanied carrier.

## Try it offline

Run these commands from the repository root. Only the cross-language tests require Node. They import the existing [JavaScript codec](../../pay/src/sound.js) directly, without an install or build.

```sh
python3 -B adoption/interop/cm_pay.py inspect pay/journey/played.wav
python3 -B adoption/interop/test_interop.py --json
```

The first command reports **180 bytes** with SHA-256 `6168c5a2cce1999761034695e91b2988cac97b11afba91cd5fef3a7bca18fdc1`. This digest covers the recovered bytes. The WAV has a separate file digest. The archive came from a scripted local chain and virtual microphone journey. This check reads only the clean playback file.

Make a new WAV from the printable fixture in [vectors.json](vectors.json). The renderer requires an unused output path.

```sh
work=$(mktemp -d)
printf '%s' 'Hello, four voices!' > "$work/example.bin"
python3 -B adoption/interop/cm_pay.py render "$work/example.bin" "$work/example.wav"
python3 -B adoption/interop/cm_pay.py inspect "$work/example.wav"
```

Both CLI operations print only the profile, size and SHA-256 digests. In Python, `encode(payload: bytes)` returns a WAV as bytes. `decode(wav_bytes)` returns opaque bytes or raises `ValueError`. Use synthetic inputs for development. The waveform is public and reversible. CRC, parity and whitening supply no authentication, authorization or privacy. The kit performs no key handling, transaction processing, submission or network calls.

## What passed

[results.json](results.json) captures tool versions, input hashes and recovered digests. All seven test groups passed with Python 3.12.14 and Node 24.22.3.

| Check | Result |
| --- | --- |
| JavaScript music → Python receiver | 4/4 payloads, 784/784 sounded chords before correction |
| Python carrier → JavaScript receiver | 4/4 payloads by size and SHA-256 |
| Archived playback → Python receiver | 1/1 matches both archived payload digests |
| Correction | Recovered 1 through 14 deterministic byte errors in one word, plus 18 inverted consecutive data chords spanning both words |
| Rejections | One selected 15-byte corruption, invalid sizes, magic, version, padding, CRC, silence, truncation, invalid WAV and wrong sample rate |

The four synthetic fixtures exercise a single zero byte, a 19-byte phrase, 105 bytes crossing the codeword boundary and the 210-byte maximum. The fixed vectors contain hexadecimal input, CRC, parity tails and all 196 chords in playback order, three hexadecimal digits per chord including leading zeros. Chords were frozen from JavaScript-rendered PCM after checking them against the Python encoder. Tests read these fixtures without rewriting them. A new implementation can first match the bytes and chord sequence, then test its own waveform.

Both implementations are from this project. These are software interoperability checks on aligned digital PCM. They provide no independently operated third-party integration, acoustic, phone, reliability or settlement evidence. Python expects the exact sample rate, slot boundaries and duration below. It has no timing search, resampler or room compensation. For microphone acquisition see the [browser transport notes](../../pay/docs/sound.md).

## Wire format

1. Write the four ASCII bytes `CMPY`, version byte `01`, then a one-byte unsigned payload length from 1 to 210. Append the payload and right-pad its field with zero bytes to 210 bytes. The header and field occupy 216 bytes.
2. Compute CRC-32/ISO-HDLC over those 216 bytes (the Python `zlib.crc32` result). Append its four bytes most significant first. Split the resulting 220 bytes at offset 110 into A and B.
3. Encode each half as systematic shortened Reed–Solomon RS(138,110) over GF(256), polynomial `0x11d`, primitive element 2. The generator is monic with roots 2⁰ through 2²⁷ in the field. Treat the first byte as the highest coefficient. Divide the data followed by 28 zeros by the generator, append the 28-byte remainder to the original data, then interleave A0, B0, A1, B1 through A137, B137.
4. Whiten the 276 interleaved bytes. Initialize unsigned 32-bit state `s = 0x534f4e47` once per phrase. For each byte, perform `s ^= s << 13`, then `s ^= s >> 17`, then `s ^= s << 5`. Truncate to 32 bits after each operation and use a logical right shift. XOR the byte with the updated low eight bits.
5. Read the resulting 2,208 bits most significant first into 184 consecutive 12-bit chords. Prefix the 12 synchronization chords `000 541 a82 e43 226 960 467 b75 7c3 cad 14c fbb`.
6. In each chord, index the four pitch rows by successive three-bit groups from **least** significant to most significant. Indices 0 through 7 select MIDI note numbers left to right.

| Chord bits | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2–0 | 67 | 69 | 71 | 72 | 74 | 76 | 77 | 79 |
| 5–3 | 81 | 83 | 84 | 86 | 88 | 89 | 91 | 93 |
| 8–6 | 94 | 95 | 96 | 97 | 98 | 99 | 100 | 101 |
| 11–9 | 102 | 103 | 104 | 105 | 106 | 107 | 108 | 109 |

Use `440 × 2^((midi − 69)/12)` Hz. At 44,100 Hz, each slot lasts 3,969 samples (90 ms). Reserve one leading slot, sound all 196 chords, then reserve one trailing slot. Total length is 785,862 samples, mono signed little-endian PCM16 in WAV. All four tones start together. This renderer uses pure sines with a 5 ms linear attack, holds through 62 ms, releases by 74 ms and leaves the final 16 ms clear. The JavaScript arrangement adds lower instruments and accents, so compare decoded bytes across renderers.

The Python receiver measures the 32 exact pitch frequencies using a Hann-windowed Goertzel bank over the steady part of each aligned chord. It checks the complete preamble, repacks the chord stream, applies the same whitening operation and deinterleaves the words. It uses Peterson–Gorenstein–Zierler correction, with a maximum of 14 unknown byte substitutions per word. Beyond this radius, detection is not guaranteed. Validate the header, length, zero padding and CRC before returning any bytes.
