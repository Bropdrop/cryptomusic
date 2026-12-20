"""Compare two local pay/verify.mjs reports. No network or identifying output."""
import json
import re
import sys
from datetime import datetime, timezone

TOKEN = "0x036cbd53842c5426634e7929541ec2318f3dcf7e"
SCOPE = ("Offline consistency check only. Cannot authenticate files, attest physical capture "
         "or replay, or establish payment independently.")
MAX_FILE = 32768


class Unproven(Exception):
    """Only fixed messages are safe to display."""


def require(condition, message="Malformed or missing observer data."):
    if not condition:
        raise Unproven(message)


def unique(pairs):
    obj = dict(pairs)
    require(len(pairs) == len(obj), "Duplicate JSON field.")
    return obj


def load(path):
    with open(path, "rb") as stream:
        raw = stream.read(MAX_FILE + 1)
    require(len(raw) <= MAX_FILE)
    return json.loads(raw.decode("utf-8"), object_pairs_hook=unique)


def shape(obj, keys):
    require(type(obj) is dict and set(obj) == set(keys.split()), "Unexpected observer file format.")


def stamp(text):
    require(type(text) is str and re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?Z", text),
        "Supply valid UTC timestamps ending in Z.")
    try:
        return datetime.fromisoformat(text[:-1] + "+00:00")
    except ValueError:
        raise Unproven("Invalid UTC calendar date or time.") from None


def hex_id(text, length=64):
    require(type(text) is str and re.fullmatch(r"0x[0-9a-fA-F]{%d}" % length, text)
            and int(text, 16) > 0)
    return text.lower()


def integer(value, minimum=0):
    require(type(value) is int and minimum <= value < 2**53)
    return value


def units(value, bits=256):
    require(type(value) is str and re.fullmatch(r"0|[1-9][0-9]{0,77}", value))
    require(int(value) < 2**bits)
    return int(value)


def snapshot(state, block):
    shape(state, "block sender_units recipient_units next_sender_nonce")
    require(integer(state["block"]) == block, "Balance snapshot height mismatch.")
    return (units(state["sender_units"]), units(state["recipient_units"]),
            units(state["next_sender_nonce"], 64))


def inspect(doc, now):
    require(type(doc) is dict and doc.get("status") == "finalized",
            "Both reports must show finalized status.")
    shape(doc, "observed_at network chain_id rpc token amount_units decimals scope transaction_hash "
               "sender recipient nonce receipt balances finalized_height finalized_hash finalized_utc status")
    require(doc["network"] == "Base Sepolia" and integer(doc["chain_id"]) == 84532 and
            doc["rpc"] == "https://sepolia.base.org" and hex_id(doc["token"], 40) == TOKEN and
            integer(doc["decimals"]) == 6 and doc["amount_units"] == "1000000",
            "Unexpected network, endpoint, contract or amount.")
    sender, recipient = hex_id(doc["sender"], 40), hex_id(doc["recipient"], 40)
    require(len({sender, recipient, TOKEN}) == 3, "Invalid test participants.")
    tx = hex_id(doc["transaction_hash"])
    nonce = units(doc["nonce"], 64)
    receipt = doc["receipt"]
    shape(receipt, "status block block_hash transfer_log_index matching_token_transfers")
    require(receipt["status"] == "0x1" and integer(receipt["matching_token_transfers"]) == 1,
            "Expected one matching transfer in a successful receipt.")
    block, block_hash = integer(receipt["block"], 1), hex_id(receipt["block_hash"])
    log_index = integer(receipt["transfer_log_index"])

    b = doc["balances"]
    shape(b, "before after observed_head head_hash head_utc scope sender_delta_units "
             "recipient_delta_units finalized")
    require(type(doc["scope"]) is str and type(b["scope"]) is str)
    pre = snapshot(b["before"], block - 1)
    post = snapshot(b["after"], block)
    require(pre[2] == nonce and post == (pre[0]-1000000, pre[1]+1000000, nonce+1) and
            b["sender_delta_units"] == "-1000000" and b["recipient_delta_units"] == "1000000",
            "Unexpected balance or nonce change at inclusion.")
    final = integer(doc["finalized_height"], 1)
    require(type(b["observed_head"]) is dict, "Missing latest account state.")
    head = integer(b["observed_head"].get("block"), 1)
    require(block <= final <= head, "Inconsistent block heights.")
    require(post == snapshot(b["finalized"], final) == snapshot(b["observed_head"], head),
            "Accounts changed after inclusion. Isolate this run.")
    observed = stamp(doc["observed_at"])
    checkpoint, latest = stamp(doc["finalized_utc"]), stamp(b["head_utc"])
    require(checkpoint <= latest <= now and observed <= now and
            abs((latest-observed).total_seconds()) <= 120, "Stale head, future timestamp or clock disagreement.")
    coordinates = [(block, block_hash), (final, hex_id(doc["finalized_hash"])),
                   (head, hex_id(b["head_hash"]))]
    for height, digest in coordinates:
        for other_height, other_digest in coordinates:
            require((height == other_height) == (digest == other_digest), "Inconsistent block hashes.")
    require(head != final or latest == checkpoint, "Conflicting block times.")
    return {
        "identity": (tx, sender, recipient, nonce, block, block_hash, log_index, pre, post),
        "observed": observed, "latest": latest, "checkpoint": checkpoint,
        "head": head, "final": final, "hashes": {h for _, h in coordinates},
    }


def compare(first, second, replay_end):
    end = stamp(replay_end)
    now = datetime.now(timezone.utc)
    a, b = inspect(first, now), inspect(second, now)
    require(a["identity"] == b["identity"], "Transaction, participants, receipt or account history differs.")
    require(max(a["latest"], a["observed"]) < end < min(b["checkpoint"], b["observed"]),
            "Need a first observation before replay and a fresh finalized checkpoint after replay end.")
    require(a["head"] < b["final"] and len(a["hashes"] & b["hashes"]) == 1,
            "Finalized checkpoint did not advance consistently beyond the first head.")


def main(args):
    report = {"scope": SCOPE, "comparison": "not_established"}
    try:
        require(len(args) == 3, "Usage: python3 check.py FIRST_JSON SECOND_JSON REPLAY_END_UTC")
        compare(load(args[0]), load(args[1]), args[2])
        report["comparison"] = "consistent_snapshots"
    except Unproven as exc:
        report["reason"] = str(exc)
    except (OSError, TypeError, ValueError, RecursionError, KeyError):
        report["reason"] = "Unreadable or malformed observer data."
    print(json.dumps(report, indent=2))
    return 0 if report["comparison"] == "consistent_snapshots" else 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
