# Pocket Change · two phones at an attended counter

[Printable checklist](../brief/Phone-Checklist.pdf) · [Empty template](../brief/field-template.json)

**Field and human studies pending.** This is a protocol for consenting testers. It contains no measured phone results. Use one Motorola moto g 5G (2023) and one Samsung SM-A115W if those are the devices actually available. Record the Android build and the current Chrome version from each phone. A substituted phone needs its own results.

## Prepare the test

Use a quiet private room and dedicated disposable wallets. Keep all test data private. Do not accept deposits, involve real customers or release goods. Use different test-only passphrases of at least 12 characters. Never log passphrases, recovery words, private keys or raw signed authorizations. Someone nearby can record or relay an audible message. A signature proves control of an address and an approved operation. Establish the intended merchant separately.

1. Install from a **trusted HTTPS origin** on both phones. For an existing authorized HTTPS host use `/pocket/lab` for the isolated rehearsal or `/pocket` for Base Sepolia. On a private LAN, follow the setup below. Stay on the same origin, port, mode and browser profiles. Keep the lab process running for the entire series.
2. In Chrome choose **Add to Home screen → Install** where supported. Open once online, let installation finish, then reopen offline to check the application shell. Return online for setup. An ordinary bookmark alone does not establish offline availability. Record the actual launch mode. Decline password saving.
3. Generate **two** test accounts, one per phone. Record each complete public address from its own screen before receiving any message. Check clocks against UTC. In the local rehearsal tap **Add lab funds** once on each phone for lab credits and simulated gas. For a separate public run, use the [Base instructions](base.md) and check **84532**, Circle native test USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e` and 6 decimals. The payer needs at least **1 test USDC** and the merchant needs enough **test ETH** for gas. Reverse funding needs when reversing roles. Keep these accounts free from unrelated activity.
4. Copy the [empty observation form](../brief/field-template.json) into a private folder outside Git. Change its label and collection state. Copy rows from `blankRows` into the corresponding arrays. Use one trial per new invoice and one attempt per reception, including failures. Leave unknown values null. Record the tested commit, configuration hash, route, actual phones, volume step and maximum, orientation, distance, cases, sound processing, sample rate when exposed and environment. A volume setting is not a calibrated sound level.
5. Use the app's field tools at `/pocket/lab#field` or `/pocket#field`. Export each device's attempt log and save it with the trial ID. Tie it to the witnessed setup and observation form. A microphone label cannot prove that a loudspeaker and a physical phone were used. Keep virtual input, injected samples, file imports and camera images in separate series.

### Private LAN setup

Use the repository root and a trusted network. This example needs Node 24, Linux x86-64, Python 3 and the computer's own private IPv4 address. Replace the example address. If HTTPS is already configured, skip certificate generation.

~~~sh
npm ci --prefix pocket
python3 -m venv .venv
.venv/bin/python -m pip install -r pilot/requirements.lock
ip=192.168.1.50
certs="$(mktemp -d)/phone"
.venv/bin/python -m pilot.dev_https "$ip" "$certs"
printf 'Transfer only %s/test-ca.crt\n' "$certs"
HOST="$ip" PORT=3443 TLS_CERT="$certs/server.crt" TLS_KEY="$certs/server.key" npm run lab --prefix pocket
~~~

Transfer **only** `test-ca.crt` securely to the authorized phones. Check its SHA-256 fingerprint against the computer. Use Android's **Security → Install a certificate → CA certificate** on each test phone, subject to device policy. Menu labels vary. Require warning-free HTTPS in Chrome at `https://192.168.1.50:3443/pocket/lab` with the chosen IP. A plain LAN HTTP page cannot meet this test. Remove the temporary trust after testing. Keep the private key on the host. For the public profile, finish the lab series, start a separate host using the same environment variables with `npm start --prefix pocket` and open `/pocket`. Check wallet, funds and network again.

### Audio and privacy

Use the receiving phone's built-in microphone and the sending phone's speaker. Disable Bluetooth audio and headsets. Keep screens visible and speaker and microphone openings unobstructed. Start at moderate, comfortable volume. Set and record a fixed step per device during setup. Avoid changes after freezing the protocol.

Obtain separate, explicit permission from everyone in range before saving any microphone samples. Turn on diagnostic recording only for that attempt. If permission is absent, export the event log alone and mark audio retention declined. If permission is granted, save the receiver's actual sample locally, including failed windows. Compute `sha256sum` over each file. Label the device and build, use pseudonymous run IDs, restrict access, and delete recordings and identifiable logs by the agreed deadline. Suggested maximum retention is seven days. Stop if a bystander enters. No uploading, sharing, filming passphrases or attaching live signed recordings to issues. A saved sender WAV is useful for replay. It cannot substitute for a receiver microphone sample.

## First checkout and witnessed replay

Start with **Motorola as payer**, Samsung as merchant, at 50 cm in quiet. Record setup time separately. One observer records UTC boundaries and timings on a single stopwatch. For each audio leg the receiver taps Listen first, grants permission and waits for readiness. Start playback within 1–2 seconds. Play the full 17.82-second phrase. Record the actual start offset. If an attempt fails, preserve the failure before starting another capture. Stop the audio when leaving the step.

1. **Disconnect before the request.** On Motorola switch on airplane mode and explicitly turn off Wi-Fi, Bluetooth and any network tether. Show the witness the controls. Check a fresh, uncached online resource fails. Record the time and retain a redacted screenshot or witness record. Keep Samsung connected and confirm a fresh balance read. The payer stays offline through step 5.
2. **Request.** Samsung uses **Get paid** to create a fresh one-token request *now*. Motorola opens **Pay**, receives the request by microphone and reviews the exact amount, token, network, validity, invoice and merchant-paid fees. Compare the entire recipient address against Samsung's independently read account. A displayed name alone is insufficient. Stop on any mismatch.
3. **Approve once.** Motorola approves once and signs offline. Save a private copy with **Save WAV** for the later replay. On Samsung tap **Receive payment** and **Listen for payment** against the same invoice. Once ready, Motorola taps **Play payment**. Record the request and authorization IDs. Compare with the source. A message captured on the terminal has moved no funds. For a missed phrase, repeat the same approval by sound or change to its full QR. Never request a new signature as a recovery step.
4. **Submit.** Samsung checks the payer account and amount, selects **Check fee**, reviews the estimate and taps **Sign & submit**. Record the transaction hash, send time and actual network observations. If connectivity fails, preserve the pending state. Reopen the existing entry and reconcile its original operation. A successful RPC response alone cannot confirm a transfer. A revert may still cost gas.
5. **Return status while Motorola is still offline.** For the standard trial, use the first available included-or-later outcome with the matching transfer. If the terminal remains unresolved, return that state when possible and score settlement separately. Samsung selects **Return status**. Motorola selects **Receive merchant status** and starts listening. Samsung plays its signed report. Motorola stores the **merchant-reported** result and checks it under **Activity**. Use **Save receipt JSON** before reconnecting. Preserve this original report. Reopen the payer PWA offline and verify the entry is still there. Show the network controls again. Log any reconnection early as a failed offline condition, even if the payment succeeded.
6. **Check independently.** Reconnect Motorola. Tap **Check network** for the existing payment. Keep the later on-chain observation and earlier merchant report separately. On Base run the separate [observer](base.md) using the public values recorded from each wallet. Require the canonical successful receipt, exact USDC transfer from payer to merchant for 1,000,000 units, matching authorization and finalized checkpoint. Compare starting and ending balances. Record the merchant's gas separately. Save the observer output before replay. The isolated lab can test the same workflow locally. It supplies no evidence of a public transfer.
7. **Play the same signed payment again.** On Samsung select **Receive same approval again**, then start listening on the original order. Replay the original approval from Motorola using a private local player or the existing payment if available. Use real speaker and microphone. Record the outcome, end time and any repeat indicator. Require the same authorization ID, original transaction and no extra debit. Do not intentionally submit a second paid transaction. Check again after a finalized checkpoint later than the replay, allowing for clock uncertainty. Compare both snapshots and count matching transfer events. If the state is stale or the data incomplete, retain the result as inconclusive. The token enforces authorization use. The app recognizes repeats and retrieves history. Audio carries the bytes.

For the public run, keep separately named copies of the exported receipts outside source control. Set the actual paths and run the following from the checkout root before and after replay. Verify that the payer’s saved request ID and authorization ID are identical on both devices. Each is a full 32-byte digest. The shorter invoice number is a different field.

~~~sh
umask 077
proof="$(mktemp -d)"
node pocket/public/verify.mjs "$PAYER_RECEIPT" > "$proof/before.json"
# After the witnessed replay and a later finalized checkpoint
node pocket/public/verify.mjs "$PAYER_RECEIPT" > "$proof/after.json"
~~~

Require exit 0 for each check. Preserve failures and rerun with new filenames. The public CLI trusts the provider, so inspect the same hash on [Base Sepolia Explorer](https://sepolia.basescan.org/) as an additional comparison.

If the invoice expires before signing, discard the draft and count that failed attempt. Stopping playback after signing does not cancel authorization. A timeout, stale balance, clock change or local timer cannot establish nonpayment. Reconcile the original entry before another checkout. Never reuse local-chain evidence after a reset.

## Frozen physical protocol · POCKET-001-counter-v1

Run the **smoke series** first on the local EVM. Use three fresh audio checkouts per payer direction, alternating roles. Each complete checkout has three physical legs. Count all six starts, including early exits. Attempt the replay challenge on the first completed checkout in each direction. Rerun the first Motorola → Samsung sequence on Base only after verified funding. Keep it outside the local matrix.

Freeze hardware, room, volume, orientation, build and scoring before the matrix. If anything changes, record a new series. Use the local EVM and fresh invoices. Use a constant 50 cm separation, devices upright in the same marked positions, facing each other, and fixed indoor lighting. Record actual conditions. For speech, use one consenting reader 1.5 m to the side speaking the same neutral text at a conversational level throughout each attempt. The quiet condition has no intentional background source. Keep a gap between attempts.

| Payer → merchant | Background | Sound-first starts | QR-first starts |
|---|---|---:|---:|
| Motorola → Samsung | Quiet | 6 | 6 |
| Samsung → Motorola | Quiet | 6 | 6 |
| Motorola → Samsung | Speech | 6 | 6 |
| Samsung → Motorola | Speech | 6 | 6 |
| Total planned | | **24** | **24** |

Cycle down the four rows six times. In odd cycles start sound first in rows 1 and 4 and QR first in rows 2 and 3. Reverse in even cycles. Within each row complete one trial per channel using separate invoices. QR uses the actual camera and complete codes on the other device for all three legs. Record any repositioning or focus problem. No screenshots imported as camera evidence. Approval, merchant submission and offline rules are identical.

* **Primary outcome.** Count checkouts completed on first attempt at all three legs with the correct report stored before reconnect, per assigned start. Require subsequent matching network verification for a separate verified-completion count. Any wrong amount, recipient, unauthorized signature, second debit or false success stops the trial pending investigation.
* **Recovery.** One fresh retry on the failed leg, then one fallback to the other channel for that same record. Keep the original assignment. Log interruptions, permission denials, missed windows, abandonment, blocked states and recovery separately. After a five-minute checkout cutoff, score incomplete and continue reconciling pending payments separately. Never force another approval to meet a quota.
* **Timing.** From app opening after disconnection to saved offline report, include permissions and all retries. Also measure request, review and signing, approval transmission, merchant network wait, report transfer and reconnect-to-finality separately. Record setup and funding time separately. For every leg report successful first attempts over actual starts and wrong accepts. Show unstarted legs separately. For completed journeys report median, range and sample count by condition. Report pooled p95 only with at least 20 completions in a channel, using nearest rank. Exclude neither failed trials nor late results from counts. Repeated runs on these phones do not estimate population reliability, safety or demand.

## Uncoached usability test · proposed only

Recruit six consenting new payer and cashier pairs for a separate local-only study after the technical smoke series. Use disposable accounts. Observe one unassisted installation and provisioning per person. Never observe passphrase entry. Then disconnect the payer with the witness before each task. Give half of the pairs sound first and the rest QR first. Use a fresh invoice for the second task.

> You are buying a fictional coffee for one test credit. Your phone has no internet. Check who you are paying. Pay once and show the receipt to the cashier.
>
> You are the cashier. Request one test credit from this customer, process it and show what happened. Tell us when you would hand over the coffee.

Observe without coaching. On the second task interrupt the authorization handoff once after signing. Ask both participants what happened, whether the money moved, who reported it and how they can tell. Allow recovery using the existing record. After the offline report, reconnect and ask them to verify. Record permissions, time, requests for help, abandonment, duplicate approval attempts, perceived status and distinction between a merchant report and verified movement. Stop before an unsafe action. Record any help as intervention. Report counts by first assignment, including incomplete runs, and short anonymized observations. This exercise identifies usability problems. Learning effects, a small selected sample and fictional purchases preclude preference or sales claims.
