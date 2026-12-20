# CM-PC-PQ-2 · one payment through a signed and encrypted WAV

The [scripted integration](../pq/demo.mjs) joins the optional [post-quantum profile](pq.md) to the same [wallet](../src/wallet.js), [checkout engine](../src/checkout.js) and [settlement adapter](rail.md) used by Pocket Change. The demo runs on a single Linux computer with a separate network-restricted payer process. The PWA uses its ordinary CM-PC-1 messages. This new research path does not establish phone performance, public settlement or recovery of the earlier local-only work.

## Run from a fresh checkout

Use x86-64 Linux with Node 24.22.3, npm, Python 3.10+, the OpenSSL 3.5+ CLI with ML-DSA-65 and ML-KEM-768 support and `libseccomp.so.2` (Debian package `libseccomp2`). The kernel must support seccomp filters. The independent observer needs Python's `os.memfd_create` and `/proc/self/fd`. The existing PAY-001 lab contract, music module and the checkout's test observer must be present. No imported keys, chain credentials or real assets are needed.

From the repository root run the following.

~~~sh
npm ci --prefix pocket
node pocket/pq/demo.mjs
~~~

For a new file-based run, save the encrypted recording and evidence in a private directory. The final directory must not exist. Change its name for another run.

~~~sh
mkdir -p pocket/.private
node pocket/pq/demo.mjs pocket/.private/demo-01
node pocket/pq/demo.mjs --inspect pocket/.private/demo-01/Pocket-PQ-2.wav pocket/.private/demo-01/demo.json
~~~

`--inspect` extracts the complete encrypted payload and checks the WAV and envelope against the two recorded SHA-256 digests. A saved file and JSON report support a transport integrity check only. The ephemeral decryption key, wallets, request and signed plaintext are discarded. Re-run the full script to observe fresh cryptographic verification and a new ledger transaction. Expect different addresses, hashes, timings and ciphertext.

## How to interpret the evidence

The [recorded run](../results/pq-demo.json) contains input hashes, performance timings, a redacted payer receipt and chain observations. Each cryptographic operation is fresh. Scripted clicks and file processing take less time than real-time playback. The reported milliseconds measure software work on this host. The 22-second recording length is a separate cost.

| Handoff | Measured path and checks |
|---|---|
| Enrollment | Two fresh internal test accounts and separate ML-DSA-65 identities. A trusted host associates both identity keys with the two public wallet addresses before the invoice exists. Both local EOAs receive five lab tokens and 0.01 simulated ETH. |
| Network condition | Before wallet startup the payer process installs a Linux filter denying `socket` and `connect`. A connection to the active local merchant RPC fails with `EPERM` before the new request and again after status storage. The host keeps standard input and output pipes for the explicit handoffs. The filter isolates this test's network calls and is not a hardened process sandbox. |
| Request | 4,781 bytes via the dedicated pipe. The merchant signs the ordinary EIP-191 invoice and a post-quantum request containing its temporary ML-KEM-768 public key. The payer checks the signatures, pinned identities and exact terms. A separate scripted approval names this verified invoice. |
| Response | 3,470 signed plaintext bytes contain a distinct ML-DSA-65 payer signature bound to the request and the original EIP-3009 authorization. The complete 4,626-byte sealed response travels in one CM-PC-AIR-2 PCM16 WAV, 2,112,044 file bytes at 48 kHz mono. No expected message or digest accompanies the WAV. Sender and receiver compare digests only after the status return. |
| Receiver | The receiver decodes the waveform, opens the authenticated encrypted envelope, checks both layers of signatures and requires the independent parser's agreement on invoice and authorization IDs. The selected release path rejects a damaged tag, a changed ML-DSA signature and a bare EIP-3009 payload. No merchant broadcast precedes release. |
| Submission | The script approves a fee quote and submits the real signed merchant transaction to the isolated Anvil chain, ID 31337. The simulated token checks EIP-3009, ECDSA and nonce use. The host accelerates local finality. |
| Status | The merchant's EIP-191 status is 182 bytes. The payer decodes a generated QR bitmap sent over the pipe, validates it and stores the merchant report in a temporary journal. It reopens that journal and exports a receipt with no network observations. The signed status is a separate classical channel. No camera was used. |
| Readback and replay | After the restricted payer exits, a connected [independent parser](../test/journey/observe.mjs) checks the payer's saved reference against the same local EVM. It checks calldata, receipt, canonical index, finality, authorization use, exact transfer, fees and balances. Reopening the merchant journal and re-decoding the same file returns the original hash. A second submission is refused. |

In the recorded run the payer moved from five lab tokens to four. The merchant moved from five to six and paid simulated gas. There was one transfer event, two successful digital deliveries of the same file and one merchant broadcast. The EVM's nonce rules prevent a second execution. A [separate deliberate replay control](../results/rail.json) submits a second outer transaction with a spent authorization and observes a revert.

The PQ policy is enforced by this integration, while the simulated token itself accepts the classical signature. A merchant with direct access to the decrypted authorization can bypass application policy. Neither the token nor Base verifies the ML-DSA signature. This demonstration assumes trusted provisioning, software and clock. The custody model is disposable, with no recovery. The isolated process cannot regain networking, so connected verification is separate. Journal reopening here tests in-process record continuity. Persistent browser restart and payer reconnection belong to the ordinary PWA tests. The WAV path uses no real microphone or speaker.
