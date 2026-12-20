# Base Sepolia · first funded checkout and independent verification

**The new public transaction is blocked by test funding.** The [read-only preflight](../results/base-readonly.json) exercised the live USDC proxy with disposable, empty accounts. It sent **zero public transactions**. There is no new transaction hash, public receipt or finality claim. Faucet interaction and an actual disconnected checkout are the remaining actions. The RPC and transaction submission endpoints were reachable for HTTP preflight. A successful submission still needs to be demonstrated.

## Network and contract

| Item | Value checked on 20 December 2026 |
|---|---|
| [Base network documentation](https://docs.base.org/get-started/connect-to-base) | Base Sepolia, chain 84532, test ETH for gas |
| Read endpoint / submission endpoint | `https://sepolia.base.org` / `https://sepolia-sequencer.base.org` |
| [Circle native USDC test address](https://developers.circle.com/stablecoins/usdc-contract-addresses) | `0x036CbD53842c5426634e7929541eC2318f3dCF7e`, six decimals |
| [Proxy implementation observed](https://base-sepolia.blockscout.com/address/0xd74cc5d436923b8ba2c179b4bCA2841D8A52C5B5) | `0xd74cc5d436923b8ba2c179b4bCA2841D8A52C5B5` at the captured block, subject to upgrade |
| [EIP-712](https://eips.ethereum.org/EIPS/eip-712) domain | name `USDC`, version `2`, chain 84532, proxy as verifying contract |
| [ERC-3009](https://eips.ethereum.org/EIPS/eip-3009) call | `receiveWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)`, selector `0xef55bec6` |

The [Circle reference implementation](https://github.com/circlefin/stablecoin-evm/blob/master/contracts/v2/EIP3009.sol) checks the submitting recipient, validity interval, authorization nonce and signature. Its [proxy storage convention](https://github.com/circlefin/stablecoin-evm/blob/master/contracts/upgradeability/UpgradeabilityProxy.sol) locates the implementation. The preflight checked runtime hashes, domain separator, type hash, symbol, version and decimals at a single block and rechecked that block hash. Code hashes are observations of upgradeable contracts. The trust model includes the network, the RPC provider, token administrator and proxy upgrade authority.

## Repeat the public preflight

From the checkout root, use Node 24.22.3 and the locked dependencies.

~~~sh
npm ci --prefix pocket
node pocket/public/preflight.mjs
node --test pocket/public/verify.test.mjs
~~~

The [preflight](../public/preflight.mjs) reads the public documentation and checks HTTP OPTIONS for reads and submission. It calls the fee oracle and tests a newly signed [Pocket Change request and authorization](../src/wire.js) through read-only `eth_call`. The one-token simulation reached the expected insufficient-balance revert. A separate zero-value diagnostic using the same ABI returned success. That diagnostic exists only in this script. The checkout always requests exactly 1,000,000 units. The contract also rejected a different submitter and a signature for another order. Both simulated nonces remained unused.

These calls reveal disposable public addresses and ephemeral authorized calldata to the read provider. No live-wallet input is accepted. The test never submits a transaction. No private keys, typed signatures or raw calldata are written into evidence. **Never fund the diagnostic addresses.** The generated keys are discarded. Future runs produce different wallet IDs and may observe different fees, blocks, endpoints or implementations. Treat an incomplete preflight as a prompt to inspect its reported stage.

## Complete the first public run

1. Use two independent Pocket Change profiles at the stable HTTPS test origin. Select the **Base Sepolia** build. Generate fresh disposable test wallets. Retain both profiles and their passphrases locally. The lab and public accounts are separate.
2. Use the payer's **public address** with the [Circle test faucet](https://faucet.circle.com/). Choose USDC and Base Sepolia. The payer needs at least one test USDC. Circle advertises 20 test USDC per claim and shows a reCAPTCHA notice. Use the merchant's **public address** at a [Base-listed test ETH faucet](https://docs.base.org/get-started/get-funds), for example the [Coinbase Developer Platform faucet](https://portal.cdp.coinbase.com/onchain-tools/faucet) or [Chainstack faucet](https://faucet.chainstack.com/). These services can require sign-in, eligibility checks and rate limits. No authenticated faucet session, API credentials or prefunded disposable accounts were provided here. Only free test assets belong in these wallets. Never send mainnet assets or share a private key.
3. Verify the payer test-USDC balance and merchant test-ETH balance while connected. The merchant EOA submits its own type-2 transaction and pays execution and any additional network charges. Top up only test ETH if the terminal refuses its fee budget. The payer needs no ETH for this authorization.
4. Disconnect the payer completely before the merchant creates a fresh request. Keep the merchant connected. Follow the [field checklist](field.md). Check the full merchant address on both displays. Approve one test USDC once. Deliver that same authorization by sound or full QR. Save failures and fallback use. A timed-out or repeated delivery must retain the original request ID and authorization ID.
5. At the merchant terminal, review and submit once. If the response is lost, check the existing hash and submission record. Do not authorize another payment. Return the signed status by sound or QR. With the payer still offline, save the activity record and export the receipt showing merchant provenance. A report is only the transaction recipient’s statement. Keep listening and camera actions explicit and local.
6. Reconnect the payer, check the network and export a second receipt. Use the verifier below from a separate process. Retain both receipts and the observer report. Inspect the same public hash at [Base Sepolia explorer](https://sepolia.basescan.org/). Repeat the **same** delivery without signing again. Check the same hash, one movement and unchanged subsequent balances using dedicated accounts with no other activity. Record actual timings and whether the microphone or a fallback delivered each message. Keep exported address history private until the owner authorizes sharing.

## Check the network independently

The [observer](../public/verify.mjs) and its [read-only RPC allowlist](../public/read.mjs) import no application or wallet modules. The simplest command takes the complete Base Sepolia receipt from Activity. Supply the path to a local file. Re-run the same query if observation is pending.

~~~sh
node pocket/public/verify.mjs RECEIPT.json
~~~

For five public values copied from the original order use the following form. `REQUEST_ID` and `AUTHORIZATION_ID` are 32-byte digests. The short invoice and transaction hash are separate identifiers.

~~~sh
node pocket/public/verify.mjs "$TX_HASH" "$PAYER_ADDRESS" "$MERCHANT_ADDRESS" "$REQUEST_ID" "$AUTHORIZATION_ID"
~~~

The receipt-file form reconstructs the [invoice commitment](wire.md), payer nonce and typed authorization ID independently of status labels. The five-value form trusts the supplied IDs as the expected order. Obtain the values from the payer's original activity and compare both devices. In either form the observer checks both signatures, hash, exact calldata, successful receipt, an exact `AuthorizationUsed` event and a single matching USDC `Transfer` event. It checks the canonical transaction index and finalized checkpoint. Archive balances and authorization state are supplementary observations. Block-end totals can include unrelated activity.

Exit 0 requires observed finality of this exact success. Exit 1 means invalid invocation or incomplete receipt. Exit 2 means disagreement with expected details. Exit 3 covers other outcomes including unseen, pending, included, confirmed, reverted or unavailable. A reverted merchant transaction may consume gas while leaving the payer's authorization usable. Preserve uncertainty until checking the authorization itself. The same public RPC supplies both app and CLI, so the independent parser does not protect against a dishonest provider. Neither receipts nor chain data establish transport, connectivity, physical proximity or consent.

The [observer test report](../results/base-observer.tap) covers generated disposable signatures, the application receipt format and synthetic RPC events, mismatch checks, inaccessible reads and uncertain states. It is a software check only.
