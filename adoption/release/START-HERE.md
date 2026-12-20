# Cryptomusic · Wallet evaluation 0.1.1

[Wallet engineering brief](../../adoption/brief/Wallet-Brief.pdf) · [Technical guide](../../adoption/README.md) · [Specification](../../adoption/SPEC.md) · [Licence and covered files](../../adoption/sdk/LICENSE)

This is an internal evaluation kit. Production deployment and redistribution of covered components require separate written permission. Existing copyright and third-party notices remain in force. See [component notes](../../adoption/sdk/NOTICE) and bundled third-party notices in `THIRD-PARTY.txt`. The kit includes a source checkout for reproducibility. The evaluation licence applies only to the components named in its schedule.

**Invited outside engineer** — open the [task card](../../adoption/evaluation/task.md) first. Wait to open the worked example until Part A is scored.

**Product review** — from this directory run `python3 adoption/serve.py`. Open http://127.0.0.1:3040/ in current Chrome. Try **Play sample** twice. No funds move. For phones use the [trusted HTTPS setup](../../adoption/README.md#two-phones-on-the-same-trusted-lan). The demo uses public rehearsal data. The [real testnet procedure](../../adoption/field/README.md) remains pending.

**Wallet developer** — use the [SDK guide](../../adoption/sdk/README.md) with `adoption/dist/cryptomusic-handoff-0.1.1.tgz`. Run `sha256sum -c SHA256SUMS` here before rebuilding. The [consumer](../../adoption/consumer/README.md) uses a local chain and disposable keys. Read the [limitations of encrypted handoff](../../adoption/pq/README.md) before using its experimental subpath. Never use production funds or share private wallet data.

**Verifier** — see `RELEASE.json` for the source revision and tested artifacts. The [reproduction commands](../../adoption/README.md#reproduce-the-evidence) cover the SDK, browser and recorded outputs. Results from physical phones and an outside integration are still unavailable.
