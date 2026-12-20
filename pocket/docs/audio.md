# Pocket Change · delivery through sound and QR

A single checkout has three signed messages. Each fits one musical phrase or one QR. **Three full phrases take 53.46 seconds of playback.** The payer can instead scan the request, play the same signed authorization and scan the merchant’s report. That leaves 17.82 seconds of playback plus scanning, review, processing and settlement time. No human checkout or physical timing has been measured.

For an interrupted phrase, replay the entire existing packet or show **its** QR. Keep the original invoice and authorization ID. Never sign again to change channels.

## What travels

[The wire format](wire.md) defines the binary messages. The original [CM-PAY-1 codec](../../pay/src/sound.js) transports the bytes unchanged. Each of these is a complete offline message in the context of the existing order. To interpret an authorization the merchant must still have its own request. To verify a report the payer needs the request and authorization. No link lookup, remote payload fetch or preloaded signature is used.

| Direction | CM-PC-1 payload | Zero padding | QR text | QR modules | Music |
|---|---:|---:|---:|---:|---:|
| Merchant → payer, signed request | 142 B | 68 B | 194 characters | 57 × 57 | 17.82 s |
| Payer → merchant, signed authorization | 121 B | 89 B | 166 characters | 53 × 53 | 17.82 s |
| Merchant → payer, signed report | 182 B | 28 B | 247 characters | 61 × 61 | 17.82 s |

The acoustic frame uses a 6-byte header, 210-byte padded slot and 4-byte CRC. Two interleaved RS(138,110) codewords add 56 parity bytes. A full frame holds 184 data chords, 12 reference chords and two silent guard slots. The receiver locates the preamble, reassembles the four simultaneous tone choices per symbol, deinterleaves and corrects the two words, checks framing, zero padding and CRC, then releases the candidate. The application verifies signatures and invoice association separately. A failed attempt cannot contribute fragments to a later attempt. [Full air specification](../../pay/docs/sound.md).

The sender exports 785,862 mono samples at 44.1 kHz, **1,571,768 bytes** in PCM16 WAV. The file contains the same synthesized signal used by playback, quantized to 16 bits. It contains no payment metadata. QR text is ASCII `PC1.` followed by the canonical unpadded Base64url encoding of exactly the wire bytes. Use QR byte mode, error correction M and a four-module white border. The scanner and text importer never navigate arbitrary content.

All three channels are public. A nearby observer could copy messages. Limit recording, QR display, file access and clipboard use accordingly. Neither CRC nor a QR scan authenticates a person, proves proximity or prevents double spending. The account and token enforce payment authorization and nonce consumption.

## Integrate

Bundle [transport.js](../src/transport.js), [listen-worker.js](../src/listen-worker.js) and [input-worklet.js](../src/input-worklet.js) as three ES module entry points in the same directory. Cache them together. The repository [server](../server.mjs) includes this configuration. Serve over trusted HTTPS on a phone, and permit same-origin workers, microphone and camera. Use visible controls and one active operation per tab.

* `play(hex, opts)`, `wav(hex)`, `qrText(hex)` and `qrSvg(hex)` take the same immutable hex string or byte array. WAV returns a Blob and QR returns text or scalable SVG. Playback resolves only after the audio source ends.
* `listen(opts)`, `scanQR({video, ...opts})`, `readAudio(file, opts)` and `readQR(file, opts)` return promises of bytes. `parseQR(text)` is synchronous. Treat the result as untrusted. Pass it through the wire parser for the expected step and the **stored** order. Display success only after storage confirms that step.
* Call from a user gesture. Use `opts.onStart({rate, seconds, settings})` and `opts.onProgress(elapsedSeconds, maxSeconds, rms)` for visible state. Camera has no sample rate. `stop()` and `opts.signal` cancel. Exit, backgrounding or starting a different operation also releases the active devices. Cancellation discards partial audio. An authorization can remain executable following a stop.
* The microphone window is bounded to 25 seconds with up to five seconds more for final decoding after release. Start listening before playback. Wait for readiness and start the sender within one or two seconds. Camera scanning is bounded to 30 seconds. A pending permission request also times out after 30 seconds. A late stream is immediately closed.
* Local WAV import accepts 16-bit uncompressed RIFF, mono or stereo, 11–96 kHz and at most 25 seconds. Images must be supported JPEG or PNG up to 20 megapixels, maximum 8,192 pixels per side. Each file has a 12 MiB cap. Processing stays on the device. Provide `opts.onRecording(blob)` only for an explicitly consented [field test](field.md). This opt-in makes the receiver’s available microphone samples, including a failed window, available as local PCM16 WAV. Keep them private.

## Evidence

Run from the checkout root after `npm ci --prefix pocket`. Set `CHROMIUM` for paths other than `/usr/bin/chromium`.

~~~sh
node --test pocket/test/audio.test.mjs
node pocket/test/audio-measure.mjs
node pocket/test/audio-browser.mjs
~~~

The [digital run](../results/audio.json) generated five pairs of disposable local wallets. Each pair created a fresh request, EIP-3009 authorization and signed **captured** acknowledgement. No transaction was submitted in this measurement. Timing starts from fresh in-memory ethers signers. Stored key unlocking, network calls, human review and camera alignment are outside these timings. New keys and signatures produce new packet hashes and timings every run. The decoder received only PCM and rate. The harness compared outputs after decoding.

| Digital transformation | Exact / tested |
|---|---:|
| Clean exported PCM16 | 15/15 |
| Linear conversion to 48 kHz with 2 seconds of lead, or 16 kHz | 30/30 |
| Six seconds of leading silence | 15/15 |
| Gain ×0.02 or gain ×4 clipped to ±1 | 30/30 |
| Uniform noise or synthetic competing melody at +12 dB | 30/30 |
| Same melody at 0 dB | 0/15 |
| Constant speed and pitch ×1.02 | 15/15 |
| One second muted at 7 seconds | 15/15 |
| Three seconds muted at 7 seconds | 0/15 |
| Listening one second late | 0/15 |
| Stopped after 14 seconds | 0/15 |
| **Total** | **150/210 exact, 60 misses, 0 wrong** |

Noise ratios use full-track RMS before clipping. No physical acoustic calibration was performed. Eight additional 25-second negative windows (200 seconds total) yielded zero candidates across silence, uniform noise, a single tone and a synthetic melody. Some controls repeat. These counts cannot establish a field success rate or a zero false-acceptance rate.

The clean WAV path and QR raster path each returned **15/15** exact messages with valid signatures. After each 14-second truncation, the original packet also recovered through QR in all **15/15** cases using the same signature. These were controlled fallback tests with no automatic acoustic retries. The QR comparison uses five pixels per module, a white border, the actual packet text and jsQR. It omits optical and screen effects.

| Host computation | n | Median | Upper observation |
|---|---:|---:|---:|
| Generate both disposable accounts | 5 | 14.59 ms | 94.83 ms |
| Merchant sign and validate request | 5 | 5.01 ms | 13.77 ms |
| Payer sign and validate approval | 5 | 11.02 ms | 29.74 ms |
| Merchant sign and validate returned status | 5 | 15.16 ms | 31.56 ms |
| Render WAV | 15 | 125.00 ms | 189.36 ms |
| Decode clean PCM | 15 | 39.95 ms | 66.17 ms |
| Render QR raster | 15 | 22.10 ms | 52.98 ms |
| Read QR raster | 15 | 24.60 ms | 89.38 ms |

The reported nearest-rank p95 is the maximum at these sample sizes. Timings vary by hardware and host load. Playback duration dominates acoustic computation. Scan positioning and user timing still need physical trials. Use [the field protocol](field.md) to compare complete checkouts.

The separate [Chromium media harness](../results/audio-browser.json) passed **9/9** checks. A file-backed microphone recovered one signed authorization after a one-second lead. A file-backed camera read one signed request. Both cases released their tracks. PNG and JPEG images of a signed merchant report decoded exactly. The harness also exercised delayed camera permission cancellation, WAV import, denial, page exit, stopping playback and 25 seconds of silent input. This loopback test isolates browser media plumbing. It establishes no physical result, user preference or network settlement.
