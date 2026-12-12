# The transfer and its evidence

**Test networks only.** The sender authorizes exactly 1.000000 test token. The musical message contains the ordinary signed [EIP-1559 type 2 transaction](https://eips.ethereum.org/EIPS/eip-1559). It includes the sender signature, chain, account nonce, fee parameters, token contract and exact transfer call. An observer can read it and relay it without permission once they have the signed bytes. The signature fixes the destination and amount. Keep recordings private until handoff.

## Network boundaries

| Mode | Chain | Six-decimal contract | RPC |
|---|---:|---|---|
| Circle test USDC on Base Sepolia | 84532 | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` | Reads at `https://sepolia.base.org`. Signed submission at `https://sepolia-sequencer.base.org`. |
| Local LAB-USDC rehearsal | 31337 | `0x1000000000000000000000000000000000000001` | Same-origin `/rpc` backed by a fresh local Anvil instance. |

The Base address comes from [Circle's testnet contract registry](https://developers.circle.com/stablecoins/usdc-contract-addresses). The chain ID, RPC and sequencer are from [Base's network configuration](https://docs.base.org/get-started/connect-to-base). Both were checked on 12 December 2026. These are the only selections in [chain.js](../src/chain.js). The application never chooses a network, address to call, or destination URL from audio. It independently checks the signed transaction against the selected contract and the receiving wallet. No mainnet transfer, arbitrary contract interaction, token approval or arbitrary amount is supported.

The Base browser contacts those two public services directly. RPC services can observe IP addresses, public wallet addresses, transfer parameters, hashes and, on submission, the signed transaction. A wallet balance query does not disclose its signing key. The public RPC is rate limited. All settlement conclusions depend on the correctness and availability of its responses. The client checks consistency using that node's view of the canonical chain. It does not run a consensus client or verify independent Ethereum state proofs. Local balances, transfers and simulated finality stay on the isolated lab chain.

## Before the sender approves

1. `createChain('base')` or `createChain('local')` binds the environment. `balances(address)` checks chain ID, token bytecode presence and `decimals() == 6` before reading the token and native balances. The contract address is pinned. A presence and decimals check cannot detect all changes to an upgradeable contract.
2. `prepare(from, to)` rejects an invalid recipient, the sender's own address, the zero address and the token contract. The browser must compare the **full** intended recipient with the receiving device. A signature identifies the signing account. It cannot establish the identity of a person holding the phone.
3. The chain's latest and pending nonce must agree. The account must have at least 1,000,000 token units. The service simulates `transfer(to, 1000000)` using `eth_call`, requires a true result, and requests an execution gas estimate. The transaction has zero native value and an empty access list.
4. The reviewed transaction uses 120% of the estimated gas rounded up, subject to a limit of 120,000. Maximum execution price is twice the latest base fee plus the suggested priority fee, with priority limited to 1.5 gwei. Quotes over 5 gwei per gas are refused. At these limits the signed execution cap is at most 0.0006 test ETH.
5. On Base, the [GasPriceOracle](https://docs.base.org/specifications/transactions/network-fees) at `0x420000000000000000000000000000000000000F` estimates L1 data overhead using `getL1FeeUpperBound(256)`. That allowance exceeds the transport's 210-byte cap. `getOperatorFee(gasLimit)` estimates operator overhead. Missing oracle results or combined overhead above 0.0004 test ETH prevent signing. Lab overhead is zero.
6. The expected fee uses estimated gas times current base plus priority per gas, then adds these overhead estimates. The balance check uses the signed maximum execution fee plus current overhead estimates (`maxCost` in wei). **L1 and operator costs can change before inclusion.** This total is a preparation estimate. Only the execution gas and price limits are part of the signed envelope.
7. The app presents a review before calling `sign(approved, wallet)`. The exact prepared object is frozen and accepted once for up to 120 seconds by the instance that prepared it. This API requires the matching disconnected wallet. It rechecks network, nonce, funds and overhead, verifies the returned signed transaction against the approved unsigned hash and returns its serialized bytes. Signing performs no submission. The 120-second window applies to the review only. **An ordinary signed transaction has no built-in expiry.**

## Receiving and retrying

`inspect(raw, expectedTo, expectedFrom?)` accepts an exact byte array or hexadecimal serialization. It checks canonical serialization, recovered signer, transaction type, chain, token address, zero native value, empty access list, fee bounds, exact 68-byte ERC-20 transfer data, amount and recipient. It derives the transaction hash as Keccak-256 of those signed bytes. This check can run offline. It proves neither sufficient funds nor inclusion.

`submit(raw, expectedTo, expectedFrom?)` requires the intended recipient and user action. It first checks the chain and queries the locally computed hash. If the network already knows the transaction it returns the observed status. Otherwise it can relay the **original bytes**. A matching returned hash acknowledges a submission. The same hash is queried again even after a transport error. Each RPC attempt has a 12-second timeout. Never rebuild the transfer to resolve a timeout. Network visibility can lag and a lost response can follow a completed transfer.

`status(raw, expectedTo?, expectedFrom?)` is read-only. It independently compares the RPC transaction's signature, fields and hash with the local envelope, checks receipt location and status and requires the transaction at its claimed index in the canonical block by height. Successful transfer evidence requires exactly one matching, non-removed [ERC-20 Transfer](https://eips.ethereum.org/EIPS/eip-20) from the pinned contract with the expected sender and recipient topics, amount, block and transaction identity.

| State | Interpretation |
|---|---|
| `unknown` | No visible hash, disconnected RPC or inconsistent evidence. Preserve the recording and query again. |
| `refused` | Explicit node rejection, such as insufficient funds, without corroborating network visibility. This does not revoke the signature. |
| `pending` | Submission hash acknowledged or transaction observed. No verified successful receipt yet. |
| `included` | Canonical successful receipt and transfer event with one confirmation. |
| `confirmed` | Matching inclusion with at least two confirmations, counting the inclusion block. This is a display threshold. |
| `finalized` | Successful canonical transfer covered by the node's reported finalized block. Its hash also matches the canonical block at that height. |
| `failed` | Canonically included revert. No successful transfer. A reverted transaction may still use gas. `failureFinal` becomes true only when finality covers it. |

The client never infers finality from elapsed time. A missing finality tag leaves the transfer at inclusion or confirmation. See [Base transaction finality](https://docs.base.org/specifications/transactions/transaction-finality). Repeated playback of exactly the same recording produces the same hash and nonce. Once that nonce has been consumed the chain cannot execute those signed bytes a second time. A conflicting transaction using the nonce can make a signed payment unusable. An unresolved payment may require manual reconciliation. Never treat a captured, submitted, pending or refused payment as settled.

## Reproduction

From `pay/` with Node 24 and the locked dependencies installed, run the following separately.

```sh
node --test tests/chain.test.mjs
node --use-env-proxy tests/chain-public.mjs
```

The first command runs local Anvil transactions and controlled response variations. It exercises a dropped reply after commit, duplicate handoff, stale nonce, incorrect signer, malformed or altered envelopes, wrong network, simulated Base fees, explicit refusal, contradictory receipts, finality and finalized or unfinalized reverts. It signs only disposable local test transactions. The second command is an optional live, read-only check. Its allowlist excludes submission. It checks CORS preflight responses for a sample origin, token code and decimals, the Base gas oracle, and refusal of an unfunded randomly generated address. Its fee sample uses a hypothetical 120,000 gas allowance. Public network prices can change between runs. Neither command establishes a funded Base payment through sound or physical phone reception.

To verify a separately recorded public transfer by hash, use the independent [read-only verifier](../verify.mjs) from the repository root.

```sh
node pay/verify.mjs TX_HASH SENDER_ADDRESS RECIPIENT_ADDRESS
```

Use only public transaction and address values. A matching on-chain record establishes a ledger outcome. Evidence of the actual audio path requires a separately documented [field trial](field.md).
