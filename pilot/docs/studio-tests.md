# Studio service acceptance

The [run record](../studio-results/service.json) links the tested commit, inputs, tool versions, outcomes and worker observations. All activity uses isolated fictional data. No business account, phone microphone, public platform or real purchase took part.

## Recorded run on 12 December 2026

At commit `b9efea9c5ff9657cc78f39472d9906596146828e`, all 12 top-level tests passed with zero skips. One of these tests ran the 19 unchanged PILOT-001 service checks, all of which passed. All 31 recorded input digests matched the tested revision. Both packaged audio files yielded only the new Luna Cinema campaign ID. The stock-limited campaign accepted 4 of 16 claims and the budget-limited campaign accepted 2 of 16. Each contested code produced exactly one receipt and 15 already-used replies.

The development record includes a failed restart check from an earlier six-test subset. A concurrent source edit introduced an SQL view dependency after fixture initialization. The affected case passed when the app and schema matched. The final run used a fresh version 2 database for each Studio case.

## Reproduce

Run from the repository root on Linux with Python 3.12, Node 24, FFmpeg and FFprobe. Install the Studio dependencies even if the previous pilot is already installed. The test uses temporary databases and fresh generated credentials. Four Gunicorn processes bind only to an ephemeral loopback port. No running workspace is needed.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r pilot/requirements.lock
.venv/bin/python -m pilot.tests.test_studio
```

The command replaces only `pilot/studio-results/service.json`. Use `.venv/bin/python -m unittest -v pilot.tests.test_studio` for assertions without replacing evidence. Both commands keep the prior pilot results intact. Each fresh run generates different public campaign IDs and media hashes. Worker IDs also vary.

## What the checks cover

| Boundary | Test |
|---|---|
| Creation | Reject missing authority, invalid limits, invalid schedule and a conflicting save key. A repeat save returns the same draft. |
| Release | Before approval, drafts stay absent from public selection. Resolution, field lookup and claims fail. Release requires verified audio, explicit approval, current revision and the intended origin. The same release key recovers the decision after restart. |
| Media | Reject missing permission, corrupt files and an upload carrying a different campaign ID. A failed replacement leaves the checked version intact. Editing terms rotates the phone link and isolates prior trials. |
| Package | Upload the original [Luna Cinema sample](../studio-film/sample/README.md) with both images. Compare ZIP hashes and public media byte-for-byte, check the offer and route IDs, then run the finished WAV and MP3 through the browser decoder in Node. The expected ID is consulted only after recovery. Original uploads remain private to the manager. |
| Reports | Reuse event keys across two campaigns. Send each observation twice, then check campaign reports and CSV and JSON exports for deduplication and separate audio, manual, QR and direct-link counts. The source labels are test inputs. |
| Accounting | Exercise independent entitlements and same-key retries in one browser across two campaigns. Check location, merchant, eligibility, immutable terms, pause, expiry, reissue and revocation. A retention rehearsal purges an ended release while preserving a different campaign's live hold and receipt. |
| Operations | Confirm Studio stays disabled under deployment configuration. Rehearse a populated database upgrade and repeat the original service checks in an isolated copy. |

## Contention and interpretation

Two campaigns compete for the same four workers and one local SQLite database. A barrier starts 16 fresh claims per campaign. The first campaign can reserve four CAD 5 coupons. The second has 12 items but a CAD 10.50 cap, so only two fit. Then 16 distinct order keys per campaign target a single code within that campaign. Each race must reach multiple worker processes. The test queries the receipt table as well as manager balances. These bursts check consistency. They are separate from the original [timed pilot workloads](testing.md).

The upload test checks an 8.4-second original recording followed by a 15-second musical invitation. The distribution checks resubmit a local FFmpeg 128 kbps MP3 transcode and a deliberately different Side B MP3. Only the matching return may pass. The virtual phone record is a simulated API control that must remain excluded from physical success. These checks provide no estimate of room recovery, platform survival, advertising impact or human usability.

## Migration and regression

The migration case loads the unmodified Python service and SQL schema from PILOT-001 commit `69359172f5fc4e47b62661a0e9f0e79bff8d0418` in a temporary directory. It creates two Side B reservations and redeems one. It runs the current migration twice, checks both the single pre-upgrade backup and active database, compares configuration bytes, replays the exact old order and then spends the other reservation. A source archive without that Git object skips the historical migration case explicitly. The other checks can run without history.

The original 19-case acceptance suite runs unchanged in a temporary copy against the upgraded service. This includes its crash-recovery and ledger checks. Its raw run writes only inside the temporary directory. The Studio result summarizes its counts and worker observations under `observations.pilot_001_regression`. See the [ledger upgrade guide](studio-ledger.md) for deployment boundaries and the rollback procedure.
