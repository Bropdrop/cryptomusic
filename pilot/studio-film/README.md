# Cryptomusic Studio • Luna Cinema

[Watch the 88.2-second pitch](Brief.mp4) · [Watch the 97.8-second film](Studio.mp4) · [Use the original ad and artwork](sample/README.md) · [Browser journey](acceptance.json) · [Film checks](Studio.json)

An automated walkthrough uses a new demo database and three isolated browser sessions. A fictional cinema manager creates a second campaign, a guest claims it and a till records a redemption. The first Side B Coffee campaign remains in the same database for an isolation check.

## Try the walkthrough

Start the demo with the [pilot setup](../README.md). For a clean practice run, use a fresh demo workspace. A second phone, code editor and POS connection are unnecessary for the digital demonstration.

| 97.8-second film time | What to do |
| --- | --- |
| 0–8.4 s | Open `/studio` and enter the manager demonstration. Create a campaign. |
| 8.4–14.4 s | Enter **Luna Cinema**, **Free small popcorn** and **One adult cinema ticket**. Use Riverside and Uptown. Set CAD 5 per coupon, 40 units and a CAD 200 limit. Keep the default dates and 30-minute reservation. |
| 14.4–20.4 s | Upload [the 8.4-second ad](sample/luna.wav), [logo](sample/luna.png) and [popcorn artwork](sample/popcorn.png). Review the rights confirmation and generate the invitation. |
| 20.4–28.8 s | Listen to the preview. Review the digital file results. The app adds a 15-second invitation after the uploaded creative. Physical reception and distribution checks remain separate. |
| 28.8–37.2 s | Review the terms, approve the evaluation release and download its ZIP. Check the instructions, audio, offer, artwork, QR images and manifest. |
| 37.2–65.4 s | In a new browser, open the listener URL from the package. Tap **Play demo**. The browser directly processes the released MP3 while it plays. No microphone is used. |
| 65.4–75 s | Read the terms and claim the coupon. Keep the wallet QR or code ready. |
| 75–86.4 s | In the merchant demo choose Riverside. Enter and validate the code. Confirm the fictional adult ticket purchase and redeem once. |
| 86.4–97.8 s | Return to the manager’s campaign results. Check that one redemption left 39 coupons and CAD 195 available. The fictional sale is merchant-attested. |

The film shows captured app screens with explanatory titles, tap markers and an original synthesized instrumental bed. The manager briefly starts preview playback. The guest browser plays the full released MP3, while the soundtrack uses the corresponding WAV from the downloaded ZIP. The edit holds selected states and trims typing, authentication, processing and waiting time. All visible credentials and links belong to the discarded loopback workspace.

## What this can establish

This is a scripted software check. There was no human acceptance study, physical microphone capture, platform upload, purchase feed or live sale. The first campaign's use in this run is limited to verifying that its remaining allocation is unchanged. A fresh uncoached operator still needs to complete the task without the walkthrough to measure usability.

The capture uses the real web controls, including file inputs, consent and approval. A second Chromium process opens the URL from the package. The automation checks the package digests, decodes both finished files, compares the exact MP3 bytes the guest received and checks the merchant and campaign responses. The renderer extracts the 23.4-second ad at 42 seconds from the final AAC track and decodes it again. The final screen check reads the QR in the video and compares its digest with the coupon redeemed by the till.

The included run used application commit `e79a9e2`, Python 3.12.14, Playwright 1.62.0, Chromium 156.0.8078.79, Node 24.22.3 and FFmpeg 7.1.5. The 45 recorded input hashes match that checkout. Both exports decoded to Luna’s public identifier `6C9D01B324C2`. The claim control appeared 23.42 seconds after the test read the MP3 response. This single automated observation includes browser processing and polling. The ledger recorded one issue and one redemption, with CAD 5 settled and no outstanding reservation. Side B retained all 100 coupons.

## Reproduce

Use Linux with Python 3.12, Node.js, FFmpeg with libx264/AAC, ffprobe and Chromium on PATH as `chromium`. From the checkout root run the following.

```sh
work=$(mktemp -d)
python3 -m venv "$work/env"
"$work/env/bin/python" -m pip install -r pilot/requirements.lock -r pilot/film/requirements.lock
npm ci --prefix pilot
export OPENBLAS_NUM_THREADS=1
"$work/env/bin/python" pilot/studio-film/capture.py "$work/run"
"$work/env/bin/python" pilot/studio-film/render.py "$work/run"
node pilot/studio-film/check-video.mjs "$work/run"
printf '%s\n' "$work/run/Studio.mp4"
```

Use a new run directory each time. Capture starts a private four-worker demo on an ephemeral loopback port through the existing film helper, then discards that database. The temporary ZIP stays in the run folder for inspection. Its local links expire when the service stops. Use your own active Studio release for working links. IDs, expiry dates, frame sampling, file hashes and codes vary between runs.

Add `--stills` to render just the chapter images. Run `node pilot/studio-film/check-video.mjs` without a directory argument to verify the checked-in film and wallet QR.

## Short pitch edition

[Brief.mp4](Brief.mp4) retains every step of the same automated demonstration. The setup takes 36 seconds and the claim, till and results take 28.8 seconds. Between them the complete 23.4-second ad plays at its original speed. The AAC was re-encoded. [Verification](Brief.json) covers the file hashes, audio and video duration, campaign ID decoded from the new soundtrack and the correlation of all 1,031,940 ad samples with the master at zero time offset. The checker also scans the on-screen wallet QR at 65.25 seconds and verifies its match with the redeemed code.

With the same environment as above, verify the included pitch or rebuild it from the three recorded files without starting the service.

```sh
"$work/env/bin/python" pilot/studio-film/brief.py pilot/studio-film --check
pitch=$(mktemp -d)
cp pilot/studio-film/Studio.mp4 pilot/studio-film/Studio.json pilot/studio-film/acceptance.json "$pitch/"
"$work/env/bin/python" pilot/studio-film/brief.py "$pitch"
```
