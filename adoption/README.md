# Cryptomusic · Wallet integration kit 0.1.1

[Engineering brief](brief/Wallet-Brief.pdf) · [Versioned specification](SPEC.md) · [Evaluation licence](sdk/LICENSE) · [SDK guide](sdk/README.md) · [Developer task](evaluation/task.md)

**ADOPTION-001** is preserved at [ec6134c](https://github.com/Bropdrop/cryptomusic/commit/ec6134c49058ae8bdca62be0f41c41b25e761718). This follow-up release adds explicit capture history checks, a separate local encryption experiment, read-only replay evidence comparison and an outside-developer protocol. The original three product milestones and the original adoption branch remain unchanged.

If you are the outside evaluator, start with the [task card](evaluation/task.md) and keep the worked consumer closed until Part A is scored. For ordinary technical review, read the [consumer results](consumer/README.md), [CPU measurements](speed/README.md), [cryptography limits](pq/README.md) and [field protocol](field/README.md). No partner relationship or endorsement is implied.

## Soundcheck

**Can two nearby wallets exchange a signed transfer when the camera is unavailable?** This evaluation kit lets you try the sound, integrate it in another application and check the answer against a conventional handoff.

A signed transfer plays for **17.82 seconds**. That makes a normal QR or direct submission attractive whenever available. Start with people who need a second device to review a signed transaction before it goes online. The first outcome to measure is successful review, including the time needed to open the wallet and handle permission prompts.

| I want to… | Start here |
|---|---|
| Hear it without creating a wallet | [Run Soundcheck](#try-the-sample) |
| Add a handoff to a wallet | [SDK and integration contract](sdk/README.md) · [separate test wallet](consumer/README.md) |
| Build another compatible codec | [Wire format and Python reference](interop/README.md) · [frozen test vectors](interop/vectors.json) |
| Judge whether a pilot is worth doing | [Proposed decision criteria and 80-pair comparison](PILOT.md) · [blank assignment log](trials/blank.csv) |
| Verify a real phone payment on Base Sepolia | [PAY-001 field guide](../pay/docs/field.md) · [checklist](../pay/docs/phone-card.pdf) · **pending** |

## Try the sample

Soundcheck reuses the recorded **local** PAY-001 rehearsal. The browser reconstructs the music from the signed sample, checks the recovered transaction and displays the full ID. It holds no signing key and makes no payment. No account, funds, faucet, tracking service or cloud API is needed.

**Downloaded edition.** In the kit, `adoption/dist/Cryptomusic-Try.html` contains its own code, fonts and sample. From the extracted project root run `python3 adoption/serve.py` and open http://127.0.0.1:3040/ in current Chrome. If you downloaded only the HTML, you can try opening it in a browser that permits local scripts. The verified path uses the included server. The managed test browser blocked direct file navigation. Microphone use on phones needs a trusted HTTPS origin.

**Source checkout.** Use Node 24, npm and Python 3.12 on Linux x86-64. From the project root run

```sh
npm ci --prefix pay
node adoption/pack.mjs
node adoption/demo.mjs
python3 adoption/serve.py
```

The first command installs the existing locked evaluation dependencies. The two build commands create a local npm archive and the HTML in `adoption/dist/`. The local server serves just that page, reads it at startup and logs no requests. Stop with Ctrl+C. Re-run the last command after a restart. If you rebuild the HTML, restart the server.

1. Tap **Play sample**. The digital check runs on the same PCM buffer used for playback. **Check silently** skips playback and runs the same decoder. Neither uses the microphone.
2. Open **See verified transfer details**. Check the transfer ID against [the archived receipt](../pay/journey/journey.json). Repeat. A second match shows one distinct ID. The demo has no ledger and cannot credit an account.
3. For a two-device attempt, use the HTTPS steps below. **Save test log** exports attempts, timing, sample rate when available and outcomes from this page session. Save before leaving. No audio or wallet data goes in the log. A microphone source may be virtual. Host access logs and browser metadata on other hosting services are outside this page’s control.

### Two phones on the same trusted LAN

This is an acoustic preflight with a public, disposable lab sample. Keep it separate from the funded Base Sepolia procedure. On a private host replace the IP below with its own private IPv4 address. Begin with the built page. The certificate generator needs the locked pilot dependencies.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r pilot/requirements.lock
ip=192.168.1.50
certs="$(mktemp -d)/phone"
.venv/bin/python -m pilot.dev_https "$ip" "$certs"
python3 adoption/serve.py --host "$ip" --cert "$certs/server.crt" --key "$certs/server.key"
```

On both authorized phones, install only the generated `test-ca.crt` through a trusted channel. Verify the SHA-256 fingerprint against the terminal, follow device policy and stop at any browser certificate warning. Keep the server key on the host. See [the Android steps](../pay/docs/field.md). Open the printed HTTPS URL on each phone. The server requires TLS for private LAN binds and accepts only loopback or private IPv4 clients.

- Place the Motorola moto g 5G (2023) and Samsung SM-A115W 0.5 m apart in a quiet room. Note the model, OS, browser, orientation, distance, audio processing if available, room and volume step separately. Use moderate volume, no headphones and no system-audio routing.
- On the Samsung tap **Listen**, allow microphone use and wait for **Play it now**. Within two seconds tap **Play sample** on the Motorola. Leave both pages in the foreground. The receiver listens for at most 25 seconds after it starts. Tap **Stop** to cancel.
- Score only the receiving phone's microphone result. Record every attempt, including misses. Repeat the exact sample with a fresh capture, then reverse roles. Label virtual inputs, digital checks and witnessed acoustic trials separately. The [trial proposal](PILOT.md) sets thresholds before any comparison.
- At the end remove temporary trust from both phones, stop the server and dispose of the temporary server key. The certificates last three days. The static page stores attempts in memory until closed.

### Wallet boundary

The SDK requires the network and **both** expected addresses from the host. Addresses must be confirmed separately before signing. This build supports only CM-PAY-1 with a 1.000000 token transfer on local chain 31337 or test USDC on Base Sepolia 84532. The archive is a GitHub download for internal evaluation, testing and modification. The [file list and terms](sdk/LICENSE) define the covered components. Production deployment and redistribution require separate written permission. Unlisted material retains its existing terms. No changes to the Pay, Studio or coupon pilot sources are needed.

[pack.mjs](pack.mjs) checks the original source against the PAY-001 catalog. At build time it exposes the existing pure transaction validator to the bundler and omits the network and wallet operations. [demo.mjs](demo.mjs) inlines the original capture worklet and decoder worker, verifies the archived sample and includes third-party notices. The signed recording is relayable by anyone in possession of it. Only use disposable test fixtures. Never put production signing material or signed customer recordings in this project.

For a deployable wallet, capture, submitted, included and finalized must be separate states. Consent to listen grants no permission to sign or send. The host must deduplicate by chain and hash, track conflicting nonces, retain pending operations and verify finality. Reconcile a lost response with the original hash. The [existing wallet](../pay/README.md) illustrates those responsibilities. No hosted relay, mainnet support or public-use security review is part of this kit.

## Security boundaries

The [SDK](sdk/README.md) reopens a host-supplied record for the same chain and hash. Blockchain transaction rules consume the sender nonce and prevent repeat execution in the canonical history. The musical codec only carries bytes. Default music is unencrypted. Keep any live signed recording private.

The [optional encryption experiment](pq/README.md) uses ML-KEM-768 and AES-256-GCM with an authenticated pairing assumed outside the audio channel. Its [software check](pq/results.json) runs in Node on disposable local-chain data. Ethereum signatures remain classical. No public or physical payment is protected by that experiment.

## Reproduce the evidence

After building as above, run from the project root. The local tests require the downloaded npm cache, OpenSSL and Chromium at `/usr/bin/chromium` or the path in `CHROMIUM`. Run the browser test alone on an idle host. It takes about 45 seconds.

```sh
python3 pay/catalog.py
python3 -B adoption/release/check.py
npm test --prefix pay
node --test adoption/tests/sdk.test.mjs
node adoption/consumer/check.mjs adoption/dist/cryptomusic-handoff-0.1.1.tgz
node adoption/pq/check.mjs
python3 -B adoption/interop/test_interop.py --json
python3 -B -m unittest discover -s adoption/field
python3 -B -m unittest discover -s adoption/evaluation
python3 -B adoption/evaluation/score.py adoption/evaluation/blank.json
python3 -B -m unittest adoption.tests.test_serve
python3 -B -m unittest discover -s adoption/trials
python3 -B adoption/trials/score.py adoption/trials/blank.csv
node adoption/tests/browser.mjs
```

| Software evidence | Observation | Limit |
|---|---|---|
| [Wallet consumer](consumer/result.json) | Four exact decodes, one wallet broadcast and one extra direct test resubmission. One Transfer, sender 5 → 4, recipient 0 → 1. Balances and nonces stayed fixed after replay. Wrong participant and network checks passed. | Self-run, separate npm project, no third-party wallet endorsement |
| [Cross-language checks](interop/results.json) | 4/4 payloads in each direction plus exact Python recovery of the archived 180-byte payment | Aligned digital waveforms only. Python validates transport, JavaScript also checks payment terms. |
| [Browser](tests/browser-result.json) | Ten checks including permission denial, full playback, repeat recognition, virtual capture and cleanup, offline after load | Chromium on Linux with virtual input. The first file URL launch was blocked by browser policy, so the test uses a local HTTP origin. |
| [Proposed field trial](PILOT.md) | Empty template, synthetic scorer tests only | No pilot participants, partner integrations or physical rates measured |

See the [original signal measurements](../pay/docs/sound.md) for failure conditions including a missed opening and competing music. The SDK reuses the format. This work supplies no evidence of faster transmission or improved physical reliability.

## Verify the supplied licence and release files

Use the release's named ZIP for the prebuilt demo. The SDK archive includes the [actual evaluation terms and path schedule](sdk/LICENSE) and [notices](sdk/NOTICE). The generated demo embeds the terms and third-party notices under Credits & licenses. The npm metadata uses a custom licence reference. No change applies to unlisted files.

The release checker matches the tarball, licence schedule, preserved notices, recorded inputs and tested HTML after rebuilding. If build tools or operating systems change, recheck artifacts and investigate digest differences. To package the tested files from a clean full Git checkout, run `python3 -B adoption/release/build.py /path/to/new-directory`. The package builder also verifies the ADOPTION-001 ancestry. The source-only GitHub archives require the two build commands above and have no Git history.
