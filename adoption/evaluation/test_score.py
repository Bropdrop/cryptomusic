"""Synthetic scorer checks only. Nothing here represents an observed developer."""

import json
from pathlib import Path
import unittest

if __package__:
    from .score import score, unique
else:
    from score import score, unique


def blank():
    return json.loads(Path(__file__).with_name("blank.json").read_text())


def synthetic():
    row = blank()
    row.update(stage="finished", outside_engineer=True, incident=False, support_touches=0,
               setup_min=20, review_min=65, integration_min=120, reference_min=15)
    for group in ("checks", "reference"):
        row[group] = dict.fromkeys(row[group], True)
    return row


class EvaluationTests(unittest.TestCase):
    def test_pending_and_declined(self):
        self.assertEqual(score(blank()), {"outcome": "pending", "started": 0})
        self.assertEqual(score(dict(blank(), stage="declined")), {"outcome": "declined", "started": 0})
        self.assertEqual(score(dict(blank(), stage="running"))["started"], 1)

    def test_limits_and_independence(self):
        self.assertEqual(score(synthetic())["outcome"], "independent_pass")
        cases = [
            ({"integration_min": 121}, "over_time"),
            ({"outside_engineer": False}, "not_independent"),
            ({"support_touches": 1}, "not_independent"),
            ({"support_touches": None}, "incomplete"),
            ({"incident": None}, "hold_unknown_safety"),
            ({"incident": True, "stage": "stopped"}, "stop_incident"),
            ({"stage": "stopped"}, "stopped"),
        ]
        for change, expected in cases:
            with self.subTest(change=change):
                self.assertEqual(score(dict(synthetic(), **change))["outcome"], expected)

    def test_reference_cannot_replace_an_integration(self):
        for group in ("checks", "reference"):
            for key in blank()[group]:
                for value in (False, None):
                    with self.subTest(key=key, value=value):
                        row = synthetic()
                        row[group][key] = value
                        result = score(row)
                        self.assertFalse(result["both_demonstrated"])
                        self.assertEqual(result["outcome"] == "independent_pass", group == "reference")
                        self.assertIn(key, result["failed" if value is False else "unobserved"])

    def test_optional_reference(self):
        self.assertTrue(score(synthetic())["both_demonstrated"])
        row = dict(synthetic(), reference_min=16)
        self.assertEqual(score(row)["reference_outcome"], "over_time")
        row.update(reference_min=None, reference=blank()["reference"])
        self.assertEqual(score(row)["reference_outcome"], "not_attempted")
        self.assertEqual(score(row)["outcome"], "independent_pass")
        self.assertFalse(score(row)["both_demonstrated"])

    def test_reject_extra_fields_text_and_inconsistent_timings(self):
        for change in ({"notes": "anything"}, {"sdk": "0.1.0"}, {"friction": "free text"},
                       {"review_min": 10}, {"setup_min": True}, {"incident": 0},
                       {"checks": {}}, {"support_touches": -1}, {"stage": "pending"}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                score(dict(synthetic(), **change))
        with self.assertRaises(ValueError):
            json.loads('{"stage":"running","stage":"finished"}', object_pairs_hook=unique)


if __name__ == "__main__":
    unittest.main()
