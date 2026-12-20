# Integrate Pocket Change in a test wallet or terminal

[Runnable Node consumer](../example/checkout.mjs) · [Recorded output](../results/sample.json) · [Message layouts](wire.md) · [Base Sepolia](base.md)

The reusable layer consists of ES modules under [src](../src). A host controls its screen, keys, confirmation prompts, local storage and settlement policy. The included browser signer is a disposable test wallet for single-key Ethereum accounts. No external wallet has been exercised here. Use the modules from the checkout with its locked dependencies.

## Run without the UI

Use Linux x86-64 and Node 24.22.3. Run these commands from the repository root.

~~~sh
npm ci --prefix pocket
node pocket/example/checkout.mjs
~~~

This example launches an empty local Anvil chain on loopback and funds two temporary accounts. It invokes real signing and settlement adapters. The simulated operator approves the exact payment after validating its fields. It disables the payer's RPC path before creating the request. It deliberately hides the merchant's submission reply **after** the chain mines the transaction. The merchant reopens its journal, reconciles by the original hash and signs a report. The payer stores the report, locks and reopens the wallet, then checks the network separately after reconnection.

A passing run prints JSON with `passed: true`, zero payer RPC calls while disconnected, one merchant send, one lost response, one token moved and the execution fee charged to the merchant. The merchant report remains attached after reconciliation. Duplicate delivery through QR and WAV preserves the same authorization ID and transaction hash. Process exit closes the isolated chain and discards the journals. Each run chooses new addresses, invoices, signatures and hashes.

The consumer measures digital WAV samples and complete QR text. It uses an in-memory writer queue for one process. This exercises a host integration and an RPC outage. Separate browser evidence is needed for offline assets, lifecycle interruption, durable storage, camera access and microphone access. The example accepts no remote endpoint, private key, production account or real asset.

## Adapter contracts

| Component | Host obligation |
|---|---|
| [Checkout](../src/checkout.js) | Instantiate `checkout({config, journal, wallet, rail})` per account and network. Use one stable journal for this scope. Observe `stage(row)`, `reported(row)`, `latest(row)` and `receipt(row)` separately. |
| [Wallet](../src/wallet.js) | Discover supported operations, select the account, require explicit user approval, expose the active address, lock on exit and protect the key. A locked or changed wallet cannot continue an approval. |
| [Wire format](../src/wire.js) | Keep the signed binary messages and IDs immutable. Check the selected test chain, exact asset, amount, payer, payee, validity interval and signatures. |
| [Transport](../src/transport.js) | Start playback and capture from foreground user actions. Stop on exit. Supply the expected message type, original order and safe transport metadata. Preserve the previous signed bytes if delivery fails. |
| [Settlement](../src/rail.js) | Use only the trusted LOCAL or BASE configuration. Check the contract, status and funds, present the merchant fee estimate, prepare a signed transaction, persist it, then broadcast and observe. |
| Journal | Implement synchronous `read()` returning a snapshot and `update(change)` returning a promise. Serialize updates across all writers. Call change against a fresh draft, atomically commit on success and discard on failure. Persist before displaying success or sending. |

The browser implementation uses `browserJournal(scope)` with a Web Lock and a single version-1 localStorage record. Partition scope by wallet, network and rehearsal instance. The record includes `vault.address`, history, transport attempts, field settings and a balance snapshot. A wallet host can store a reference to a protected key. Keep private data out of public receipt fields, transport metadata and logs. Drafts and enqueued state may contain live authorization or signed transaction bytes. Never upload the journal as telemetry. If storage is full, stop the operation before sending.

## Integration sequence

1. **Enroll.** The reference wallet uses `deviceWallet(config, scope)`. Save its encrypted `create(passphrase)` result as the journal's vault. Reopen with `select(vault, passphrase)`. Lock with `lock()`. A wallet host owns its own key storage and recovery. The browser test signer cannot restore a cleared profile or forgotten passphrase.
2. **Issue.** The merchant calls `issue()` and sends the returned `row.request.hex`. The invoice number is a display reference. The stable application lookup key is `row.request.id`. Verify the full recipient address through an independent display. A signed request alone supplies no verified business name.
3. **Review.** Convert recovered bytes to hex and call `receive(hex, 'request', undefined, attempt)`. Display the reviewed destination, chain, token, amount, expiry and merchant-paid gas policy. Confirm only from this exact screen. Call `approve(row.request.id, row.request.hex)` once. The payer signs ERC-3009 typed data offline. A pending prior authorization blocks a new outgoing approval. Cancel can abandon a draft. Stopping audio does not revoke a signature.
4. **Exchange.** Deliver the stored `row.auth.hex` by any supported method. The merchant calls `receive(hex, 'authorization', orderId, attempt)` against the original invoice. A capture means bytes were verified and saved. Balances can still be unchanged. Repeated capture must preserve the same authorization identity.
5. **Relay.** Once online, call `quote(orderId)`. Present execution limits, estimated additional fees and merchant test-ETH balance. On approval, call `submit(orderId, quote)` with the original quote object. The merchant wallet signs a type-2 transaction. The checkout engine saves it before sending. On lost reply reopen the existing order and call `reconcile(orderId)`. A user-authorized `retry(orderId)` of an unresolved send reuses the exact stored transaction. A stale unsent quote needs a fresh review.
6. **Return a report.** The merchant calls `report(orderId)`. Transfer its `hex` through sound or QR. The payer calls `receive(hex, 'status', orderId, attempt)` and stores the result. Show **merchant reported** until network verification is available. A merchant signature can authenticate an inaccurate statement.
7. **Verify and export.** After reconnecting, call `reconcile(orderId)` on the payer. Keep transaction acknowledgement, inclusion, confirmations and canonical finality distinct. A successful execution requires the intended token transfer and authorization event. An included revert can consume gas and leave the authorization usable until expiry. An unknown outcome needs another check. Export only `receipt(row)` and inspect any host-supplied metadata before sharing. Keep previously reported and independently checked observations distinct.

### Replace a wallet or settlement provider

A payer adapter needs a stable checksummed `address` and a user-gated `approve(request, reviewId)` returning the [authorization record](wire.md). In this profile, use EIP-712 ReceiveWithAuthorization exactly. Verify the review ID and time **immediately before signing**, then check the recovered account. A wallet supporting offline typed signing can wrap its signer as `{address, signTypedData}` and use `authorize(config, request, signer)`. Do not expose an unrestricted signing method to a merchant or content from the transport. If the account needs internet access, disable offline approval for that adapter. Contract wallets, delegated accounts and alternative signature verifiers require separate compatibility work.

A merchant adapter additionally needs `request()`, `report(request, auth, observation)` and `prepare(rail, request, auth, quote)`. The merchant wallet signs the request and report as EIP-191 binary personal messages. Its account submits `receiveWithAuthorization` and funds the network fees. Its transaction signer must support signing without immediate broadcasting so that the exact approved envelope can be persisted first. A host must never pass a URL or RPC endpoint decoded from a packet to a provider.

The settlement adapter supplies `balance(config, address)`, `quote(config, request, auth)`, `prepare(config, request, auth, signer, quote)`, `broadcast(config, prepared)`, `observe(config, request, auth, hash)` and `expiryEvidence(config, request, auth)`. Alternate implementations must check the same signatures, typed domain, transaction envelope, events, block canonicality and finality before promoting a status. In particular, a clock timeout alone cannot establish that a previously signed authorization remained unused. The reference implementation consults finalized chain time and nonce state.

### Transport details

Use `play(hex)` and `listen()` on the browser's main thread with explicit user gestures. `stop()` interrupts capture or playback. QR uses `qrSvg(hex)` and `scanQR({video})`. Saved files use `readAudio(file)` or `readQR(file)`. Each reader yields bytes for `hexlify(bytes)`. The ESM consumer demonstrates direct PCM and QR text round-trips without browser media permissions. When bundling another app include the worker, AudioWorklet, original sound module and application assets under its trusted HTTPS origin. Every change of transport is a new delivery attempt on the same payment. Never invoke signing in a capture callback.
