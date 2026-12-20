# Pocket Change · technical evidence

**20 December 2026 · Test assets only** · [Start or reset](../README.md) · [Source history](baseline.md) · [Manifest](../results/manifest.json) · [Two-phone protocol](field.md)

The reproducible demonstration is an attended checkout on an isolated EVM. The payer signs a new, exact one-token transfer without a network connection. The connected terminal submits it and returns a signed report. Until the payer reconnects, that report is a merchant statement. A separate check verifies the actual transaction, receipt, canonical block, signers, contract, nonce and amount. The token enforces single use. Replaying sound reopens the same payment in the app.

## Tested snapshot

Browser implementation and journey harness at `1be0c2be3b1f5bc092d2ac414c1f0bd49ae9fc54`. Combined application, operator tools and new PQ sources at `8415b8b0d6ee91cdbb857c318cba1b52d61bd824`. The results commit adds the index, integrity checker and documentation. Some runs preceded the source commits. Use the recorded code digests for those runs. The index covers the Pocket files other than itself. Per-run hashes also cover reused Pay and Pilot assets. Check the release checksum separately against a trusted copy.

On Linux x86-64 install the [locked dependencies and test prerequisites](../README.md#verification). `node pocket/check.mjs` checks stored hashes, evidence consistency and decodes the published encrypted WAV offline. `node pocket/film/check.mjs` extracts the audio and QR frames from the movie. Neither spends funds. The recording targets an ephemeral test recipient. A fresh run generates new keys and performs a full decryption and authorization check.

## What passed

| Experiment | Findings and boundaries |
|---|---|
| [Software](../results/software.tap) | 39 passed, zero failed or skipped. Includes message validation, invoice binding, persistence, retries, stale observations, fee and nonce handling, receipt verification and PQ interoperability. The [two observer tests](../results/base-observer.tap) are included in the 39. |
| [HTTPS installation](../results/install.json) | Persistent Chromium profiles for both start URLs advertised standalone mode, reported no installability errors and reopened offline. The test pinned a local TLS certificate. Android installation remains unverified. |
| [Browser journeys](journey.md) | Real encrypted test wallets, zero payer RPCs while disconnected, lost merchant reply after acceptance, reload and reconciliation, one debit per invoice. Independent reader after reconnect. Playback interruptions, QR, WAV, virtual microphone and a tab race. [First](../results/journey.json) and [QR-first](../results/journey-qr-first.json) |
| [Three local orders](series.md) | [Fresh Anvil series](../results/three-local.json) with kernel socket denial on the payer. Three approvals, three transfers, each delivered twice. LAB-USDC moved from 5 to 2 and 5 to 8. Separate [adapter example](../results/sample.json) and [settlement controls](../results/rail.json) |
| [Standard handoff](audio.md) | [15/15 clean WAVs and QR images](../results/audio.json), 150/210 digital recoveries, 60 misses and zero wrong. Eight negative windows rejected. [Virtual devices](../results/audio-browser.json) exercised cancellation and failures. One phrase lasts 17.82 s. Three use 53.46 s before review and settlement. |
| [New CM-PC-PQ-2](pq.md) | [Isolated payer](../results/pq-demo.json), pinned identities, ML-DSA-65 approval and signed setup, ML-KEM-768, HKDF-SHA384 and AES-256-GCM. [Independent checks](pq-observer.md) include two-way Node/Python interoperability. [Encrypted WAV](../results/Pocket-PQ-2.wav) carries the 4,626-byte response in 22 s. [Digital sweep](pq-audio.md) included 4/4 clean and 52/76 overall with 24 misses, zero incorrect, three negatives rejected. |
| [Movie](../film/README.md) | [87 seconds of local checkout](../film/Pocket-Change.mp4). Verification recovered the authorization from the AAC soundtrack and matched all three QR messages to the [recorded run](../film/film.json). |

The new PQ profile runs in Node. The PWA uses CM-PC-1. Participating merchant software enforces the extra signature. A merchant who has already decrypted the inner approval can submit it directly. Base and USDC still rely on classical cryptography.

## Remaining gates

* **Public payment blocked.** [Live read checks](../results/base-readonly.json) and [three controls](base-trials.md) used chain 84532 and native test USDC. The nine complete messages matched. Each read-only simulation reverted for insufficient test USDC. No broadcast, receipt, public settlement or measured public replay. Use the [funded procedure](series.md) with fresh private profiles. Never fund the discarded control addresses.
* **Historical recovery blocked.** The earlier research commit and kit were unavailable. The available [Adoption exercise](../results/adoption-pq.json) is a different transport-only profile. No earlier results count toward this version.
* **Physical and human gates blocked.** Zero phone trials and zero participants. Digital transformations share inputs and do not estimate a population success rate. The browser timings include 19.581 and 19.571 s virtual microphone steps. Neither measures a customer.
* **External wallets not implemented.** Only the internal signer and sample adapter are exercised. Production custody, external audit and reliable acoustic range remain open.

## Repeat the measurements

Use the manifest commands from the repository root. Use a disposable copy for recording flags and the extended PQ sweep, which overwrite evidence. Keep an original for comparisons. Run the browser tests sequentially. Realtime file-backed media can drop samples on a busy host.

An incognito installability check and an unawaited test operation required harness corrections during development. The recorded installation run uses persistent profiles. One assertion expected a repeated known report to fail. The corrected test requires idempotent delivery of known reports and tests a distinct stale observation separately. The final count covers the corrected suite. Acoustic failures and live token reverts are retained.

For a source ZIP, extract and run from the enclosed repository root. For a bundle, run `git clone Pocket-Change.bundle cryptomusic` then `cd cryptomusic` and `git fsck --full`. Check the branch tip against the release handoff. Previous public research fixtures remain test material. Install the locked dependencies before running the checker.
