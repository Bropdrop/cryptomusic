# Side B Coffee  /  brand review

Start with the [one-page brief](brief.pdf) and [the 30-second ad](../audio/side-b-30.mp3). The music is original. The retailer, stock, orders and commercial terms are fictional. The demo uses digital audio and a standalone online till. No real-world campaign, customer sale or speaker-to-phone success rate is represented.

| Question | Material |
| --- | --- |
| Why add audio when a QR code already works? | [Vendor research and the conventional baseline](market.md) |
| What would we test? | [Five-day comparison, risks and stop rules](pilot.md) and [blank study forms](study/) |
| What is the commitment? | [Editable CAD workbook](economics.xlsx) |
| What can we send after review? | [Owner outreach draft, unsent](outreach.md) |
| How is it built and tested? | [Pilot guide](../README.md), [audio results](../docs/audio.md), [software checks](../docs/testing.md) and [field protocol](../docs/field.md) |

## Read the budget

Edit the blue cells in **Budget** and **Sensitivity**. Money inputs are whole CAD cents. The base case assumes 100 invitations, 80 opens, 52 claims and 39 redemptions. The example combines both routes, assumes no reuse of released allocation and counts no revenue. The service separately permits reuse after expiry or cancellation.

Under those hypotheses, the CAD 350 face cap covers **only** the maximum value of oatcakes held or redeemed. A forecast of 39 redemptions settles CAD 136.50 of discount value. Delivering those oatcakes would cost CAD 44.85 at the assumed unit cost. The model includes that delivery cost once. It also includes CAD 1,540 for setup, CAD 1,070 for fixed operations and CAD 9.75 in usage fees, for CAD 2,664.60 total or CAD 68.32 per valid redemption. At full use the same assumptions give CAD 2,750 total. In the nine sensitivity cases, the forecast cost per redemption spans CAD 39.78 to CAD 187.83.

The small study buys evidence. Setup dominates the unit cost. Reprice the labour, equipment and service lines before budgeting, and enter zero for any fee already included elsewhere. Validate costs against quotes and reconcile later against the till. No fee, response rate or volume is an agreement or a measured outcome.

## Rebuild the brief and print counter signs

Use Node 24 and Chromium. Run these commands from the repository root. The optional `CHROMIUM` environment variable overrides `/usr/bin/chromium`. The renderer uses original campaign artwork, bundled open fonts and the same local QR library as the web app. No remote rendering service receives the origin.

```sh
npm ci --prefix pilot
node pilot/brand/print.mjs
```

Edit [brief.html](brief.html) to revise the brief. The script rewrites the PDF and checks layout height. For signs, first follow the [trusted HTTPS instructions](../docs/field.md). In the same shell as that setup, with the pilot Python environment active, use the configured HTTPS origin and actual campaign end. Choose a new output path. The script refuses to overwrite existing cards.

```sh
END_UTC=$(python -c 'from pilot.manage import connect; print(connect().execute("SELECT ends_at FROM campaign").fetchone()[0])')
node pilot/brand/print.mjs --cards "$CM_ORIGIN" "$END_UTC" .private/side-b-signs.pdf
```

This renders two letter pages from [cards.html](cards.html). Print just the assigned page at each counter. Side A links to `/listen`. Side B links to `/c?id=53B10C0FFEE1`. Both include the public manual code. Use a trusted HTTPS origin without a trailing slash. For a remote operator, substitute the approved origin and the exact UTC timestamp ending in Z. The command does not contact or validate the served campaign. Check the URLs on an actual device and compare the defaults printed on the signs with the campaign before posting. Reprint after any change of host, quantity, time or terms. These are demonstration cards for 100 units and a 30-minute hold. Stock can run out earlier. Obtain brand approval before replacing the fictional terms or demo labels.

Run `node pilot/brand/check_print.mjs` with Poppler's `pdfinfo` and `pdftoppm` on PATH to verify the brief page count and decode both QR codes from a freshly rendered PDF. The check uses a reserved, non-routable example domain and no camera. It does not verify phone scanning, signage legibility at a distance or site access.

## Rebuild and test the workbook

Excel and LibreOffice users can edit the shipped file without a build. To regenerate the original assumptions, run the following in a separate environment with Python 3.12 and LibreOffice Calc's `soffice` command on PATH. Keep any edited workbook elsewhere first. The build replaces `economics.xlsx`.

```sh
python3 -m venv .private/brand-tools
.private/brand-tools/bin/python -m pip install -r pilot/brand/model.lock
.private/brand-tools/bin/python pilot/brand/build_model.py
.private/brand-tools/bin/python pilot/brand/check_model.py
```

The build calculates the formula cache in an isolated temporary office profile. The check reads the shipped values and recalculates edited copies for baseline, zero uses, limited stock, a budget that funds only two full units and zero budget. Each case also checks all nine sensitivity combinations against the stock and face-value limits.
