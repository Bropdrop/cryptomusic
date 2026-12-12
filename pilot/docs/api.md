# Side B pilot API

This is one same-origin HTTPS application. All paths below begin with `/api/`. Use JSON object bodies with `Content-Type: application/json` for POSTs, up to 8 KiB. Dates are UTC ISO 8601 timestamps with millisecond precision. All money is in whole CAD cents. API responses are private and marked `no-store`.

## How a merchant integrates

Keep the generated merchant token in an authorized till backend. Use the `merchant` entry of the private `tokens` object in `CM_HOME/config.json` as an HTTP bearer token. A code identifies a single bearer coupon. Normalize manual input to uppercase with spaces removed. The QR contains the same 26 base32 characters. Keep codes out of URLs, logs, analytics and client error reports. Browser staff access uses a separate temporary session described below.

1. Call `POST validate` with the presented code and the till location. Show terms and expiry. Validation leaves the reservation intact and cannot guarantee a later redemption.
2. Check the basket for a regular or large brewed coffee. Side B's sample till **attests** this step. The API does not verify payment or a POS basket.
3. Generate a unique order key for this purchase. Persist the exact request and key in the till's pending orders **before** calling `POST redeem`. Use only an opaque random reference. Exclude customer and receipt details.
4. Apply the oatcake discount once when the service confirms success. Reconcile the same order against the till's own durable record after a crash. A successful retry repeats the original response, so a till must also deduplicate its local discount. For a timeout, lost response or connection error, retain the pending order and retry the exact same request. Substituting a fresh key loses the ability to tell whose order consumed the coupon.

Example request bodies follow the same structure as the [exercised Python adapter](../examples/till.py). Angle brackets stand for runtime values.

```http
POST /api/validate HTTP/1.1
Authorization: Bearer <merchant-token>
Content-Type: application/json

{"code":"<presented-code>","location":"Harbour"}
```

```http
POST /api/redeem HTTP/1.1
Authorization: Bearer <merchant-token>
Content-Type: application/json

{"code":"<presented-code>","location":"Harbour","coffee":true,"key":"<opaque-order-key>"}
```

Run the sample against a local demo, after claiming in the listener. It prompts for the operator token and code. Keep the generated order key until the result is settled. The CLI has no durable order journal of its own.

```sh
.venv/bin/python -m pilot.examples.till http://127.0.0.1:3000 Harbour
order=$(.venv/bin/python -c 'import uuid; print(uuid.uuid4())')
.venv/bin/python -m pilot.examples.till http://127.0.0.1:3000 Harbour --order "$order" --coffee
```

The pilot supports Harbour and Market. The second fictional operator, Pine Tea House (`other`), has no rights over Side B. The manager cannot redeem. The role `merchant` represents one Side B till principal authorized at both locations. A deployment with multiple individually accountable cashiers would need separate mapped identities and revocation. No named POS integration is claimed.

| Outcome | Meaning | Till action |
|---|---|---|
| `success` | Returns `coupon`. Validation shows `reserved`, redemption shows `redeemed` with server timestamp. | Apply only after a committed redemption for this order. |
| `already_used` | Another redemption already consumed it. | Decline a new order. Reconcile any pending order by its original key. |
| `expired` | At or past the earlier of claim deadline and campaign end. | Decline. An eligible session may explicitly claim again if open. |
| `not_eligible` | Coffee missing, wrong shop, operator, invalid input, or conflicting key. | Check `reason`, identity and eligibility. Never fulfill on an authorization failure. |
| `unavailable` | Unknown, cancelled or revoked coupon, or a closed or exhausted campaign during claim. | Decline. A published pause preserves existing reservations. |
| `temporary_error` | Busy database, rate limit or indeterminate connection. | Keep pending. Restore connection, wait for the rate window if applicable, retry the same key. |

Normal business decisions use HTTP 200 with `outcome` and optionally `reason`. Malformed input returns 400, absent authority or browser session 401, forbidden roles 403, unknown campaign 404, changed payload on key reuse or prohibited configuration 409, rate limit 429, database unavailability 503. Treat any indeterminate transport response as pending. Authorization, malformed input and throttling occur outside the recorded business result. For a definite rejection followed by a real change of basket, use a new key only after resolving the old order.

## Browser and staff contract

Every mutating business operation uses a `key` of 8–96 ASCII letters, digits, periods, underscores, colons or hyphens. Use a fresh UUID for each distinct intent. Keys are scoped to operation and session or authorized staff role. Replaying the same JSON values returns the original decision, including the original coupon status, until ledger retirement. Query the wallet for current status. Different request values under a recorded key give `key_conflict`. Missing cookies require re-establishing a session. Send the original `marker` with wallet mutations to reject changed browser sessions.

| Call | Input and behavior |
|---|---|
| `GET session` | Open first. Establishes the browser cookie and returns `marker`, `demo`, `role` and latest `coupon` or null. The marker is a non-authorizing hash prefix for detecting local session changes. |
| `POST resolve` | `{id, source?, key?}`. Resolve only 12 uppercase hex characters from the trusted registry. Returns public `campaign` and latest `coupon`. Provide a stable observation key to deduplicate retries. |
| `POST claim` | `{id,key,marker?,source?}`. Returns a reserved coupon on success, including the existing reservation on repeated capture. |
| `GET wallet` | Latest coupon or null. The QR and manual code are valid only subject to a live redemption check. |
| `POST cancel` | `{code,key,marker?}`. Only the reserving session may cancel. Releases stock and budget atomically. |
| `GET field/<id>` | Read-only allowlist lookup for the field page. Records no campaign observation or claim. |
| `POST login` | `{role,token?}`. Use `merchant` or `manager`. Demo/test permits role switching. In deploy mode `token` is a two-minute, single-use login code issued by the [operator CLI](ops.md). Long-term service tokens are never entered into this form. |
| `POST logout` | `{}`. Invalidates the staff cookie and its server session. Browser entitlement remains in place. |
| `POST config` | Manager only. Send `key`, optional `action` of `edit`, `pause`, `resume` or `revoke`, and any supported fields below. Returns the updated campaign. |
| `GET dashboard` | Manager only. Returns the campaign, financial position, activity, conversions, latencies, error counts and 50 most recent audit entries. |
| `GET export.csv`, `GET export.json` | Manager only. CSV stage summary or full dashboard JSON. Neither exports coupon credentials or session IDs. |

The public ID `53B10C0FFEE1` selects one approved offer at placement `counter`. Both durations serve the same placement, so reporting cannot distinguish them. The field page logs file hashes independently. Resolution exposes offer, terms, locations, dates, quantity, face value, lifetime, status and available count. The coupon freezes its public ID, offer, terms, stores, value, issuance and expiry. A coupon code is 128 bits of operating-system randomness encoded in base32. Session cookies are independent of the public campaign identifier.

Manager edits support `quantity` (1–100,000,000), `budget_cents` (0–100,000,000), `lifetime_minutes` (1–43,200), `starts_at` and `ends_at` with explicit time zones. Eligibility, face value, locations and terms are fixed for this approved campaign. Decreasing either limit below outstanding commitments returns `committed_allocation`. Date edits that would invalidate existing holds return `frozen_window`. Lifetime edits affect future issues only. Pause stops new claims, while issued coupons remain spendable until their own deadline. Revocation is irreversible and explicitly releases all outstanding reservations. The audit records the change. Redemption history remains settled.

## Reporting contract

`POST event` accepts `{event,key,source?,ms?,reason?}` for the four client stages below or an error. Client event identity is session, event type, origin and key. Use a stable key for retransmissions. A new key represents a fresh observation. Server accounting is deduplicated with the operation and ledger. An optional client-reported duration in milliseconds may be 0–3,600,000. Sources are `audio`, `manual`, `qr`, `digital` and `file`. For errors choose one of `unsupported`, `denied`, `background`, `stopped`, `no_offer`, `audio_error`, `network`, `unknown_campaign` or `timeout`.

| Report origin | Stages |
|---|---|
| Client observation | `listener_opened`, `listening_started`, `candidate_decoded`, `offer_displayed` |
| Server request or decision | `campaign_resolved`, `claim_requested`, `coupon_issued`, `coupon_redeemed`, `allocation_released` |

`counts` measures distinct browser sessions within the reporting window, and `totals` measures individual deduplicated events. For each conversion the numerator counts sessions appearing in both stages, and the denominator counts sessions in the named base stage. This is overlap within a window. Ordering and a single journey are not guaranteed. Alternate entry paths may skip stages entirely. The reporting window defaults to 30 days. Campaign commitments and remaining liability cover the entire campaign regardless of event retention. Source totals count events, and source labels come from the client. Dashboard latency percentiles use nearest rank on reported samples and include the sample count. Error totals combine client reports and rejected service actions, so multiple causes or retries may belong to one session.

A backend can fetch aggregates without exporting any coupon or device identifiers. Read the manager bearer value only in a trusted process.

```python
import json, os, urllib.request
url = os.environ["CM_ORIGIN"] + "/api/export.json"
req = urllib.request.Request(url, headers={"Authorization": "Bearer " + os.environ["CM_MANAGER_TOKEN"]})
with urllib.request.urlopen(req, timeout=5) as response:
    data = json.load(response)
print(data["to_at"], data["totals"]["coupon_redeemed"], data["campaign"]["settled_cents"])
```

The public ID, CRC and labels cannot establish that a person heard any part of an ad. Links, shared recordings and direct requests can all reach the same approved campaign. Server-confirmed redemption measures coupon use. It cannot establish unique customers, physical presence, completed payments or incremental purchases.
