# Test @cryptomusic/handoff 0.1.1 from a separate wallet

A fresh npm project uses ethers 6.17.0 to sign one transfer of a valueless local token. Four captures of the same 17.82-second digital recording produce one wallet entry. **The wallet submits once. A separate test deliberately resubmits the same signed bytes. The chain executes one transfer.**

## Repeat the check

Use Linux x86-64, Node 24 and npm. From the repository root, run

```sh
npm ci --prefix pay
node adoption/pack.mjs
node adoption/consumer/check.mjs adoption/dist/cryptomusic-handoff-0.1.1.tgz
```

The first command installs the [local chain fixture](../../pay/lab/README.md) and populates the npm cache. The remaining commands can run offline with that cache. Use the locally built archive. No RPC configuration, funded account or credentials are needed. Failures exit nonzero. Add `--record` to the last command to replace [result.json](result.json).

## Four captures, one wallet entry

[The launcher](check.mjs) installs the archive offline in an empty temporary project and checks its integrity and pinned dependencies. [The consumer wallet](wallet.mjs) creates a throwaway signer, gets five LAB-USDC and simulated gas, and signs a type-2 transfer of one token on chain 31337. Only the signed bytes go into `render`. The SDK never receives the key.

[Each receiver](receive.mjs) starts in a fresh worker with the agreed network and addresses, sample rate and mono PCM. It gets no expected payload or hash. Once `receive` verifies the payment, `reviewCapture(payment)` produces a lookup key made from the decimal chain ID, a colon and the lowercase transaction hash. The host looks up that key. If a record exists, the worker passes its chain ID, hash and status to `reviewCapture` alongside the original verified payment object. The wallet owns the history and status updates.

| Capture | Wallet state reflected by the SDK | Wallet submissions so far |
| --- | --- | ---: |
| First handoff | New, captured | 0 |
| Before approval | Reopen captured | 0 |
| After approval, before checking receipt | Reopen submitted | 1 |
| After checking canonical receipt and simulated finality | Reopen finalized | 1 |

The lab mines immediately. The submitted state reflects a deliberate delay in the wallet's receipt check. Each repeat reopens the saved status without another broadcast. The consumer verifies the recovered bytes, signature, transfer and fees independently. Silence gives no signal. A different signer, recipient or network must fail at both rendering and reception.

## Why a copied recording cannot execute twice on this chain

The SDK helps identify repeats. **The chain enforces execution safety by consuming the sender nonce.** Anyone holding the recording could relay the original signed payment. To test that separately, the harness sends the exact same envelope directly to local Anvil after settlement. Anvil rejected it in this run. The test also accepts a response with the original hash if the receipt and ledger checks still pass.

The wallet and harness make two raw submission attempts in total, excluding the fixture credit. Both rechecks require the same successful canonical receipt and one matching token transfer event. Balances move from **5 and 0 to 4 and 1**, the sender nonce advances from 0 to 1 and the recipient nonce stays at 0. Balances, fees and nonces remain unchanged on both the wallet replay and the separate raw resubmission. A newly signed transaction with a fresh nonce would be a different payment.

This team-run check uses digital samples and a simulated EVM. It measures neither microphone performance nor independent adoption. The wallet history lives in memory for sequential checks. Real wallets need durable records and reconciliation for uncertain outcomes, concurrent actions and reorganizations. The evidence omits account addresses, transaction hashes, keys, recordings and signed bytes. The temporary project and local chain are discarded on completion.
