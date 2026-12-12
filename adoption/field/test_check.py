"""Synthetic patterns only. No real observer records, submissions or RPC calls."""
import contextlib
import io
import json
import unittest
from unittest.mock import patch

if __package__:
    from .check import Unproven, compare, main
else:
    from check import Unproven, compare, main

REPLAY = "2025-01-01T01:05:00Z"


def digest(letter):
    return "0x" + letter * 64


def account(block, sender=1000000, recipient=1000000, nonce=5):
    return dict(block=block, sender_units=str(sender), recipient_units=str(recipient),
                next_sender_nonce=str(nonce))


def report(later=False):
    height = 200 if later else 110
    minute = "15" if later else "00"
    latest = f"2025-01-01T01:{minute}:30.000Z"
    return {
        "scope": "synthetic", "network": "Base Sepolia", "chain_id": 84532,
        "rpc": "https://sepolia.base.org", "token": "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
        "amount_units": "1000000", "decimals": 6, "observed_at": latest, "status": "finalized",
        "sender": "0x" + "1"*40, "recipient": "0x" + "2"*40, "nonce": "4",
        "transaction_hash": digest("a"),
        "receipt": dict(status="0x1", block=100, block_hash=digest("b"),
                        transfer_log_index=0, matching_token_transfers=1),
        "balances": dict(before=account(99, 2000000, 0, 4), after=account(100),
                         observed_head=account(height+3), head_hash=digest("d" if later else "c"),
                         head_utc=latest, scope="synthetic", finalized=account(height),
                         sender_delta_units="-1000000", recipient_delta_units="1000000"),
        "finalized_hash": digest("f" if later else "e"), "finalized_height": height,
        "finalized_utc": f"2025-01-01T01:{minute}:00.000Z",
    }


def mutate(obj, path, value):
    fields = path.split(".")
    for key in fields[:-1]:
        obj = obj[key]
    obj[fields[-1]] = value


class TestObservations(unittest.TestCase):
    def test_matching_and_same_height_inclusion(self):
        compare(report(), report(True), REPLAY)
        first = report()
        first.update(finalized_height=100, finalized_hash=digest("b"))
        first["balances"]["finalized"] = account(100)
        compare(first, report(True), REPLAY)

    def test_wrong_or_missing_data_in_either_file(self):
        replacements = {
            "status": ["included", None], "network": ["local"], "chain_id": [31337, 84532.0],
            "token": ["0x" + "3"*40], "rpc": [""], "decimals": ["6"], "amount_units": ["1000001"],
            "sender": ["0x" + "2"*40, "0x" + "0"*40, "0x" + "3"*40], "recipient": [None, "0x" + "4"*40],
            "nonce": ["5", 4, "-4"], "transaction_hash": [digest("9"), "wrong", ""],
            "receipt.status": ["0x0"], "receipt.block_hash": [digest("9")],
            "receipt.matching_token_transfers": [True, 2, 0], "receipt.transfer_log_index": [1, -1],
            "receipt.block": [99, 101], "balances": [None], "balances.finalized": [None],
            "balances.before": [None], "balances.observed_head": [None],
            "balances.after.sender_units": ["0", "1.0", True], "balances.before.block": [98],
            "balances.after.recipient_units": ["0000001"], "balances.finalized.recipient_units": ["0"],
            "balances.before.next_sender_nonce": ["3"], "balances.after.next_sender_nonce": ["6"],
            "balances.observed_head.next_sender_nonce": ["6"], "balances.recipient_delta_units": ["1"],
            "balances.sender_delta_units": ["-1"], "finalized_hash": [digest("b")],
            "finalized_height": [99, 999], "observed_at": ["2099-01-01T00:00:00Z"],
            "balances.head_utc": ["2024-12-25T00:00:00Z"], "finalized_utc": ["bad", "2099-01-01T00:00:00Z"],
        }
        for path, values in replacements.items():
            for value in values:
                for i in (0, 1):
                    with self.subTest(path=path, value=value, index=i):
                        pair = [report(), report(True)]
                        mutate(pair[i], path, value)
                        with self.assertRaises(Unproven):
                            compare(*pair, REPLAY)

    def test_incomplete_snapshots(self):
        for path in ("", "receipt", "balances", "balances.observed_head"):
            target = report()
            for key in path.split(".") if path else ():
                target = target[key]
            for key in target:
                with self.subTest(path=path, missing=key):
                    later = report(True)
                    obj = later
                    for segment in path.split(".") if path else ():
                        obj = obj[segment]
                    del obj[key]
                    with self.assertRaises(Unproven):
                        compare(report(), later, REPLAY)

    def test_history_rewritten_between_observations(self):
        for key in ("sender_units", "recipient_units", "next_sender_nonce"):
            later = report(True)
            for tag in ("before", "after", "finalized", "observed_head"):
                state = later["balances"][tag]
                state[key] = str(int(state[key]) + 1)
            if key == "next_sender_nonce":
                later["nonce"] = "5"
            with self.assertRaises(Unproven):
                compare(report(), later, REPLAY)

    def test_mutually_consistent_wrong_deltas(self):
        pair = [report(), report(True)]
        for item in pair:
            item["balances"]["before"]["sender_units"] = "3000000"
        with self.assertRaises(Unproven):
            compare(*pair, REPLAY)

    def test_stale_or_inconsistent_replay(self):
        a, b = report(), report(True)
        for end in (None, REPLAY[:-1], "2025-02-30T00:00:00Z", a["observed_at"], b["finalized_utc"]):
            with self.assertRaises(Unproven):
                compare(a, b, end)
        for pair in [(b, a), (a, a)]:
            with self.assertRaises(Unproven):
                compare(*pair, REPLAY)
        b["finalized_utc"] = REPLAY
        with self.assertRaises(Unproven):
            compare(a, b, REPLAY)
        b = report(True)
        b["finalized_height"] = 113
        b["balances"]["finalized"] = account(113)
        with self.assertRaises(Unproven):
            compare(a, b, REPLAY)

    def test_cli_redacts_identity_even_on_malformed_input(self):
        valid = json.dumps(report()).encode()
        duplicate = valid.replace(b'"nonce":', b'"nonce": "4", "nonce":')
        for raw, expected in [(valid, 0), (duplicate, 2), (b"{", 2), (b" "*32769, 2), (b"[]", 2)]:
            files = [io.BytesIO(raw), io.BytesIO(json.dumps(report(True)).encode())]
            out = io.StringIO()
            with patch("builtins.open", side_effect=files), contextlib.redirect_stdout(out):
                self.assertEqual(main(["private-one", "private-two", REPLAY]), expected)
            self.assertEqual(json.loads(out.getvalue())["comparison"],
                             "consistent_snapshots" if expected == 0 else "not_established")
            for secret in (digest("a"), report()["sender"], REPLAY, "private-"):
                self.assertNotIn(secret, out.getvalue())
