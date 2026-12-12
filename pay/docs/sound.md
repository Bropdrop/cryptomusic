# How the signed transaction travels

**CM-PAY-1** carries all bytes of a signed Ethereum type-2 transaction in a 17.82-second piece of music. The sender plays the signed bytes directly. The receiver recovers those bytes from the waveform before parsing the network, token, recipient, amount and signature. There is no transaction lookup in the acoustic codec.

The recording is public. Anyone who recovers a valid signed transaction can broadcast that transaction. A changed recipient, hash or amount must fail the separate payment checks. The audio checksum detects corruption and confers no signing authority, confidentiality, proximity assurance, expiry or settlement guarantee. Playback alone moves no funds. An old recording can be replayed, and network state determines whether the transaction can still execute.

## First listening attempt

Use an external speaker and a separate receiving phone. Start in a quiet room, face the speaker toward the microphone and use a comfortable, undistorted level. Tap Listen and grant microphone access. Wait for the listening indicator before starting playback, ideally within a second or two. Keep both pages in the foreground. Play the entire sound. The 25-second listening window leaves 7.18 seconds of theoretical headroom for start delay, sound-system latency and the end of the phrase. Use a fresh capture if the opening was missed. Do not create a replacement payment just to repeat a sound. Follow the payment screen's pending and status instructions before proceeding.

The receiver needs all four voices. A phone call, narrow-band speech codec, competing song, strong echo, automatic audio processing or a substantially changed playback rate can break recovery. Real speaker-to-microphone trials on the requested Motorola and Samsung are pending. The measurements below use no physical path.

## Independent air format

[The codec](../src/sound.js) is dependency-free JavaScript. Both `encode(bytes)` and `decode(samples, rate)` are synchronous. Encoding accepts 1–210 bytes and returns mono `Float32Array` samples at 44,100 Hz. Decoding returns the recovered `Uint8Array` or `null`. It receives neither an expected transaction nor a key. [Browser capture](../src/listen.js) runs decoding in a worker. The fixed-length song is a separate format from the older coupon and research tracks. Their timing and results do not transfer.

Each 90 ms slot plays four simultaneous notes. Each voice selects one of eight tones, yielding 12 bits per slot. A low chord accompaniment and syncopated bass sit beneath the carrier. Notes have a 5 ms attack, a taper ending at 74 ms and a gap to aid timing. Tone selection uses the equal-tempered MIDI convention with A4 at 440 Hz.

| Voice | Bits of 12-bit chord, low bit numbered 0 | MIDI pitches in symbol order |
|---|---|---|
| 1 | 0–2 | 67, 69, 71, 72, 74, 76, 77, 79 |
| 2 | 3–5 | 81, 83, 84, 86, 88, 89, 91, 93 |
| 3 | 6–8 | 94 through 101 |
| 4 | 9–11 | 102 through 109 |

| Field | Cost |
|---|---:|
| ASCII `CMPY`, version 1 and one-byte payload length | 6 bytes |
| Serialized payment and zero fill | 210 bytes |
| Big-endian CRC-32/ISO-HDLC over the preceding 216 bytes | 4 bytes |
| Two shortened RS(138,110) words | 220 data + 56 parity = 276 bytes |
| Body | 2,208 bits ÷ 12 = 184 chord slots |
| Opening reference | 12 slots |
| Lead and tail | 1 slot each |
| Entire frame | 198 × 90 ms = 17.82 s, 785,862 samples |

The useful rate for a 180-byte transaction is 80.8 bits/s including overhead. Two independent systematic Reed–Solomon words use GF(256), primitive polynomial 0x11d and consecutive roots α⁰ through α²⁷ with α = 2. Each corrects up to 14 unknown byte substitutions with correct alignment. This guarantee covers byte counts in each word. It does not imply a fixed duration of recoverable noise.

Split the frame into two consecutive 110-byte blocks. Interleave their encoded bytes A0, B0, A1, B1 and so on. XOR each byte with the low byte after one xorshift32 step (left 13, unsigned right 17, left 5, starting at 0x534f4e47). This public sequence spreads repeated fields across musical pitches. Pack each three consecutive bytes into two 12-bit chords, high bits first. Prefix the hexadecimal reference chords `000 541 a82 e43 226 960 467 b75 7c3 cad 14c fbb`.

### Acquisition

The receiver searches for the reference with 56 ms Hann windows and a 1,024-point FFT. A coarse lock needs at least 32 of the 48 expected tone choices. A periodic fit to the observed amplitude envelope estimates the slot phase and interval across the song. The reader tries nearby timing positions and an optional per-pitch level normalization based on the observed spectrum. It de-interleaves, corrects each block, checks the header, requires zero fill and compares the CRC. Only then does the caller receive the bytes for separate Ethereum validation.

## Measured evidence

From `pay/`, with the locked dependencies installed, run

```sh
node --test tests/sound.test.js
node tests/measure-sound.mjs > /tmp/cryptomusic-sound.json
```

[The archived run](../results/sound.json) used commit `d78c27c`, Node 24.22.3 and a Linux x64 cloud CPU. The [measurement harness](../tests/measure-sound.mjs) signed four local chain 31337 transfers, each 180 bytes, using fresh disposable signers. No signer material or raw signed payment is retained in the results. There was no RPC submission. Two synthetic payloads at 190 and 210 bytes exercise capacity. The report records input hashes, transaction hashes where applicable, transformations, timing, decoded hashes and failures. The transformation seed and synthetic payloads are fixed. Fresh signers intentionally change the four transaction hashes and corresponding waveforms between runs.

The **main digital suite recovered 90 of 96 windows**. Six additional windows per stress condition failed, making **90 exact recoveries across all 120 signal-bearing windows**. No incorrect payload was accepted. These are repeated transformations of six source messages. They do not estimate a physical success rate.

| Digital input | Exact recovery |
|---|---:|
| Clean originals | 6/6 |
| Linear sample-rate conversion to 48 and 16 kHz | 12/12 |
| Gain ×0.02, gain ×4 clipped to full scale, hard ceiling ±0.08 | 18/18 |
| Constant speed and pitch factors 0.98 and 1.02 | 12/12 |
| Speed varying linearly from −0.5% to +0.5% | 6/6 |
| Added white noise at +12, 0 and −6 dB | 18/18 |
| Competing synthetic melody at +12 dB | 6/6 |
| Competing synthetic melody at 0 dB | 0/6 |
| Muted one-second interval, beginning seven seconds into playback | 6/6 |
| Fixed synthetic reflections, filtering and +15 dB noise | 6/6 |
| Extra stress cases, three-second mute, −6 dB melody, 1.05× speed or 1.1-second late start | 0/24 |

Non-original transformations except late starts added seeded pre-roll between 0.51 and 6.05 seconds and 120 ms of trailing silence or interference. Ratios compare RMS signal to RMS interference over the active interval before clipping. The artificial echo condition uses six delayed copies at 24–196 ms plus low- and high-frequency attenuation. It was used while refining the detector, so it provides a regression check only. No calibrated sound pressure or room measurement is implied. Main-suite decoder CPU-host wall times ranged from 19.4 to 152.9 ms. This excludes the audio duration, handset processing, prompts and network time.

The decoder rejected all **16 negative windows totaling 400 seconds**, four each of digital silence, generated noise, a synthesized melody and a constant note. Some controls repeat. Zero observed wrong decodes does not establish a zero false-acceptance rate. [Unit tests](../tests/sound.test.js) also exercise malformed lengths, truncation, severe loss and a splice of different messages. No commercial broadcast, social platform or physical phone claim follows from these tests.
