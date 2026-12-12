"""Default Side B allocation and rate limits with deterministic same-order retries."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import json
import socket
import subprocess
import sys
import threading
import time

from pilot.tests.load import CONCURRENCY, summary
from pilot.tests.support import Client, ROOT, Service, WORKERS, key, metadata, save

PAIRS = 5
COMMAND = ".venv/bin/python -m pilot.tests.load_demo"


class DemoService(Service):
    """Use a path-only access log because demo responses omit test-only worker IDs."""

    def workers(self):
        counts = Counter()
        for row in self.log.read_text().splitlines():
            pid, path = row.split()
            if path in ("/api/claim", "/api/redeem"):
                counts[pid] += 1
        return dict(counts)

    def start(self):
        self.env["CM_MODE"] = "demo"
        self.env.pop("CM_NETWORK_LIMIT")
        subprocess.run([sys.executable, "-m", "pilot.manage", "init"], cwd=ROOT, env=self.env,
                       stdout=subprocess.DEVNULL, check=True)
        self.tokens = json.loads((self.home / "config.json").read_text())["tokens"]
        self.log = self.home / "requests.log"
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            self.port = listener.getsockname()[1]
            listener.listen(256)
            self.proc = subprocess.Popen(
                [sys.executable, "-m", "gunicorn", "--workers", str(WORKERS), "--bind",
                 f"fd://{listener.fileno()}", "--log-level", "error", "--access-logfile",
                 str(self.log), "--access-logformat", "%(p)s %(U)s", "pilot.app:app"],
                cwd=ROOT, env=self.env, pass_fds=(listener.fileno(),))
        with ThreadPoolExecutor(max_workers=WORKERS) as pool:
            for _ in range(100):
                list(pool.map(lambda _: self.visitor(), range(WORKERS)))
                if len({line.split()[0] for line in self.log.read_text().splitlines()}) == WORKERS:
                    return self
                time.sleep(0.05)
        raise RuntimeError("Not all workers answered during warmup")


def scenario(client, barrier):
    merchant = Client(client.service, "merchant")
    claim_id, order = key(), key()
    rows = []
    barrier.wait()
    for pair in range(PAIRS):
        for operation, actor in (("claim", client), ("redeem", merchant)):
            try:
                if operation == "claim":
                    body = actor.claim(claim_id, status=None)
                    if pair == 0:
                        original_claim = body
                    matches = body == original_claim
                else:
                    body = actor.redeem(original_claim["coupon"]["code"], order, status=None)
                    if pair == 0:
                        original_payment = body
                    matches = body == original_payment
                row = dict(actor.metrics[-1])
                row.pop("worker")  # PIDs are available only in the demo access log.
                rows.append({**row, "pair": pair + 1, "matches_first": matches})
            except Exception as exc:
                rows.append({"operation": operation, "error": type(exc).__name__, "pair": pair + 1})
                return rows
    return rows


def run(server):
    inputs = metadata(COMMAND)
    inputs["config"].update(CM_MODE="demo", CM_NETWORK_LIMIT="unset (default 120)",
                            session_limit=10, quantity=100, budget_cents=35000)
    manager = Client(server, "manager")
    with ThreadPoolExecutor(max_workers=CONCURRENCY) as pool:
        sessions = list(pool.map(lambda _: server.visitor(), range(CONCURRENCY)))
        barrier = threading.Barrier(CONCURRENCY + 1, timeout=30)
        jobs = [pool.submit(scenario, c, barrier) for c in sessions]
        start = time.perf_counter()
        barrier.wait()
        samples = [row for job in jobs for row in job.result()]
        elapsed = (time.perf_counter() - start) * 1000
    dashboard = manager.request("dashboard")
    server.stop()  # Flush access logs.
    workers = server.workers()
    final = dashboard["campaign"]
    fields = ("quantity", "reserved", "redeemed", "remaining", "budget_cents", "settled_cents",
              "reserved_cents", "remaining_cents")
    events = {k: dashboard["totals"][k] for k in ("claim_requested", "coupon_issued", "coupon_redeemed")}
    totals = summary(samples)
    planned = CONCURRENCY * PAIRS * 2
    mismatched = sum(not r.get("matches_first", False) for r in samples)
    passed = (len(samples) == planned and not totals["errors"] and not mismatched
              and totals["service_ms"]["n"] == planned and len(workers) == WORKERS
              and sum(workers.values()) == planned and all(v == CONCURRENCY for v in events.values())
              and final["redeemed"] == final["quantity"] == 100 and final["reserved"] == 0
              and final["settled_cents"] == final["budget_cents"] == 35000)
    result = {
        **inputs, "concurrent_sessions": CONCURRENCY, "planned_requests": planned,
        "duration_ms": round(elapsed, 1), "requests_per_worker": workers,
        "workload": "100 fresh sessions each claim then redeem, then repeat that pair four times "
                    "with identical bodies and keys. Session setup excluded. Default demo settings.",
        "allocation": {k: final[k] for k in fields}, "events": events,
        "reply_mismatches": mismatched, "all": totals,
        "new": summary([r for r in samples if r["pair"] == 1]),
        "retry": summary([r for r in samples if r["pair"] > 1]),
        "integrity_pass": passed, "target_ms": 750,
        "p95_target_met": passed and totals["service_ms"]["p95"] <= 750,
        "limits": ("200 fresh operations, 800 retries. Nearest-rank percentiles. Service time from "
                   "Flask Server-Timing. Outside app includes client, queue and local transport. "
                   "No TLS, WAN, physical capture or field data. Single shared host."),
        "samples": samples,
    }
    save("load-demo.json", result)
    print(json.dumps({k: v for k, v in result.items() if k not in ("samples", "sha256")}, indent=2))
    return result["p95_target_met"]


if __name__ == "__main__":
    instance = DemoService()
    try:
        raise SystemExit(0 if run(instance.start()) else 1)
    finally:
        instance.close()
