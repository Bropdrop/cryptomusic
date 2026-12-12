# Test the packed SDK from a separate wallet

A fresh npm project signs a local token transfer using ethers 6.17.0. It passes the signed bytes to the installed SDK, sends mono samples into a new receiver worker and checks settlement on a disposable chain. This tests the same package a wallet developer would install. Our team wrote and ran the consumer. Independent wallet adoption, live microphone performance and public settlement remain untested here.

## Repeat the check

Use Linux x86-64, Node 24 and npm. From the repository root, run

```sh
npm ci --prefix pay
node adoption/pack.mjs
node adoption/consumer/check.mjs adoption/dist/cryptomusic-handoff-0.1.0.tgz
```

The first command installs the [local chain fixture](../../pay/lab/README.md) and populates the npm cache. The last two commands can run offline with that cache. Use the locally built archive. No RPC configuration, funded account or credentials are needed. A failing check exits nonzero. Add `--record` to the last command to replace [result.json](result.json). Fresh signers change the hashes on every run.

## What crosses the wallet boundary

1. [The launcher](check.mjs) creates an empty temporary project, copies the consumer code and its ethers lockfile and installs the supplied archive with npm offline. It checks the archive integrity and pinned dependencies. The wallet imports only the package's public ESM entry point. Its one repository dependency is the disposable ledger in `pay/lab.mjs`.
2. [The sender](wallet.mjs) creates a throwaway ethers wallet, receives five valueless LAB-USDC plus simulated gas and signs one type-2 transfer for exactly one token on chain 31337. Only the signed bytes go into `render`. The SDK never gets the signing key.
3. [Each receiver](receive.mjs) gets a fresh JavaScript worker, the expected network and addresses, and 17.82 seconds of digital mono PCM at 44,100 Hz. It receives no expected payload or hash. The consumer checks the recovered bytes against the original after decoding, independently parses the transaction and verifies the signature, transfer and fees. Silence returns no signal. A different signer, recipient or network must fail at both rendering and reception.
4. The wallet simulates withholding and granting approval. Only the approved handoff triggers a payment submission. The wallet checks the canonical receipt, token event, simulated finalized block, fees, balances and nonces. Replaying the same PCM recovers the same hash. The wallet finds the receipt and skips a second submission.

The recorded run moved balances from **5 and 0 to 4 and 1**. The sender nonce advanced from 0 to 1. The recipient nonce stayed at 0. Both balances and nonces stayed fixed on replay. The count of one payment broadcast excludes the initial fixture credit.

The lab mines immediately. Real wallet integrations need durable pending records, user approval and reconciliation by chain and transaction hash when status is uncertain. This example exercises sequential replay after settlement. It does not model concurrent relays, outages or reorganizations. The report omits account addresses, secret keys, recordings and signed bytes. The temporary project and local chain are discarded on completion.
