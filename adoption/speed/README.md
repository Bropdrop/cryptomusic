# Where does the handoff time go?

**The current phrase lasts 17.82 seconds** for every supported payload. The cloud CPU spent tens of milliseconds per codec call in this run. A handset still needs measurement. Keep CM-PAY-1 unchanged pending physical and usability evidence.

## Reproduce the digital benchmark

Run `node adoption/speed/bench.mjs` from the repository root on Node 24.22.3. No installation, signing or RPC access is required. [Results and input hashes](results.json) cover Linux x64, Intel Xeon Platinum 8573C, four CPUs available, using the [existing codec](../../pay/src/sound.js) at `ec6134c`.

| Operation | Exact / calls | Thread CPU p50 / p95 (ms) | CPU range (ms) | Wall p50 / p95 (ms) | Wall range (ms) |
|---|---:|---:|---:|---:|---:|
| Encode | 100/100 | 71.89 / 106.82 | 62.21–115.59 | 71.85 / 110.80 | 63.23–118.72 |
| Decode | 100/100 | 23.98 / 29.03 | 19.78–40.46 | 23.70 / 29.08 | 19.69–48.16 |

One [public playback file](../../pay/journey/played.wav) supplied every repetition. An initial untimed decode supplied the 180 encoder input bytes. Score each recovery by length and SHA-256 against the archive **after** decoding. Check every re-encoded PCM16 sample against the file. Ten warmups per operation had zero failures. Measure 100 serial calls each, nearest-rank percentiles. Thread CPU includes user and system time. Wall time includes scheduling delays. Timings vary with host load.

File I/O, sample conversion and scoring were outside both timers. Playback duration is 785,862 samples ÷ 44,100 Hz. No sound was played. Permission, device startup, retries, review, network and settlement were unmeasured. These loops cannot estimate a physical recovery rate or end-to-end latency.

## Alternative timing budgets

[Framing](../../pay/docs/sound.md) uses six header bytes, four CRC bytes and two 28-byte parity tails. Each word corrects up to 14 byte substitutions when aligned. Total slots = 12 reference + 2 guards + ceil((payload field + 66) × 8 / 12).

| Design | Payload bytes | Field bytes | Slots × ms | Seconds | Tradeoff |
|---|---:|---:|---:|---:|---|
| CM-PAY-1 | 181 or 210 | 210 | 198 × 90 | 17.82 | Fixed size |
| Remove zero fill | 181 | 181 | 179 × 90 | 16.11 | New block sizes and four alignment bits |
| Shorter slots | 181 or 210 | 210 | 198 × 75 | 14.85 | Less timing margin |
| Both changes | 181 | 181 | 179 × 75 | 13.425 | Both risks |

Only the first row exists. A variable format needs unambiguous length acquisition. Shorter slots need new timing and tone tests.

Adding a 1,088-byte [ML-KEM-768 ciphertext](https://doi.org/10.6028/NIST.FIPS.203) alone gives 1,269 or 1,298 bytes. Either needs at least seven fixed phrases, **124.74 seconds** before any reassembly metadata, authenticated encryption overhead, pauses or retries. CM-PAY-1 supports neither fragmentation nor a key exchange.

## Proposed decision gates

1. Apply the [physical and safety gates](../PILOT.md) first. A missed opening or unreliable recovery warrants capture and alignment work before faster tones.
2. In the proposed 20 camera-off audio assignments, separately time prompts, start delay, uninterrupted playback, processing and review. Count switches and abandonments. Address permission, coordination and review friction first if they dominate.
3. Try a separately versioned shorter profile only if playback takes over half the elapsed time for at least 11/20 assignments and at least 3/20 participants independently identify waiting for the phrase as a barrier. Keep missing observations in the denominator. Compare both profiles on fresh matched devices and stimuli, including failures, before changing any default.
