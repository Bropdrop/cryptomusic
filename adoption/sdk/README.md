# @cryptomusic/handoff 0.1.1

**Offline evaluation SDK for wallet engineers.** Given independently agreed sender and recipient addresses, encode a signed test transfer as music. Recover the complete transaction, validate it and reopen a wallet record on repeated capture. The caller owns signing, media permissions, durable storage, approval, network submission and finality checks.

This GitHub prerelease ships a local npm tarball. Use the exact tarball from the release or build it with `npm ci --prefix pay` and `node adoption/pack.mjs` at the project root. Check its SHA-256 against the release manifest. No public registry package is required. The [evaluation licence](LICENSE) grants internal evaluation, testing and modification of the explicitly listed components. Production deployment and redistribution require separate written permission. Use Linux x86-64 with Node 24.22.3 and npm for the reference tests. The main ESM API also bundles for a modern browser.

## First integration

In a fresh project, with the verified archive in the current directory, run

```sh
npm init -y
npm install --ignore-scripts ./cryptomusic-handoff-0.1.1.tgz ethers@6.17.0
```

Use an `.mjs` entry point. The sender must get an approved signature from its own wallet. The SDK accepts a signed `Uint8Array`. Use ethers `getBytes(hex)` for a serialized hex string. For a mock, create disposable senders with `Wallet.createRandom()`, call the signer's `signTransaction` with the fields below and keep secrets in memory. No provider, funding or broadcast is required to test digital recovery.

| EIP-1559 field | Local fixture for an offline host |
|---|---|
| type, chainId, nonce | 2, 31337, 0 for a fresh mock signer |
| to | `0x1000000000000000000000000000000000000001` (local test token contract) |
| data | ERC-20 `transfer(address,uint256)` with the recipient and 1000000 units, encoded by ethers `Interface.encodeFunctionData` |
| value, accessList | 0, empty array |
| gasLimit | 100000 (permitted 21000–120000 inclusive) |
| maxFeePerGas | 3000000000 wei (positive, at most 5000000000) |
| maxPriorityFeePerGas | 1000000000 wei (0–1500000000 and no higher than maxFeePerGas) |

For the unencrypted API, `network: 'local'` selects the table above. `network: 'base'` selects only Base Sepolia, chain 84532 and test USDC contract `0x036CbD53842c5426634e7929541eC2318f3dCF7e`. Both allow exactly 1.000000 tokens. Use only the local option for the outside integration exercise. On a network the host must check chain, contract, nonce, balances, gas quote and additional chain fees. Fixed test values are unsuitable for submission.

```js
import {createHandoff, reviewCapture} from '@cryptomusic/handoff'

// Sender. Both addresses come from a separately verified payment request.
const out = createHandoff({network: 'local', sender, recipient})
const {samples, rate} = out.render(signedBytes)

// Receiver creates its own adapter using independently confirmed addresses.
// Here samples and rate simulate the channel. A real host supplies mono capture.
const incoming = createHandoff({network: 'local', sender, recipient})
const payment = incoming.receive(samples, rate)
if (payment) {
  const {key} = reviewCapture(payment)
  const previous = await walletHistory.read(key) // host-defined, null if absent
  const review = reviewCapture(payment, previous)
  showReview(payment, review) // host-defined UI, never triggers relay
}
```

The example shows the API boundary. The host supplies `signedBytes`, addresses, `walletHistory` and `showReview`. Implement an atomic insert-or-read keyed by `<decimal chainId>:<lowercase 0x transaction hash>` in the host. Persist a trusted record with `{chainId, hash, status}`. Never let a later capture reset an existing state. Coordinate any concurrent relay attempts separately. Include sender and nonce when checking for a conflicting transaction.

## Return values and failures

- `inspect(signedBytes)` validates the full signed transaction. `render(signedBytes)` runs the same checks and returns `{payment,samples,rate}` with 785,862 mono Float32 samples at 44,100 Hz. Payload limit 210 bytes. One full phrase lasts 17.82 seconds.
- `receive(samples,rate)` returns null when no complete valid frame is found. It throws on unsupported PCM, a malformed transaction or a mismatch. Supply at most 25 seconds of mono Float32 PCM at an integer 11,000–96,000 Hz. Ask before playback and capture. Release tracks on completion, cancellation or page exit. If a user misses the opening, retry the same audio. Give a conventional alternative before signing.
- `payment` is an immutable summary. Fields include `chainId`, `hash`, `from`, `to`, `token`, `amount`, `nonce`, and decimal-string gas limits and rates. `payment.signedBytes()` returns a fresh, relayable copy. Do not log it. No observer can infer identity or consent from the audio alone.
- `reviewCapture(payment,previous)` requires the verified object from this module instance. After a worker or serialization boundary, inspect the signed bytes again with the independently expected terms. With no host record, the result is `{key,repeated:false,status:'captured'}`. An exact matching record reopens its status with `repeated:true`. A different chain, hash, invalid status or inconsistent optional key throws. The SDK never writes history or queries a network.
- Supported statuses are `captured`, `unknown`, `submitted`, `included`, `confirmed`, `finalized` and `reverted`. They reflect the host's knowledge. A missing record cannot establish that nobody submitted the transaction. Show the last known state and refresh it by hash. On timeout keep the original pending. Require separate approval, check a canonical receipt and the exact token event, and wait for network finality. Never automatically sign a replacement.

**Replay.** A recording can be heard and relayed many times. The SDK recognizes a matching wallet record. Chain rules consume the sender nonce, preventing a second execution of the same signed transaction in the canonical chain. A fresh signature with a different nonce can pay again. The codec supplies error correction and a corruption check.

**Confidentiality.** The default audio is public. Anyone with the signed bytes can attempt relay. The separate [encrypted research profile](../pq/README.md) requires an authenticated external pairing and is limited to local Node tests. It does not change the blockchain signature scheme. No production funds, mainnet or claim of end-to-end quantum resistance.
