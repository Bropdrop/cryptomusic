"""Closed-loop bounded pilot workload with no external endpoints or reused data."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import json
import math
import threading
import time

from pilot.tests.support import Client, Service, WORKERS, key, metadata, save

CONCURRENCY = 100
WAVES = 5
COMMAND = ".venv/bin/python -m pilot.tests.load"


def summary(rows):
    def distribution(values):
        x = sorted(values)
        if not x:
            return {"n": 0}
        return {"n": len(x), "p50": x[math.ceil(0.50 * len(x)) - 1],
                "p95": x[math.ceil(0.95 * len(x)) - 1], "max": x[-1]}

    timed = [r for r in rows if r.get("service_ms") is not None]
    return {
        "requests": len(rows),
        "errors": dict(Counter(r.get("error") or f"HTTP {r['http']} {r['outcome']}" for r in rows
                               if r.get("outcome") != "success" or r.get("http") != 200)),
        "outcomes": dict(Counter(r.get("outcome", "no_response") for r in rows)),
        "service_ms": distribution(r["service_ms"] for r in timed),
        "loopback_roundtrip_ms": distribution(r["roundtrip_ms"] for r in rows if "roundtrip_ms" in r),
        "outside_app_ms": distribution(round(r["roundtrip_ms"] - r["service_ms"], 3) for r in timed),
    }


def run(service):
    inputs = metadata(COMMAND)
    manager = Client(service, "manager")
    n = WAVES * CONCURRENCY
    campaign = manager.request("config", {"quantity": n, "budget_cents": n * 350, "key": key()})
    assert campaign["outcome"] == "success"
    samples = []
    durations = []
    with ThreadPoolExecutor(max_workers=CONCURRENCY) as pool:
        for wave in range(1, WAVES + 1):
            # Bootstrap each session outside the timer. One request in flight per client.
            clients = list(pool.map(lambda _: service.visitor(), range(CONCURRENCY)))
            barrier = threading.Barrier(CONCURRENCY + 1, timeout=30)

            def scenario(client):
                merchant = Client(service, "merchant")
                client.metrics.clear()
                barrier.wait()
                operation = "claim"
                try:
                    body = client.claim(status=None)
                    if body.get("outcome") == "success":
                        operation = "redeem"
                        merchant.redeem(body["coupon"]["code"], status=None)
                except Exception as exc:
                    # Keep failures, with no credential values or tracebacks in the artifact.
                    merchant.metrics.append({"operation": operation, "error": type(exc).__name__})
                return client.metrics + merchant.metrics

            futures = [pool.submit(scenario, c) for c in clients]
            start = time.perf_counter()
            barrier.wait()
            for future in futures:
                samples.extend({**r, "wave": wave} for r in future.result())
            durations.append(round((time.perf_counter() - start) * 1000, 1))

    totals = summary(samples)
    workers = dict(Counter(r["worker"] for r in samples if r.get("worker")))
    final = manager.request("dashboard")["campaign"]
    fields = ("quantity", "reserved", "redeemed", "remaining", "budget_cents", "settled_cents",
              "reserved_cents", "remaining_cents")
    pass_integrity = (len(samples) == n * 2 and not totals["errors"] and len(workers) == WORKERS
                      and totals["service_ms"]["n"] == n * 2 and final["redeemed"] == n
                      and final["reserved"] == 0 and final["settled_cents"] == n * 350
                      and final["remaining"] == 0)
    result = {
        **inputs, "concurrent_sessions_per_wave": CONCURRENCY, "waves": WAVES,
        "wave_durations_ms": durations, "total_sessions": n, "planned_requests": n * 2,
        "workload": "Fresh cookie per session, claim then redeem, no think time. Session setup excluded.",
        "allocation": {k: final[k] for k in fields},
        "requests_per_worker": workers, "all": totals,
        **{op: summary([r for r in samples if r["operation"] == op]) for op in ("claim", "redeem")},
        "integrity_pass": pass_integrity, "target_ms": 750,
        "p95_target_met": pass_integrity and totals["service_ms"]["p95"] <= 750,
        "limits": ("Nearest-rank percentiles. Server-Timing covers Flask processing. Outside app "
                   "includes local transport, worker queue and client time. No TLS, WAN, audio, browser, "
                   "physical phone or real activity. Single host. Test network quota raised for loopback."),
        "samples": samples,
    }
    save("load.json", result)
    print(json.dumps({k: v for k, v in result.items() if k not in ("samples", "sha256")}, indent=2))
    return result["p95_target_met"]


if __name__ == "__main__":
    instance = Service()
    try:
        raise SystemExit(0 if run(instance.start()) else 1)
    finally:
        instance.close()
