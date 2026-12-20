# Cryptomusic · Pocket Change

**Send by sound.** A payer reviews an invoice and approves it offline. The connected merchant receives the authorization, pays gas and returns a signed status. After reconnecting, the payer checks the transaction against the network.

[Run Pocket Change](../pocket/README.md) · [Watch the 87-second local demo](../pocket/film/Pocket-Change.mp4) · [Review the three public payments](../pocket/docs/funded.md) · [Install on two phones](../pocket/docs/field.md)

## What the test established

On 20 December 2026, **three distinct transfers of one native test USDC each finalized on Base Sepolia**. Each approval reached the terminal twice. Each order produced one submission and one debit. The third order recovered from a truncated audio file using the same approval in QR text.

The funded test used a network-restricted payer process and a connected merchant on one Linux host. The messages travelled as digital WAV files and QR text. The [Android PWA](../pocket/README.md#installation-and-evaluation-paths) and [separate post-quantum experiment](../pocket/docs/pq.md) have their own evidence. Physical phone testing and external wallet integration remain open. Use disposable test accounts only.

### Check the existing transactions

From the repository root with Node 24 on Linux x86-64, install the locked dependencies and run the checks below. The first check uses the recorded evidence. The second reads Base Sepolia without unlocking a wallet or submitting a transaction.

~~~sh
npm ci --prefix pocket --ignore-scripts
node pocket/check.mjs
node pocket/public/check-funded.mjs
~~~

[Integration guide](../pocket/docs/integration.md) · [Evidence index](../pocket/docs/evidence.md) · [Merchant brief](../pocket/brief/README.md)

## Earlier projects

[Cryptomusic Pay](../pay/README.md) · [Wallet SDK and evaluation terms](../adoption/README.md) · [Side B Coffee](../pilot/README.md) · [Cryptomusic Studio](../pilot/STUDIO.md) · [Music and research archive](../README.md)

This branch keeps the original Pay release catalogue and its root README intact.
