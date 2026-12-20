# Pocket Change · Send by sound

**Powered by Cryptomusic** · Android-first test PWA · Disposable test accounts only

[Watch the 87-second checkout](film/Pocket-Change.mp4) · [One-page brief](brief/Pocket-Change-Brief.pdf) · [Install on two phones](docs/field.md) · [Integration guide](docs/integration.md) · [Phone card](brief/Phone-Checklist.pdf) · [Evidence](results/manifest.json)

A merchant signs a fresh invoice. An offline payer reviews the exact destination, one test token and the validity window, then approves an ERC-3009 authorization. The recipient accepts it through music or QR, pays the gas and returns a signed statement. The payer stores that statement without internet and checks settlement separately after reconnecting.

**Three Base Sepolia payments finalized.** The [funded operator run](docs/funded.md) moved 3 test USDC using digital WAV and QR text. Physical validation remains pending. The standard app uses an internal disposable Ethereum signer. A [separate Node experiment](docs/pq.md) adds post-quantum verification and encryption.

## Start here

Use Linux x86-64, Node 24.22.3 and npm. No external account, key, API service or Android SDK is needed for the local rehearsal. Run from the checkout root.

~~~sh
npm ci --prefix pocket --ignore-scripts
npm run lab --prefix pocket
~~~

Open [http://127.0.0.1:3040/pocket/lab](http://127.0.0.1:3040/pocket/lab) in **two different browser profiles**. Tabs in the same profile share a signer. Use current Chrome or Chromium with Web Crypto, service workers, local storage and Web Locks. In this mode the host also serves a separate Base Sepolia profile on [the public-network route](http://127.0.0.1:3040/pocket). There is no global mode switch that can change a pending order’s network.

1. On each side create a test wallet with a unique disposable passphrase. Select **Add lab funds** once per wallet. Expect 5 LAB-USDC and 0.01 simulated ETH each. Wait for “Offline app saved on this device”.
2. **Disconnect the payer now.** On two phones use airplane mode with Wi-Fi off on the payer. Keep the merchant online. On one computer use the payer page’s browser offline emulation. The disconnected payer can reopen the app from cache. For a digital demonstration use **Save WAV** or **Copy QR text** on the sender and the recipient’s file or text input. Never use an online clipboard for an offline test.
3. The merchant chooses **Get paid** to create a new invoice. The payer selects **Pay**. Start Listen before playback, or use the QR. Compare the full intended recipient address on both screens. A signature proves key control. The merchant’s business identity is unverified.
4. The payer chooses **Approve 1 LAB-USDC** once. The merchant chooses **Receive payment** and starts listening. The payer presses **Play payment** at moderate volume. The same stored operation is available as a QR or WAV. A stopped playback leaves the authorization valid.
5. The merchant reviews the captured payment, selects **Check fee**, reviews the execution cap and estimate, then chooses **Sign & submit**. Use **Check network** until the receipt shows the exact transfer and finality. The lab advances blocks quickly. A missing response leaves the saved transaction unresolved.
6. The merchant chooses **Return status**. The payer uses **Receive merchant status**, saves the signed report while still offline and exports a receipt. Reopen **Activity** to confirm persistence. Reconnect the payer, choose **Check network** and compare the new network observation with the retained report. A captured or reported payment alone cannot establish a sale.
7. Replay the identical approval into **Receive same approval again** on the original invoice. Verify the original hash, one transfer and balances of **4 and 6**. Use **Refresh balance** on each home screen. No replacement signature is needed.

**Restart and reset.** A page reload locks the wallet. Unlock on the same origin and resume in Activity. Ctrl+C followed by the same lab command starts a **new**, empty Anvil instance and account scope. It cannot reconcile a stopped local chain. Use a fresh dedicated Chrome profile to start over without deleting existing data. The Base profile persists across host restarts at a stable origin. Keep unresolved records until fully reconciled. No server recovery or account import exists.

## Installation and evaluation paths

| Path | Command or guide |
|---|---|
| Android PWA | [Private HTTPS and short-lived test CA](docs/field.md). In Chrome use **Add to Home screen → Install**. Wait for cached readiness and reopen offline. Plain HTTP on a LAN cannot provide the microphone flow. No APK was built |
| Temporary Cloud preview | Start `HOST=0.0.0.0 PORT=3000 node pocket/server.mjs --lab` in the authorized private environment if the preview is down. Open the current authenticated port 3000 URL. Root redirects to the local lab. Lab restart creates a new simulated chain |
| Public testnet profile only | `npm start --prefix pocket` then open `/pocket`. [Funding, direct RPC and independent verifier](docs/base.md). The payer needs test USDC and the merchant needs test ETH |
| Three-test operator path | [Three finalized transfers](docs/funded.md) · [Linux operator instructions](docs/series.md) · [Earlier empty-wallet controls](docs/base-trials.md) |
| Working integration | `node pocket/example/checkout.mjs` exercises the real wallet and settlement interfaces on a fresh local chain. [Adapter responsibilities](docs/integration.md) |
| Separate PQ experiment | [CM-PC-PQ-2](docs/pq.md) and [end-to-end demo](docs/pq-demo.md). The post-quantum check takes place in the wallet and merchant software. Standard Base authorization and settlement remain classical |

## Current gates

| Gate | Result | Scope |
|---|---|---|
| App and terminal | Passed with evidence | [Two scripted checkouts](docs/journey.md), interrupted playback, restart, receipt export, dropped response after acceptance, replay, two-tab exclusion |
| Wallet integration | Passed with evidence | Real disposable internal signer. No import or server recovery. **External wallet integration is not implemented** |
| Payer-offline checkout | Passed with evidence | Separate browser profiles with payer networking disabled before request creation through saved report, zero payer RPCs, separate checks after reconnection. Linux socket-denied payer in [three local transfers](results/three-local.json) |
| Digital acoustic transport | Passed with evidence | 15/15 canonical WAVs. 150/210 exact in the selected digital matrix with 60 misses and 0 wrong. All 15 interrupted approvals or messages recovered through QR. [Conditions](docs/audio.md) |
| New Base Sepolia payments | Passed with evidence | [Three distinct finalized transfers](docs/funded.md) of 1 native test USDC each. Two RPC providers agreed. One submission per order, including interrupted WAV recovery via QR text. Digital operator run only |
| Physical speaker-to-phone | Blocked | No accessible phones. [Field tools and protocol](docs/field.md), [empty form](brief/field-template.json). No human testers |
| Original PQ recovery | Blocked | GitHub lacked commit a6af31b and no original kit was supplied. [Baseline](docs/baseline.md) |
| New PQ integration | Passed with evidence | [New Node proof](results/pq-demo.json), [encrypted recording](results/Pocket-PQ-2.wav), 4,626 response bytes, 22 s. [Independent parser and cross-language checks](docs/pq-observer.md). [New media sweep](docs/pq-audio.md) 52/76 exact, 24 misses, no wrong outcomes |
| Pilot readiness | Blocked | Two real devices, uncoached tasks, external wallet integration and independent security review remain open |

## Verification

Use current Chromium at `/usr/bin/chromium` or set `CHROMIUM`. The independent observer needs Linux with `/proc`, libseccomp2, Python 3.10+ and OpenSSL CLI 3.5+. The TLS installer and optional interoperability harness use `cryptography==50.0.0` from the existing Python lock. Film and audio codec checks use FFmpeg and ffprobe. See [the indexed commands and evidence](docs/evidence.md) for the longer runs.

~~~sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r pilot/requirements.lock
node pocket/check.mjs
node --test --test-concurrency=2 pocket/test/*.test.mjs pocket/public/verify.test.mjs pocket/test/pq-observer-interop.mjs
node pocket/test/install.mjs
node pocket/test/journey.mjs
node pocket/public/series.mjs --lab
node pocket/pq/demo.mjs
node pocket/film/check.mjs
~~~

For a read-only network check of the three existing payments, run `node pocket/public/check-funded.mjs`. [Verification scope](docs/funded.md#verify-without-spending). This needs no wallet.

All fresh demonstrations use independent ephemeral or disposable keys. Expect new addresses and hashes. The [digital movie](film/README.md) contains replayable local-only test messages. Never record production credentials or live approvals.

## Trust, data and scope

**CM-PC-1** binds the merchant-signed invoice to the payer and the exact chain, token, amount and expiry using a 32-byte authorization nonce. The recipient must submit. The token enforces one use. The wallet recognizes repeated delivery. [Wire format](docs/wire.md) and [network lifecycle](docs/rail.md) describe the distinct request, authorization, transaction, status and receipt IDs. Inclusion, confirmation and finality are checked separately. The token authorization expires on chain. A signed merchant transaction can still consume gas on a revert. Execution caps do not cap all network charges.

**Storage and recovery.** The account, encrypted private key, raw authorization, pending transaction, attempts and observations stay in the browser’s version-1 localStorage journal. Web Locks serialize updates. No migration is needed from earlier projects. The test signer uses PBKDF2-SHA256 at 600,000 iterations with fresh salt and AES-256-GCM. The wallet locks on page exit or five minutes of inactivity. Loss of browser storage or the passphrase can permanently strand test assets. A compromised browser or host can control the account. No production custody, independent audit or hardware isolation is claimed.

**Privacy.** The normal application processes microphone samples and camera frames locally. Only a consenting tester can opt into keeping the next capture locally under Settings. No analytics or background listening. Public addresses, signatures and amounts are visible in the handoff and observable by bystanders. The merchant sends the approved transaction to the selected network, and the Base RPC sees queried addresses and metadata. A trusted private origin is essential. Follow the [retention and test checklist](docs/field.md). The [merchant brief](brief/README.md) covers future coupon reconciliation, prior art, commercial hypotheses and an unsent draft. No new licence applies to the rest of the repository.
