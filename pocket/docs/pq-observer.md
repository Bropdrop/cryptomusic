# CM-PC-PQ-2 · independent signature and interoperability checks

The [local rehearsal](../pq/demo.mjs) passes the two recovered messages to [observe](../pq/observer.mjs) before the merchant releases an authorization for submission. This additional check is specific to the **new local profile**, Anvil chain 31337, one LAB-USDC. It requires the identities and addresses pinned by trusted enrollment. A pair of keys selected by an untrusted sender would identify only that sender's chosen keys.

## What the checks establish

* [Python and OpenSSL](../pq/observer.py) validate exact lengths, version tags, chain, token, units, recipient, payer, fee rule, 900-second invoice interval, enrollment hashes and the SHA3-256 binding to the full signed packet. The checker requires canonical DER SubjectPublicKeyInfo for two distinct ML-DSA-65 identity keys and the per-request ML-KEM-768 key. It uses `openssl pkey -pubcheck` and `openssl pkeyutl -verify -rawin` for pure ML-DSA-65 with an empty context. The merchant signs the first 1,472 request bytes. The payer signs the first 161 authorization bytes. Each signature occupies 3,309 bytes.
* [The Node wrapper](../pq/observer.mjs) checks the input digests returned by Python, separately reconstructs the CM-PC-1 invoice commitment, authorization nonce and typed order, and recovers the expected EIP-191 and EIP-3009 signers with ethers. The wrapper imports no app parser, payment codec, wallet or settlement module. The demo compares both resulting IDs with its own records.
* These are historical checks. A matching signature proves neither current validity nor nonce availability. The checker does not examine a network, demonstrate human consent or establish a physical sound path. The [EVM observer](../test/journey/observe.mjs) separately checks actual ledger effects in the local rehearsal. The simulated token accepts ECDSA. ML-DSA enforcement occurs at the selected merchant adapter. Disclosure of the decrypted inner authorization to the recipient makes an independent ECDSA submission possible. Neither this adapter nor its verifier changes Base or Circle account rules.

## Reproduce

Use Linux with `os.memfd_create`, `/proc/self/fd`, a trusted PATH with OpenSSL 3.5+ and Python 3.10+, and Node 24.22.3. Run from the checkout root after installing the locked dependencies with `npm ci --prefix pocket`.

~~~sh
node --test pocket/test/pq-observer.test.mjs
node pocket/pq/demo.mjs
~~~

The three [observer tests](../test/pq-observer.test.mjs) use real disposable keys and the exact recovered bytes. They include swapped accounts, untrusted keys, altered terms, broken binding, changed signatures, malformed input, missing OpenSSL and an invalid inner ECDSA signature under a valid ML-DSA signature. The latter must still fail. Check [the rehearsal evidence](../results/pq-demo.json) for the two application IDs and the historical input digests.

## Interface and privacy

Use `observe({payerKey, merchantKey, from, to, packet, authorization})` with raw byte arrays or 0x-prefixed public values in the trusted process. It throws if either checker fails. Its result contains only a scope label, status, public IDs, hashes, chain and amount.

The direct Python CLI accepts one strict ASCII JSON object up to 26,000 bytes on stdin. Supply exactly the following fields encoded as lowercase hex without prefixes. Send via a private pipe only. The CLI checks the post-quantum signatures and structural bindings. Use the Node wrapper for the two additional EVM checks.

| Field | Bytes | Input source |
|---|---:|---|
| `payerKey`, `merchantKey` | 1,974 each | Enrolled ML-DSA-65 public keys in DER |
| `from`, `to` | 20 each | Enrolled payer and merchant EVM addresses |
| `packet` | 4,781 | Full signed PCPQ2REQ |
| `authorization` | 3,470 | Decrypted PCPQ2PAY after authenticated opening |

OpenSSL receives data through anonymous memory descriptors. No plaintext files, command-line payloads or raw error dumps are created. Decrypted authorizations remain sensitive even though both public keys are known. Do not store stdin or enable payload logging. This design trusts the host and makes no secure memory-erasure guarantee.

## Optional cross-language handoff

[The second implementation](../test/pq-observer-interop.py) uses Python cryptography 50.0.0 and the maintained ML-DSA, ML-KEM, HKDF and AESGCM APIs. Use Python 3.12 in a clean environment for this extra test.

~~~sh
work=$(mktemp -d)
python3 -m venv "$work/env"
"$work/env/bin/python" -m pip install cryptography==50.0.0
PYTHON="$work/env/bin/python" node --test pocket/test/pq-observer-interop.mjs
~~~

[The interop harness](../test/pq-observer-interop.mjs) exercises **both directions**, each with a fresh invoice. Python issues a signed request, Node seals a 4,626-byte envelope and Python authenticates it, checks the payer signature and returns the digest of the recovered inner order. Then Node issues a fresh signed request, Python applies the payer ML-DSA signature and seals the order, and Node authenticates and independently verifies the result. EVM test signing remains in Node. The trusted test processes exchange fixture bytes via pipes. No private keys leave the process that generated them.

The run used Node OpenSSL 3.5.9, command-line OpenSSL 3.5.7 and Python cryptography backed by OpenSSL 4.0.1. This exercises independent protocol implementations sharing the OpenSSL family. It provides no independent cryptographic audit, production certification or evidence of a quantum-resistant settlement network.
