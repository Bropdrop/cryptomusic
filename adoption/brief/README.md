# Wallet engineering brief

[Wallet-Brief.pdf](Wallet-Brief.pdf) is a two-page A4 handout for SDK 0.1.1. It includes the release URL as text, a link and a QR code. The footer links point to the tagged source. The proposed developer exercise is separate from the project team’s recorded results.

## Build from the checkout root

Use Node 24, npm and Chromium on Linux. Set `CHROMIUM` to the executable if it differs from `/usr/bin/chromium`.

```sh
npm ci --prefix pay
node adoption/brief/build.mjs
```

The script uses the locked dependencies under `pay` and reads the existing [consumer report](../consumer/result.json) and [timing report](../speed/results.json). It checks the reported counts, nonce, balances, duplicate outcome and timing medians, decodes the rendered QR, checks page boundaries and writes the PDF. It does not contact GitHub or run a wallet. Chromium may vary metadata, font subsetting and timestamps between builds.

Edit [brief.html](brief.html) for the copy, diagram and print styling. The local print process embeds the project’s [Bricolage Grotesque](../../pilot/static/vendor/bricolage-grotesque-LICENSE.txt) and [DM Sans](../../pilot/static/vendor/dm-sans-LICENSE.txt) typefaces. The mark follows the existing Soundcheck design. Review both pages at print size before use.
