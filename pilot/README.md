# Cryptomusic

**Hear the offer. Claim your coupon.**

**PILOT-002** · [Open the Studio guide](STUDIO.md) to create a new campaign, add your audio, check the exported files and release it. [Luna Cinema pitch](studio-film/Brief.mp4) · [Studio brief](studio-brief/Studio.pdf). Install Node 24 and FFmpeg with FFprobe and libmp3lame for audio generation. For an existing PILOT-001 database, [migrate before starting](docs/studio-ledger.md#install-or-upgrade).

## Side B Coffee

[Watch the walkthrough](film/Cryptomusic.mp4) · [Read the one-page brief](brand/brief.pdf) · [Listen to Flip the Cup](audio/side-b-30.mp3) · [Review the evidence](docs/evidence.md)

A customer at a fictional Side B Coffee counter opens a listener, taps Listen and hears a nearby ad. The music carries a public offer reference. After reviewing the terms, the customer can claim a free oatcake with a regular or large brewed coffee at Harbour or Market. The browser gets an individual QR and code. An authorized cashier checks the coffee purchase and spends the coupon once. The manager can see the cost and stop new claims.

**Status** • Working software evaluation with fictional data. The ad and workflow have been tested digitally. Speaker-to-phone measurements and uncoached checkout tests are pending. Keep live spend closed until the gates in the [pilot proposal](brand/pilot.md) have been met.

## Run locally

From the repository root, use Linux, Python 3.12 with SQLite 3.38+ and an up-to-date Chromium browser. No accounts or external services are needed. The fonts, code and audio are already in the checkout.

```sh
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r pilot/requirements.lock
python -m pilot.manage init
gunicorn -w 4 -b 127.0.0.1:3000 pilot.app:app
```

Initialization creates private random credentials and the SQLite database in `.private/side-b/`. Skip initialization on subsequent starts. Stop the workers before resetting the fictional demo with `python -m pilot.manage reset --confirm`. Restart Gunicorn and clear that demo origin’s site data, including any old offline copies and pending actions. Reset destroys the demo history. It is disabled in deployment mode.

### One-browser demonstration

1. Open [Listener](http://127.0.0.1:3000/). Select **Play demo**. The 15-second ad plays while its digital samples feed the local decoder. The microphone stays off. Wait for **Offer found**.
2. Review the locations, UTC end, restrictions and availability. Choose **Claim coupon**. Copy the wallet code. A second capture in the same session returns the same entitlement. For a distinct coupon use a separate browser profile.
3. Open [Merchant](http://127.0.0.1:3000/merchant) and select **Open demo**. Select the correct counter, paste the code and validate. Confirm the fictional eligible coffee order. Choose **Redeem coupon**. Rechecking the code reports **Already used**. Return to [Wallet](http://127.0.0.1:3000/wallet) for the live status.
4. Open [Campaign](http://127.0.0.1:3000/campaign) and select **Open demo**. For one claim and redemption in a fresh database expect 99 remaining, CAD 3.50 settled and CAD 346.50 available. Test pause, exports and setup. Emergency withdrawal ends the campaign and revokes all holds.
5. For the flagship cut, use [Speaker & QR](http://127.0.0.1:3000/play) on an external playback device. Use [the trusted HTTPS setup](docs/field.md) for an actual phone. The listener QR opens `/listen`. Tap Listen and grant permission before the ad starts. The direct QR opens `/c?id=53B10C0FFEE1`. The same 12-character code works via **Enter a code**. A QR that points to laptop loopback will not work from a phone. Generate the signs on the actual test origin.

Only demo and test allow a visitor to switch into a staff role. All purchase and coupon activity here is fictional. The separate deploy mode starts paused and requires generated authority. Read [operations and configuration](docs/ops.md) before exposing a service. No named POS, payment evidence, loyalty account or platform integration is included.

### Boundaries that matter

- The guest must reach the listener, start capture and permit the microphone. The listener processes at most 35 seconds locally and releases the input on exit. Use a second device or external speaker. This browser flow cannot assume access to another app’s audio on the same phone.
- The ID can be copied. CRC checks transmission errors. Only the server can resolve the registered terms and issue a random 128-bit bearer. One active reservation and at most one redemption per campaign per browser session. Clearing cookies or changing browsers can create extra sessions. Keep the wallet private.
- The default campaign runs until 30 days after initialization, in UTC. A claim holds one of 100 items and CAD 3.50 of a CAD 350 maximum. Each hold ends after 30 minutes or at campaign close, whichever comes first. Expiry and cancellation free both limits. Reclaim is explicit. Pause preserves existing reservations. Emergency withdrawal is logged and irreversible.
- A saved wallet is a local copy. Only a connected merchant can confirm spending. Wait for a conclusive result on interrupted transactions. The cashier attests the eligible purchase. Redemption alone cannot prove an incremental sale.

## Explore and reproduce

| Area | Where to go |
|---|---|
| Brand decision | [Five-day comparison](brand/pilot.md) · [Primary-source market review](brand/market.md) · [CAD assumptions and sensitivity](brand/economics.xlsx) · [Unsent outreach](brand/outreach.md) |
| Present the demo | [Video and capture script](film/README.md) · [Print matched counter signs](brand/README.md) |
| Historical research | [Start commit, artifact gaps and reproduction](docs/baseline.md) · [Original archive](../README.md) |
| Audio | [Framing and trials](docs/audio.md) · [Assets and hashes](audio/manifest.json) · [15 s WAV](audio/side-b-15.wav) · [30 s WAV](audio/side-b-30.wav) · [MP3s, music, voice and data stems](audio/) |
| Integration | [Merchant API](docs/api.md) · [Exercised sample adapter](examples/till.py) · [SQLite migration](migrations/001.sql) |
| Operations | [Architecture, data, TLS, deployment, retention and rollback](docs/ops.md) · [Example settings](config.example.env) |
| Verification | [Findings and remaining gates](docs/evidence.md) · [Runs and checksums](results/manifest.json) · [Service and timing](docs/testing.md) |
| Fieldwork | [Engineering page](http://127.0.0.1:3000/field) · [Frozen procedure](docs/field.md) · [Empty field log](results/template-field.json) · [Empty usability sheet](results/template-usability.csv) |

### Verification commands

Use a clean Git checkout for provenance. Keep the Python environment active. The wider checks also use Node 24, Chromium (set `CHROMIUM` if outside `/usr/bin/chromium`), and FFmpeg with MP3, AAC and Opus support. Run timing-sensitive checks sequentially on a quiet host. Some checks replace their local evidence JSON. Use a separate worktree for a new measurement campaign.

```sh
npm ci --prefix pilot
python -m pilot.tests.test_service
python -m pilot.verification.https_smoke
python -m pilot.tests.load_demo
python -m pilot.tests.load
node pilot/browser-tests.mjs
node pilot/receiver-tests/decoder.mjs
node pilot/receiver-tests/browser.mjs
python pilot/receiver-tests/test_summary.py
node pilot/audio/customer_path.mjs
python pilot/audio/check_release.py
OPENBLAS_NUM_THREADS=1 python pilot/audio/trials.py
OPENBLAS_NUM_THREADS=1 python pilot/audio/short_research.py
python pilot/audio/bearer_research.py
```

Rebuild the original compositions with `python pilot/audio/render.py`. Local browser dependencies can be refreshed from the lock with `npm run vendor --prefix pilot`. QR encoding uses Kazuhiko Arase’s MIT-licensed qrcode-generator. The bundled DM Sans and Bricolage Grotesque fonts include their OFL licenses. The ads use original synthesis and generated voice takes with [source and permissions notes](docs/audio.md). No network service receives microphone samples. The software, tests and commercial documents share one project directory. Existing music research remains at the repository root.

To verify the current package before running regenerators, use `python3 pilot/verification/studio_catalog.py`. The [original results](results/manifest.json) describe PILOT-001. Check out `69359172f5fc4e47b62661a0e9f0e79bff8d0418` in a separate worktree to verify that earlier package with `python3 pilot/verification/catalog.py`. Hash checks can detect changes but do not authenticate an unsigned archive.
