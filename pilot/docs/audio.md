# Flip the Cup • audio engineering notes

Play the [30-second invitation](../audio/side-b-30.mp3) over a separate speaker. Open the listener first and grant microphone access. The opening spoken line asks for an action. The second pass makes room for someone who takes that action during the ad. The [15-second cut](../audio/side-b-15.mp3) works best with an audience already waiting. Both point at the same fictional Side B counter placement. The identifier cannot distinguish these two edits, the person, the source speaker or how much of an ad they heard.

## Build and inspect

From the repository root in the activated Python 3.12 environment with `pilot/requirements.lock`, Node 24 and FFmpeg with libmp3lame, AAC and libopus installed, run

```sh
python pilot/audio/check_release.py
python pilot/audio/render.py
python pilot/audio/transport.py pilot/audio/side-b-15.wav pilot/audio/side-b-30.wav
OPENBLAS_NUM_THREADS=1 python pilot/audio/trials.py
```

The [manifest](../audio/manifest.json) records SHA-256 for every take and master, copy, sample counts, packet, cues and tools. The mono 16-bit, 44.1 kHz WAVs are exactly 661,500 and 1,323,000 samples. The music, voice and data WAV stems sum sample-for-sample at unity. MP3 encoders add delay and padding, so some containers report longer durations. Gapless decoding in the tested FFmpeg build restores the original sample counts. A second render reproduced all ten music, data, voice and final files byte for byte here. Check the hashes on a different build before relying on byte identity.

### What is in the music

An original electric-piano groove at 100 BPM moves through Dm9, G13, Cmaj9, Am9, Fmaj9 and G13. The high wooden chime plays the public packet. Its attack and release encode part of each note. A bass answer, staggered keys and brushed offbeats sit below or above the chime band. The arrangement leaves a midrange opening in the voice and ducks the backing under each line. This is a mono counter mix. Original synthesis in [render.py](../audio/render.py) uses no sampled songs, third-party instrument loops or customer recordings.

Original English ad copy and unrelated test speech were rendered locally using the [Kokoro ONNX model and af_heart voice](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) distributed under [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0). The model weights are external. Included generated takes allow offline rendering without a speech model. The [offline transcription check](../results/audio-copy.json) recovered the listen instruction and the coffee/oatcake offer on both MP3s, with the brand transcribed as “Sidebeat Coffee” and “brewed” rendered as the homophone “brood”. Human comprehension remains unmeasured.

To repeat the optional voice synthesis and speech check separately, use these commands from the project root. Downloads are checked against fixed SHA-256 values in the scripts before inference. No audio is transmitted. The generator writes new takes, so work in a clean scratch checkout. CPU kernels can change samples across machines.

```sh
T=$(mktemp -d)
python -m venv "$T/voice"
"$T/voice/bin/pip" install -r pilot/audio/voice.lock
base=https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main
for file in onnx/model_quantized.onnx voices/af_heart.bin tokenizer.json
do
  curl -fsSL "$base/$file" -o "$T/$(basename "$file")"
done
"$T/voice/bin/python" pilot/audio/voice.py "$T"

python -m venv "$T/asr"
"$T/asr/bin/pip" install -r pilot/audio/asr.lock
curl -fsSL https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin -o "$T/base.en.bin"
"$T/asr/bin/python" pilot/audio/check_copy.py "$T/base.en.bin"
```

## Air format and provenance

JINGLE-001's supplied report and lab files were unavailable in this checkout. **CM-ID-1** reconstructs the stated capacity using the existing WOLFSONIC alphabet, preamble, clock and RS functions. Profile, checksumming, symbol packing and guard allocation below are specified choices for this pilot. Bit-for-bit compatibility with absent JINGLE-001 recordings is unverified. Existing 001/002 readers, signed assets and tests are unchanged.

Each 300 ms slot encodes a high-to-low four-bit symbol. Its upper three bits select MIDI 72, 74, 76, 77, 79, 81, 83 or 84. Its low bit chooses 120 ms or 240 ms. A 12-symbol public preamble `0 f 4 b 6 9 2 d 8 7 a 5` precedes column-interleaved systematic RS(15,11) words in GF(16), primitive polynomial x⁴+x+1, roots 2¹ through 2⁴. Each word corrects at most two substituted notes under correct alignment. There is no 002 variable-length header.

The nine-byte test vector `11 53 b1 0c 0f fe e1 fa 0d` consists of profile 0x11, six public ID bytes and CRC-16/CCITT-FALSE over those seven bytes (polynomial 0x1021, initial 0xffff, no reflection, no final XOR, big endian). Place high nibbles first, append four zero nibbles on the right, encode two 11-symbol words, then send word A column 0, word B column 0, A column 1 and so on. Reject wrong profile, nonzero padding, uncorrectable words and failed CRC. Anyone can compute a CRC. Only the service can decide whether the ID selects a registered offer and whether to issue a reservation.

| Framing calculation | Bytes | Data nibbles + fill | Whole RS words | Preamble + protected notes | Reserved time |
|---|---:|---:|---:|---:|---:|
| Public campaign invitation | 9 | 18 + 4 | 2 | 12 + 30 | 12.75 s |
| Shared HMAC bearer, research | 27 | 54 + 1 | 5 | 12 + 75 | 26.25 s |
| Ed25519 profile, capacity only | 75 | 150 + 4 | 14 | 12 + 210 | 66.75 s |

Reserved time includes 150 ms after the slots. One invitation occupies 1.80–14.55 s. Two occupy 1.80–14.55 and 16.20–28.95 s, leaving 4.50 s for pickup, gap and release. Repetition increases opportunities to hear an invitation. It creates no additional entitlement.

The historical 30-second shared-key bearer research profile fits only narrow, fixed terms. Broadcasting it broadcasts the same spendable serial to everyone. A verifier with the shared key can also create vouchers. Offline verification has no authoritative spent ledger, current stock or revocation view, so isolated tills can accept the same serial. Shipped keys and seeds are public research fixtures. The flagship listener accepts only its identifier format, and the merchant service spends individual server-issued reservations online. The earlier Deals by Sound 5.28-second FSK overlay has different framing and no measurement here carries over to it.

The separate Python-only [CM-HMAC-R1 experiment](../audio/bearer_research.py) reconstructs that capacity with an explicitly new format. Run `python pilot/audio/bearer_research.py --wav /tmp/research.wav` to write the 30-second track. In network order, one byte each identifies profile 0x31, merchant and offer. Two unsigned 16-bit fields give CAD cents and expiry day since 1970-01-01 UTC. A 32-bit shared serial and 16-byte prefix of HMAC-SHA-256 over `CM-HMAC-R1`, a zero byte and the 11-byte body complete the packet. The [single synthetic replay](../results/audio-bearer.json) recovered serial 1001 without corrections and rejected manually changed terms under the same tag. It verifies packet integrity only, with a deliberately public key, no time enforcement and no spending service. There is no evidence of wire compatibility with the unavailable HMAC track.

## Measured results

The [machine-readable trials](../results/audio.json) include 262 distinct test cases grouped by purpose at commit `c5d5797`. This revision states “regular or large brewed coffee” in both masters. The prior trial run remains in branch history at `09fbb3f` with all earlier failures. Results below use only the new masters. Decode before scoring. The Node harness feeds the production streaming decoder float PCM in 2,048-sample blocks and continues after the first valid frame to count duplicates. It receives no expected answer. A fresh decoder starts each case. The Python cross-check uses the original adaptive DSP on the legacy arranger render and all four exports. It returns one recovery per file and may lock on either repetition. None needed RS edits.

| Synthetic stimulus | Correct windows / attempted | Observation |
|---|---:|---|
| 15 s reference arrangement with CM-ID-1 | 1/1 | Preamble at 0.30 s |
| Final WAV and MP3, both lengths | 4/4 | 6/6 frames, first valid ID at 14.72 s |
| 15 s transformed | 19/21 | Both failures with overlapping melody |
| 30 s transformed | 19/21 | Both failures with overlapping melody |
| 15 s offset grid | 6/11 | Latest successful tested start 1.85 s |
| 30 s offset grid | 15/21 | Latest successful tested start 16.25 s |
| Uniform random offsets, 15 s | 7/40 | All six with a full frame plus one clipped preamble |
| Uniform random offsets, 30 s | 27/40 | All 27 with a full frame remaining recovered |
| Same 40 offsets with second 30 s lead muted | 3/40 | Repetition enabled 24 additional recoveries |
| Synthetic negative windows | 60/60 quiet rejections | 1,800 s, zero candidates, zero accepted |
| Deliberate packet controls | 3/3 expected outcomes | One CRC reject, one profile reject, one unregistered ID recovered |

Counts are per window, with expected outcomes for controls. Across all groups there were 134 frame candidates. One failed correction, one failed CRC and one failed profile. All 131 accepted frames matched the expected packet ID, including the unrelated test identifier. Incorrect IDs and wrong matches to the single registered ID were both zero. This runner has no display or service. Wrong offers shown are explicitly unmeasured here. See [browser evidence](../results/receiver-browser.json) for a separate virtual microphone run measuring actual display latency on localhost. Physical wrong offers are pending.

### When to listen

Request microphone access **before** pressing play. On a 35 s listening clock, aiming for 0–2 seconds before the opening line leaves time for both frames. Starting two seconds before playback produced an ID after 16.72 s of input. Starting at the opening produced one after 14.72 s. At +2 s the short cut missed, and the 30 s ad required another 26.89 s. At +10 s the 30 s ad required another 18.90 s. At +16.20 s it required another 12.68 s. The grid missed at +1.90 s for the short cut and +16.30 s for the long cut and later. A few missing opening samples were tolerated in clean tests. Plan around the complete frame boundaries of +1.80 and +16.20 s.

On successful random starts, median input to first ID was 13.65 s for the short spot and 20.11 s for the long one. Those quantities describe samples consumed, excluding permission, processing backlog, network, resolution and display time. The random draws are seeded, uniform over each entire master and intentionally include starts too late to succeed. The clean full-frame opportunity by timing alone is 1.8/15 or 16.2/30. A run of 40 draws need not match those fractions. No percentages here predict customer behaviour.

### What the stress tests mean

For each master, gain −40 dB, +12 dB with hard clipping, a linear amplitude ramp to 0.08, polyphase conversion to 48 or 16 kHz, pitch-changing speed factors 0.96, 0.99, 1.01 and 1.04, FFmpeg AAC 96 kb/s, Opus 48 kb/s and three successive MP3 encodes at 96 kb/s all recovered. These are local codec paths. No social platform, broadcast chain, physical room or handset was tested by this script.

Additive beds used whole-signal standard deviation ratios of +12, 0 and −6 dB before peak normalization. White noise and synthetic conversation each passed all six windows. At −6 dB speech interference, both cuts needed four corrections in the first frame. In the 30 s cut the second frame failed correction. An intentional competing melody in the carrier octave defeated both lengths at 0 and −6 dB. Avoid playing over another music bed.

Negative controls comprise 15 thirty-second windows each of silence, white noise, rotated synthetic speech and non-carrier instrumental mixes. They reuse source material and include identical silence, so they are neither independent field observations nor a basis for a false-positive guarantee. Preserve the separate field protocol and count late starts and negative windows independently.

### Browser verification

Run `python pilot/audio/check_release.py` for a non-destructive [isolated rebuild](../results/audio-release.json) against the committed release, then `node pilot/audio/customer_path.mjs` after installing the pilot web dependencies. Set `PYTHON` to the application's Python interpreter and `CHROMIUM` to the browser binary if they differ from `.venv/bin/python` and `/usr/bin/chromium`.

The [two virtual inputs](../results/audio-browser.json) went through Listen and the microphone API on a headless 360 × 800 Chromium viewport. The program supplied digital WAVs to the fake device and granted permission automatically. An unregistered, CRC-valid ID reached the registry and displayed no offer. The full 30-second master produced the correct Side B offer in 15.299 seconds from initiating the automated tap. The app recorded 14.724 seconds from starting input to showing terms. The operator then attested to the fictional coffee purchase. The demo dashboard and export recorded one redemption and CAD 3.50 settled. Zero wrong offers appeared across the two cases. These timings omit human entry and permission friction.

### Separate short-format experiment

The 20.11 s median among successful random starts on the repeated ad justified a bounded experiment. **CM-ID-2X** assigns profile 0x12 to a 150 ms slot with 60/120 ms notes, retaining the 9-byte ID and CRC structure, two interleaved RS words and the original pitch alphabet. Before synthesis, 12 preamble + 18 data + 4 pad + 8 check symbols gave 42 slots × 0.150 s = 6.30 s plus a 75 ms guard, or **6.375 s**. This exceeds five seconds even for an invitation.

Run `OPENBLAS_NUM_THREADS=1 python pilot/audio/short_research.py`. The [research-only test](../results/audio-short.json) mixes the opening eight seconds of the ad's backing and voice with the faster lead. Five identifiers include four seeded alternatives with randomized lead start. This offline receiver uses 40 ms Hann projections, a 5 ms search grid and a fixed nominal pitch and clock. It has no payload hint. There is no support in the production listener.

Across 35 positive synthetic inputs it recovered 15. Clean PCM and 128 kb/s MP3 each recovered 3/5. White interference yielded 5/5, synthetic conversation 3/5 and competing music 0/5, all at 0 dB. The five white-noise successes despite two clean misses indicate unstable acquisition in this small set. Speed shifts of ±1% recovered 1/10. There were no wrong IDs and no accepts on three negatives. Timing and receiver strategy both changed, so this cannot isolate the effect of slot length alone. **Keep CM-ID-1.** No short bearer capability follows from these measurements.
