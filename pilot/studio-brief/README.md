# Studio evaluation brief

[Open the one-page PDF](Studio.pdf) or edit [Studio.html](Studio.html). The page uses the original [Luna Cinema artwork](../studio-film/sample/), bundled fonts and Cryptomusic mark. It contains no access links, personal preview addresses or coupon codes.

The [scripted capture record](../studio-film/acceptance.json) supplies the offer, file checks and accounting figures. The [demo film](../studio-film/Studio.mp4) shows the underlying workflow. The lobby scenario and comparison with direct QR access remain proposals.

## Rebuild

Use Node 24 and Chromium. Run these commands from the repository root. Set the environment variable CHROMIUM to override /usr/bin/chromium.

```sh
npm ci --prefix pilot
node pilot/studio-brief/print.mjs
pdfinfo pilot/studio-brief/Studio.pdf
```

The renderer checks the source counts against the saved run, loads the assets locally and checks the letter layout before replacing Studio.pdf. The optional final command uses Poppler to check the PDF page count. Authoring uses the existing Playwright dependency.
