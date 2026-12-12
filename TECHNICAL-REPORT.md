# Cryptomusic Pay · PAY-001 technical report

**Preservation check · 12 December 2026**  
[Reviewed checkout](https://github.com/Bropdrop/cryptomusic/tree/bf92e54c92292e757eccc65cc8919f38548bfac7) · [Download index](https://github.com/Bropdrop/cryptomusic/releases/tag/cryptomusic-pay-001)

| Milestone | GitHub branch | Verified tip | Reachable commits |
|---|---|---|---:|
| Coupon pilot | [pilot/cryptomusic-001](https://github.com/Bropdrop/cryptomusic/tree/pilot/cryptomusic-001) | [69359172f5fc4e47b62661a0e9f0e79bff8d0418](https://github.com/Bropdrop/cryptomusic/commit/69359172f5fc4e47b62661a0e9f0e79bff8d0418) | 48 |
| Studio | [pilot/cryptomusic-002-studio](https://github.com/Bropdrop/cryptomusic/tree/pilot/cryptomusic-002-studio) | [1c3754c6a2ae978d655ac4f9eb8a30ff46b8709c](https://github.com/Bropdrop/cryptomusic/commit/1c3754c6a2ae978d655ac4f9eb8a30ff46b8709c) | 71 |
| Pay | [pay/cryptomusic-001](https://github.com/Bropdrop/cryptomusic/tree/pay/cryptomusic-001) | [bf92e54c92292e757eccc65cc8919f38548bfac7](https://github.com/Bropdrop/cryptomusic/commit/bf92e54c92292e757eccc65cc8919f38548bfac7) | 104 |

The branches share ancestry. The three counts overlap. The original coupon pilot is an ancestor of Studio, which is an ancestor of Pay. The scoped push reported all three branches up to date. The public repository retained its default branch at `main` (`331455e9cadf857878bb133e9b4102e5bbb58b7c`). No merge, force push or history rewrite was needed.

### What was rechecked for this handoff

- GitHub returned the pinned commits. An empty repository verified the self-contained bundle and fetched all three local branches. Strict Git object checks passed. The restored per-branch commit sets and all 828 reachable objects matched a fresh remote clone, with 104 distinct commits, 344 trees and 380 file blobs.
- Each restored milestone passed its own evidence catalog. The ZIP contains exactly 292 tracked files at the Pay tip. The extracted ZIP passed the Pay catalog and all 12 tests with the locked npm installation.
- A fresh Linux x86-64 checkout ran the standard, lab and trusted HTTPS servers twice each. The web assets loaded after restarts. The lab reset as designed. The trusted loopback client verified the IP and certificate chain. An untrusted client rejected the certificate. These checks did not use a physical phone.
- The archive contains committed source and evidence. Review of paths, file contents, structured records and Git history found no private signer, exported wallet state, HTTPS private key or live credentials. The original research contains public demonstration keys and public signing keys. Payment evidence contains disposable public addresses, public hashes and an isolated signed lab example. Treat all shipped fixtures as public. The screening cannot exclude every possible encoded secret.
- See `VERIFICATION.json` for the machine-readable checks and limitations. The measured results below come from the preserved Pay report. Browser, signal and public RPC experiments retain their original dates and conditions. **The physical Base Sepolia transfer and replay are pending.**

---

## PAY-001 engineering record

**Send value through sound.** A sender reviews and signs a payment, then plays the complete transaction as a 17.82-second musical phrase. The receiver checks that the money is addressed to this wallet and chooses when to submit it. Both devices follow the same transaction hash.

[Watch the 84-second rehearsal](https://raw.githubusercontent.com/Bropdrop/cryptomusic/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/journey/Pay.mp4) · [Hear the signed local sample](https://raw.githubusercontent.com/Bropdrop/cryptomusic/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/journey/played.wav) · [Two-phone checklist](https://raw.githubusercontent.com/Bropdrop/cryptomusic/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/docs/phone-card.pdf) · [Field setup](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/docs/field.md) · [Inspect the evidence](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/results/manifest.json)

**PAY-001 is test-only.** The controlled demonstration used an isolated blockchain, two Chromium profiles and a virtual microphone. The public Base Sepolia checks were read-only. No new funded Base Sepolia transaction or physical phone handoff was completed. The signed sample belongs to the disposable local rehearsal. It cannot pay a new listener.

## Try it now

Use Node 24 and npm on Linux x86-64. Run from the checkout root. This application is separate from the coupon service. It needs no database, wallet key, model, cloud account or third-party script at startup.

```sh
npm ci --prefix pay
npm run lab --prefix pay
```

Open [the local rehearsal](http://127.0.0.1:3030/pay/lab) in **two separate browser profiles**. Two ordinary tabs share one wallet. Use a current Chromium browser with local storage, Web Crypto and Web Locks enabled. A private profile loses its wallet on close.

1. Create a fresh test wallet on each side. Use different test-only passphrases. On the sender, select **Add lab funds** and check for 5 LAB-USDC and 0.01 simulated ETH. The receiver starts at zero.
2. On the receiver, tap **Receive** and copy the request. On the sender choose **Send**, paste the request and tap **Review payment**. On separate devices the sender can scan the QR instead. Verify the entire recipient address on both displays.
3. Approve exactly **1 LAB-USDC** and the indicated gas terms. Signing does not broadcast. Select **Save signed WAV**. In the other profile choose **Read a WAV file** and select this recording. This is a digital handoff. To use air between two phones follow the HTTPS guide below.
4. Compare the full hash and both addresses. The balance is unchanged at capture. Tap **Submit to network** on the receiver and wait for **Finalized** on both devices. The local lab advances blocks automatically. Check for 4 tokens on the sender and 1 on the receiver.
5. Open **Receive** again and import the **same** WAV. Expect **Already captured**, the same hash and unchanged balances. A fresh signature at the next account nonce would be a new payment.

The [local lab](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/lab/README.md) starts an unforked, private Anvil chain on loopback. Its token and accelerated finality simulate the user experience. Stopping and restarting this host resets that lab. Anyone with access to an enabled lab can request its disposable credits. Keep it private.

## Run the actual two-phone test

Use the [field protocol](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/docs/field.md) and [blank record](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/docs/field-template.json). The default server, `npm start --prefix pay`, serves [the Base test wallet](http://127.0.0.1:3030/pay) with no lab routes. The default bind is loopback. For physical phones, use a dedicated trusted HTTPS origin as described in the protocol. A laptop's loopback address or plain HTTP LAN link cannot serve the intended phone microphone flow. Keep the URL and browser profile stable between attempts.

| Role | Test action |
|---|---|
| Samsung SM-A115W | Create an empty test wallet. Tap **Receive** and show the payment request. |
| Motorola moto g 5G (2023) | Create a separate test wallet. Use **Get test funds** to obtain test USDC and test ETH for fees. Select **Base Sepolia** at both faucets. No real funds are needed. |
| Motorola | Scan the request, compare the full address against the Samsung and check network, token and fees. Approve once and save the WAV privately. |
| Samsung, then Motorola | Samsung taps **Listen for payment** and grants microphone access. On **Listening · Play now**, start Motorola playback within one or two seconds. Keep both tabs visible. |
| Samsung | Check **Payment captured**, microphone source, signer and hash. If all match, submit. Both devices check the same hash through inclusion and finality. |
| Observer | Confirm the transfer, replay the original WAV over the Motorola speaker to a fresh Samsung microphone capture and verify the post-replay balances and nonce. |

The asset is [Circle’s native test USDC](https://developers.circle.com/stablecoins/usdc-contract-addresses) on Base Sepolia, chain 84532, at `0x036CbD53842c5426634e7929541eC2318f3dCF7e`. The amount is fixed to 1,000,000 base units. Test tokens have no monetary value. The [Base RPC and sequencer](https://docs.base.org/get-started/connect-to-base) are fixed. Base mainnet, bridges, token approvals, reward funding and arbitrary transactions are outside this build.

**Independent check.** Use public values copied from the two wallets. The verifier accepts a transaction hash followed by the full sender and receiver addresses. Never supply private key material.

```sh
node pay/verify.mjs "$TX_HASH" "$MOTOROLA_ADDRESS" "$SAMSUNG_ADDRESS"
```

The [observer](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/verify.mjs) reads Base Sepolia directly. It checks the recovered signer, exact call, successful canonical receipt, matching token event and finalized head. It also reports historical balances and nonces when available. Compare before, after and after replay in dedicated wallets with no other activity. An unresolved result needs another check. A valid receipt alone cannot tell how the signed bytes reached the network.

## What has been measured

| Evidence | Observation |
|---|---|
| [Filmed local run](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/journey/journey.json) | 180 signed bytes, 17.82 seconds of audio. The receiver reached Submit in 19.878 seconds including leading silence and lookup. Zero broadcasts before approval, one broadcast after, one successful transfer and unchanged balances on WAV replay. The [finished video’s audio and QR](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/journey/Pay.json) were independently decoded. |
| [Fresh checkout](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/results/fresh-journey.json) | A separate pair of wallets completed the same virtual-microphone journey after installing locked dependencies. A different transaction hash and the same accounting result. |
| [Digital decoder trials](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/results/sound.json) | Six clean originals recovered. 90/96 in the main matrix and 0/24 additional stress cases, giving 90/120 across all signal-bearing windows. No wrong bytes were accepted. All 16 negative windows totaling 400 seconds were rejected. The competing-melody, late-start and severe-loss failures are retained. |
| [Browser media trials](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/docs/browser-media.md) | The first concurrent run missed the 44.1 kHz virtual microphone input. Sequential online and offline runs each recovered both inputs and passed 11/11 checks. The cause of the first miss remains unknown. No physical success rate follows. |
| [Customer wallet tests](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/results/browser-wallet.json) | Three profiles, wrong-recipient refusal, offline file recovery, duplicate signing guard, lost submission reply, recovery and replay. Eight sampled states at four mobile widths and automated axe checks at 360 px. |
| [Chain and wallet tests](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/results/unit.txt) | 12/12 passed, including changed fields, signer and recipient binding, fee policy, receipt disagreement, finality, key encryption and raw replay. [Direct EVM exercise](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/lab/replay.json) checked a second submission and unchanged balances. |
| [Base preflight](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/results/base-readonly.json) | Public chain ID, contract code, six decimals, gas oracle, browser access and an unfunded-wallet refusal. A [default host check](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/results/host.json) read an empty test wallet and reopened it after stopping the local server. [TLS loopback](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/results/tls.json) verified the temporary certificate. |
| [Historical network compatibility](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/results/historical.json) | One pre-existing, unrelated 1 test USDC transfer supplied 181 signed bytes. They survived digital audio and the app verified the original finalized receipt. The [separate CLI observation](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/results/observer.json) used that same historical transaction. No new payment was created, requested or rebroadcast. |
| Physical devices and new public transfers | 0 measured physical trials and 0 newly submitted Base Sepolia payments. Funding, two physical captures and the independent post-replay check are pending. |

## Security and recovery

- The [device wallet](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/src/wallet.js) creates a new random test key in the browser. Web Crypto derives an AES-256-GCM encryption key from the passphrase with PBKDF2-SHA256, a fresh salt and 600,000 iterations. The network scope and public address are authenticated with the ciphertext. There is no server key, import or recovery service. A five-minute inactivity timer locks the wallet. Browser storage deletion or a forgotten passphrase can permanently strand test assets.
- This wallet signs in JavaScript. A compromised host, browser, extension or unlocked device can expose keys or modify the display. Use only dedicated test accounts on a trusted origin. Use a strong unique passphrase, keep untrusted content off that origin and never import production keys. The wallet has not been independently audited. No asset or network is certified as the most secure.
- The QR contains a constrained ERC-20 request. It does not authenticate a person. Compare full addresses before approval. A public address or recording can reveal transaction details. Anyone with the signed bytes can broadcast that exact transfer. An ordinary signed transaction has no built-in expiry. Protect the WAV and review before signing.
- One unresolved outgoing signature per wallet is retained. Web Locks serialize saves across tabs. The app reopens the same pending payment on another Send attempt. Receipt checks use the signed bytes, hash, inclusion block, transfer log and finalized head. An included revert can consume gas. The app unlocks a new outgoing payment after verified finality of success or revert. An invalidated nonce or unresolved signature may require manual reconciliation. Do not sign a replacement to recover a timeout.
- The sender pays test ETH for execution plus applicable data and operator fees. The approval caps execution gas and price. Additional L1 and operator charges remain estimates. Read [network boundaries and fee checks](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/docs/chain.md) before approval.
- Microphone audio and QR frames are processed locally. The 25-second microphone window ends on capture, stop, timeout, backgrounding or exit. A warm offline cache can recover a signed message. Approval needs a current network quote. Submission and finality require connectivity. **Captured** means the signature is saved, **Submitted** means the network acknowledged the hash, **Included** requires a verified transfer, **Confirmed** requires at least two confirmations, and **Finalized** uses the RPC's finalized block.
- Local storage retains the encrypted key, public wallet address and signed transaction history, including source, timing, state and repeated capture information. Signed history can authorize relay even while the wallet is locked. Service worker storage holds public app assets only. Exported logs exclude keys and raw transactions. Clear site data and remove downloaded WAVs when finished, after preserving required evidence and accepting the loss of wallet access.
- The browser sends public queries and authorized signed bytes directly to Base services. Operators can observe addresses, hashes and network metadata. Explorer and faucet links visit third parties on request. The app and CLI rely on an RPC view of the chain. Compare with [BaseScan](https://sepolia.basescan.org) for an additional check. No independent consensus client is bundled.

## Verify and reproduce

For full reproduction use Linux x86-64, Node 24, Chromium, FFmpeg and FFprobe, and the Python prerequisites in the [film guide](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/journey/README.md). Verify the package before rerunning generators. Run media checks separately on an idle host. Each browser journey creates fresh disposable wallets and hashes.

```sh
python3 pay/catalog.py
npm ci --prefix pay
npm test --prefix pay
node pay/tests/browser-wallet.mjs
node pay/tests/browser-media.mjs
node pay/tests/host.mjs
node --use-env-proxy pay/tests/chain-public.mjs
node pay/journey/check.mjs
work=$(mktemp -d)
node pay/journey/run.mjs "$work/run"
```

The host and network checks use read-only public RPC. Run `node pay/docs/print.mjs` to print a new field card. Use `.venv/bin/python -m pay.tests.tls` with the existing pilot Python dependencies to check the trusted TLS host on loopback. The lab and film rehearsals are self-contained. See [sound format and trials](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/docs/sound.md), [browser media verification](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/docs/browser-media.md), [local lab](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/lab/README.md) and the [recording recipe](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/journey/README.md). The full project includes [Cryptomusic Studio](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pilot/STUDIO.md) and [Side B Coffee](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pilot/README.md). Their coupon acceptance tests establish no payment or financial settlement claim.
