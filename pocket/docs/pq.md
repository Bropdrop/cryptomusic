# CM-PC-PQ-2 · dual authorization in a musical handoff

**New Pocket Change research profile.** Two separate wallets use ML-DSA-65 for an additional approval check. A merchant signs a fresh key for ML-KEM-768. The payer encrypts a complete CM-PC-1 token authorization for that merchant. A separately selected Node receiver requires the two ML-DSA signatures, the signed invoice and the token-compatible ECDSA approval before handing the payment to the merchant software.

**Enforcement ends at the merchant adapter.** The token sees a standard ERC-3009 call. This integration gives no post-quantum protection to Base settlement, USDC account authority or blockchain administration. It has no external security audit. The Android PWA uses the separate public CM-PC-1 transport and disposable Ethereum signer. No silent downgrade from this protected profile to that mode is implemented.

## Provenance

The 12 December record named `research/cryptomusic-pq-001` at commit `a6af31b0e0b5af5c821f08e95f48e6309a0933af`. The fresh workspace contained no such checkout, kit, bundle or worktree. GitHub's advertised refs omitted it and fetching that exact object returned `not our ref`. The historical 4,641-byte, 26.88-second credit-ledger result remains unreproduced here. To reconcile it, supply a Git bundle with that commit or the original `Cryptomusic-PQ-001-Kit.zip` and its trusted checksum.

The [available SDK experiment](../../adoption/pq/README.md) comes from the 0.1.1 checkout at `21587c78bb5413573889fa88581145aedf2168a9`. Its [separate rerun](../results/adoption-pq.json) recovered 181 local transaction bytes inside 210 bytes of audio payload. The 1,088-byte encapsulation travelled separately. That mode has classical account authorization. This new implementation uses a different wire layout, additional wallet signatures, measurements and a real test EVM adapter. It does not depend on the historical artifact.

## Reproduce

Use Linux x86-64 with Node 24.22.3 and native ML-DSA and ML-KEM support, libseccomp2, Python 3.10+ with memory file descriptors, OpenSSL CLI 3.5+ and a mounted `/proc`. From the checkout root run the following.

~~~sh
npm ci --prefix pocket
node --test pocket/test/pq.test.mjs pocket/test/pq-observer.test.mjs
work=$(mktemp -d)
node pocket/pq/demo.mjs "$work/exchange"
~~~

The [demo](../pq/demo.mjs) writes a fresh encrypted `Pocket-PQ-2.wav` and `demo.json` into a new directory. Running it without an output directory prints the report without saving the files. [Recorded run](../results/pq-demo.json). Expect new addresses, public-key fingerprints, invoice, ciphertext and transaction hash each time. See the [end-to-end procedure](pq-demo.md) and [independent verification notes](pq-observer.md). The WAV alone cannot reproduce the decrypted approval once the original ephemeral session has closed.

## What each layer proves

| Layer and source | Implemented check | Boundary |
|---|---|---|
| [Enrollment](../pq/secure.mjs) | Distinct EOA addresses paired with distinct, pinned ML-DSA-65 public keys | A trusted local harness provisions the pairings before checkout. Physical enrollment, attestation and revocation remain open |
| [Request](../src/wire.js) | Merchant EIP-191 signature over exact recipient, amount, token, chain, dates and invoice. Additional merchant ML-DSA-65 signature covers that message, both key fingerprints, payer address, challenge and fresh ML-KEM key | Separate offline process pipe. The invoice and public request metadata are visible |
| [Payment](../pq/secure.mjs) | Payer EIP-712 ReceiveWithAuthorization signature plus ML-DSA-65 signature binding that approval to the entire signed request | A second, local pre-relay requirement. A caller with just the valid ECDSA approval and required merchant control could bypass this host policy |
| [Envelope](../pq/secure.mjs) | Fresh ML-KEM-768 encapsulation, HKDF-SHA-384 and AES-256-GCM. Full header authenticated. Tag checked before using plaintext | Protects handoff contents. A tag alone cannot identify the payer. Anyone can encapsulate to the public key |
| [CM-PC-AIR-2](../pq/music.mjs) | Carries all 4,626 encrypted response bytes including the encapsulation and tag in one 22-second, 48 kHz instrumental | Digital WAV. No claimed physical success rate. Approval, provisioning, request exchange, network time and the returned status are additional |
| [Independent parsing](../pq/observer.mjs) and [Python checks](../pq/observer.py) | Fresh parsing, EVM signature recovery, ML-DSA checks via OpenSSL CLI and agreement on the same transcript | Local domain only. Both parsers rely on established library families. This is an interoperability check |
| [Merchant](../src/checkout.js) and [EVM](../src/rail.js) | Recipient reviews and funds an EIP-1559 transaction. Receipt reconciliation checks canonical blocks and the expected authorization and transfer events | Local Anvil chain 31337 with a test fixture and simulated finality. The [public network preflight](base.md) has separate scope |
| [Status](../src/wire.js) | Merchant EIP-191 signature on order, authorization ID, transaction hash, status, time and execution fee. Complete QR pixel data delivered offline | The status is public and classically signed. An offline payer has a merchant statement. A connected verifier must check the chain independently |
| [Custody](../src/wallet.js) | Browser signer implementation used with disposable accounts and temporary journals. Native PQ private keys stay in their own process | No PQ wallet recovery system, secure hardware, durable PQ session backup or protection from a compromised host. The network and token retain their existing governance |

The [software proof](../pq/demo.mjs) starts a dedicated payer under a Linux socket restriction. It tests denial before the fresh invoice and again after storing the returned QR status in its in-memory journal. The connected merchant checks signatures, settles once, and reprocesses the same waveform to check for repeated spending. The isolated payer exits with its network restriction still in place. A distinct connected observer verifies the saved report against local chain state. The separate browser checkout exercises durable storage and reconnection.

## Integration contract

Prior to opening the channel, independently establish both account addresses and each identity key through authenticated enrollment. Keep one private ML-DSA-65 identity in each wallet, selected separately from its Ethereum signer. `generateIdentity()` returns only the local key object and a public SPKI buffer. Exchange **only** the public keys and addresses via that trusted enrollment process. Reject a packet that tries to replace a pin. In a real wallet, bind the pins to the selected network and wallet account in protected storage, require an explicit process for re-enrollment, and retire sessions on a key change.

1. On both sides create `pins = enroll({from, to, payerKey, merchantKey})`. Each installation needs a trusted configuration selected locally. Independent key and address verification is a prerequisite.
2. Merchant creates a fresh CM-PC-1 invoice in its journal, then calls `session = createRequest({config, pins, merchant, request})`. Send only `session.packet` to the payer and retain the session until the exchange completes.
3. Payer runs `reviewRequest({config, pins, packet})`. Show this exact invoice and the enrolled recipient. After explicit local approval, use the original checkout engine to issue `auth`. Call `seal({config, pins, payer, packet, auth})` with the same packet and the enrolled payer signer. Preserve the returned bytes unchanged for delivery retries. A new encapsulation is a different envelope.
4. Merchant calls `opened = session.open(envelope)`. Authentication and both sets of signatures must succeed. The independent observer checks the same recovered authorization. Abort if any check fails. Call `release({config, pins, packet, authorization: opened.authorization})` at the adapter boundary. Only its verified inner authorization may enter the merchant's checkout engine. Clear temporary plaintext buffers and never log raw authorizations.
5. Use fresh merchant fee review, explicit submission and independent reconciliation. Resend only the original order's report. Call `session.close()` in a finally block. Losing the private session may prevent delivery. If approval already occurred, retain its identity and reconcile before allowing another outgoing payment.

The wallet recognizes duplicates in an open session by the encrypted envelope digest. The host tracks the underlying invoice and EIP-712 authorization separately. The token's used-nonce rule prevents a second successful execution of that authorization on the canonical chain. A reorganization can change observations before finality. A timer, failed capture or discarded key cannot by itself prove non-use.

## Binary format

All ranges include both endpoints. Concatenate fields as raw bytes without extra prefixes. H is SHA3-256. Identity public keys are canonical 1,974-byte DER SubjectPublicKeyInfo. Both ML-DSA-65 signatures use pure mode with empty context over the literal body bytes. Inner fields follow [CM-PC-1](wire.md).

| Message | Byte range | Contents |
|---|---|---|
| Request R | 0–7 | ASCII PCPQ2REQ |
| R | 8–149 | Merchant-signed CM-PC-1 request |
| R | 150–169 | Payer address |
| R | 170–201, 202–233 | H of payer and merchant identity DER, respectively |
| R | 234–265 | Fresh random challenge |
| R | 266–1471 | Fresh 1,206-byte ML-KEM-768 SPKI DER |
| R | 1472–4780 | Merchant signature over bytes 0–1471 |
| Approval A | 0–7 | ASCII PCPQ2PAY |
| A | 8–39 | H of all 4,781 bytes of R |
| A | 40–160 | Payer-signed CM-PC-1 authorization |
| A | 161–3469 | Payer signature over bytes 0–160 |
| Envelope E | 0–7 | ASCII PCPQ2ENC |
| E | 8–39 | H of all of R |
| E | 40–1127 | 1,088-byte ML-KEM-768 encapsulation ciphertext |
| E | 1128–1139 | Fresh 96-bit IV |
| E | 1140–4609 | AES-256-GCM ciphertext of all 3,470 bytes of A |
| E | 4610–4625 | Full 128-bit tag |

Let B be E bytes 0–1139. Use the ML-KEM shared secret as HKDF input, H(B) as salt, SHA-384 and 32 bytes of output. The info field is the following ASCII text followed by one zero byte.

~~~text
Cryptomusic/CM-PC-PQ-2/ML-KEM-768/HKDF-SHA384/AES-256-GCM
~~~

Use B as GCM associated data and its last 12 bytes as the IV. Reject unexpected sizes, labels, keys, commitments, time windows, destinations or signatures. The request remains public. Observers can correlate repeated ciphertext or identify a known request by its visible digest. One-time key references are discarded after successful opening or closure. JavaScript and its cryptographic provider cannot guarantee complete memory erasure.

## Review evidence

[Negative-control tests](../test/pq.test.mjs) cover wrong pins, signing-key mismatch, switched networks, altered invoices, corrupt headers, detached authorizations, fresh key separation, expiry and closure. A valid GCM tag with a wrong ML-DSA signer, incorrect EIP-3009 signer or altered ECDSA signature fails. The test suite also checks both pinned domain configurations offline. The integrated settlement demo is limited to the local fixture. [Independent observer tests](../test/pq-observer.test.mjs) check substitutions, malformed inputs and missing-provider failure.

The [separate digital audio sweep](../results/pq-audio.json) measured 52 exact recoveries, 24 misses and zero incorrect results across 76 selected windows. Three additional negatives totalling 66 seconds were rejected. These counts offer no field rate.

The primitives are specified in [FIPS 203](https://doi.org/10.6028/NIST.FIPS.203), [FIPS 204](https://doi.org/10.6028/NIST.FIPS.204), [RFC 5869](https://www.rfc-editor.org/rfc/rfc5869) and [SP 800-38D](https://doi.org/10.6028/NIST.SP.800-38D). CM-PC-PQ-2 is a project-specific composition for evaluation. None of these references certifies this application.
