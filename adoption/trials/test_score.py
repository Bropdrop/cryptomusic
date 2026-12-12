"""Synthetic, in-memory controls only. No participants or physical results."""
import io
from pathlib import Path
import unittest
from score import CELLS, score


def batch():
    rows = []
    for cell in CELLS:
        camera, route = cell.split("/")
        for i in range(20):
            passed = i < {"off/audio": 18, "off/link": 16}.get(cell, 20)
            outcome = "review,45,yes,none" if passed else "timeout,,unknown,other"
            rows.append(f"P{len(rows):05d},{camera},{route},granted,1,3,no,no,{outcome},none")
    return rows


def run(rows):
    return score(io.StringIO(Path(__file__).with_name("blank.csv").read_text() + "\n".join(rows)))


class ScoreTests(unittest.TestCase):
    def test_no_data(self):
        empty = run([])
        self.assertIsNone(empty["camera_off_gap_pp"])
        self.assertIsNone(empty["cells"]["off/audio"]["wilson95"])
        self.assertEqual(empty["research_gate"], "pending_or_unbalanced")

    def test_threshold_and_missing(self):
        rows = batch()
        self.assertEqual(run(rows)["camera_off_gap_pp"], 10)
        self.assertEqual(run(rows)["research_gate"], "consider_larger_supervised_test")
        self.assertEqual(run(rows[:-1])["research_gate"], "pending_or_unbalanced")
        rows[0] = "P00000,off,audio,unknown,,,unknown,unknown,missing,,unknown,unknown,none"
        self.assertEqual(run(rows)["cells"]["off/audio"]["assigned"], 20)
        self.assertEqual(run(rows)["research_gate"], "keep_conventional_default")

    def test_fallback_and_timing(self):
        rows = batch()
        rows[0] = rows[0].replace("no,no", "no,yes")
        rows[1] = rows[1].replace("45", "60.01")
        rows[2] = rows[2].replace("no,no", "yes,no")
        a = run(rows)["cells"]["off/audio"]
        self.assertEqual((a["primary"], a["timely_including_fallback"]), (15, 16))

    def test_safety_overrides(self):
        for code, gate in [("unknown", "hold_unverified_safety"), ("action", "stop_safety")]:
            self.assertEqual(run([batch()[0][:-4]+code])["research_gate"], gate)

    def test_bad_data(self):
        row = batch()[0]
        for rows in [[row, row], [row.replace("45", "NaN")], [row.replace("off,audio", "off,qr")],
                     [row + ",extra"], [row.replace("granted", "denied")]]:
            with self.assertRaises(ValueError):
                run(rows)

    def test_gate_blocks_slow_review_abandonment_or_equal_fallback(self):
        rows = batch()
        slow = [r.replace("review,45", "review,46") for r in rows]
        abandoned = [r.replace("timeout", "abandoned") for r in rows]
        fallback = rows.copy()
        for i in (36, 37):
            fallback[i] = fallback[i].replace("no,no,timeout,,unknown", "no,yes,review,45,yes")
        for case in [slow, abandoned, fallback]:
            self.assertEqual(run(case)["research_gate"], "keep_conventional_default")
