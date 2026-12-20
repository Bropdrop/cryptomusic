# Three finalized Base Sepolia payments

**20 December 2026 · Test assets only · CM-PC-1**
[Recorded results](../results/base-funded.json) · [Tested source](https://github.com/Bropdrop/cryptomusic/tree/4677b36bef9ffcdbfc02689091f3f506e9b7ee09/pocket) · [Operator procedure](series.md)

Each of three invoices transferred **1 native test USDC** on chain 84532 using Circle's contract `0x036CbD53842c5426634e7929541eC2318f3dCF7e` and six decimals. The payer moved from 20 to 17 test USDC and the merchant from 0 to 3. The payer paid no ETH. The merchant paid **0.000001646982007719 test ETH** in total. There were zero pending and zero reverted transactions at the final check.

| Transaction on BaseScan | Receipt | Inclusion block | Observed finalized through | Gas used | Fee including L1 (wei) |
|---|---|---:|---:|---:|---:|
| [1 · 0xbb66f53c…](https://sepolia.basescan.org/tx/0xbb66f53cef3d35982b2b7d6be9ac0166b73bf0657301a930ef484340b0ab6618) | Success (0x1) | 74,076,475 | 74,078,368 | 102,907 | 617,442,000,389 |
| [2 · 0x35cf899b…](https://sepolia.basescan.org/tx/0x35cf899baa4068937bb2dc30b0a9903825263434b132d4f54310ed72496c0d03) | Success (0x1) | 74,082,610 | 74,084,055 | 85,795 | 514,770,000,551 |
| [3 · 0x7306ad91…](https://sepolia.basescan.org/tx/0x7306ad912d637a047cbb240787d8f7eb7b22efcc1e6df67cb10719c25daaf580) | Success (0x1) | 74,088,298 | 74,089,451 | 85,795 | 514,770,006,779 |

## How the orders travelled

The [operator](../public/series.mjs) reopened two encrypted test wallets on one Linux host. The operator approved each new invoice by its full request ID and separately confirmed the corresponding authorization ID after reviewing fees. The merchant submitted `receiveWithAuthorization` and returned a signed **confirmed** status. The connected controller subsequently reconciled each original hash against both journals. It waited for independently observed finality before starting the next order.

| Order | Request | Approved payment | Returned status |
|---|---|---|---|
| 1 | QR text | WAV | QR text |
| 2 | WAV | WAV | WAV |
| 3 | WAV | 14-second WAV prefix rejected, same approval recovered via QR text | WAV |

A [Linux filter](../public/disconnect.py) denied socket creation and connections in the payer subprocess. Probes returned `EPERM` before invoice creation and after saving the signed return. The host remained online and controlled both test profiles. Digital files and QR text travelled through pipes. These checks do not measure real-time playback, microphone capture, camera scanning or human approval time.

Each authorization reached the terminal twice with one submission attempt. The wallet associated the duplicate with the same order. USDC enforces nonce consumption on chain. No second transaction was submitted to test rejection. The standard ECDSA profile was used throughout. [CM-PC-PQ-2](pq.md) remains a separate local experiment. [Physical trials](field.md) remain pending.

## Verify without spending

Run from the repository root on Linux with Node 24. No account, wallet files or signing approval are needed.

~~~sh
npm ci --prefix pocket --ignore-scripts
node pocket/check.mjs
node pocket/public/check-funded.mjs
~~~

The first check compares the recorded files, distinct IDs, checkpoints and fee totals offline. The [second check](../public/check-funded.mjs) uses the read-only Base endpoint. It recovers the public addresses from calldata and supplies the transaction hash and the original request and authorization IDs to [verify.mjs](../public/verify.mjs). The verifier checks both signatures, the inclusion window, the canonical receipt, one matching `AuthorizationUsed` event and one exact `Transfer`. The check also compares the original checkpoint hashes with current canonical history. An RPC outage or pruned history can prevent a fresh check. Retry the read command only.

The recorded observations used the same verification logic with two RPC providers, `sepolia.base.org` and `base-sepolia-rpc.publicnode.com`. Both returned finalized checkpoints covering each receipt. Their timestamps show when finality was observed. They do not establish the precise instant it occurred. The CLI's default recheck uses Base. Provider data alone cannot establish the offline or transport conditions.

The public record contains selected transaction and verification fields. Full wallet exports and operator journals stay private. The earlier [empty-account simulations](base-trials.md) produced three expected balance errors and no broadcasts. The [film](../film/README.md) documents a separate local rehearsal.
