# Can one outside wallet engineer integrate unaided?

**Pending.** This is a protocol and empty log. It tests one developer's experience with a digital simulation. Keep any result separate from the team’s own consumer run, the [partner gates](../PILOT.md), acoustic measurements and public settlement.

## Before the session

The owner will select the developer later. Review the licence, obtain consent and agree on privacy terms before starting. Recruit one consenting wallet engineer outside the project with no previous access to the solution. Keep consent separate. Have a Linux x86-64 machine with Node 24, npm, an empty project directory and access to download the release and dependencies. No production wallets. Do not preinstall the SDK.

Copy [blank.json](blank.json) outside Git. Give only the [task card](task.md) at the start. Observe locally without recording. Supply no commands, examples, debugging or hints. Count each Part A intervention, including any code assistance, in `support_touches`. Do not reset the clock after retries. A participant can stop without explanation.

## Score two tasks separately

1. Start A on task delivery. Record cumulative whole minutes rounded up, including reading, downloads, setup failures and retries. `setup_min` ends at the first successful SDK import. `review_min` ends at the first exact review. `integration_min` ends when the developer declares completion or reaches 120 minutes. Freeze these observations before opening the reference. Score unobserved items as `null`.
2. Offer optional B after freezing A. Start the new clock when the participant opens the consumer guide. Record `reference_min` through a fresh run and explanation or early exit, capped at 15 minutes. Leave its time and checks null if skipped. Keep any B failure separate from A.
3. Require A within 120 minutes, all A checks, a confirmed outside engineer, zero support touches and no incident for `independent_pass`. Score B separately against 15 minutes and all B checks. Only two passes yield `both_demonstrated`. These are proposed targets. Mark a missed deadline as a failed check for the unfinished task. Keep declines and stops.

## Observation key

Mark each item `true` only when demonstrated, `false` for an observed failure, `null` otherwise. A terminal display with explicit labels is sufficient.

| Part | Evidence required |
|---|---|
| A · fresh_host | Their own project imports the packaged 0.1.1 public API. No copied consumer, implementation lookup, generated solution or maintainer changes. |
| A · exact_capture | Fresh signer, independent expectations, mono PCM, exact recovered bytes and hash verified after decoding. Correct terms displayed as captured before any approval. |
| A · rejections | Vary sender, recipient and network separately. Each mismatch must fail both rendering and receipt. Silence offers retry or fallback without payment. |
| A · history | The SDK’s review helper returns one canonical decimal chain ID and lowercase transaction hash joined by a colon. Reject inconsistent chain, hash or stored key. Show replay pending for an unknown or submitted record, then already finalized for a simulated finalized record. |
| A · approval_required | Declining produces zero mock sends. One approval produces one. Neither replay adds a signature, send or credit. |
| B · fresh_consumer_run | Observe the stock consumer exit successfully with version 0.1.1 and four exact decodes. An archived report does not count. |
| B · canonical_receipt_and_event | Developer identifies the fresh checks for a successful matching receipt, canonical block hash and transaction membership, one matching token Transfer and a canonical simulated finalized checkpoint at or above that block. |
| B · one_transfer_after_replay | One wallet broadcast and one deliberate same-byte submission from the harness. Identify both attempts, the same canonical receipt and one Transfer event. Balances 5/0 become 4/1. Sender nonce advances once. Both balances and nonces stay fixed on replay. The chain enforces nonce consumption. The SDK reopens the recorded status. |

## Local scoring and privacy

Set `stage` to `pending` before contact, `declined` if declined, `running` at start, `stopped` on early exit from A or `finished` once A is closed and B is complete, skipped or abandoned. Mark `outside_engineer` true only after checking eligibility.

Stop immediately for private data exposure, unexpected relay or unauthorized signing. Set `incident` true and initiate private review. Use false only after confirming no incident. Main `friction` accepts none, access, setup, docs, decode, history, network, verification, time or other.

Keep the log private. Exclude names, contact details, addresses, hashes, signed bytes, credentials, recordings, timestamps, terminal output and free text. Delete session data within 30 days of analysis. Retain only nonidentifying conclusions.

```sh
python3 -B adoption/evaluation/score.py adoption/evaluation/blank.json
python3 -B -m unittest discover -s adoption/evaluation
```

Replace the blank path with the private copy for scoring. A zero exit code indicates valid input. Read `outcome` for A and `reference_outcome` for B. Tests use synthetic records in memory.
