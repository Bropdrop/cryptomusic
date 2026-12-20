# Offline checkout rehearsal

This browser test uses two isolated Chromium contexts on one Linux computer. Chromium emulates a disconnected payer. The merchant can reach a fresh Anvil process on loopback. Both accounts use actual locally generated keys, test balances and EIP-712 signatures. No Base Sepolia request, physical phone, speaker or human participant enters this experiment.

## Repeat

Use Linux x86-64, Node 24 and a current Chromium. Set `CHROMIUM` if the browser is outside `/usr/bin/chromium`. Run from the repository root.

~~~sh
npm ci --prefix pocket --ignore-scripts
node pocket/test/journey.mjs
node pocket/test/journey.mjs --qr-first
~~~

Each invocation starts its own server and disposable chain. The harness closes both and discards its profiles on exit. Run sequentially on an idle machine because realtime virtual input can miss samples under load. No credentials, outside provider, manually started server or faucet are needed. The process returns nonzero on an unmet assertion.

The [main script](../test/journey.mjs) writes no repository artifacts by default. Add `--record` to update the corresponding results JSON or save a separate failed attempt. Set `POCKET_SHOTS` to a **private, new directory** to save local screenshots, QR images, signed lab WAVs and a run report. The recorded lab messages include an authorization restricted to that disposable trial. Keep them private unless deliberately preparing a lab demonstration. No private key, wallet vault, passphrase, browser profile, raw merchant transaction or ambient recording is saved in the reports.

## What the checks exercise

1. Preload the PWA and provision two test accounts, each with 5 LAB-USDC and 0.01 simulated ETH. The payer starts with an empty order list. Once Chromium disables its network, an uncached OPTIONS probe must fail and the page must report offline. Even an HTTP error response would count as connectivity. Repeat this control before signing and after recovery. Collect all payer RPC attempts during the offline interval.
2. Only then create a new merchant invoice. Read the actual QR rendered by the merchant browser and download its WAV. The payer imports a screenshot of this QR, then imports the WAV as a duplicate. Check the complete recipient address and the unsigned review state. Click the actual approval control. Close playback before completion, reload while disconnected and unlock again. The saved approval time, authorization ID, displayed QR content and downloaded recording must remain identical.
3. Import the same authorization by two paths. The default run uses a Chromium file-backed virtual microphone first, then a screenshot of the approval QR. The other run uses the QR first as fallback after interrupted playback. The script writes the **new** payer WAV into Chromium’s virtual input with one second of leading silence and three seconds of trailing silence. The payer also plays the recording. These two digital paths have independent clocks. Sound from a speaker does not feed the virtual device. The browser must release the microphone. Confirm that capture and replay alone leave balances unchanged.
4. Review the merchant fee and submit the signed operation. Inspect the already persisted transaction hash when the RPC is intercepted. Forward it to the real local EVM, require the matching successful submission response and drop that response before JavaScript sees it. Require an unresolved order, reload the merchant and check the original transaction. Re-deliver the saved WAV after settlement. The acceptance conditions include one broadcast, one merchant nonce increment, one transfer and unchanged balances on repeat.
5. The merchant signs a status. The default run uses its QR image first and then the equivalent WAV. The alternate run reverses the order. Reload the disconnected payer again. Require one saved merchant report, the same invoice and transaction hash, and zero payer network observations. Export the receipt.
6. Reconnect the payer, prove the uncached probe now receives a response and require a receipt RPC. Export a second receipt and compare it with the first, preserving the merchant statement separately. A [second parser](../test/journey/observe.mjs) verifies both merchant signatures, EIP-712 identity, exact input, receipt and transaction, canonical block membership, local finality, matching authorization and token events, authorization consumption, exact movement and gas accounting. This observer bypasses the application code and reads the same trusted lab RPC. It cannot establish public finality or independence from the node operator.

## Reading the measurements

Each WAV is decoded from actual PCM samples. Each QR is decoded from a screenshot of the rendered SVG. The report requires the same packet bytes for both. The application receives real file imports and a browser media stream. No decoder gets expected bytes. Input hashes in the JSON identify the sources used, including an uncommitted change list when applicable.

The timing fields use monotonic milliseconds. QR image and WAV timings start at file selection and end after a persisted delivery and rendered state. They exclude user positioning and prior generation. Virtual microphone time begins at Listen, includes the input padding that played before detection and ends when capture stops. The player duration is recorded separately. Approval includes the scripted tap, signing and UI transition. Local RPC acceptance, submission with a lost response, reconciliation and the payer check after reconnecting are distinct intervals. The full disconnected interval includes screenshots, fault injection, accessibility scans and duplicate deliveries. It cannot estimate the speed of an uncoached checkout.

The harness checks document width at 320, 360, 390 and 412 CSS pixels. Automated axe checks run at 390 pixels using WCAG 2.0 and 2.1 A/AA tags. A clean scan cannot establish conformance or replace assistive-technology and human testing.

## Controls and failures

The QR-first run deliberately opts in to a separate **software** microphone recording. It decodes the saved recording, compares the recovered bytes to the offline approval, checks the field log and discards the recording. The other run leaves recording off. A separate race in the QR-first run opens two same-origin tabs after the checkout has completed. Both tabs unlock the same payer profile. Each receives a different fresh request. The harness attempts both approvals concurrently and requires one saved authority, one refusal and no additional broadcast. Neither competing invoice is submitted.

During development, the first browser rehearsal halted after the offline reload because the harness compared a pending locator-count promise with zero. Both saved recordings had matched byte-for-byte. No submission or virtual input had occurred at that point. Correcting the missing await allowed the full check to run. This is an incomplete development run, excluded from the paired protocol results below.

## Recorded results

Two fresh rehearsals at commit `1be0c2be3b1f5bc092d2ac414c1f0bd49ae9fc54` passed with identical source hashes, separate disposable keys, different requests and different Anvil instances. Chromium 156.0.8078.79 ran on Linux with Playwright 1.66.0. Each run passed all six disconnected probes and two online controls. The payer made zero RPC attempts in either offline interval. The merchant dropped one successful submission response per run. Each run produced one broadcast, one consumed authorization, one matching transfer and no additional debit after replay. The payer independently checked both reported results after reconnecting.

| Monotonic elapsed milliseconds | [Audio first](../results/journey.json) | [QR fallback first](../results/journey-qr-first.json) |
|---|---:|---:|
| Open, provision and fund two profiles, including welcome screen checks | 2,369 | 2,238 |
| Create request | 80 | 75 |
| Request via QR image / WAV file | 110 / 730 | 98 / 498 |
| Scripted approval and rendering | 137 | 161 |
| Authorization via virtual microphone | 19,581 | 19,571 |
| Authorization via QR image / WAV file | 98 / 393 | 88 / 358 |
| Merchant fee quote | 124 | 274 |
| Merchant submission including lost reply | 205 | 333 |
| Local broadcast RPC alone, included in previous row | 27 | 30 |
| Check existing transaction after merchant reload | 123 | 121 |
| Generate signed merchant status | 93 | 95 |
| Return via QR image / WAV file | 159 / 478 | 98 / 479 |
| Full disconnected interval including test overhead | 32,014 | 32,645 |
| Payer network check after reconnecting | 138 | 127 |

The primary run completed authorization by virtual microphone and returned the first merchant status by QR image. The second run completed authorization by QR image after interrupted playback and used the status WAV first. Both also tested the other path against the same authorization. The displayed QR and downloaded WAV decoded identically for all six messages. Each signed request, authorization and report occupied 142, 121 and 182 bytes respectively. QR text occupied 194, 166 and 247 bytes. Each CM-PAY-1 frame lasted 17.82 seconds, including padding and error correction. Request and return WAV imports bypass real-time playback. Three full real-time playbacks alone would take 53.46 seconds. QR image imports completed faster here. Camera acquisition, room acoustics and human approval time are unmeasured. Two observations give little basis for a latency percentile.

In both ledgers the payer moved from 5 to 4 LAB-USDC and the merchant from 5 to 6. The payer retained its native balance and account nonce. The merchant spent 85,543,475,648,430 simulated wei in the primary run and 85,527,859,588,374 in the second. No public transfer resulted. Each run included 18 scanned screens without a detected axe 4.14.1 violation or horizontal overflow at the tested widths. The two-tab control blocked one of two competing approvals and added zero broadcasts.
