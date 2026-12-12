# Field protocol CM-FIELD-1

**Frozen before measurement. Physical and human results pending.** Neither requested phone nor independent participants were accessible here. The field log is designed for a receiver and an external speaker. Headless Chromium, file analysis, generated PCM, virtual microphones and synthetic impairments do not count towards these gates. A website cannot assume an always-on listener or access to audio playing inside another app on the same phone.

## Two phones on trusted HTTPS

Follow the [trusted HTTPS setup](ops.md#https-for-authorized-android-field-tests) for both authorized Android test phones. Open the same site in current Chrome on both devices. Check the certificate before granting permission. Keep demo roles on a private test network. Record `git rev-parse HEAD` and use a clean checkout. Remove any temporary test CA after the session.

For the [printable demo cards](../brand/README.md), in the same private LAN shell that has `LAN_IP` and `CM_HOME`, set `CM_ORIGIN="https://$LAN_IP:3443"` as a shell variable for the print command. Leave it unexported so that the demo server retains its original configuration.

The ordinary listener is at `/listen`. For the technical test use **/field** on both phones. This page looks up a decoded ID without logging a campaign impression, claim or sale. It can show a registered offer even if claims are paused.

1. On the speaker, open **Play a stimulus** and select the exact file. Use the built-in phone speaker. Disable Bluetooth, EQ, spatial effects and notification sounds. Record any processing that cannot be disabled. Check that the media loads. Replay from zero each time.
2. On the receiver, stay on **Receiver phone**. Select the protocol, stimulus and conditions. Enter the model, actual OS from Settings, browser and full version from About Chrome, speaker model and player, actual media steps / maximum, room, orientation, planned start and tested Git revision. The reduced user agent can omit the true device version. Use Notes to identify background sources, source hashes where available and deviations. Omit names, account IDs and addresses.
3. Use **Practice only** to check permissions and levels, then freeze the setup. Start each measured trial with **Start capture**. For an offset of −1 s start playback one second after the visible Listening state. Allow the full stimulus to play even on early recovery. Wait for the result and leave five quiet seconds between trials. Each tap creates a new receiver, capture and trial ID. No looping the same recording into a decoder.
4. Export JSON after each block and before moving devices. Check the number of records and copy exports to the approved study folder. Preserve unsuccessful attempts and protocol deviations. Export on both devices. Use **Erase logs** after verifying the copies. Local records persist in the browser and records older than 30 days are pruned on the next visit. If storage fails, the page warns to export immediately. Apply the study's deletion schedule separately to downloaded files.

The engineering screen also has a **Local file check**. It decodes a picked WAV or MP3, up to 20 MiB and the first 35 s, inside the browser. It shows an ID and correction count. It never submits the ID, stores the filename, or creates a field row. The separate **Play demo** mode on the demo listener injects a bundled file on a playback clock and makes a real offer lookup under the digital source label. Neither mode requests microphone permission.

## Conditions and schedule

Use the Samsung SM-A115W and Motorola moto g 5G (2023). For every phase, the phone opposite the receiver plays the ad. Mark horizontal speaker-port to microphone-port separations of 1.00 m and 3.00 m. Aim the active speaker port and receiving microphone at each other, unobstructed, both on stands at 1.2 m height. Use one room. Record approximate dimensions, hard and soft surfaces, nearby reflections, occupancy, case use and ambient equipment. Set each speaker to the nearest safe media step to 75% of its range, then keep it fixed. A slider reports a setting, never calibrated SPL. Keep screen wake enabled during trials.

Quiet means no added sound. For ordinary speech, use the same consenting pair conversing at a normal level, standing 1.5 m to the side of the receiver. Rotate through neutral text. Record locations, language and deviations. Ambient speech varies. To reduce drift, alternate receiver after each complete block, reverse the order of distance and speech conditions on the second receiver, and log the actual sequence. Finish paired blocks in the same room.

| Phase | Stimulus and timing | Planned windows |
|---|---|---|
| Smoke | 1 m quiet, −1 s. Play each full 15 s and 30 s WAV and MP3 three times in each direction | 24 |
| Target | 30 s MP3, −1 s. Two receivers × two distances × two backgrounds × 15 fresh starts | 120 |
| Late | 1 m quiet, 30 s MP3. On each receiver start at planned +1, +5, +15, +17 and +23 s, three times each. Shuffle the five offsets before each round and retain the order | 30 |
| Negative | No campaign audio. 35 s each, 15 windows per category of speech, unrelated music or ads, silence and noise | 60 full windows, 35 min planned |

For late starts, note the observed player time when Listening appears, using an observer sheet linked by trial ID if the tap or setup takes longer than expected. The logged offset is a plan. Treat taps with bounds straddling a frame start as ambiguous. Nominal preambles begin at 1.8 and 16.2 s. The last two start conditions miss both complete preambles. Never merge late, smoke, practice or negative windows into target rates.

For negative windows alternate receivers across categories, 8/7 in each and 30 total on each phone. Use 1 m, quiet baseline, no overlapping campaign playback, offset 0. Use distinct, rights-cleared content or live sources. Identify the exact source and segment or conditions in Notes. A silent room still has ambient noise. Keep noise comfortable. Preserve interrupted or early-trigger windows and log their actual exposure. Add clean windows to reach 15 full windows per category. Never discard an error during makeup trials.

Record every target attempt including denial, cancellation or loss of connectivity. Use the first predeclared 15 taps in each cell. Do not replace a failed tap. If the smoke check uncovers a setup issue, document it and stop before target measurements. Freeze a new revision before restarting a changed protocol. Do not tune thresholds on the target logs and report the same sample as a validation.

## Scoring and audit

Run from the exact tested checkout. Retain raw exports and the command alongside the output. The [empty template](../results/template-field.json) contains zero observations.

```sh
python pilot/receiver-tests/test_summary.py
python pilot/receiver-tests/summarize.py pilot/results/template-field.json
python pilot/receiver-tests/summarize.py /path/to/study/cm-field-*.json > /path/to/study/summary.json
```

The scorer deduplicates identical records by random trial ID and refuses conflicting copies. Review source devices, speaker roles, setup, planned versus observed timing and deviations by hand. The expected file digest comes from the asset manifest and cannot attest what the external speaker played. The page cannot distinguish a physical microphone from an emulated one. Confirm the study's provenance before reporting.

A candidate means a preamble lock with enough data for a frame read. Rejected candidates retain their reasons. A CRC-valid ID is counted separately from a registered offer returned by the service. Success means the expected Side B ID `53B10C0FFEE1` was displayed. A different displayed ID, or any displayed offer on a negative, is a wrong offer. A valid unknown ID on a negative is also reported as a wrong ID. Review every such event, including ones the registry rejected. Transport success alone is insufficient. The instrument stores candidate timing, corrections, input rate, permitted audio-processing settings, elapsed acquisition, registry round trip, time to display, status and stimulus metadata. Permission and setup time precede acquisition. Display timing ends at the DOM update. No raw waveform is saved or uploaded.

The numerical target is at least 114/120 correct overall, at least 14/15 per cell to clear 90%, and zero wrong offers across all measured phases. The report gives counts, 95% Wilson intervals for correct and wrong displays, full negative windows, actual negative seconds and stage latencies. If zero errors occurred in 60 independent windows, the Wilson upper endpoint would still be about 6%. Repeated measurements share devices, room and people. Independence is a simplification. A phone's result also depends on the opposite phone's speaker. These data cannot establish population performance, platform survival, safe use in every noise condition or consumer intent.

## Uncoached task study

Recruit fresh consenting customer and merchant pairs. Keep their records apart from the acoustic study and real campaigns. Use isolated demo stock, fictional purchases and an authorized operator screen. The [empty observation sheet](../results/template-usability.csv) has column names only. Use an anonymous pair ID. No names or ambient recordings. Offer participants an immediate stop. Observe silently until they ask for help or abandon the task. Record all assistance.

Give the customer a counter card with the **listener** QR from `/play`, an unopened phone browser with no stored site permission, and one instruction. “You’re buying a regular brewed coffee. Try to get the advertised offer and show it at checkout.” Show the card as the 30 s ad begins. Allow one requested replay, log it, and separate first-pass success. Do not preload the site or assume it heard the beginning. Give the merchant a fictional order for the eligible coffee and ask them to validate the customer's offer and apply it once. Record if the merchant recognized that purchase eligibility was their attestation.

Start timing at invitation, including reaching for the phone, opening the camera, scanning, following the link, loading, tapping Listen and responding to permission prompts. Record cumulative seconds to each step in the CSV, plus total entry actions. Record denial, retry, fallback to conventional access, time to presentation and merchant result, exact point of abandonment and spontaneous recovery. Stop at completion, withdrawal or 180 s. If help is necessary, report the assisted outcome separately. Ask afterwards what expires, when a coupon becomes reserved and what audio they believe was shared. Report counts over everyone invited, every start and every success separately. No measured usability or incremental-sales claim follows from a scripted pass.

## Repeatable software checks

From the repository root, after the pilot dependencies and `npm ci --prefix pilot`, run the commands below. The browser test starts an isolated service on loopback port 4673. Override `PYTHON`, `CHROMIUM` or `FIELD_PORT` if needed. Defaults are `.venv/bin/python` and `/usr/bin/chromium`.

```sh
node pilot/receiver-tests/decoder.mjs
node pilot/receiver-tests/browser.mjs
```

The [PCM check](../results/receiver-decoder.json) uses an alternate ID, a corrupt CRC, four symbol substitutions, independent playback rates and split buffers. The [browser check](../results/receiver-browser.json) separates local file reads from virtual microphone playback, field lookup, export, cancellation and timeout. It observes no physical speaker-to-microphone path.

The [development log](../results/receiver-development.json) preserves interrupted virtual-input attempts on earlier masters. Across five development checks, four WAV captures displayed the offer. Three of four subsequent silence checks reached the full window. Two interruptions occurred while the host was also rendering media. One reported a stalled audio clock after 29.72 s of samples in 36.03 s of wall time. The other predates detailed error reporting. The app stops on a 36-second safety timer if the audio clock fails to deliver 35 seconds of samples. Keep real-time checks separate from heavy rendering and report incomplete windows. These reruns exercise software under changing host load and cannot estimate device reliability.
