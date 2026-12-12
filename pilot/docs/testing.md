# Service evidence and till rehearsal

From the repository root on Linux with Python 3.12, run the following commands. The checks create fresh temporary homes, generate their own credentials, bind ephemeral loopback ports and delete the test databases afterward. They do not need a running demo. Each run replaces the corresponding local JSON evidence file.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r pilot/requirements.lock
.venv/bin/python -m pilot.tests.test_service
.venv/bin/python -m pilot.tests.load
```

## What the tests measure

The [acceptance record](../results/service.json) includes named tests, observed worker IDs for each race, the number of committed redemptions and the adapter outcomes. The tests exercise four Gunicorn workers sharing a local SQLite database through the HTTP API. The harness waits for a reply from each worker before admitting races and checks that each race crosses process boundaries. It also attempts invalid database transitions directly, checks a snapshot restore with workers stopped, and runs the deployment-mode login check via Flask's HTTPS test client. Dates in boundary tests come from a test-mode clock. The network-limit test sets a two-claim quota.

- Twenty-four simultaneous redemption attempts present the same coupon with different order keys. A count of one in the durable redemption table is required, along with one success and 23 already-used replies.
- Eight calls in the same browser session must receive one code. Separate 24-session races compete for four oatcakes, then three additional budget-funded reservations. The second race keeps the first four obligations.
- The lost-response test deliberately raises a client timeout at the first reply byte after the server commits. It requires the adapter to report pending. A separate wallet read checks the outcome before the process restart. After restart the identical request must return success, while a fresh order must return already used.
- The tests distinguish accepted client observations from server-only events, check repeat event keys, confirm that field lookup leaves campaign activity unchanged and verify that aggregate exports omit coupon codes and tested credentials.

The [development snapshot](../results/service-development.json) preserves an early failed worker-spread assertion. The first harness launched its burst as soon as one worker accepted a request. It failed to demonstrate multiworker coverage for that case. The corrected runner checks all four workers during warmup. The development snapshot is grouped by input digests because it predates the source commits.

## Bounded load

The [load record](../results/load.json) includes the host, tool versions, input hashes, commands, per-request timings and every HTTP or transport error. The workload uses five waves of 100 fresh sessions. A barrier starts each wave. Each client makes a claim followed immediately by a redemption through the merchant API, one request in flight per client, no automatic retries. Session establishment is outside the timer. Success requires 500 distinct reserved-then-settled coupons, 1,000 successful calls over four workers, no residual reservation and a service p95 of at most 750 ms.

The test campaign is enlarged to 500 units and CAD 1,750 face exposure. All clients share loopback, so the per-network claim quota is raised to 1,000 per minute. This is an explicit benchmark configuration. The normal session quota still applies. HTTP uses new local connections. The load generator shares the server's host.

| Measure | Boundary |
|---|---|
| Service | Flask request hook through response hook, including transaction and commit. Reported in the Server-Timing header. |
| Loopback round trip | Client request start through complete response body. Includes worker queue and connection setup. |
| Outside app | Per-request difference between those two clocks. Includes client, socket, queue and WSGI overhead. |

Percentiles use nearest ranks, calculated independently on each series. Neither WAN latency nor TLS overhead was measured. There is no phone, acoustic or purchase evidence in these files.

## Rehearse a merchant integration

This [sample till](../examples/till.py) runs on a trusted merchant backend. Its operator attests to an eligible regular or large brewed coffee. It does not query a purchase system. For a local fictional sale, start the demo on port 3000, claim a coupon in the customer view and run this in the same trusted demo environment. The two prompts request the coupon code. Input stays hidden.

```sh
(
  CM_MERCHANT_TOKEN="$(.venv/bin/python -c 'from pilot.manage import settings; print(settings()["tokens"]["merchant"])')"
  export CM_MERCHANT_TOKEN
  .venv/bin/python -m pilot.examples.till http://127.0.0.1:3000 Harbour
  .venv/bin/python -m pilot.examples.till http://127.0.0.1:3000 Harbour --order counter-order-001 --coffee
)
```

The first call validates. Only the second can consume a coupon. Use a new order key for the next purchase. In a merchant deployment, provision only the merchant token through a server-side secret manager. Keep tokens, codes and order journals out of client logs. The adapter allows cleartext HTTP only on loopback and uses certificate validation for HTTPS.

For integration, call `Till(origin, token).redeem(code, location, coffee, key)` in the backend. Before sending, persist a unique order key and the exact submitted data in the merchant order system. A retry must reuse that key and body. Reconcile the returned result against that order and apply any discount at most once. The adapter is stateless. The merchant order journal and payment reconciliation remain the integrator's responsibility.

| Outcome | Till action |
|---|---|
| `success` | For validation, continue to check eligibility. For redemption, post the authorized discount once for this order. |
| `already_used` | Do not grant another discount. |
| `expired` | Explain that the reservation ended. |
| `not_eligible` | Check store, merchant authorization and coffee requirement. A changed order requires its own key. |
| `unavailable` | The code cannot be used. Check cancellation, revocation or an unknown code. |
| `temporary_error` | Require a connection. Keep redemption pending and retry the same order, including after a restart. |

The CLI exits 0 on a successful operation, 2 on a business rejection and 3 on a temporary error. See the [API reference](api.md) for request formats and authority boundaries.
