# Studio phone sound check

Use this check to answer a narrow question. Can the listener recover this draft’s offer ID when a separate speaker plays the finished MP3? It records a test against the chosen revision. It cannot issue a coupon, redeem one or count a sale. No physical phone result has been collected here.

## Run a check at the counter

1. Use two devices on a private network. Follow [Two phones on trusted HTTPS](field.md#two-phones-on-trusted-https) through certificate installation. Open **/studio** at that same trusted HTTPS origin on the playback device. Keep the evaluation service private. For the original Side B research protocol, use **/field** instead.
2. In Studio, generate the invitation and check the finished terms and MP3. Queue the **finished MP3** at the start. Leave the speaker paused. Avoid a call, a Bluetooth headset or playback on the listening phone. Use a safe volume and seek permission to test in the room.
3. Scan Studio’s **phone test QR** with the receiving phone. This is a private tester link. Keep it separate from customer materials. Confirm the campaign name, offer, duration and revision. The review screen includes the expected MP3 SHA-256 under **Test conditions**. Check this against the finished file if you transferred it between players.
4. Select **Phone + separate speaker** only when those devices are actually in use. Choose **Virtual microphone** for simulated input or **Unconfirmed setup** if you cannot establish the path. The phone option is unavailable in automated or non-mobile browser sessions. The page relies on browser hints and your declaration. Neither constitutes hardware verification.
5. Enter the receiver model, OS and browser versions from the devices’ Settings and About pages. Record the playback device and player, media volume step and maximum, measured microphone-to-speaker distance in metres, room and background sound, and orientation. A volume step has no calibrated acoustic meaning. Leave personal names, addresses and serial numbers out of these fields.
6. Review the setup. For physical checks, confirm that the microphone will hear the playback through air. Tap **Start listening** and grant permission. On **Play now**, start playback from zero within one second. Keep the test page open. The [longest supported master](studio-audio.md) lasts 33 seconds. The microphone window lasts up to 35 seconds.
7. Finish the entire ad even if the first invitation is decoded early. The mic stops on a decode, timeout, cancellation, backgrounding or an input error. The result lists listening time, candidates, expected and decoded IDs, processing sample rate and the reported conditions. Listening time starts after permission and setup and ends at detection or termination. It excludes saving and network time.
8. Wait for the save confirmation, then review the record in Studio. Refresh the campaign view if necessary. For a new measurement, rewind the ad, allow silence between plays and tap **Run another test**. Edit any conditions that changed. Record misses and interruptions alongside matches.

For a first smoke check, try three fresh plays in each direction with the Samsung SM-A115W and Motorola moto g 5G (2023) at one metre in a quiet room. Reverse the speaker and receiver, enter the actual versions on each and submit all six attempts. This is a proposed procedure. Neither model was connected during software verification. A few self-reported matches do not establish a reliability rate. Freeze a separate target protocol, negative controls and late-start schedule before making that claim. The [field protocol](field.md) describes those precautions for the original Side B stimulus.

## Read the results

| Observation | Interpretation |
| --- | --- |
| Offer ID matched | The production decoder recovered the draft ID without an expected answer as input. A copied ID, repeated campaign audio or a different file for the same campaign can produce the same result. |
| Self-reported speaker match | The tester declared physical playback. The server also checked the current revision, expected MP3 digest, matching decoded ID, a candidate, positive elapsed time and a processing sample rate. Only this category can count as a reported phone match. |
| Virtual or unconfirmed | Useful for debugging. Both remain excluded from physical successes, even if the returned ID matches. |
| Different ID | Check the source file and eliminate nearby campaign playback. The test page shows the mismatch without resolving that other offer. |
| No offer, interrupted or blocked | Keep the failure. Review permissions, timing, playback and browser support before making another attempt. A device without a secure context must reopen the test on trusted HTTPS. |

This page does not test the distributed version of an ad. For that question, retrieve a copy from the actual channel and use Studio’s separate distribution check, following the rights and source instructions. A local MP3 transcode has no evidentiary value for a specific third-party platform. The microphone check also cannot establish that a listener heard the entire ad.

## What gets saved

The private link opens `/studio/phone/<token>`. A same-origin GET to `/api/studio/phone/<token>` returns the draft ID, revision, display name, offer, MP3 hash and duration. The token grants access only to this measurement endpoint. Anyone with the link can read those fields and report a result. Keep it out of recordings, customer QR material, shared logs and support tickets. Suppress access logs containing these paths. The page sends no referrer and does not store the link or a recording in browser storage. The browser can retain the visited URL in its history. Close the test session and clear that history on shared devices.

The normal listener processes audio locally. After each attempt the phone sends JSON to the same endpoint with a fresh trial key, revision, expected MP3 hash, declared mode, entered conditions, outcome, decoded ID or null, candidate count, elapsed milliseconds and sample rate if available. The server records the receipt time. No audio, user account or customer identity is needed. The same campaign ID can survive a terms change. Editing the terms or regenerating the files rotates the link and starts a new revision’s test history. Earlier entries remain attached to their original revision until [workspace cleanup](studio-ledger.md#boundaries-and-retention). The service limits a revision to 200 combined phone and distribution entries.

If the save reply is missing, keep the tab open, restore connectivity and choose **Retry saving this result**. The same body and key recover the prior response without a second entry. The retry state lives in memory. If the tab closes, check Studio before repeating and report any lost or incomplete attempt separately. An obsolete link cannot submit a result for a new revision.

## Reproduce the software evidence

After installing the pilot’s locked Python and Node dependencies and FFmpeg, run from the repository root with Node 24 and Chromium.

```sh
node pilot/studio-phone-tests/check.mjs > /tmp/studio-phone.json
```

Set `PYTHON` and `CHROMIUM` to override `.venv/bin/python` and `/usr/bin/chromium`. The test creates a temporary SQLite workspace on loopback and a new fictional offer ID. It decodes the generated MP3 into a WAV to feed Chromium’s virtual microphone. A second input carries another campaign and a third contains silence. The [saved output](../studio-results/phone.json) includes the software versions, input hashes and results. IDs and timings vary across runs.

The test exercises an exact virtual match, a different ID marked unconfirmed, silence, manual stop, simulated page exit, permission denial and loss of the first save response after commit. It checks the database for zero coupon or campaign activity, verifies the old QR stops working after a revision change, and checks five screens at 360 × 780 with axe-core. These are software checks, with no physical or human measurements.
