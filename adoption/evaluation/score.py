"""Score one observer log locally. Only fixed categories and elapsed minutes leave the record."""

import argparse
import json
from pathlib import Path

CHECKS = ("fresh_host exact_capture wrong_sender_rejected wrong_recipient_rejected "
          "wrong_network_rejected silence_retry canonical_key mismatched_history_rejected "
          "pending_replay finalized_replay approval_required").split()
REFERENCE = "fresh_consumer_run canonical_receipt_and_event one_transfer_after_replay".split()
TIMES = "setup_min review_min integration_min reference_min".split()
FIELDS = set(TIMES + "sdk stage outside_engineer support_touches incident friction checks reference".split())
STAGES = ("pending", "declined", "running", "finished", "stopped")
FRICTION = (None, "none", "access", "setup", "docs", "decode", "history",
            "network", "verification", "time", "other")


def require(valid):
    if not valid:
        raise ValueError("Use a single copy of the 0.1.1 template and the documented codes.")


def unique(pairs):
    fields = dict(pairs)
    require(len(fields) == len(pairs))
    return fields


def score(log):
    require(type(log) is dict and set(log) == FIELDS and log["sdk"] == "0.1.1")
    stage = log["stage"]
    require(stage in STAGES and log["friction"] in FRICTION)
    for group, expected in (("checks", CHECKS), ("reference", REFERENCE)):
        require(type(log[group]) is dict and set(log[group]) == set(expected))
    flags = [log["outside_engineer"], log["incident"], *log["checks"].values(), *log["reference"].values()]
    require(all(value is None or type(value) is bool for value in flags))
    touches = log["support_touches"]
    require(touches is None or (type(touches) is int and 0 <= touches <= 999))
    times = [log[name] for name in TIMES]
    require(all(t is None or (type(t) is int and 1 <= t <= 1440) for t in times))
    setup, review, elapsed, repeat = times
    require(review is None or (setup is not None and setup <= review))
    require(elapsed is None or elapsed >= (review or setup or 0))
    if stage in ("pending", "declined"):
        require(all(v is None for v in flags + times + [touches, log["friction"]]))
        return {"outcome": stage, "started": 0}

    own, reference = log["checks"], log["reference"]
    if log["incident"]:
        outcome = "stop_incident"
    elif stage == "running":
        outcome = "pending"
    elif stage == "stopped":
        outcome = "stopped"
    elif log["incident"] is None:
        outcome = "hold_unknown_safety"
    elif touches or log["outside_engineer"] is False or own["fresh_host"] is False:
        outcome = "not_independent"
    elif elapsed and elapsed > 120:
        outcome = "over_time"
    elif False in own.values():
        outcome = "integration_failed"
    elif None in flags[:2] + list(own.values()) + [touches, setup, review, elapsed]:
        outcome = "incomplete"
    else:
        outcome = "independent_pass"

    if repeat is None and all(v is None for v in reference.values()):
        reproduction = "not_attempted"
    elif repeat and repeat > 15:
        reproduction = "over_time"
    elif False in reference.values():
        reproduction = "failed"
    elif repeat is None or None in reference.values():
        reproduction = "incomplete"
    else:
        reproduction = "pass"

    return {
        "outcome": outcome, "started": 1, "stage": stage,
        "reference_outcome": reproduction,
        "both_demonstrated": outcome == "independent_pass" and reproduction == "pass",
        "minutes": dict(zip(TIMES, times)), "support_touches": touches, "friction": log["friction"],
        "failed": [k for k, v in {**own, **reference}.items() if v is False],
        "unobserved": [k for k, v in {**own, **reference}.items() if v is None],
    }


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("log", type=Path)
    try:
        raw = cli.parse_args().log.read_text(encoding="utf-8")
        result = score(json.loads(raw, object_pairs_hook=unique))
    except (OSError, ValueError, RecursionError):
        cli.error("Unreadable or invalid log. Check the template. Do not enter private data.")
    print(json.dumps(result, indent=2))
