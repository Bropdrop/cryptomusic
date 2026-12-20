# CM-PC-1 · checkout message profile

[Wire implementation](../src/wire.js) · [Interoperability and rejection tests](../test/wire.test.mjs) · [Merchant transaction adapter](../src/rail.js)

Three messages complete an attended checkout. The merchant signs a request, the payer signs a USDC authorization and the merchant signs a report. Each fits one existing CM-PAY-1 musical frame. QR and WAV carry the same binary message. The merchant must retain the original request to reconstruct the authorization. The payer must keep both earlier messages to verify a report. All three steps work without an online lookup at the payer. Merchant transaction submission and independent settlement checks require a network.

## Trust and implementation rules

* Treat decoded data as untrusted. Select one **pinned** configuration before parsing. Require the exact version, message kind, packet length, semantics and signature. The wallet must display and review all terms from the parsed request before authorizing. Compare the full destination with an independent merchant display or prior trusted enrollment. A valid signature establishes control of an address. It supplies no business identity or proximity proof.
* Use unsigned integers in big-endian byte order. Addresses and hashes occupy raw binary fields. Times are Unix seconds. All ranges below include both endpoints. The API uses lowercase `0x` hex packets and hash IDs, and checksummed Ethereum addresses. All signatures use canonical low-s secp256k1 ECDSA, 32-byte r, 32-byte s, one-byte v of 27 or 28. This public transport has no confidentiality or post-quantum protection. Maintain custody on the device.
* Both merchant signatures use EIP-191 personal signing of the **binary body**. With ethers the call is `signer.signMessage(getBytes(body))`. Both merchant record IDs are Keccak-256 of their respective bodies, excluding the signatures and EIP-191 prefixes. A payer signs only the EIP-712 authorization described below.
* Keep transaction hashes and merchant reports separate from the authorization ID. The token checks the payer signature, enforces payee submission and consumes the payer's nonce on success. The sound codec and QR reader can recover repeated deliveries. A reverted relay can still cost the merchant gas and can leave an unused authorization valid.

### Pinned configuration

| Network | Chain | Verifying contract | EIP-712 name | Version |
|---|---:|---|---|---|
| Base Sepolia | 84532 | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` | USDC | 2 |
| Isolated Anvil rehearsal | 31337 | `0x1000000000000000000000000000000000000001` | Cryptomusic Lab USD | 2 |

The signing domain uses the literal strings above for name and version, plus chainId and verifyingContract. Check the token and deployment against trusted configuration during enrollment and again online. The fixed amount is 1,000,000 integer base units with six decimal places. Only the recipient submits the contract call and pays network fees.

## 1 · Merchant request, 142 bytes

| Bytes | Contents |
|---|---|
| 0–3 | `0x50430101` meaning PC, version 1, request |
| 4–7 | Chain ID |
| 8–27 | Token contract |
| 28–31 | Exactly 1,000,000 |
| 32–51 | Recipient, a nonzero merchant account distinct from the token |
| 52–67 | Random nonzero 16-byte invoice number |
| 68–71 | issuedAt |
| 72–75 | expiresAt, exactly issuedAt + 900 |
| 76 | Fee policy 1, merchant pays |
| 77–141 | Merchant EIP-191 signature over bytes 0–76 |

Use `await createRequest(config, merchantSigner)`. Persist the request before transmission. The payer uses `parseRequest(config, hex)`. Local validation requires a clock strictly later than issuedAt minus 60 seconds and strictly earlier than expiresAt, accommodating minor clock skew. Avoid signing near expiry. The token uses block time. The optional historical flag on `parseRequest(config, hex, nowSec, true)` is for reconciliation. Signing always applies the time gate.

## 2 · Payer authorization, 121 bytes

| Bytes | Contents |
|---|---|
| 0–3 | `0x50430102` |
| 4–35 | Request ID, Keccak-256 of request bytes 0–76 |
| 36–55 | Payer, nonzero and distinct from the recipient and token |
| 56–120 | Payer EIP-712 signature |

The standard type is the following.

~~~text
ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)
~~~

* Use the payer for from and the reviewed recipient for to. Set value to 1,000,000, validAfter to issuedAt minus 60 and validBefore to expiresAt.
* The nonce is Keccak-256 of the 56 bytes at offsets 0–55. This binds the payer to the entire request including its random invoice number and fee policy. The same payer and request always yield the same nonce. Select by authorization ID, the EIP-712 digest including the domain. Keep the original signature through retries and transport changes.
* Call `await authorize(config, request, payerSigner)` only after explicit review. It verifies the persisted record against the signed request, verifies freshness, calls `signTypedData`, recovers the signer and returns a JSON-safe record. `typed(config, request, from)` reconstructs the historical digest inputs for interoperability. It supplies no freshness check or user approval. The receiving terminal uses `parseAuthorization(config, request, hex)` before asking the operator to relay. This parser can recognize an expired historical record. The relay must still check the network and live validity before submission.

## 3 · Returned merchant report, 182 bytes

| Bytes | Contents |
|---|---|
| 0–3 | `0x50430103` |
| 4–35 | Request ID |
| 36–67 | EIP-712 authorization ID |
| 68–99 | Transaction hash, or 32 zero bytes when absent |
| 100–103 | Observation time in seconds |
| 104 | Status code |
| 105–116 | Merchant execution fee in wei, 96 unsigned bits. All bits set means unknown. The API uses a decimal string or null |
| 117–181 | Merchant EIP-191 signature over bytes 0–116 |

| Code | Meaning | Hash |
|---:|---|---|
| 0 | captured | Absent |
| 1 | unresolved | Optional |
| 2 | submitted | Required |
| 3 | included | Required |
| 4 | confirmed | Required |
| 5 | finalized | Required |
| 6 | failed | Required |

Only codes 3–6 can include execution fees. L1 and operator charges are outside this field. Observation time must be no earlier than issuedAt minus 60 seconds and no later than the receiving clock plus 60 seconds. A report can arrive after the invoice window.

Use `await createStatus(config, request, auth, observation, merchantSigner)` and `parseStatus(config, request, auth, hex)`. Each verifies the preceding records. A report is a merchant statement even if the status says finalized. Retain the observation time and receipt source. Never let a delayed report replace independently observed chain evidence. A malicious merchant can sign a false status. Recheck the exact transaction, token movement, inclusion and canonical finality online before treating it as independently verified.

## Reproduction

From the repository root run `npm ci --prefix pocket` and `node --test pocket/test/wire.test.mjs`. The tests compare EIP-712 digest construction with independent ABI encoding using observed Base domain and type constants. They exercise tampering, wrong domains, changed terms, expired approval, replay, status binding and integer-only fees with ephemeral signers. No public token moves in these tests.

References include [ERC-3009](https://eips.ethereum.org/EIPS/eip-3009), [EIP-712](https://eips.ethereum.org/EIPS/eip-712), [EIP-191](https://eips.ethereum.org/EIPS/eip-191) and [Circle USDC addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses).
