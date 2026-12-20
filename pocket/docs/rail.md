# Merchant-funded settlement

## What the customer signs

[CM-PC-1](../src/wire.js) uses the [ERC-3009](https://eips.ethereum.org/EIPS/eip-3009) `ReceiveWithAuthorization` type and the [EIP-712](https://eips.ethereum.org/EIPS/eip-712) signing domain. The merchant first signs the invoice. Verify its address by an independent means at the counter. Key control alone does not authenticate the business. Both actors here use disposable externally owned accounts. No contract wallet capability is assumed.

For each payment, a fresh 16-byte invoice value, recipient, network, token, amount, fee policy and validity window enter the request digest. The authorizer's address and that digest determine its bytes32 authorization nonce. The EIP-712 order names the exact payer, recipient, amount, nonce and timestamps. It authorizes one receipt of 1,000,000 units and grants no allowance. Payer signing requires neither an RPC connection nor a gas quote. The payer should still hold enough test USDC. An offline signature cannot reserve tokens or guarantee available funds. Protect the signatures and recordings until the operation has been reconciled.

The EOA merchant must itself call the token's `receiveWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)` method. The token requires `msg.sender == to`. It checks the payer signature, validity window and unused authorization nonce. A bystander hearing the payer's message cannot change the payee or unilaterally submit the call as the payee. A signed outer Ethereum transaction, once produced by the merchant, can be relayed by anyone with those bytes.

## Supported profiles

| Property | Public test mode | Local rehearsal |
|---|---|---|
| Network | [Base Sepolia](https://docs.base.org/get-started/connect-to-base) · 84532 | Dedicated loopback Anvil · 31337 |
| Token | [Circle native test USDC](https://developers.circle.com/stablecoins/usdc-contract-addresses) | PAY-001 lab fixture with a receive method |
| Verification address | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` | `0x1000000000000000000000000000000000000001` |
| Domain | `USDC`, version `2` | `Cryptomusic Lab USD`, version `2` |
| Read / submit | `https://sepolia.base.org` / `https://sepolia-sequencer.base.org` | Same origin `/pocket/rpc` |
| Fees | Merchant test ETH including execution and applicable Base fees | Merchant simulated ETH for execution |
| Finality | Canonical matching receipt, finalized height observed through the RPC | Accelerated finality using three mined blocks per submission |

The [read-only record](../results/base-readonly.json) checks the live token contract and EIP-712 profile. The public domain separator was `0x71f17a3b2ff373b803d70a5a07c046c1a2bc8e89c09ef722fcb047abe94c9818`. The receive type hash was `0xd099cc98ef71107a616c4f0f941f04c322d8e254fe26b3c6668db87aae413de8`. [Circle's contract implementation](https://github.com/circlefin/stablecoin-evm/blob/fc85788bc7c23cefe3df1a757133048bfddadeaa/contracts/v2/EIP3009.sol) documents the receive rule. Test USDC is upgradeable. The adapter checks chain ID, contract code presence, six decimals, domain separator and type hash on each online operation. It trusts the configured RPC and token administration. It supplies no light client proof or guarantee against an upgraded implementation that preserves these metadata values.

## Integration steps

Use [rail.js](../src/rail.js) with the supplied BASE or LOCAL constant. Keep configuration inside the trusted application and restrict who can change its RPC. Use complete parsed request and authorization records. Each call uses a 12-second per-RPC timeout. The [checkout engine](../src/checkout.js) maintains the journal and orders these operations across tabs.

1. `balance(config, address)` returns decimal strings `units` and `wei` with a Unix observation timestamp. A cached result is historical.
2. `quote(config, request, auth)` verifies signed records, checks network time, nonce state, funds and pending merchant transactions, simulates the exact token call and estimates gas. Display the quote to the merchant before approval. A fee review expires within 120 seconds and never outlives the request.
3. `prepare(config, request, auth, signer, quote)` rechecks chain context, funds and nonce, uses the exact approved execution limits, asks the merchant's wallet for a type-2 transaction signature and verifies its serialized contents. **Durably store the raw transaction and hash privately before broadcast.** A reload before preparation needs a fresh merchant fee review. Payer authorization remains the same.
4. `broadcast(config, prepared)` checks the locally derived hash and the network's existing copy before sending. A successful response is a submission acknowledgment. A timeout leaves the same hash unresolved. Preserve outstanding bytes through interruptions and look up the hash first. Retry only the same signed bytes, with explicit approval and within the supported payment window.
5. `observe(config, request, auth, hash)` reconstructs the signed transaction and checks the recovered merchant, exact amount and calldata, nonce and signature fields, target contract, inclusion height, canonical block hash and transaction index. A successful receipt must contain one matching token `Transfer` and one matching `AuthorizationUsed` tied to the authorization nonce. Unavailable data or mismatches yield `unresolved`. A known transaction without a receipt yields `submitted`. One inclusion yields `included` and two or more confirmations yield `confirmed`. A matching canonical finalized head at or above inclusion yields `finalized`. A revert stays unresolved until finality, then yields `failed` with no successful payment. Execution fees may still be charged.
6. Return a signed merchant report through an offline channel. On reconnection the payer checks the actual hash with `observe` using its own stored invoice and payment authorization. Label the report with its origin. A merchant report is never an independent chain observation.

## Limits and uncertainty

* The token requires block time strictly greater than issue time minus 60 seconds and strictly less than issue time plus 900 seconds. The app grants 60 seconds of clock skew before issue. Closing the app or stopping playback cannot revoke a signature. A finalized revert can leave the authorization usable. Only `expiryEvidence(config,request,auth)` checks an unused authorization against a canonical **finalized** block strictly past expiry. It returns null on any uncertainty. A consumed or canceled authorization state alone does not prove which payment occurred.
* The merchant's signed Ethereum wrapper has no automatic expiry. Even after the token window closes, a wrapper could be included, consume gas and revert. Keep its hash for reconciliation. A stuck merchant nonce or unknown replacement can require manual review. The adapter never signs a replacement automatically.
* The adapter requests estimated gas multiplied by 1.25, capped by a rejection threshold of 250,000 gas. Execution price uses twice the current base fee plus the suggested tip, with a 1.5 gwei tip cap and 5 gwei ceiling on the fee per gas. `maxFeeWei` covers maximum execution only. `extraWei` estimates L1 data and operator fees via the Base gas oracle's `getL1FeeUpperBound(512)` and `getOperatorFee(gasLimit)`. The review declines estimates above 400,000,000,000,000 additional wei. These fees can change. `estimatedFeeWei` includes those estimated extras. There is no all-in fee guarantee.
* The observed `feeWei` is receipt gas used times effective gas price. The network report stores `l1FeeWei` separately when supplied. The offline status conveys execution fees only. Consult the chain receipt for applicable extra charges.
* RPC access discloses account queries and transaction details to the configured provider. Submission puts the signed EIP-3009 fields into chain calldata. Use only disposable test identities. No private signing material enters the RPC or merchant service.

## Local evidence

Run from the checkout root with the locked dependencies installed.

~~~sh
npm ci --prefix pocket
node --test pocket/test/rail.test.mjs
~~~

To replace the machine-readable [local report](../results/rail.json) with a new run, use `node pocket/test/rail.test.mjs --record`. This creates fresh keys and hashes and discards the local chain. The [launcher](../lab/start.mjs) extends the preserved [PAY-001 contract](../../pay/lab/LabUSD.sol) with a [local EIP-3009 receive fixture](../lab/Receive.sol). Signature recovery uses OpenZeppelin Contracts 5.4.0. The fixture implements the EOA receive path only, with no Circle proxy, freeze, pause, administrative, cancellation or contract-wallet behavior. There is no deployment to a public network. Both local accounts can each receive five lab credits and 0.01 simulated ETH once.

Seven checks cover local limits, immutable approval terms, response loss after a real commit, mismatched invoice handling, inconsistent RPC observations, a second explicit merchant wrapper and finalized non-use. The second wrapper is a deliberate isolated negative test outside the UI. The token rejected the consumed payer nonce and the merchant spent additional simulated gas. Ordinary retries use the original wrapper and avoid another broadcast when already visible. The [payment app](../src/checkout.js) retains the same authorization and separately records the actual network hash. None of these local outcomes prove public settlement, acoustic reliability or wallet portability.
