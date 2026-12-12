"""One hundred browser sessions, each visiting five offers in rotating order."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
import json
import threading
import time

from pilot.tests.load import CONCURRENCY, summary
from pilot.tests.support import Client, Service, PID, WORKERS, key, metadata, iso
from pilot.tests.test_studio import RESULTS, SAMPLE, exchange, digest

COMMAND = ".venv/bin/python -m pilot.tests.studio_load"


def publish(manager, letter):
    now = datetime.now(UTC)
    draft = manager.request("studio", {
        "key": key(), "name": "Luna Cinema", "offer": "Popcorn at screening " + letter,
        "eligible": "Adult ticket", "locations": ["Riverside"], "quantity": CONCURRENCY,
        "face_cents": 500, "budget_cents": 500 * CONCURRENCY, "lifetime_minutes": 30,
        "starts_at": iso(now - timedelta(minutes=5)), "ends_at": iso(now + timedelta(days=1)),
    })["campaign"]
    route = "studio/" + draft["id"]
    fields = {"revision": draft["revision"], "mode": "upload", "rights": "yes"}
    files = {"audio": ("luna.wav", "audio/wav", (SAMPLE / "luna.wav").read_bytes())}
    status, data = exchange(manager, "/api/" + route + "/generate", fields, files)
    assert status == 200, status
    ad = json.loads(data)["campaign"]
    manager.request(route + "/release", {"key": key(), "revision": ad["revision"], "approved": True})
    return ad["id"]


def run(service):
    info = metadata(COMMAND)
    info["sha256"]["pilot/studio-film/sample/luna.wav"] = digest((SAMPLE / "luna.wav").read_bytes())
    manager = Client(service, "manager")
    ids = [PID] + [publish(manager, letter) for letter in "ABCD"]
    barrier = threading.Barrier(CONCURRENCY + 1, timeout=30)

    def visit(number, client):
        merchant = Client(service, "merchant")
        rows = []
        barrier.wait()

        def send(actor, action, body):
            try:
                result = actor.request(action, body, status=None)
                rows.append({"id": cid, **actor.metrics[-1]})
                return result
            except (OSError, ValueError) as exc:
                rows.append({"id": cid, "operation": action, "error": type(exc).__name__})
                return {}

        for offset in range(len(ids)):
            cid = ids[(number + offset) % len(ids)]
            result = send(client, "claim", {"key": key(), "id": cid})
            if result.get("outcome") == "success":
                coupon = result["coupon"]
                assert coupon["id"] == cid
                eligibility = ({"coffee": True, "location": "Harbour"} if cid == PID
                               else {"eligible": True, "location": "Riverside"})
                send(merchant, "redeem", {"key": key(), "code": coupon["code"], **eligibility})
        return rows

    with ThreadPoolExecutor(max_workers=CONCURRENCY) as pool:
        guests = list(pool.map(lambda _: service.visitor(), range(CONCURRENCY)))
        tasks = [pool.submit(visit, i, guest) for i, guest in enumerate(guests)]
        start = time.perf_counter()
        barrier.wait()
        rows = [row for task in tasks for row in task.result()]
        elapsed = round(1000 * (time.perf_counter() - start), 2)

    fields = ("quantity", "redeemed", "remaining", "reserved", "budget_cents", "settled_cents",
              "reserved_cents", "remaining_cents")
    allocation = {}
    for cid in ids:
        c = manager.request("dashboard?id=" + cid)["campaign"]
        allocation[cid] = {k: c[k] for k in fields}
    counts = Counter(r["worker"] for r in rows if r.get("worker"))
    totals = summary(rows)
    n = CONCURRENCY * len(ids) * 2
    passed = (
        len(rows) == totals["service_ms"]["n"] == n and not totals["errors"] and len(counts) == WORKERS
        and all(r["redeemed"] == CONCURRENCY and r["reserved"] == r["remaining"] == r["reserved_cents"] == 0
                and r["budget_cents"] == r["settled_cents"] == CONCURRENCY * (350 if cid == PID else 500)
                for cid, r in allocation.items())
    )
    out = {
        **info, "sessions": CONCURRENCY, "planned": n, "elapsed_ms": elapsed,
        "workload": "One outstanding request per guest, each claiming then spending at Side B and "
                    "four separate released Luna screenings in rotating order. Fictional, no think time.",
        "limits": "Loopback only. Raised test network bucket. No TLS, external network, acoustic acquisition, "
                  "business uploads, setup, login or browser rendering in timer. Nearest-rank Flask Server-Timing. "
                  "Round trip includes local queue, client and transport. This is one bounded run.",
        "allocation": allocation, "requests_per_worker": counts, "all": totals,
        **{op: summary([r for r in rows if r["operation"] == op]) for op in ("claim", "redeem")},
        "integrity_pass": passed, "target_ms": 750, "p95_target_met": passed and totals["service_ms"]["p95"] <= 750,
    }
    print(json.dumps({k: v for k, v in out.items() if k != "sha256"}, indent=2))
    (RESULTS / "load.json").write_text(json.dumps(dict(out, samples=rows), indent=2) + "\n")
    return out["p95_target_met"]


if __name__ == "__main__":
    instance = Service()
    instance.env["OPENBLAS_NUM_THREADS"] = "1"
    try:
        raise SystemExit(0 if run(instance.start()) else 1)
    finally:
        instance.close()
