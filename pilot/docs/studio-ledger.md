# Studio ledger and upgrade guide

Studio gives a **single authorized business workspace** independent campaigns, with one shared manager and one authorized merchant principal. Its release workflow is for controlled demo and test installations. Demo staff access is deliberately open to anyone who can reach that installation. Keep that host and all data in a private evaluation environment. In deployment mode the original Side B API and one-time staff login remain available. Studio publication stays disabled. Production separation between businesses would require separate identities, merchant mappings, access checks and data boundaries.

## Install or upgrade

For a fresh checkout run `.venv/bin/python -m pilot.manage init` once with a new `CM_HOME` and the [normal configuration](ops.md). It installs the original schema and seed, applies [002](../migrations/002.sql) and [003-studio](../migrations/003-studio.sql) together, and finishes at SQLite schema **version 2**. The second script adds the creative and measurement tables in the same upgrade. This supersedes the single-campaign initialization and schema version in the original operations guide.

For a populated version 1 database, stop the server and any scheduled maintenance, retain the same service account, mode, origin, configuration and database directory, and protect the original `config.json` separately. Use the same environment for all commands, run from the repository root.

```sh
.venv/bin/python -m pilot.manage migrate
.venv/bin/gunicorn -w 4 -b 127.0.0.1:3000 pilot.app:app
```

Migration requires one existing Side B registry entry. It creates a verified SQLite backup named `before-v2-<UTC timestamp>.sqlite` in the private state directory before changing anything. The schema upgrade runs inside one write transaction with foreign keys enabled. It checks integrity and references before commit. Repeating migration on version 2 does nothing. A version 1 server cannot read this schema, and the new WSGI application refuses an unmigrated version 1 file. Avoid `reset` when upgrading. It deletes demo or test state.

The upgrade preserves the configuration, session signing key, coupon credentials, redemptions, active reservations, idempotency results, observations, operator history and rate buckets. It attributes original ledger data to Side B, with login records kept at workspace scope. The renamed receipt flag `eligible` records what the operator attested. For Side B it continues to mean an eligible coffee. Already recorded operations return their original responses, so a replay from version 1 may lack new presentation fields. Request a fresh wallet view for the current projection.

Before reopening, compare counts, settled and reserved cents with the pre-upgrade dashboard. For a rollback **before accepting new writes**, stop workers, retain a protected copy of the failed workspace, and use the matching prior application and configuration against a separate private directory containing the verified version 1 snapshot as `pilot.sqlite` with no stale WAL or shared-memory files. Follow the previous version's offline restore procedure to clear staff access. Once any new writes are accepted, prefer a forward fix and reconcile all intervening orders and reservations before resuming. A version 1 backup cannot account for post-upgrade releases or decisions. For ongoing version 2 backups, follow the [snapshot procedure](ops.md). Backups now include uploaded media and phone trial metadata. Apply the same encryption, access and deletion controls to every copy.

## Campaign selection

The public selection key is exactly 12 uppercase hexadecimal characters. A released offer is selected by the server registry. A drafted ID or an arbitrary unregistered ID cannot resolve or issue a coupon. The public ID, delivery path and CRC convey no merchant authority. A public link or QR can reach the same approved terms as audio. Each claim decision still belongs to the customer's browser session for that campaign.

The [original API reference](api.md) covers request formats, operator authorization, pending-order recovery and error handling. These changes apply to schema 2.

| Request | Campaign selection and new fields |
|---|---|
| `GET /api/session` | Returns a `campaigns` array of public offers and a separate `coupons` array with the latest issued coupon per campaign for this session. The legacy `coupon` field defaults to Side B. Select a specific one with `?id=...`. |
| `POST /api/resolve`, `POST /api/claim` | Supply `id` in JSON. All allocation, dates, eligible purchase, location and liability terms come from that one release. |
| `GET /api/field/<id>` | Read-only registered offer lookup for engineering use. It creates no campaign event. |
| `GET /api/wallet?id=...` | Latest coupon for the selected campaign and session. Without the parameter this returns Side B. Live status supersedes a saved display. |
| `POST /api/event` | Supply the selected `id` alongside the observation key. The source `link` distinguishes direct links from `qr`. Legacy callers without an ID default to Side B. |
| `POST /api/validate`, `POST /api/redeem`, `POST /api/cancel` | The coupon code selects its own campaign. An optional, conflicting `id` returns HTTP 409 and `campaign_mismatch`. Only the issuing session can cancel. |
| `GET /api/dashboard?id=...`, `GET /api/export.csv?id=...`, `GET /api/export.json?id=...` | Manager reports and files address one campaign each. Omit `id` for Side B. |
| `POST /api/config` | Send `{id,key,action}` as JSON. Published Studio terms are frozen. The manager may `pause`, `resume` or permanently `revoke`. Edits to a released promise return HTTP 409 and `frozen_terms`. Side B retains its previous budget, dates, quantity and lifetime controls. |

Public offers and coupon displays include `has_logo`, `has_art` and `seconds` from the released creative. The Side B default is the 30-second track. Amounts use integer CAD cents. Public offer projections exclude the manager's budget and settlement totals.

## Merchant confirmation

On the authorized till, validate the code with a participating `location` and check the returned coupon's frozen offer, merchant, terms and expiry. For a Studio campaign confirm that the purchase meets the entire offer including any restrictions. Persist the unique order and exact request before redeeming. For example, a backend can send the following body to `POST /api/redeem` with the merchant bearer header described in the API reference. Replace all bracketed values at runtime.

```json
{
  "code": "<26-character-coupon>",
  "location": "<participating-location>",
  "eligible": true,
  "key": "<unique-order-key>"
}
```

Only a literal JSON boolean true counts as attestation. Missing confirmation returns `not_eligible` with reason `eligibility_required`. Side B and its [sample adapter](../examples/till.py) still use `coffee: true`. Confirming eligibility in this demonstration is an operator action and does not verify a completed purchase. Validation leaves a hold untouched. A committed redemption atomically records the authorized action, settles the reserved face value and records the reporting event. On timeout retain a pending operation and retry the exact same order request. A successful replay must never apply a second till discount.

## Boundaries and retention

* Every issued coupon freezes offer, store list, purchase conditions, face value and validity. One session can hold one active coupon per campaign and redeem at most once in each. New campaigns have their own stock, maximum discount budget and claim limits. One campaign's revocation or allocation exhaustion leaves the others intact. The pilot has no combined spending cap across releases.
* Operation identity includes campaign, actor, operation and key. Observation identity includes campaign, session, stage, origin and key. Reusing a key across two releases cannot return another release's result. Reports count sessions in each campaign independently. Adding these counts cannot estimate unique people. Source labels are client observations, including any direct link or QR, and cannot prove hearing, physical presence or incremental sales.
* Access sessions are workspace-wide. Campaign actions have campaign-specific audit records. A single SQLite transaction processes any overdue holds, writing each release to its own ledger. The one-minute claim, event and cancellation buckets are scoped to the selected campaign. Protect the shared workspace with an overall request policy at the trusted edge.
* Run `.venv/bin/python -m pilot.manage prune` in the configured maintenance window. The existing `CM_RETENTION_DAYS` controls the rolling observation and workspace login history and the maximum age since update for unpublished drafts. On the first cleanup after campaign end plus retention, delete that campaign's coupons, receipts, operation results, observations, limits, audit history and creative assets. Removing a Studio record cascades to its trial logs. A permanently revoked registry row remains to prevent ID reuse. Studio rows that pass the deletion deadline disappear from public selection. Other campaigns and their pending reservations remain intact. Export permitted results first. Apply independent deletion schedules to backups, downloads, local phone logs and saved browser data.
