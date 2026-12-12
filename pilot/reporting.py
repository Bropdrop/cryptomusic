"""Aggregate-only conversion, activity and timing reports."""
from collections import Counter, defaultdict
import csv
from datetime import timedelta
from io import StringIO
from math import ceil

from .ledger import STAGES
from .manage import MODE, iso, retention_days


def dashboard(book):
    # Count intersections to handle alternate entry paths without fabricating a linear funnel.
    previous = {"listening_started": "listener_opened", "candidate_decoded": "listening_started",
                "campaign_resolved": "candidate_decoded", "offer_displayed": "campaign_resolved",
                "claim_requested": "offer_displayed", "coupon_issued": "claim_requested",
                "coupon_redeemed": "coupon_issued", "allocation_released": "coupon_issued"}
    cohorts = {event: set() for event in STAGES}
    totals = dict.fromkeys(STAGES, 0)
    errors = Counter()
    sources = defaultdict(Counter)
    timings = defaultdict(list)
    cutoff = iso(book.now - timedelta(days=retention_days()))
    for row in book.db.execute("SELECT * FROM events WHERE id=? AND at>=? AND at<=?", (book.id, cutoff, book.at)):
        event = row["event"]
        if event == "error":
            errors[row["reason"]] += 1
            continue
        cohorts[event].add(row["sid"])
        totals[event] += 1
        if row["ms"] is not None:
            timings[event].append(row["ms"])
        if row["source"]:
            sources[row["source"]][event] += 1
    counts = {event: len(group) for event, group in cohorts.items()}
    latencies = {}
    for event, values in timings.items():
        values.sort()
        n = len(values)
        latencies[event] = {"n": n, "p50": values[ceil(n * .50) - 1], "p95": values[ceil(n * .95) - 1]}
    conversions = {}
    for event, base in previous.items():
        denominator = counts[base]
        converted = len(cohorts[event] & cohorts[base])
        conversions[event] = dict(base=base, denominator=denominator, converted=converted,
                                  ratio=converted / denominator if denominator else None)
    audit = [dict(row) for row in book.db.execute("SELECT * FROM audit WHERE id=? ORDER BY rowid DESC LIMIT 50", (book.id,))]
    return dict(campaign=book.campaign(), mode=MODE, from_at=cutoff, to_at=book.at, counts=counts,
                totals=totals, origins=STAGES, conversions=conversions, latencies=latencies,
                errors=errors, sources=sources, audit=audit)


def report_csv(report):
    out = StringIO(newline="")
    write = csv.writer(out).writerow
    write(["event", "origin", "sessions", "events", "denominator", "converted", "p50_ms", "p95_ms"])
    for event, origin in STAGES.items():
        timing = report["latencies"].get(event, {})
        conversion = report["conversions"].get(event, {})
        write([event, origin, report["counts"][event], report["totals"][event],
               conversion.get("denominator"), conversion.get("converted"), timing.get("p50"), timing.get("p95")])
    return out.getvalue()
