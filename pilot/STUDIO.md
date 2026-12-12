# Cryptomusic Studio

**Create a coupon campaign from a recording.** A business sets the terms, checks the finished ad, releases it and monitors the cost. The advertisement carries a public reference. Each eligible browser session gets its own coupon only after a claim.

[Watch the 88-second pitch](studio-film/Brief.mp4) · [Read the business brief](studio-brief/Studio.pdf) · [See the full walkthrough](studio-film/Studio.mp4) · [Use the sample files](studio-film/sample/README.md) · [Read the evidence](#what-we-verified) · [See the original Side B evaluation](README.md)

**Evaluation only.** This is one private work area for a trusted team, with one merchant operator identity shared across fictional brands. Any visitor can switch into a demo staff role and view uploaded material. Keep access restricted. Use only non-sensitive assets you have permission to use. No money, advertising accounts, external merchant systems or real customers are involved.

## Start from a fresh checkout

Run in the repository root on Linux. Use Python 3.12, SQLite 3.38+, Node 24, FFmpeg and FFprobe with the libmp3lame encoder, and a current Chromium browser. All music, voices, fonts and built browser dependencies are in the checkout. No API key or model download is needed. On Debian, the `ffmpeg` package includes FFprobe. Install a supported Node release and check `node --version` before generating.

```sh
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r pilot/requirements.lock
export CM_HOME="$PWD/.private/studio" CM_MODE=demo OPENBLAS_NUM_THREADS=1
unset CM_ORIGIN
python -m pilot.manage init
gunicorn -w 4 --timeout 90 -b 127.0.0.1:3000 pilot.app:app
```

Open [Studio](http://127.0.0.1:3000/studio). Choose **Open demo Studio** and **New campaign**. The first launch creates fresh secrets, a local SQLite database and the Side B campaign. On later launches activate the environment and use the same settings and Gunicorn command. Skip initialization. Keep the private directory out of source control.

**Upgrading PILOT-001** requires a stopped service and the original environment and settings. Install the new dependencies and run `python -m pilot.manage migrate` on the existing state directory. This takes a verified snapshot before migrating. Read the [upgrade, rollback and retention guide](docs/studio-ledger.md) first. A reset deletes your demo. For a disposable workspace only, stop workers, run `python -m pilot.manage reset --confirm`, clear the origin's browser data and restart.

## Try the second campaign

Use a separate browser profile or device for each role. Sharing one browser session also shares its staff role and wallet. No editing or server restart is required between campaigns.

1. **Offer.** Enter **Luna Cinema**, **Free small popcorn**, **One adult cinema ticket**, and **Riverside, Uptown**. Set 40 units, 30 minutes, CAD 5.00 each and a CAD 200.00 cap. Start now and end in 30 days. Inputs use the computer's local time zone. Review the UTC schedule before release. The form calculates how many coupons the budget can fund.
2. **Audio.** Upload [luna.wav](studio-film/sample/luna.wav), [luna.png](studio-film/sample/luna.png) and [popcorn.png](studio-film/sample/popcorn.png). These are also linked below the upload form. Review permissions and generate. The original file is retained separately. The 8.4-second ad is followed by a 15-second invitation. Alternatively select **Use template** for two invitations in a 30-second master. Artwork is illustrative. Only the approved fields control the coupon.
3. **Preview.** Play the 23.4-second MP3, inspect the actual waveform and compare the customer preview with the spoken ad. Check store names, conditions, schedule, quantity and discount. Change the draft if needed. Changing terms or regenerating rotates the test link and starts a new test record. Replacing audio replaces the stored source. Download the original before changing it.
4. **Test.** Check both exported files. Use **Start phone test** for an optional [speaker-to-phone check](docs/studio-field.md) under trusted HTTPS. Keep that private link off customer signage. Use **Test returned file** only with an actual file returned by a channel you identify. These observations stay separate. Digital checks are mandatory for evaluation. An empty phone or distribution record stays pending.
5. **Release.** Confirm the terms. Release registers the offer, locks the terms and audio, and enables claims within the schedule. Download the ZIP with both ads, optional art, machine-readable terms, instructions, two QR codes, checks and file hashes. The release origin becomes part of those links. Use the [private HTTPS setup](docs/ops.md#https-for-authorized-android-field-tests) **before release** for a multi-device run. A loopback link only works on the same computer. You control ad placement. Studio does not publish to a platform.

### Customer, cashier and results

* **Digital demonstration.** Open the package's listener URL in a fresh browser. Select **Play demo**. The released MP3 plays through the actual decoder with no microphone. Wait for the offer, read the conditions, claim and show the wallet QR or manual coupon code. The film uses this route.
* **External speaker.** Display the listener QR. Scan it, open the page, tap **Listen** and allow the microphone before playback. Start the complete ad on another device. The microphone stops on completion, cancellation, backgrounding or the 35-second limit. The invitation in the sample starts its preamble at 10.5 seconds. Late arrivals may need a replay. A person starting in response to the spoken cue alone could miss it.
* **Same-phone ad.** Use the **Claim offer** link on a social placement. It opens offer review without a microphone. The customer must still claim. The printed offer QR and manual reference provide additional paths. A browser cannot assume access to another app's audio.
* **Merchant.** Open [Merchant](http://127.0.0.1:3000/merchant) in a separate session, enter demo mode, select Riverside and validate the individual code. Check the adult ticket, attest the fictional purchase and redeem once. A second spend is rejected. On a lost response, recover the pending request before applying any discount.
* **Manager.** Return to the campaign, refresh and select **View results**. A single successful spend in a clean campaign leaves 39 units, CAD 195 available, CAD 5 settled and no outstanding hold. Download CSV or JSON. Verify that Side B still has 100 units. Test pause and resume. Pause stops new claims and honours existing holds. Explicit emergency revocation in Results withdraws the offer and revokes active holds.

### Rules behind the display

The eligible session gets a random 128-bit credential over the service connection. Repeating a claim in the same session returns its active reservation. The server reserves stock and maximum discount together. An unused hold ends at the earlier of its deadline and campaign end. Cancellation and expiry release both limits. The session can then explicitly claim again while eligible. Redemption closes that session's entitlement for this campaign. All accounting uses integer CAD cents. The discount cap measures face-value exposure. Actual popcorn cost is a separate business input.

The public 12-character code can be copied, shared or submitted directly. The CRC detects corruption. The server controls which offers can be claimed and spent. A session is a browser identity. New profiles or cleared cookies can consume extra holds. Per-session and network quotas reduce that risk. Quantity and budget bound each campaign independently. There is no aggregate cap across releases or proof of a unique individual. Require a loyalty or account integration for person-level limits.

**Attribution.** The manager can compare microphone, digital demo, direct link, QR and manual entries separately. Client observations can be missing or supplied without hearing an ad. Server-confirmed reservations and spends count coupon actions. Channel labels cannot establish ad exposure, presence, completed purchases or incremental sales.

## What we verified

The following are software measurements on fictional campaigns. The [Studio evidence index](studio-results/manifest.json) ties the files and checks to their test revisions.

| Question | Result and evidence |
| --- | --- |
| Can a second campaign complete the journey? | [Scripted browser run](studio-film/acceptance.json) used a manager, guest and merchant. Both packaged files recovered the same fresh ID. The guest played the exact released MP3. Claim appeared after 23.422 seconds in this run. One issuance and one redemption left 39 units and CAD 195. The film's [encoded audio](studio-film/Studio.json) also decoded. |
| Does creation work without uploads? | [Browser suite](studio-results/browser-studio.json) exercised the template, an invalid upload, edits, a budget tighter than stock, pause, resume and direct-link issuance. 11 screens at five widths, automated accessibility checks at 360 px. [Eight Side B screens](studio-results/browser-legacy.json) also passed. These checks cannot establish human usability. |
| Does the invitation survive export? | [Six digital cases](studio_assets/evidence.json) covered 12/12 correct WAV and MP3 files, 18/18 scheduled frames and 14/14 expected control rejections. This is a designed input set. The [audio guide](docs/studio-audio.md) gives formats, timing, reproduction and rights notes. |
| Can stock or funds be overspent? | [12 service checks](docs/studio-tests.md), including a populated version 1 upgrade and 19 original regressions. Against 16 concurrent claims the limits allowed 4 and 2 in different campaigns. Each contested redemption produced one receipt and 15 already-used responses. |
| How did the service perform? | [One isolated local run](studio-results/load.json) used 100 concurrent sessions, Side B and four released cinema offers on four workers. 500 claims and 500 redemptions succeeded with zero errors. Processing p50 / p95 was 4.16 / 57.74 ms, maximum 841.35 ms. Loopback round trip p50 / p95 was 359.30 / 451.95 ms. The 750 ms processing p95 target was met for this workload. |
| Has a real phone or ad network worked? | [Six automated microphone attempts](studio-results/phone.json) exercised the phone page, with **zero physical trials**. A downloaded MP3 was returned on loopback to check the interface. No real distribution channel was tested. |
| Has anyone completed this uncoached? | No human sessions or live purchases are recorded. [Task protocol and blank sheet](docs/studio-usability.md) are ready. |

The load test used a Xeon Platinum 8573C host with a four-CPU quota and 16 GiB memory limit, SQLite 3.53.1, Python 3.12.14 and Gunicorn 23.0.0. Each session visited all five campaigns in rotating order. Each claim was followed by a merchant redemption. The test-mode network quota was raised for loopback. Timings exclude session bootstrapping, media generation, acoustic acquisition and external networking. Client times include queueing and local HTTP. There is no production capacity estimate.

### Reproduce and preserve the record

Verify the downloaded tree before any regenerators. For new measurements, use a separate Git checkout with history, the runtime above, Chromium and the locked Node dependencies. Some runners replace their own Studio JSON. The version 1 migration exercise requires the history available in the Git bundle.

```sh
python pilot/verification/studio_catalog.py
npm ci --prefix pilot
python -m pilot.tests.test_studio
node pilot/studio-browser.mjs
node pilot/studio-browser.mjs --legacy
node pilot/studio-phone-tests/check.mjs > /tmp/studio-phone.json
OPENBLAS_NUM_THREADS=1 python -m pilot.studio_assets.check > /tmp/studio-exports.json
python -m pilot.tests.studio_load
node pilot/studio-film/check-video.mjs
```

Run latency measurements separately on an idle host. See [film reproduction](studio-film/README.md), [Studio API and data flows](docs/studio-api.md), [ledger, retention and migration](docs/studio-ledger.md) and the original [merchant API](docs/api.md). This branch starts from PILOT-001 at `69359172f5fc4e47b62661a0e9f0e79bff8d0418`. Its evidence, film, historical research and Side B audio remain available. That earlier catalog verifies the **earlier checkout**. Its [documented lab and bridge gaps](docs/baseline.md) still apply.

### Before a live decision

Use one isolated evaluation site per trusted team. Studio is intentionally disabled in deployment mode. Live operation requires distinct authenticated business and operator identities, location mappings, campaign approval authority, protected upload processing and operator access controls. Plan retention for source files and consented logs. Confirm rights, offer terms and accessibility. Rehearse reconciliation with the real order system. Complete physical, distribution and uncoached usability checks before considering a [bounded field comparison](brand/pilot.md). No person-level eligibility, programmatic media buying or named POS connector is supplied.
