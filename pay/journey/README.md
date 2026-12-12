# Cryptomusic Pay • two local wallets

[Watch the 84-second demonstration](Pay.mp4) · [Browser and ledger evidence](journey.json) · [Encoded movie checks](Pay.json)

The film follows one scripted transfer on an isolated Anvil chain. The token is a six-decimal fixture with no value. The two profiles are headless Chromium sessions. One uses a virtual microphone fed from an exported WAV. There was no public network transaction, physical phone test, acoustic measurement or human usability trial in this run.

## Follow the transfer

| Time | What happens |
| --- | --- |
| 0–7.8 s | Two fresh wallets use separate browser profiles. Only the sender receives local test tokens and test ETH for gas. |
| 7.8–17.4 s | The receiver displays a request. The script reads the QR pixels, checks the request text and pastes that request into the sender’s wallet. No camera is used. |
| 17.4–27 s | The sender checks the full destination, 1.000000 LAB-USDC and fee display, signs locally and exports the signed payment as WAV. |
| 27–44.82 s | The complete phrase plays at original speed. The sender plays its transaction while the receiver listens to the same WAV through Chromium’s virtual microphone. No background music overlaps the payment. |
| 45–51 s | The receiver validates the captured payment. A separate observer checks the unchanged balances and absence of a receipt before the receiver chooses Submit. |
| 51–57 s | Anvil includes the transaction and mines two additional blocks. Local finality follows this lab’s accelerated clock. |
| 57–69 s | The receiver opens the identical WAV again. The same transaction is recognized. The sender holds four tokens and the receiver holds one. |
| 69–84 s | An independently calculated ledger summary compares balances before and after replay. The summary is drawn from the checked RPC results. |

The film edits the captured screens, holds important states and omits private setup, typing and waiting time. The virtual device receives one second of silence, the exact WAV samples and three seconds of silence. The overlaid graphics, titles, tap marks and synthesized backing track were created for the film. The musical segment contains the signed local test transaction itself. Treat any signed recording as public and potentially relayable.

## What the recorded run established

The 21 input hashes match commit `9e1c58d`. Chromium 156.0.8078.79 and Playwright 1.66.0 ran in Linux on two 394 × 826 CSS-pixel viewports. The signed transaction occupied 180 bytes. The receiver reached the submission control 19.878 seconds after the script started the listening action, including device setup, silence, playback, decoding, network lookup and polling. This is one observation.

Both wallets showed local finality. The successful receipt was in block 4 with three confirmations at head 6. Gas used was 51,583 units. The actual fee of 86,181,480,845,859 wei was below the approved cap of 156,799,303,492,000 wei. The receiver paid zero gas. Reopening the WAV left balances, sender nonce and receipt unchanged. The browser submitted the transaction exactly once.

After capture, the first movie check hit a closed input pipe when FFmpeg stopped reading at the end of the requested segment. The checked-in verifier now reads that segment directly from the file. It passed on the unchanged movie. The check script hash in the browser report describes the pre-fix capture checkout.

## Reproduce in a private lab

Use Linux x86-64 with Node.js 24, Python 3.12, FFmpeg with libx264 and AAC, ffprobe and Chromium. Set `CHROMIUM` if it is installed somewhere other than `/usr/bin/chromium`. From the checkout root run the following.

```sh
npm ci --prefix pay
work=$(mktemp -d)
python3 -m venv "$work/env"
"$work/env/bin/python" -m pip install numpy==2.3.5 pillow==13.0.0
node pay/journey/run.mjs "$work/run"
"$work/env/bin/python" pay/journey/film.py "$work/run"
node pay/journey/check.mjs "$work/run"
```

Use a fresh output directory for each run. The first script launches its own loopback lab, creates two dedicated wallets and allows page requests only to that local host. It reloads the receiver’s encrypted wallet state in memory in a Chromium instance configured for the virtual microphone, then unlocks the same wallet. It closes the browsers and stops the private chain when done. No private keys, wallet storage snapshots, passphrases or browser traces are included in the evidence. The temporary directory holds public screen captures, a signed local WAV, movie files and reports. Discard that directory after reviewing the run.

## Check the published evidence

After installing the Node dependencies, run `node pay/journey/check.mjs` to verify the checked-in movie. It checks the stream durations and file hashes, scans the displayed QR at ten seconds and decodes 17.82 seconds of the final AAC track starting at 27 seconds. It compares the result with the WAV, the bytes submitted by the browser and the transaction hash from the receipt.

The [read-only observer](observe.mjs) asks the same private Anvil node directly for the transaction, receipt, inclusion block, finalized block, token balances, native balances and nonces. It checks the transfer event, six-decimal amount, chain ID, addresses, sender’s actual gas cost, receiver’s unchanged native balance and unchanged state on replay. It is independent of the wallet display and shares the local node as its data source. This evidence covers one scripted run. Fresh runs generate different addresses, signed messages, hashes and recordings.
