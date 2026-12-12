# Cryptomusic Studio interface and data flows

The [Studio application](../static/studio.js) calls a [Flask blueprint](../studio.py) on the same origin. The application uses one local SQLite database, the existing [coupon ledger](../ledger.py), a Python and FFmpeg renderer and the same streaming JavaScript decoder as the customer listener. There is no external rendering, recognition, measurement or ad publishing service. The [schema](../migrations/003-studio.sql) links released creative to the campaign registry. The public 48-bit identifier selects one campaign and one creative. A new creative after release requires a new campaign and has an independent cap.

## Access and availability

All Studio routes are limited to private demo and test installations. Use a manager session from the demo UI or a generated server-side manager credential as described in the [original API guide](api.md). Operator sessions last 30 minutes. A merchant session can spend eligible coupons, and cannot edit or release campaigns. The demo lets visitors switch roles, so access to the site implies access to the entire evaluation. Protect the host and exclude real data. Studio returns 404 in deployment mode. Keep the customer app, Studio and API on the same origin.

Routes below use JSON unless marked multipart. A successful operation returns `outcome=success` and usually a `campaign` object. A failed check provides an HTTP error and a message. A revision conflict returns 409. Read the latest state before resubmitting. Supply an unpredictable operation key of 8 to 96 ASCII letters, digits, periods, colons, underscores or hyphens. The browser generates 128-bit random keys.

| Route | Operation |
|---|---|
| `GET /api/studio` | List workspace drafts and releases. Side B is the seeded control and remains accessible via the original dashboard. There is room for 50 Studio records in this evaluation. |
| `POST /api/studio` | Save the complete form below with a fresh key. An identical retry returns the existing draft. The service assigns a new ID. Drafts are absent from public lookup and claim routes. |
| `GET /api/studio/<id>` | Return the latest terms, revision, test capability, observations for this revision, file reports and any active ledger totals. |
| `POST /api/studio/<id>` | Update a draft using the full form plus its current integer revision. Changes preserve the generated audio, increment the revision and rotate the test link. Old observations remain associated with their revision. |
| `DELETE /api/studio/<id>` | Delete an unpublished draft using its revision. Associated files and trials are removed. |
| `POST /api/studio/<id>/generate` | Multipart with `revision`, `rights=yes` and `mode=upload` plus `audio`, or `mode=template`, or `mode=reuse` for the current source. Optional `logo` and `art` replace the respective image. To clear one send `remove_logo=yes` or `remove_art=yes`. |
| `GET /studio/media/<id>/<file>` | Access `original`, `ad.wav`, `ad.mp3`, `logo.png` or `art.png`. Use `?download=1` for a download. Only the manager can access draft files and the original. Finished media is public after release, including during pause. |
| `GET /api/studio/phone/<token>` and `POST` | Read the selected revision and report an attempt using the [guided test](studio-field.md). This private capability works without a staff session. It grants no coupon or campaign authority. |
| `POST /api/studio/<id>/distribution` | Multipart with `revision`, `key`, `attest=yes`, `channel` up to 80 characters and `audio` up to 33 s / 12 MiB. The channel is declared by the operator. The decoder checks the returned bytes. Mismatches and no-match outcomes are stored. Malformed or unsupported inputs fail validation. |
| `POST /api/studio/<id>/release` | Send `revision`, `key`, `approved=true` and `origin` matching the current site, without a trailing slash. The service rechecks digital results and both file hashes. One transaction creates an immutable ledger entry, records the origin and writes the release audit. Identical retries recover that release. |
| `GET /api/studio/<id>/package` | Recheck the published files and download a ZIP. The manifest includes hashes of each payload and a current summary of physical declarations and channel checks. Original upload, staff credentials, private phone link and tester conditions are excluded. |

### Example creation body

Replace the illustrative key and dates on each new campaign. Amounts are integer CAD cents. Date inputs are time-zone-aware and normalized to UTC.

```json
{
  "key": "replace-with-a-new-key",
  "name": "Luna Cinema",
  "offer": "Free small popcorn",
  "eligible": "One adult cinema ticket",
  "restrictions": "",
  "locations": ["Riverside", "Uptown"],
  "starts_at": "2027-01-04T12:00:00Z",
  "ends_at": "2027-01-11T03:00:00Z",
  "quantity": 40,
  "face_cents": 500,
  "budget_cents": 20000,
  "lifetime_minutes": 30
}
```

The service limits business name, headline, eligible purchase and extra conditions to 60, 90, 160 and 320 characters. Supply 1–12 distinct locations up to 60 characters each. Use a quantity of 1–1,000,000, a budget of 1–100,000,000 cents, face value of 1–1,000,000 cents and lifetime of 1–43,200 minutes. The budget must cover at least one coupon. Available quantity is the lower of unused stock and the number of whole remaining discounts affordable after reservations and spending.

### From release to redemption

Use the HTTPS listener URL `/listen?id=<id>` in an external-speaker placement. A direct social CTA uses `/c?id=<id>&source=link`. The printed offer QR omits the source parameter. A fresh claim still needs the service and its browser session. Use [campaign-scoped merchant and reporting routes](studio-ledger.md#campaign-selection) for spending, pause, revocation, CSV or JSON. Preserve a pending request if a connection fails. For issuance or redemption retry the recorded key and body. For interrupted generation reload the draft and inspect the current revision and files before another render. File generation uses a revision check before and after processing and does not hold the database writer lock while decoding.

### Storage and operator responsibilities

* The original manager-supplied audio, sanitized filename, final files, normalized images, revision, declared permission time, digital results and approved terms stay in the workspace. The renderer accepts at most 12 MiB of audio. Each still PNG or JPEG is limited to 3 MiB and 8 megapixels. Images are re-encoded as PNG up to 1280 pixels on the longest edge. The complete multipart request limit is 19 MiB. See [supported formats and timing](studio-audio.md).
* Normal listener audio stays in the browser. A guided phone check saves declared conditions and decoder observations without audio. A returned distribution file is processed transiently. Its channel, digest, duration and result remain. Phone and distribution checks are capped at 200 total per revision. A fresh ZIP reflects the checks recorded up to download time. A copied package cannot update itself.
* Draft deletion, offline backups, rollback, `CM_RETENTION_DAYS` and `python -m pilot.manage prune` are documented in the [upgrade guide](studio-ledger.md). Protect all copies, including backups, printed codes, downloaded packages, local wallets and logs. Suppress private test URLs in any proxy logs. Use a stable approved origin before distributing links.
* The current renderer runs synchronously on a worker. The load measurement covers claiming and spending on finished campaigns. It does not cover simultaneous renders. Before accepting public uploads, isolate media processing, establish per-business storage and resource budgets, restrict access by business and require a protected review and release workflow.
