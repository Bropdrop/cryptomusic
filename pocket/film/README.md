# Pocket Change • Send by sound

[Watch the 87-second film](Pocket-Change.mp4) · [Media checks](film.json) · [Checkout evidence](../results/journey.json)

**Can a payer approve a fresh request without a connection and keep the result?** In this rehearsal, Playwright takes the payer offline before the merchant creates a new invoice. The merchant stays connected to local Anvil. Both use disposable test wallets. The result is one LAB-USDC transferred, one merchant submission and no additional debit after replay.

| Film time | What to watch for |
|---|---|
| 0–25 s | Request by QR image, exact terms, explicit approval, interrupted playback and offline recovery. |
| 25–42.82 s | The entire 121-byte signed authorization plays at its original speed. The waveform follows the exported audio. |
| 43–66 s | The merchant accepts the same message again by QR, reviews gas and submits once. The test drops the reply after acceptance. The merchant looks up the saved hash, then reopens the same payment from a WAV replay. |
| 66–75 s | A signed status returns by QR image and survives an offline reload. It is still a merchant report. |
| 75–87 s | The payer reconnects and checks the transaction. An independent reader of the same local node verifies the transfer and balance changes. |

The phone frames hold actual mobile-viewport Chromium captures from one scripted run. The edit pairs states across the two browser profiles and changes timing for readability. The script clicks Approve between the review and signed screens. Playback progress uses five sampled screen pairs. The merchant’s file-backed virtual microphone receives the same payer WAV with silence at its edges. QR transfers use image import. The final card reads the recorded observer results. The editor synthesizes the original instrumental score and leaves the full authorization alone in the mix.

This demonstrates a local software exchange. Physical speakers, microphones, cameras, human completion time, public settlement and post-quantum account authorization are outside this recording. The app recognizes repeat delivery. The token contract enforces single use of the authorization. **The QR codes and soundtrack intentionally contain decodable, signed, local-only messages.** Never substitute real-wallet footage.

## Verify the distributed movie

From the repository root, use Node 24 and FFmpeg with ffprobe. No RPC provider, test funds or private wallet material are needed.

~~~sh
npm ci --prefix pocket
node pocket/film/check.mjs
~~~

The checker decodes all streams, recovers the authorization from AAC, reads the three visible QRs directly from the MP4 and verifies the merchant request, EIP-3009 approval and merchant report with the separate observer implementation. It compares digests, payment identity and outcome to the frozen journey and manifest. The original build also compared the three packets to the actual browser WAV downloads. This offline check makes no claim about live chain state.

## Produce a new film

Use Linux x86-64, Node 24, Chromium, FFmpeg 7 with libx264 and AAC, Python 3.11+ and Pillow with FreeType WOFF2 support. Run after the npm install above. The test starts its own local service. Override `CHROMIUM` if necessary.

~~~sh
set -eu
umask 077
work=$(mktemp -d)
python3 -m venv "$work/venv"
"$work/venv/bin/python" -m pip install numpy==2.3.5 Pillow==13.0.0
CHROMIUM=/usr/bin/chromium POCKET_SHOTS="$work/phone" node pocket/test/journey.mjs
"$work/venv/bin/python" pocket/film/render.py "$work/phone" "$work/edit"
node pocket/film/check.mjs --build "$work/phone" "$work/edit"
node pocket/film/check.mjs "$work/phone/run.json" "$work/edit"
printf 'Review the new movie in %s/edit\n' "$work"
~~~

Fresh runs generate new wallets, orders, signatures, clock times and hashes. This reproduces the procedure. For a new review set, retain the matching run.json, film.json and MP4 together after visual inspection. Keep all other scratch files private and discard them after review. The commands above leave the repository evidence intact. The fonts and icon come from the existing pilot and Pocket Change assets.
