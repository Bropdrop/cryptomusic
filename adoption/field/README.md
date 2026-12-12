# Check a witnessed replay

**Field evidence pending.** Use this after the supervised [PAY-001 two-phone procedure](../../pay/docs/field.md). The [Soundcheck sample](../README.md) is a local rehearsal and cannot supply Base Sepolia evidence.

## Keep three observations separate

| Question | Evidence to collect | Limit |
|---|---|---|
| Did the recording cross the room twice? | A witness sees the Motorola speaker play and Samsung start two fresh microphone captures. Both receiver records show the same full transaction hash, nonce and expected wallets. | A matching file or microphone label alone cannot distinguish physical from virtual input. |
| Did the wallet recognize a repeat? | The second capture says **Already captured**, increments the repeat count and offers no new transfer. Record any second submission separately. | Local history recognizes a hash. A missed frame provides no replay evidence. |
| Did the chain show one transfer? | An independent operator checks two reports for one canonical receipt and unchanged balances and nonce through a later finalized checkpoint. | The sender nonce allows a signed transaction to execute once on that chain. A newly signed payment with the next nonce is a different authorization. A receipt cannot reveal how many broadcast attempts occurred. |

## Collect the two reports

Use consenting operators, dedicated test wallets, a private room and no other account activity. Keep [the blank run log](../../pay/docs/field-template.json) outside the checkout. Synchronize UTC clocks and record uncertainty. The observer must compare the full addresses from both phones and the sender’s hash **before submission**. Never derive the expected identities solely from audio.

1. Open **/pay** over trusted HTTPS and confirm Base Sepolia, 84532. Sign once for exactly 1 test USDC and keep the WAV private. Anyone with the recording can relay it. On the Samsung start listening before the Motorola plays the full 17.82 seconds. Check the microphone source, participants, token, nonce and hash. Stop on any mismatch. Require explicit Samsung submission and verified finality on both devices. Save both public test records privately.
2. At first finality run the following from the checkout root using Node 24 and the locked Pay dependencies. Set the three variables to the independently recorded public values. Check the [observer](../../pay/verify.mjs) exits 0 and all four balance snapshots are present before replay. Record any inconclusive attempt under a unique filename. Never re-sign to recover a timeout.

```sh
umask 077
proof="$(mktemp -d)"
node pay/verify.mjs "$TX_HASH" "$MOTOROLA_ADDRESS" "$SAMSUNG_ADDRESS" > "$proof/first.json"
```

3. Start a fresh Samsung microphone capture. Play the saved WAV through the Motorola speaker with a local player. Do not import it on Samsung. Check the repeated capture against the first, save a separate receiver record and log the replay end in UTC. No further signing or submission. Set `REPLAY_END_UTC` to the witnessed time in `YYYY-MM-DDTHH:MM:SS.sssZ` format. Use the latest plausible end if clocks differ. An uncertain order leaves the run inconclusive.
4. Collect another observer report after replay. Finality can lag for many minutes. A second report can show the original transaction finalized while the **checkpoint itself still predates the replay**. Wait until `finalized_utc` is strictly later than replay end. Use a new filename for each check.

```sh
later="$(mktemp "$proof/after.XXXXXX")"
node pay/verify.mjs "$TX_HASH" "$MOTOROLA_ADDRESS" "$SAMSUNG_ADDRESS" > "$later"
python3 -B adoption/field/check.py "$proof/first.json" "$later" "$REPLAY_END_UTC"
```

## Read the comparison

[check.py](check.py) is offline and writes no files. It rejects missing history and changed balances. Its output omits identifiers and input paths.

- **Exit 0 · `consistent_snapshots`** means both reports agree on network, token, sender, recipient, hash, nonce, receipt block and log index. Each reports one matching transfer. At the inclusion block, sender and recipient change by −1,000,000 and +1,000,000 units and the next sender nonce advances once. Both reports’ finalized and latest snapshots preserve the resulting state. The second finalized height exceeds the first observed head.
- **Exit 2 · `not_established`** means the evidence is incomplete, stale, malformed or inconsistent. Preserve discrepancies. Check clocks and use the original hash for fresh reads. A missing first observation cannot be recreated after the replay.

The checker requires the exact observer JSON schema. It rejects future heads, future observations and a head more than 120 seconds from its report start. Trusted historical reports can be compared later. Block-end balances include unrelated activity. Two snapshots cannot exclude every intervening event. The files are unsigned and the observer relies on a public RPC. Independently inspect the original inputs, receipt and [explorer](https://sepolia.basescan.org) before drawing conclusions. No checker output certifies a payment or a physical replay.

Delete private evidence according to the agreed retention period. Keep signed audio, transaction details and wallet data out of Git. Remove temporary device trust after testing.

## Reproduce checks

```sh
python3 -B -m unittest discover -s adoption/field
python3 -B adoption/field/preflight.py
```

The first command uses only synthetic data in memory. The optional second command queries public Base Sepolia for chain ID, code, decimals and block availability. The [recorded read-only result](preflight.json) establishes availability at one point only. The initial default HTTP client received 403. The identified field client completed the probes. Neither command signs, broadcasts or requests funds.
