# Cryptomusic 0.1.1 · CM-PAY-1 wallet profile

**Status** — evaluation specification, 12 December 2026. This profile transports a complete signed EIP-1559 test transaction. It supports review before relay. It has no dependency on a hosted account, lookup key or network request during decoding. Version 0.1.1 adds a status helper. The original wire format remains version 1.

## Required agreement

Both wallet hosts select the profile and verify the sender and recipient independently before use. Use full 20-byte addresses with the correct checksum when mixed case. Reject zero, equal or token-contract wallet addresses. There is no proof of sender identity, proximity, intent to spend, freshness or privacy in the waveform.

| SDK selection | Chain ID | Token contract | Transfer |
|---|---:|---|---|
| local | 31337 | 0x1000000000000000000000000000000000000001 | 1,000,000 local units |
| base | 84532 | 0x036CbD53842c5426634e7929541eC2318f3dCF7e | 1,000,000 Base Sepolia test USDC units |

These are the sole supported networks. Sign only after review in the host wallet. A receiver should validate the contract and six decimals independently before submission. This release has no mainnet configuration.

## Transaction checks

1. Encode the canonical signed type-2 bytes directly. The maximum is 210 bytes. The receiver must reserialize canonically, recover the signer and compute the Keccak-256 transaction hash over the original envelope.
2. Require the selected chain, contract, zero native value, empty access list and exactly 68 bytes of calldata. Require selector `0xa9059cbb`, the expected recipient as one padded 32-byte word, and the integer 1,000,000 as one 32-byte word. No other call, trailing bytes, approval or arbitrary URL is valid.
3. Require gas limit 21,000–120,000, max fee 1–5,000,000,000 wei per gas and priority fee 0–1,500,000,000 wei per gas at most the max fee. Confirm balances, nonce, fee quote and any additional data and operator fees in the wallet. Static inspection cannot authorize relay.
4. Require exact agreement with both pre-confirmed addresses. If any check fails, end this attempt without a payment action. Different hosts must not implicitly relax validation after failure.

## Audio bytes

Use the [complete wire specification, pitch table and clock](https://github.com/Bropdrop/cryptomusic/blob/21587c78bb5413573889fa88581145aedf2168a9/adoption/interop/README.md#wire-format) and [golden vectors](https://github.com/Bropdrop/cryptomusic/blob/21587c78bb5413573889fa88581145aedf2168a9/adoption/interop/vectors.json). This section summarizes the required fields.

| Field | Length | Interpretation |
|---|---:|---|
| 0–3 | 4 bytes | ASCII CMPY |
| 4 | 1 byte | 0x01 |
| 5 | 1 byte | Unsigned payload length 1–210 |
| 6–215 | 210 bytes | Payload then mandatory zero fill |
| 216–219 | 4 bytes | Big-endian CRC-32/ISO-HDLC of bytes 0–215 |

Systematic RS(138,110) on each half adds 56 parity bytes total. Interleave, whiten, then serialize 276 bytes as 184 chords of 12 bits. Twelve reference chords and two guards bring total duration to 198 × 90 ms = 17.82 s. At 44,100 Hz this is 785,862 samples. Accompaniment and receiver timing acquisition are implementation choices. A receiver must check correction, version, length, padding and CRC before passing bytes to the wallet. Reject an unsupported profile. Never use expected payload bytes or an expected hash to fill gaps. [Signal limitations and observed failures](https://github.com/Bropdrop/cryptomusic/blob/21587c78bb5413573889fa88581145aedf2168a9/adoption/../pay/docs/sound.md) apply.

## Capture, history and action

Use a private host record keyed by decimal chain ID, ASCII colon and lowercase 0x-prefixed transaction hash. Store one record per key. Record creation and updates must survive retries and races in the integrating host. Check sender/nonce conflicts separately. An offline match proves only that an instruction was recovered.

| Observation | What to show | Host action |
|---|---|---|
| Missing frame | No complete sample | Offer retry or a conventional path |
| Valid, no host record | Captured | Reconcile by hash and ask for approval before relay |
| Same chain and hash | Existing status, repeated capture | Show the existing record, refresh when online |
| Uncertain result | Pending verification | Keep the same hash and bytes. Never sign a replacement to resolve uncertainty |
| Verified inclusion | Included or confirmed | Recheck canonical block, receipt, transaction and exact token Transfer event |
| Canonical finality | Finalized or reverted | Report verified outcome and actual costs |

The SDK helper takes an SDK-verified payment plus an optional trusted wallet record. It checks identity and reflects state. The host verifies chain evidence. A recording may be replayed or broadcast by anyone. The account nonce rule prevents a second execution of the same signed transaction in the canonical history. A different nonce authorizes a different transaction. A reorganization can change inclusion before finality.

## Optional research profile

[CM-PAY-PQ-EXP-1](https://github.com/Bropdrop/cryptomusic/blob/21587c78bb5413573889fa88581145aedf2168a9/adoption/pq/README.md) uses the same framing with a separate authenticated pairing and explicitly selected encrypted payload. The protected channel must never fall back to the public profile. It accepts only the local fixture. The [JavaScript wallet example](https://github.com/Bropdrop/cryptomusic/blob/21587c78bb5413573889fa88581145aedf2168a9/adoption/consumer/README.md), [Python interoperable transport](https://github.com/Bropdrop/cryptomusic/blob/21587c78bb5413573889fa88581145aedf2168a9/adoption/interop/README.md) and physical field protocol use the public profile. The Python reader checks audio transport only.

## Primary references

[EIP-1559](https://eips.ethereum.org/EIPS/eip-1559) · [ERC-20](https://eips.ethereum.org/EIPS/eip-20) · [Ethereum transaction nonces](https://ethereum.org/en/developers/docs/transactions/) · [Base network details](https://docs.base.org/get-started/connect-to-base) · [Base finality](https://docs.base.org/base-chain/network-information/transaction-finality) · [Circle contract list](https://developers.circle.com/stablecoins/usdc-contract-addresses).

See the [evaluation licence](https://github.com/Bropdrop/cryptomusic/blob/21587c78bb5413573889fa88581145aedf2168a9/adoption/sdk/LICENSE).
