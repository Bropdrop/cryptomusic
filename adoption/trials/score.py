"""Offline counts for the prespecified nearby review trial. No wallet data."""
import argparse
import csv
import json
import math
import re
import statistics
from collections import Counter

FIELDS = "pair camera first permission attempts taps help switched outcome review_s understood reason incident".split()
CELLS = ("off/audio", "off/link", "on/audio", "on/qr")
LEVELS = {
    "permission": "none granted denied unknown",
    "help": "yes no unknown",
    "switched": "yes no unknown",
    "outcome": "review abandoned timeout blocked missing",
    "understood": "yes no unknown",
    "reason": "none permission audio pairing camera verification confusing other unknown",
    "incident": "none mismatch exposure action mic injury unknown",
}


def read(stream):
    reader = csv.DictReader(stream, strict=True)
    if reader.fieldnames != FIELDS:
        raise ValueError("Use the original header from blank.csv")
    ids = set()
    for r in reader:
        def require(ok, message):
            if not ok:
                raise ValueError(f"Row {reader.line_num}: {message}")
        require(None not in r and None not in r.values(), "wrong number of columns")
        require(re.fullmatch("[A-Z0-9]{6}", r["pair"]) and r["pair"] not in ids, "invalid or duplicate pair")
        ids.add(r["pair"])
        r["cell"] = r["camera"] + "/" + r["first"]
        require(r["cell"] in CELLS, "unexpected camera or route")
        for k, values in LEVELS.items():
            require(r[k] in values.split(), "invalid " + k)
        for k in ("attempts", "taps"):
            require(r[k] == "" or re.fullmatch("[0-9]{1,4}", r[k]), "invalid " + k)
            r[k] = int(r[k]) if r[k] else None
        if r["outcome"] == "review":
            require(re.fullmatch(r"[0-9]{1,2}(?:\.[0-9]{1,3})?", r["review_s"]), "expected review seconds")
            r["review_s"] = float(r["review_s"])
            require(0 < r["review_s"] <= 90 and r["attempts"], "check review time and attempts")
            require(r["switched"] != "no" or r["permission"] != "denied", "denial requires fallback")
        else:
            require(r["review_s"] == "" and r["understood"] == "unknown", "unexpected review data")
        yield r


def interval(k, n):
    if not n:
        return None
    z, p = 1.96, k / n
    d = 1 + z*z/n
    m = (p + z*z/(2*n)) / d
    h = z * math.sqrt(p*(1-p)/n + z*z/(4*n*n)) / d
    return [round(max(0, m-h), 4), round(min(1, m+h), 4)]


def summarize(rows):
    reviews = [r for r in rows if r["outcome"] == "review"]
    timely = [r for r in reviews if r["help"] == "no" and r["understood"] == "yes"
              and r["incident"] == "none" and r["review_s"] <= 60]
    primary = [r for r in timely if r["switched"] == "no"]
    times = [r["review_s"] for r in primary]
    taps = [r["taps"] for r in rows if r["taps"] is not None]
    n, k = len(rows), len(primary)
    return {
        "assigned": n, "primary": k, "rate": k/n if n else None, "wilson95": interval(k, n),
        "timely_including_fallback": len(timely),
        "primary_median_s": statistics.median(times) if times else None,
        "tap_observations": len(taps), "median_taps": statistics.median(taps) if taps else None,
        "retry_pairs": sum((r["attempts"] or 0) > 1 for r in rows),
        "attempts_unknown": sum(r["attempts"] is None for r in rows),
        **{key: dict(Counter(r[key] for r in rows)) for key in LEVELS}
    }


def score(stream):
    rows = list(read(stream))
    cells = {c: summarize([r for r in rows if r["cell"] == c]) for c in CELLS}
    a, b = cells["off/audio"], cells["off/link"]
    gap = round(100*(a["rate"] - b["rate"]), 2) if a["assigned"] and b["assigned"] else None
    if any(r["incident"] not in ("none", "unknown") for r in rows):
        gate = "stop_safety"
    elif any(r["incident"] == "unknown" for r in rows):
        gate = "hold_unverified_safety"
    elif any(c["assigned"] != 20 for c in cells.values()):
        gate = "pending_or_unbalanced"
    elif (a["primary"] >= 18 and gap >= 10 and a["primary_median_s"] <= 45 and
          a["outcome"].get("abandoned", 0) <= 1 and
          a["timely_including_fallback"] > b["timely_including_fallback"]):
        gate = "consider_larger_supervised_test"
    else:
        gate = "keep_conventional_default"
    return {"assigned_pairs": len(rows), "camera_off_gap_pp": gap, "research_gate": gate, "cells": cells}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv")
    args = parser.parse_args()
    try:
        with open(args.csv, newline="", encoding="utf-8-sig") as stream:
            print(json.dumps(score(stream), indent=2))
    except (csv.Error, OSError, ValueError) as error:
        parser.error(str(error))
