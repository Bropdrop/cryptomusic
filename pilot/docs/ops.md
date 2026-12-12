# Operating the Side B pilot

## Quick start and reset

From the repository root on Linux with Python 3.12 and SQLite 3.38 or newer, run the following. The checked-in ads and browser files need no build step.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r pilot/requirements.lock
.venv/bin/python -m pilot.manage init
.venv/bin/gunicorn -w 4 -b 127.0.0.1:3000 pilot.app:app
```

Open [the listener](http://127.0.0.1:3000/) on the same computer. The wallet, merchant and campaign screens share this origin. Demo and test modes let **any visitor switch into staff roles**. Keep them on a controlled development network with fictional data. The default state directory is `.private/side-b` and initialization refuses to overwrite an existing database. Stop the workers and use `.venv/bin/python -m pilot.manage reset --confirm` for a fresh demo. Restart Gunicorn and clear browser site data to remove stale wallet copies and pending demo requests. Reset is disabled for deployments.

The seeded Side B campaign opens one day before initialization and ends 30 days after it. All times are UTC. Demo and test start active. Deployment starts paused. Default quantity is 100 oatcakes, lifetime 30 minutes, discount ceiling CAD 350.00 and maximum face value per coupon CAD 3.50. The two fictional locations are Harbour and Market. These values describe a product evaluation, without any live financial commitment.

## HTTPS for authorized Android field tests

Use a trusted HTTPS deployment when available. A plain HTTP address on the LAN cannot provide the intended permissioned microphone path. For a private lab, the helper below creates a temporary three-day certificate for the host's private IPv4 address. It generates a dedicated CA, writes only its public certificate and discards the signing key when the process exits. This path requires an authorized test phone that permits installing a user CA. Do not change certificate policy on a managed device. Use an approved HTTPS host instead if installation is disallowed.

1. On the host, choose a reachable private LAN address, a fresh temporary directory and an isolated demo instance. Replace the example address with the computer's address. Keep both devices on the same trusted test network, with TCP 3443 accessible to the test devices only. Ensure clocks are accurate.

```sh
LAN_IP=192.168.1.24
LAB=$(mktemp -d)
export CM_HOME="$LAB/state" CM_MODE=demo
unset CM_ORIGIN
.venv/bin/python -m pilot.dev_https "$LAN_IP" "$LAB/tls"
.venv/bin/python -m pilot.manage init
.venv/bin/gunicorn -w 4 -b "$LAN_IP:3443" \
  --certfile "$LAB/tls/server.crt" --keyfile "$LAB/tls/server.key" pilot.app:app
```

2. Transfer **only** `test-ca.crt` to the phone over a trusted channel such as direct USB. Check the SHA-256 fingerprint against the console. On authorized Android devices the setting is usually under Security → Encryption & credentials → Install a certificate → CA certificate. Names differ by version. User CA installation affects device trust beyond this site. Never transfer `server.key`. On the computer the host can also verify the chain with `curl --cacert "$LAB/tls/test-ca.crt" "https://$LAN_IP:3443/api/session"` using the same shell variables.
3. In current Android Chrome open `https://192.168.1.24:3443/field` using the chosen address. Verify the site loads with no certificate warning. If it fails, revisit trust, IP, Wi-Fi isolation and device time. Avoid proceeding through a warning. Open `/field` on the external speaker device as well and follow the [field protocol](field.md) for both WAV and MP3. For a customer demonstration, use `/play` on the speaker. Customer entry via `/listen` requires a deliberate tap and permission. A social video on the receiving phone is a separate integration problem.
4. Export the local logs before teardown. Clear site data, remove the test CA under user credentials, close the server, dispose of the temporary key and test data, and restore the original network policy. Neither Android model has been verified by this procedure here.

Run `.venv/bin/python -m pilot.verification.https_smoke` from the repository root to repeat the [TLS loopback rehearsal](../results/https.json). This uses a Python HTTPS client, a fresh private CA, two workers and a separate deploy-mode SQLite database. It checks cookie flags, one-time staff login, pause and resume, a changed customer session, claim and repeated redemption, then verifies the exported settlement. The client verifies the certificate and address. The run does not exercise a mobile browser, phone microphone, reverse proxy or a publicly trusted certificate.

## Architecture, identities and reservations

A single origin serves static assets, a local audio receiver and a Flask application. Four Gunicorn processes share one local SQLite database in WAL mode with full synchronous commits. Run one host with a persistent local volume, a synchronized clock and sufficient disk space for WAL and backups. Never distribute workers across hosts pointing to separate files or network filesystems. All API transactions take `BEGIN IMMEDIATE` before reading server time, expiring holds, checking authority and applying operations. The transaction is serialized against all other workers, including report reads, with a five-second SQLite busy timeout. Load numbers apply to this small pilot. Heavy reporting and long histories can increase contention.

* **Source and trust.** Microphone samples and digital file contents are decoded in the browser. Only a fixed 12-character uppercase identifier and bounded interaction data enter the service. A registered ID selects fixed Side B terms. The CRC detects corruption. The server issues coupons using its own random generator and rules. The historical HMAC and signing fixtures have no role in issuance or staff authority.
* **Customer.** A signed HttpOnly, SameSite=Lax cookie contains a random browser session reference valid for up to 90 days. A changed, lost or cleared cookie may create a new entitlement and also lose access to a previous one. Multiple browsers, copied jingles, direct requests and cookie clearing can exhaust holds. Quantities, budgets, deadlines and rate limits bound exposure. Only an independently verified account or loyalty identity could enforce a stronger per-customer rule. A copied coupon credential may be spent once by whoever presents it first. Keep it private.
* **Reservation.** A successful claim creates one `reserved` coupon and commits one unit and its maximum liability. This changes the historical stock-at-redemption rule. Before each API operation, expired reservations transition through the same release function as cancellation and emergency revocation. No background clock job is needed for availability. At or after the exact UTC expiry the hold is unavailable and allocation reopens on the next transaction. The valid interval is `[issued_at, min(issued_at + lifetime, campaign end))`. Reclaims after expiry or cancellation require a new explicit intent. A redeemed session cannot claim again. Pause preserves existing holds. Revocation is final.
* **Accounting.** The `ledger` SQL view aggregates committed coupons by state. Active reservations plus redeemed coupons cannot exceed quantity. Their face values cannot exceed the configured budget. Available units equal the lower of remaining stock and the whole number of coupons affordable from the uncommitted budget. Settlement moves the full 350 cents from reserved to settled. Ingredient and labor costs belong in a separate economic model. A partial unique index permits at most one reserved or redeemed row per campaign and session. Triggers guard frozen terms, issuance limits, limit edits and final transitions. A unique receipt per code requires an authorized merchant, frozen location, coffee attestation and valid time. Its insertion atomically settles the coupon and records the audit and reporting events in the same application transaction.
* **Recovery.** Each admitted write has a persisted actor, operation, key, request digest and original response snapshot. Retries consult this record before issuing or spending again. An old success can describe an expired or already used reservation. Refresh current wallet status separately. Only the common online service can confirm redemption. A timeout leaves the client pending. Reconcile by resubmitting the same key and body. The [merchant contract](api.md) describes operator responsibilities.
* **Separation.** The browser staff cookie is opaque, HttpOnly, SameSite=Strict and expires after 30 minutes. It can be revoked by logout. Deployment requires a CLI-issued single-use login code. Generated role bearer credentials are for trusted backend adapters only. Separate manager, Side B till and Pine Tea House test principals have distinct access. This is a small pilot with role-level audit. Use individually mapped staff accounts for a wider rollout.

## Deployment checklist

1. Use a dedicated service account with an empty private state directory on encrypted persistent storage outside any web root. Start from [the example](../config.example.env). Set the same environment in both the service and the management shell. Keep demo, test and pilot directories, hosts and backups separate. A mode or configured origin mismatch prevents startup. Test-only `X-Now` and `X-Worker` behavior is disabled outside `test`. Deploy requires a configured HTTPS origin and Secure cookies. Never use `demo` or `test` for a real promotion.

```sh
export CM_MODE=deploy CM_HOME=/var/lib/cryptomusic/side-b
export CM_ORIGIN=https://coupons.example.org
export CM_NETWORK_LIMIT=120 CM_RETENTION_DAYS=30
.venv/bin/python -m pilot.manage init
.venv/bin/gunicorn -w 4 --bind 127.0.0.1:3000 --timeout 30 pilot.app:app
```

2. Replace the example host with the approved public origin. Terminate HTTPS with an approved certificate and reverse proxy on the same host. Preserve the original Host, pass only the intended origin, redirect HTTP to HTTPS and disable caching for `/api/`. Bind the upstream only to loopback. Disallow public access to the state directory, repository, management shell and backend bearer values. Configure timeouts longer than the database busy timeout. Avoid logging cookies, authorization, bodies, query strings or raw client addresses. Keep proxy and platform logging to the agreed retention period.
3. The app rate-limits **new** claim keys to ten per browser session and 120 per direct peer by default, each in a fixed one-minute window starting on first admission. Cancellation has equivalent independent counters. Client events and resolution share 60 per session and 1,200 per peer per minute. Staff login allows 120 per peer per minute. The service uses the socket peer and never reads arbitrary forwarded IP headers. Behind one proxy the peer limit is shared by all customers. Set `CM_NETWORK_LIMIT` for the authorized capacity and enforce a matching per-client policy at the trusted edge. Benchmark settings are separate. Request throttling cannot establish identity.
4. Confirm `GET /api/session` shows `demo:false`, login without a code fails and new claims remain paused. In the deployment shell run `.venv/bin/python -m pilot.manage login manager`. Enter the printed two-minute code on `/campaign` over HTTPS. Repeat with `login merchant` on `/merchant`. Keep codes private. Configure authorized dates, quantity, budget and hold lifetime, validate the frozen terms and locations, and approve a field test before resuming. End each staff shift with logout. For suspected abuse pause new claims. If necessary explicitly revoke reservations and record the customer remedy. Rotate service credentials through a planned offline cutover with protected new random values, restart all workers and invalidate outstanding staff sessions. Changing the signing key also invalidates customer sessions, so plan this around outstanding holds.
5. Keep approved promotions separate from this fictional offer. Before any live spend require brand approval of the campaign registry, terms, local law and privacy review, field and staff acceptance, and reconciliation with the merchant's order system. This release contains a fictional registry and one campaign per database.

## Retention and deletion

The server receives no ambient recordings or uploaded files. Camera decoding, where available, is local. Browser storage may contain the latest wallet credential, pending mutations and field logs on the same device. Treat shared devices accordingly. Clear site data only after reconciling pending orders and saving authorized test logs. Field log export is a separate tester action. There is no default diagnostic recording. The field page trims local trial history older than 30 days on load and includes an erase action. Manual downloads must follow the tester's retention agreement.

The service stores pseudonymous session references, random coupon codes, operation decisions, one-use login hashes, audit actions, redemptions with merchant-attested locations and bounded event metadata. It does not need names, phone numbers, precise location, fingerprints or purchase receipts. Browser session markers only detect a changed local session. Raw socket addresses are used transiently to compute keyed, short-lived rate buckets. On API activity expired counters and access records are removed. Analytics are process-local to the application and database. Application assets are served by this origin. No third-party analytics or external decoding service is called at runtime. Infrastructure such as a chosen HTTPS host or Cloud preview may independently process request metadata. Confirm provider terms before fielding.

Schedule `.venv/bin/python -m pilot.manage prune` daily using the same configuration in a maintenance window. Export authorized results first. `CM_RETENTION_DAYS` defaults to 30 and has a minimum of one. The command drops older event rows and compacts the database. Coupon, receipt, operation and audit records are kept through campaign end plus this period, since deleting them earlier could break idempotency, release committed spend or allow a second claim. The first prune after that deadline deletes the history and permanently revokes the campaign. Prevent new access once decommissioned. Delete backups and exports on the same approved schedule. Erase retired storage and keys under the host's disposal policy. No individual erase or long-term archive service is provided.

## Migrations, backup, recovery and rollback

Initialization installs [schema 001](../migrations/001.sql) and stamps SQLite `user_version=1`. The WSGI and management processes refuse other versions. This release has no predecessor production database migration. Never import research or fixture credentials. Before a future schema change rehearse it on an isolated snapshot and plan a compatible rollback.

```sh
# Use a new private file each time. The backup can run while the service is online.
snapshot="$CM_HOME/side-b-$(date -u +%Y%m%dT%H%M%SZ).sqlite"
.venv/bin/python -m pilot.manage backup "$snapshot"
# Only during a controlled offline recovery after reconciliation
.venv/bin/python -m pilot.manage restore "$snapshot" --confirm
```

The backup uses SQLite's consistent online backup API. It verifies schema, mode, integrity and foreign keys. Protect the matching `config.json` separately as a secret. Backup and restore never print its values. Never copy only the live main file because recent writes may be in WAL. Save snapshots on encrypted separate storage after initialization, before each release and on a cadence agreed against acceptable data loss. Verify recovery regularly. For loss of an entire volume, provision a private directory with the matching configuration and verified snapshot as `pilot.sqlite`, with no legacy sidecars. Before serving any requests, use `restore` from the same verified snapshot at a separate path to invalidate saved staff access.

For an application rollback, stop writes, reconcile pending orders and freeze access at the proxy. Snapshot the current database first. Redeploy the prior compatible code and lockfile against the **latest** ledger. Check version, availability, reserved and settled amounts, staff authorization and replay of a known transaction before reopening. For a database restore stop all workers, keep a protected copy of the current state, verify the snapshot and restore offline. Restore invalidates stored staff access but may bring back expired authority or spent coupons relative to the last known service state. A snapshot is only current through its backup point. Reconcile later receipts, outstanding reservations, idempotency records and audit history against a trusted current ledger before re-enabling any endpoint. If any decisions are missing or cannot be reconstructed, keep that promotion closed and resolve outstanding promises manually. Never resume spend against stale state.
