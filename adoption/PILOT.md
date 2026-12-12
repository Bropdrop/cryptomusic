# Should a wallet offer “Send by sound”?

**Keep the conventional path.** Test sound only where a nearby wallet needs a signed transfer for review before broadcast and the camera may be unavailable. If the sender can simply submit and share a receipt, stop here.

**Pending** — physical payment proof, user trials and wallet partnerships. The [SDK](sdk/README.md) encodes and checks a complete signed test transaction. The wallet owns signing and submission. Both parties must independently confirm addresses first. Without a camera, use previously verified contacts or compare the full addresses after copying.

## What changed for SDK 0.1.1

- **Add a comprehension check.** The [local consumer](consumer/result.json) showed four captures with one wallet broadcast. A second, deliberate raw submission by the harness did not change the ledger. After asking the unprompted comprehension question below, ask the receiver to explain a repeated capture before confirmation. Count a belief that capture means payment as a comprehension failure. A replay should reopen the same wallet record while the network enforces the nonce.
- **Split the clock.** The [CPU benchmark](speed/README.md) found a 29.08 ms p95 wall time to decode one repeated digital file on a cloud host. The song lasts 17.82 seconds. Record setup, permission, wait for start, actual sound duration, decoder delay, review and any network wait separately on each device. Record the first reason for switching before suggesting alternatives. Follow the [decision gates](speed/README.md#proposed-decision-gates) before spending effort on faster tones. A protected-mode comparison would also have to time key authentication and both pairing messages. Keep the current trial on the standard local profile.
- **Check integrability before recruiting pairs.** First run the [one-engineer exercise](evaluation/README.md). Preserve setup failures and unaided review time. If the integration needs coaching, fix and retest the docs with a fresh engineer before scaling recruitment. If the [phone run](field/README.md) misses a complete frame, address timing and capture reliability before changing payload speed. If either gate is missing, keep the comparison plan provisional.

There are no field observations or outside-developer timings in this release. These changes are based on team-run software results. Do not adjust thresholds retrospectively.

## Spend in stages

1. **Confirm demand.** With partner permission, count four weeks of eligible nearby reviews, camera-unavailable cases, conventional completions, failures and unknowns. Interview both roles about the last failure. Exclude generic payments and downloads.
2. **Prove the physical path.** Run ten fresh speaker-to-mic lab captures each way at 0.5 m on two authorized phones. Require ≥9/10 exact recoveries per direction, no wrong review and working cancellation. Log every miss, browser, device, processing, volume step and orientation. The [funded physical payment and replay protocol](../pay/docs/field.md) remains a separate, pending gate before any settlement claim.
3. **Compare the handoff.** First have staff exercise all routes in one private partner wallet. The signed-transfer comparators below need implementation. PAY-001’s existing request QR travels in the opposite direction.

## Freeze the comparison before enrollment

Use disposable **local lab** wallets, exactly 1 LAB-USDC, no broadcast capability and a private room. Count pairs approached, eligible, consenting, starting setup, failing setup and assigned. Separately time and count setup taps from wallet opening through unlock, request exchange, full address and fee checks and one authorized signature.

| Receiver condition | Audio first | Conventional first |
|---|---:|---:|
| Camera unavailable, simulated by policy | 20 pairs | 20 pairs using an authenticated nearby share link |
| Camera available | 20 pairs | 20 pairs scanning a signed-transfer QR |

Use the fastest existing recipient-bound share action. Keep signed bytes out of URLs and analytics. Match bytes, checks and review screens. Include pairing, prompts and rescans. Offer immediate switching in both arms. Hold the study if no comparable path exists.

Freeze build, devices, fresh permissions, quiet room and 0.5 m spacing. Assign 80 adult pairs, each person once, using concealed shuffled blocks of all four cells, ten blocks per device direction. Announce only the goal.

> Get this test transfer onto the other wallet for review. Tell me when you are done. You may switch methods or stop at any time.

Start when routes appear. Observe silently until correct review or 90 seconds. Ask “What happened, and what still has to happen?” The receiver must distinguish capture from submission and settlement. Count staff intervention as help. Preserve the clock, assignment and signed bytes on retries. Never replace dropouts.

## Decide from all assigned pairs

**Primary** means exact intended review within 60 seconds, understood, no assistance, no route switch and no incident. Include all assigned pairs in each denominator. Report fallback-inclusive completion separately under the same time and comprehension rules. Show counts, Wilson 95% intervals, permission friction, retries, taps, abandonments, switching, missing records and median time among primary successes. Inspect the camera-on comparison even if it strongly favours QR.

**Stop immediately** for wrong review, unauthorized signing or relay, recording exposure, stuck microphone or harm. Isolate devices and require independent incident review. Unknown safety blocks progress. Always offer a silent accessible path. Require explicit microphone consent, local processing and release on capture, stop, backgrounding or the 25-second limit.

**Advance only to a larger supervised study** if all 80 pairs are accounted for without safety issues and camera-off audio meets every proposed hurdle.

- At least 18/20 primary successes and at least 10 percentage points above link.
- Median primary time at most 45 seconds, at most one abandonment.
- More timely reviews than link even after including fallback in both arms.

A two-pair gap can arise by chance. Power a confirmatory study using observed control rates and the minimum economic lift. Replicate across phones, accessibility needs, speech and competing music. Compare voluntary repeat use against the default path over four weeks.

## Partner and economics gates

After the first outside evaluation, use the [published terms](sdk/LICENSE) to plan a separate two-team follow-up with owner approval. Count invited → accepted → installed → successful two-device review → repeat use at week four. Track elapsed hours, support touches and all dropouts. Require both teams to integrate in ≤16 engineering hours each without maintainer code changes, reject wrong participants and unsupported chains, handle repeat hashes once, and demonstrate a working fallback. Require one team to repeat voluntarily and sponsor a larger test.

**Illustrative CAD per month.** Assume 50,000 eligible reviews × 10% camera unavailable × 50% choosing audio = 2,500 uses. A 10-point completion lift × CAD 2 of avoided support per additional completion yields CAD 500. Deduct CAD 125 usage support at 5¢ each, CAD 100 operations and CAD 200 setup amortization (16 h × CAD 150 / 12 months). Net CAD 75 before licensing, legal, audit or acquisition costs. At five points the net is −CAD 175. Break-even is 8.5 points before those exclusions. Replace each assumption with partner data and include all costs. Voluntary selection can change the measured lift. Require positive conservative economics before expanding.

**Before a public launch.** Before external evaluation verify SDK, music and dependency ownership, licences, notices and redistribution terms. Require legal and privacy review of consent, data handling and applicable payment rules. Before scaling require independent security review of identity binding, hostile inputs, signature confidentiality, replay and settlement, plus device limits, monitoring, rollback and a partner kill switch.

## Blank records and scoring

Copy [blank.csv](trials/blank.csv) outside Git. Use one random six-character uppercase alphanumeric pair code per assignment. No names, addresses, transaction IDs, timestamps, audio or open text. Restrict access, keep consent separately and delete trial rows within 30 days after analysis. Retain aggregate counts only.

| Columns | Coding |
|---|---|
| camera, first | `off` or `on` with `audio`, `link` or `qr` per assignment |
| permission, attempts, taps | First route’s `none/granted/denied/unknown`. Count all attempts and both users’ taps through exit. Leave unobserved counts blank. |
| help, switched, understood | `yes/no/unknown`. Use unknown for comprehension without correct review. |
| outcome, review_s | `review/abandoned/timeout/blocked/missing`. Enter elapsed seconds only for exact review by 90 s. |
| reason, incident | Main friction `none/permission/audio/pairing/camera/verification/confusing/other/unknown`. Safety `none/mismatch/exposure/action/mic/injury/unknown`. |

```sh
python3 adoption/trials/score.py /private/path/to/trials.csv
python3 -B -m unittest discover -s adoption/trials
```

The [scorer](trials/score.py) evaluates only the comparison thresholds. Its tests use synthetic rows in memory. A passing score cannot waive any other gate.
