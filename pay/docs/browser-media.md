# Browser media verification

Run from the repository root with Node 24 and Chromium installed. Allow about 90 seconds. Set `CHROMIUM` to the browser executable if it differs from `/usr/bin/chromium`.

```sh
cd pay
npm ci
node tests/browser-media.mjs > /tmp/cryptomusic-media.json
```

The command returns a nonzero exit status if a check fails. [Recorded results](../results/browser-media.json) include source hashes, browser version, input hashes, wall times, observed track settings and each outcome. Each run generates a fresh unfunded signer, recipient and signed transfer on the local rehearsal chain ID. The fixture hashes therefore change. No RPC service runs and no transfer is submitted.

## What this exercises

Three headless Chromium instances load a minimal page from a temporary loopback server. The server serves the production media modules with the same bundling settings as the application. It has no audio or payment endpoint. Each browser first installs the production cache worker with the test page and media modules in its asset list. Playwright then emulates an offline connection. The browser reloads the cached page before importing any media module.

- Two browsers receive the same synthetic signed WAV with one second of leading silence through Chromium's virtual microphone. The test forces Web Audio processing at 44.1 and 48 kHz. Device and processing rates can differ. The browser's streaming worklet passes PCM to the production decoder worker. Only after decoding does the test check the exact bytes, signature, recipient and one-token amount. The measured wall time begins when capture starts and ends when decoding returns.
- The third browser listens to silence through the capture deadline. A separate file-backed camera presents a QR request. Other checks cover WAV export and import, completion and cancellation of playback, malformed files, page exit, denied and delayed permission, and release of media tracks.
- These software checks measure two positive streams and one silent window. They give no speaker-to-phone success rate, physical QR performance, mobile-device timing or payment finality.

## Run history

The [first recorded run](../results/browser-media-first.json) launched all three browsers concurrently. The 48 kHz stream and WAV decoded exactly. The 44.1 kHz stream reached the deadline without recovering bytes, so only one of two positive virtual streams passed. Ten of eleven software checks passed. Other workloads were active. The cause of the miss is unknown.

The [online repeat](../results/browser-media-online.json) ran the browsers sequentially. Both streams decoded exactly and all eleven checks passed. Both online runs preceded the move of the worklet and worker into the wallet’s cache scope.

The [offline repeat](../results/browser-media.json) passed all eleven checks. The virtual microphones recovered the exact 178-byte signed transfer at 44.1 kHz in 19.398 seconds and at 48 kHz in 19.494 seconds, including the leading silence. The silent window produced no payment. Each run uses a new signed fixture, so the setup changes and underlying cause of the earlier miss cannot be isolated from these results.

The sequential checks record snapshot timing for diagnosis. Signal onset, span and interior gap use the first and last samples above 0.001 absolute amplitude and the longest intervening interval below that threshold. These are digital sample statistics. They cannot diagnose every dropped sample or measure calibrated room sound. The test retains only the most recent synthetic worker input in browser memory until scoring. All test fixtures use disposable wallets.

## Device behavior

On the receiver, grant microphone permission in a trusted secure context. Wait for **Listening · Play now** before starting the sender. Begin within a few seconds so the 17.82-second phrase fits in the 25-second window. The browser requests unprocessed mono input. Devices may ignore the requested settings.

PCM stays in memory. An audio worklet sends 2,048-sample blocks to the page and outputs silence. After 17.8 seconds a worker starts checking snapshots at least 0.7 seconds apart, with one in flight at a time. At the limit the microphone closes before up to five seconds of final processing. A stop action, page exit, backgrounding or new media operation also releases the stream. A late permission grant immediately releases its tracks. The camera reads locally for up to 30 seconds and returns request text for validation.

The WAV path accepts mono or stereo RIFF/WAVE files up to 16 MiB and 25 seconds, subject to browser codec support. An exported signed WAV can authorize submission by anyone with a copy. Treat it as sensitive even when the receiving phone is offline. The media module only returns recovered bytes or request text. The wallet separately checks the signed transaction and handles explicit submission.
