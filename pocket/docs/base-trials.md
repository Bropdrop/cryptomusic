# Base Sepolia · three empty-wallet controls

**Three fresh signed authorizations. Zero public submissions. Zero settled payments.** Each control requests exactly one test USDC. The connected merchant checked the actual Base Sepolia network, found an empty payer wallet and declined to quote. A separate read-only `eth_call` using the exact recovered signature reached Circle’s proxy and reverted with `transfer amount exceeds balance`. The merchant returned a signed **captured** message without a transaction hash or a fee. No transaction was prepared.

[Machine-readable run](../results/base-trials.json) · [Reproduction script](../public/trials.mjs) · [Funded test instructions](base.md)

| Control | New request | New payer authorization | Merchant response | Network result |
|---|---|---|---|---|
| 1 | Full QR image | Complete PCM16 WAV | Full QR image | Insufficient test USDC |
| 2 | Complete PCM16 WAV | Complete PCM16 WAV | Complete PCM16 WAV | Insufficient test USDC |
| 3 | Full QR image | WAV stopped at 12 s, then the stored authorization via QR | Full QR image | Insufficient test USDC |

All nine complete messages recovered exactly. Four were WAVs and five were rendered QR images. The additional partial WAV was rejected. The merchant regenerated the 12-second audio prefix from the recovered QR data and checked the SHA-256 digest against the interrupted WAV. Only the transport changed. The three authorization nonces, invoice commitments and account pairs were distinct.

Each merchant re-decoded its payment and delivered it again to the same checkout journal. Each payer accepted a repeated copy of its signed merchant report. The merchant retained one authorization and each payer retained one report. Token balances were zero and the authorization remained unused at the sampled blocks before and after. Repeated delivery checks the application’s record handling. Without a mined transaction this cannot establish on-chain replay behavior or finality.

## Reproduce without funds

Use Linux, Python 3 with `libseccomp.so.2`, Node 24.22.3 and outbound HTTPS access to [the Base Sepolia read endpoint](https://sepolia.base.org). From the checkout root run the following.

~~~sh
npm ci --prefix pocket
node pocket/public/trials.mjs
~~~

The script creates six empty, disposable EOAs using the app’s own test wallet. Never send assets to the addresses in these reports. The generated keys and temporary journals are discarded. Only the diagnostic harness submits the signed call data to the public read provider. The provider can see the terms and signature. The harness allows only specified read methods on the fixed endpoint. It exports hashes, public identifiers, balances, status and timing, without private keys, passphrases, raw signatures or reusable media.

For each trial a dedicated payer process starts under the [network isolation launcher](../public/disconnect.py). The kernel denies new sockets and connections before wallet generation and before the new request. Probes returned `EPERM` before invoicing and after the signed report was stored. A scripted explicit request-ID approval follows request review. Pipes carry the digital media, test decisions and public evidence. The connected merchant checks the public RPC throughout. The payer exits while still isolated. No new network receipt existed to verify after reconnecting.

This is a digital software exercise. A complete waveform represents 17.82 seconds. The three sequences contain 17.82, 53.46 and 12 seconds of audio respectively, excluding the separate replay checks. The runner processes files faster than playback. Elapsed times include setup, wallet creation, computation, IPC and read RPC latency. They cannot estimate human or physical checkout time. The QR trials use synthesized pixel arrays. No physical camera, microphone or speaker participated.

A new public payment remains blocked until dedicated active test accounts receive free Base Sepolia test USDC for the payer and test ETH for the merchant. Use separate funded wallets for that test and preserve the transaction hash, exact transfer event and independently observed finality.
