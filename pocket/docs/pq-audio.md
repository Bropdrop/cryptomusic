# CM-PC-AIR-2 · musical research transport

This is a **new** profile. Its original 11-bar score at 120 BPM combines a bass line, syncopated chords, a call and response melody and synthesized percussion. An audible higher band carries bytes. The implementation and evidence here are separate from the 12 December 26.88-second research record and the standard Pocket Change PWA's 17.82-second [CM-PAY-1](audio.md) channel.

A complete **4,626-byte encrypted authorization** takes **22.00 seconds** of audio. The signed 4,781-byte request can take another 22.00 seconds over this channel. The [local Anvil rehearsal](../results/pq-demo.json) uses a separate pipe to deliver the signed request, applies this transport to the forward response and returns the merchant report by QR. The [audio tests](../results/pq-audio.json) separately exercise both the request and the response as WAVs. No duration here includes human review, prior identity enrollment, signing, device setup, shipment to the chain or finality.

## Integration

From a module in `pocket/` import [music.mjs](../pq/music.mjs). The application must select the intended profile explicitly. Reject failed decoding and failed authentication without changing profile or authorizing a new operation.

~~~js
import { encode, decode } from './pq/music.mjs'

// The wallet has already reviewed, approved and sealed this exact operation.
const { samples, rate } = encode(envelope)
// Deliver mono PCM to the other endpoint. It gets no expected bytes.
const bytes = decode(receivedSamples, receivedRate)
if (!bytes) throw Error('Replay the complete recording.')
const verified = session.open(bytes)
~~~

The [security adapter](../pq/secure.mjs) authenticates the intended session and checks signatures. The musical layer accepts arbitrary 1–5,120 byte Uint8Arrays including Node Buffers. It exports mono Float32Array samples at 48 kHz. The decoder takes finite mono Float32Array samples, 21–32 seconds, 12–96 kHz integer sample rate. It returns a new Uint8Array or null. These bounds guard resource use. Only specific rates and transformations have been measured.

A public session label and parity protect against assembly errors. They carry no signing or spending authority. The same envelope produces the same song, so recordings can be recognized and linked. A copy can be relayed. Never treat a decoded authorization or a returned status as proof of settlement. Retain the verified request, same approved authorization and any recorded submission outcome across retries.

## Framing and reassembly

Use big-endian values. Each message fills 32 indexed records with up to 160 consecutive payload bytes per record. The last records can have zero-length content. Pad unused bytes with zero. The profile exports `split(payload)` to produce the protected words and `assemble(words)` to check and reconstruct them.

| Word byte range, inclusive | Meaning |
|---|---|
| 0–3 | ASCII `CMA2` |
| 4–11 | First eight bytes of SHA-256 of the full message, used only as a public assembly label |
| 12–13 | Index from 0 to 31, then count 32 |
| 14–15 | Total application bytes from 1 to 5,120 |
| 16–17 | Bytes used in this fragment from 0 to 160 |
| 18 | Reserved, zero |
| 19–178 | Content and zero padding |
| 179–182 | CRC-32/ISO-HDLC over bytes 0–178 |
| 183–254 | Reed–Solomon parity |

The 23-byte framing overhead reported per fragment includes its four-byte CRC. A 4,626-byte response adds 494 bytes of fill, 736 bytes of framing and 2,304 bytes of parity. The resulting 8,160 protected bytes also fit the 4,781-byte request with 339 fill bytes.

Reed–Solomon routines are adapted from the repository's [PAY-001 code](../../pay/src/sound.js). Each systematic RS(255,183) word uses GF(256), polynomial 0x11d and consecutive roots α⁰ through α⁷¹. It can correct up to 36 erroneous bytes per aligned word. No particular time span of signal loss is guaranteed. Reject missing or inconsistent words. Reordered words and at most eight additional identical duplicates may be reassembled in one call. Require corrected CRC, index, count, total length, per-word length, padding and a consistent session label. Verify the reconstructed message's public label before returning bytes. No fragments are carried across decode calls.

## Modulation

1. Interleave by columns. In column `c`, the byte in position `j` comes from word `(j+7*c)%32`. Apply public xorshift32 whitening with seed `0x43a219d1`, left 13, unsigned right 17 and left 5, using the low byte after each update.
2. Each 50 ms symbol contains 80 tones, each representing a two-bit phase change. Use FFT bins 60, 62, …, 218 of a 2,048-point transform at 48 kHz. The occupied range is 1,406.25–5,109.375 Hz. Rotate logical tone `q` to physical index `(q+13*t)%80` in symbol `t`. Read dibits most significant first. Map 00, 01, 11 and 10 to changes of 0°, 90°, 180° and 270°. Compare the current tone with the preceding phase on the same physical bin.
3. Eight blocks each contain one reference and 51 data symbols. Thus 408 × 20 bytes equals 8,160 bytes. Each symbol has a 352-sample cyclic prefix and 96-sample edge ramps. The receiver samples a centered transform window. The data section including references lasts 20.8 seconds.
4. Add a 0.6-second interval on each side. Insert a 48 ms rising sweep from 1.4 to 5.2 kHz starting at 0.2 and 21.6 seconds. Quadrature correlation finds the markers. Their separation estimates a constant clock ratio for interpolation. The complete song contains 1,056,000 samples and occupies 2,112,044 bytes as canonical PCM16 WAV.

## Measurements and limits

After installing the locked Pocket dependencies, use Node 24 with native post-quantum support. The second command also needs FFmpeg with libmp3lame and AAC. It writes a new result file from fresh temporary accounts and keys.

~~~sh
node --test pocket/test/pq-audio.test.mjs
POCKET_PQ_AUDIO=1 node --test pocket/test/pq-audio.test.mjs
~~~

[The test](../test/pq-audio.test.mjs) signed two fresh requests and two corresponding local EIP-3009 operations. It applied the CM-PC-PQ-2 protection and round-tripped actual PCM16 WAV bytes. Both requests verified and both responses opened with the expected authorization ID. Source hashes, input and output digests and per-window timings are in the [machine-readable report](../results/pq-audio.json). It stores no signing key, plaintext authorization or raw message.

| Digital transformation | Exact / attempted |
|---|---:|
| Clean PCM16 WAV | 4/4 |
| Two seconds of lead and one of trailing silence | 4/4 |
| Linear conversion to 44.1 kHz or 16 kHz | 8/8 |
| Gain ×0.02 | 4/4 |
| Speed and pitch ×0.98 or ×1.02 | 8/8 |
| One delayed copy at 12.5 ms with gain 0.30 | 4/4 |
| Uniform noise at +12 dB or 0 dB SNR | 4/4 and 0/4 |
| Hard clipping at ±0.16 or ±0.04 | 4/4 and 0/4 |
| Muted interval from second five, lasting one or three seconds | 4/4 and 0/4 |
| Missing first or last 500 ms | 0/8 |
| FFmpeg MP3 128k or AAC 128k | 8/8 |
| FFmpeg AAC 32k | 0/4 |
| **Total** | **52/76 exact, 24 misses, 0 incorrect** |

All three additional negative windows (silence, noise and a tone, 66 seconds total) were rejected. Noise ratios use full-track RMS before clipping. The four clean recordings took 277–343 ms each to render and 76–102 ms to decode on the recorded host. These are software processing times. They omit the 22 seconds of playback. The tests cover repeated manipulations of four messages, local codecs and a single static echo model. Real distribution services, acoustic performance, Android integration of this new profile and physical field reliability remain unverified.
