# @cryptomusic/handoff · 0.1.0

A local evaluation package for **wallet developers**. The sender and receiver each supply their independently verified view of the same two addresses. The host wallet handles identity, permission, signing, playback, recording, storage, user approval, submission and settlement. The library only translates and checks a signed test transfer. No server or access token is required.

```sh
npm install ./cryptomusic-handoff-0.1.0.tgz
```

```js
import {createHandoff} from '@cryptomusic/handoff'

// Each device creates its own adapter. Never trust addresses learned solely from audio.
const adapter = createHandoff({network: 'local', sender, recipient})

// Sender, after a separate wallet approves and signs a supported test transfer.
const {samples, rate, payment} = adapter.render(signedBytes)
await playMono(samples, rate)

// Receiver, in a worker after explicit, bounded capture.
const captured = adapter.receive(monoFloat32Array, deviceRate)
if (captured) showForReview(captured)
```

The host supplies the variables, audio I/O and review UI. `receive` returns null on a missed frame. Reject thrown errors and display a retry or conventional path. Never fall through to a payment on error. Stop recording on backgrounding, cancellation or completion. Ask the user before playing or listening. Avoid logging audio, signed bytes and identifying payment details.

- The input to `inspect` and `render` is a Uint8Array with a complete, signed type-2 transaction. Both check signer, recipient, token, transfer method, amount, chain, gas and fee bounds. Use an isolated lab (chain 31337) or `network: 'base'` for **Base Sepolia only** (84532). Only 1.000000 LAB-USDC or test USDC is supported. No production networks.
- CM-PAY-1 has a 210-byte cap. A frame occupies 17.82 seconds at 44,100 Hz. Supply up to 25 seconds of mono Float32 capture at an integer 11,000–96,000 Hz. Start the receiver before playback. File or PCM injection measures digital compatibility only.
- `receive` and `inspect` return a frozen summary with the hash, addresses, network, token, nonce and gas terms. Explicit `signedBytes()` returns a fresh relayable copy. Anyone with the recording can submit the exact transaction. The signature has no built-in expiry. Replays produce the same hash. The library never predicts whether a transaction can execute.
- Review the full addresses, amount, network and fees. Keep one durable record per chain and transaction hash. Check nonce conflicts. Check chain state before submitting and use a separate approved action for relay. Reconcile a timeout with the same hash. A captured signature establishes neither a broadcast nor a balance change. Check the canonical receipt, token event and finality before showing success.
- A request QR and an audio handoff are separate steps. Fall back to a conventional wallet flow before signing. After signing, reconcile or relay that same transaction. Never automatically sign a replacement.

This is a private evaluation build. No public registry publication, license grant, audited security or physical performance is implied.
