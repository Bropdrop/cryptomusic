"""Score exported field logs locally. Run from an unchanged tested checkout."""
import argparse
from collections import Counter, defaultdict
from itertools import product
import json
from math import ceil, sqrt
from pathlib import Path

MODELS = ('SM-A115W', 'moto g 5G (2023)')
ADS = tuple(f'side-b-{duration}.{fmt}' for duration, fmt in product((15, 30), ('mp3', 'wav')))
NEGATIVES = ('speech', 'unrelated music or ads', 'silence', 'noise')
ROOT = Path(__file__).resolve().parents[1]
MANIFEST = json.loads((ROOT / 'audio/manifest.json').read_text())['sha256']
EXPECTED = '53B10C0FFEE1'  # Scoring only. Never input to a receiver.


def wilson(hits, n):
    if not n:
        return None
    z = 1.959964
    p = hits / n
    centre = (p + z*z / (2*n)) / (1 + z*z/n)
    width = z * sqrt((p*(1-p) + z*z/(4*n))/n) / (1 + z*z/n)
    return [round(max(0, centre-width), 4), round(min(1, centre+width), 4)]


def timing(rows, name):
    observations = sorted(r[name] for r in rows if name in r)
    if not observations:
        return None
    return {f'p{p}': observations[ceil(len(observations)*p/100)-1] for p in (50, 95)}


def summary(rows, negative=False):
    def wrong(field):
        return sum(bool(r[field]) and (negative or r[field] != EXPECTED) for r in rows)

    candidates = [c for r in rows for c in r['candidates']]
    n = len(rows)
    report = {
        'windows': n, 'listened_s': round(sum(r['audioSeconds'] for r in rows), 3),
        'outcomes': Counter(r['outcome'] for r in rows),
        'transport_candidates': len(candidates),
        'corrupt_reasons': Counter(c['reason'] for c in candidates if c['reason']),
        'accepted_ids': sum(bool(r['id']) for r in rows),
        'wrong_ids': wrong('id'), 'wrong_offers_shown': wrong('shown'),
        'wrong_shown_wilson95': wilson(wrong('shown'), n)
    }
    if negative:
        report['full_windows'] = sum(r['audioSeconds'] >= 34.99 for r in rows)
    else:
        hits = sum(r['shown'] == EXPECTED for r in rows)
        correct = [r for r in rows if r['shown'] == EXPECTED]
        report.update(correct_offers=hits, correct_wilson95=wilson(hits, n),
                      acquisition_ms=timing(correct, 'elapsedMs'), lookup_ms=timing(correct, 'lookupMs'),
                      to_display_ms=timing(correct, 'toDisplayMs'))
    return report


def by_key(rows, keys, expected=(), negative=False):
    buckets = defaultdict(list)
    for key in expected:
        buckets[key] = []
    for r in rows:
        buckets[tuple(str(r['setup'][k]) for k in keys)].append(r)
    return {' / '.join(k): summary(v, negative) for k, v in buckets.items()}


def analyze(paths):
    unique, phases = {}, defaultdict(list)
    duplicates = 0
    for path in paths:
        payload = json.loads(Path(path).read_text())
        if payload.get('schema') != 'cm-field-1':
            raise ValueError(f'{path} is not a field log')
        for r in payload['records']:
            if r['source'] != 'microphone':
                raise ValueError('Expected microphone log')
            if r['trial'] in unique:
                if unique[r['trial']] != r:
                    raise ValueError('Conflicting exports for same trial ' + r['trial'])
                duplicates += 1
                continue
            unique[r['trial']] = r
            phases[r['setup']['phase']].append(r)

    target = summary(phases['target'])
    smoke_cells = by_key(phases['smoke'], ['receiver', 'stimulus'], product(MODELS, ADS))
    cells = by_key(phases['target'], ['receiver', 'distance', 'environment'],
                   product(MODELS, ('1', '3'), ('quiet', 'speech')))
    controls = by_key(phases['negative'], ['stimulus'], [(v,) for v in NEGATIVES], True)
    controls_total = summary(phases['negative'], True)
    measured = phases['target'] + phases['negative'] + phases['smoke']
    commits = sorted({r['setup']['commit'] for r in measured})
    checks = {
        'one_test_revision': len(commits) == 1,
        'smoke_count': len(smoke_cells) == 8 and all(c['windows'] == 3 for c in smoke_cells.values()),
        'known_stimuli': all(r['setup']['stimulus'] in ADS and
                             r['expectedFileSHA256'] == MANIFEST[r['setup']['stimulus']]
                             for r in phases['smoke'] + phases['target']),
        'correct_target_setup': all(r['setup']['stimulus'] == 'side-b-30.mp3' and
                                    float(r['setup']['offset']) == -1 for r in phases['target']),
        'target_count': len(cells) == 8 and all(c['windows'] == 15 for c in cells.values()),
        'overall_95pct': target['windows'] > 0 and target['correct_offers'] >= target['windows'] * 0.95,
        'each_cell_90pct': all(c['windows'] > 0 and c['correct_offers'] >= c['windows'] * 0.9 for c in cells.values()),
        'negative_count': len(controls) == 4 and all(c['full_windows'] >= 15 for c in controls.values()),
        'no_wrong_offers': not any(r['shown'] and (r['setup']['phase'] == 'negative' or r['shown'] != EXPECTED)
                                   for r in measured + phases['late'])
    }
    return {
        'status': 'pending' if not measured else 'numerical checks met' if all(checks.values()) else 'incomplete or missed',
        'caveat': 'Review device identity, physical path, protocol deviations and independence manually before any claim.',
        'commits': commits, 'checks': checks, 'duplicates_removed': duplicates,
        'smoke': smoke_cells, 'target': target, 'target_cells': cells,
        'negative': controls_total, 'negative_cells': controls,
        'late_by_planned_offset_s': by_key(phases['late'], ['receiver', 'stimulus', 'offset']),
        'practice_excluded': len(phases['practice'])
    }


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('exports', nargs='+', type=Path)
    print(json.dumps(analyze(parser.parse_args().exports), indent=2))
