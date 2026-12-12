"""Pure arithmetic and export handling checks. No field observations."""
from pathlib import Path
import json
import tempfile
import unittest

from summarize import analyze, summary, wilson


class SummaryTests(unittest.TestCase):
    def test_empty(self):
        output = analyze([Path(__file__).resolve().parents[1] / 'results' / 'template-field.json'])
        self.assertEqual(output['status'], 'pending')
        self.assertEqual(output['target']['windows'], 0)
        self.assertIsNone(output['target']['correct_wilson95'])
        self.assertEqual(len(output['target_cells']), 8)
        self.assertEqual(output['negative']['listened_s'], 0)

    def test_proportion_bounds(self):
        self.assertEqual(wilson(0, 60), [0.0, 0.0602])
        self.assertEqual(wilson(15, 15), [0.7961, 1.0])

    def test_unregistered_id_is_separate_from_display(self):
        fixture = {'audioSeconds': 1, 'outcome': 'unknown_id', 'id': 'ABCDEF123456',
                   'shown': None, 'candidates': [{'reason': 'crc'}, {'reason': None}]}
        report = summary([fixture], True)
        self.assertEqual(report['transport_candidates'], 2)
        self.assertEqual(report['wrong_ids'], 1)
        self.assertEqual(report['wrong_offers_shown'], 0)
        self.assertEqual(report['full_windows'], 0)

    def test_dedup(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'fixture.json'
            fixture = {'trial': 'duplicate', 'source': 'microphone', 'setup': {'phase': 'practice'}}
            data = {'schema': 'cm-field-1', 'records': [fixture, fixture.copy()]}
            path.write_text(json.dumps(data))
            self.assertEqual(analyze([path])['duplicates_removed'], 1)
            fixture['trial_notes'] = 'changed'
            path.write_text(json.dumps(data))
            with self.assertRaises(ValueError):
                analyze([path])


if __name__ == '__main__':
    unittest.main()
