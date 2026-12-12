"""Check the 0.1.1 release locally after pack.mjs and demo.mjs, with no RPC requests."""
import hashlib
import json
from pathlib import Path
import re
import tarfile

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / 'adoption'
DIST = APP / 'dist'
TAR = DIST / 'cryptomusic-handoff-0.1.1.tgz'


def check(ok, message):
    if not ok:
        raise ValueError(message)


def sha(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def report(path):
    return json.loads((APP / path).read_bytes())


def verify():
    terms = (APP / 'sdk/LICENSE').read_text()
    paths = re.findall(r'^  (adoption/\S+)$', terms, re.M)
    check(len(paths) > 20 and all((ROOT / p).is_file() for p in paths), 'Licence schedule changed')
    scheduled = set(re.findall(r'^    (package/\S+)$', terms, re.M))
    with tarfile.open(TAR, 'r:gz') as tar:
        expected = scheduled | {'package/LICENSE', 'package/NOTICE'}
        check(set(tar.getnames()) == expected and len(tar.getmembers()) == len(expected), 'Unexpected npm files')
        for member in tar:
            check(member.isfile(), 'Non-file in npm package')
            name = member.name.removeprefix('package/')
            check(tar.extractfile(member).read() == (DIST / 'sdk' / name).read_bytes(), 'SDK differs from pack')
    for name in ('LICENSE', 'NOTICE', 'package.json', 'index.d.ts'):
        check((DIST / 'sdk' / name).read_bytes() == (APP / 'sdk' / name).read_bytes(), 'SDK notice mismatch')
    check(report('sdk/package.json')['license'] == 'SEE LICENSE IN LICENSE', 'Licence manifest')
    check(report('sdk/package.json')['version'] == '0.1.1', 'Incorrect version')
    html = DIST / 'Cryptomusic-Try.html'
    check(terms in html.read_text() and (DIST / 'THIRD-PARTY.txt').stat().st_size > 20000, 'Missing notices')
    for notice in ('dm-sans-LICENSE.txt', 'bricolage-grotesque-LICENSE.txt'):
        check((ROOT / 'pilot/static/vendor' / notice).read_text() in (DIST / 'THIRD-PARTY.txt').read_text(),
              'Missing font notice')
    browser = report('tests/browser-result.json')
    check(sha(html) == browser['html_sha256'] and browser['passed'] and browser['externalRequests'] == 0,
          'Browser build not tested')
    sdk = sha(TAR)
    wallet = report('consumer/result.json')
    check(wallet['passed'] and wallet['package']['sha256'] == sdk, 'Consumer package mismatch')
    interop = report('interop/results.json')
    for records in (wallet['input_sha256'], interop['inputs_sha256']):
        for name, digest in records.items():
            check(sha(ROOT / name) == digest, 'Recorded inputs differ: ' + name)
    check([row['status'] for row in wallet['reviews']] == ['captured', 'captured', 'submitted', 'finalized'],
          'Review state mismatch')
    check(wallet['wallet_history_rows'] == wallet['wallet_broadcasts'] == wallet['harness_resubmissions'] ==
          wallet['transfer_events'] == 1 and wallet['canonical_receipt_unchanged'], 'Replay evidence mismatch')
    check(wallet['after'] == wallet['after_replay'] == wallet['after_harness_resubmission'], 'Ledger drift')
    pq = report('pq/results.json')
    check(pq['package_sha256'] == sdk and pq['exact_recovery'] and len(pq['rejection_cases']) == 14
          and pq['submitted'] == 0, 'Experimental subpath mismatch')
    speed = report('speed/results.json')
    check(sha(APP / 'speed/bench.mjs') == speed['sha256']['harness'] and
          sha(ROOT / 'pay/src/sound.js') == speed['sha256']['codec'], 'Speed source mismatch')
    check(report('evaluation/blank.json')['stage'] == 'pending', 'Template populated')
    return dict(sdk_version='0.1.1', sdk_sha256=sdk, html_sha256=sha(html),
                schedule_sources=len(paths), sdk_package_files=len(expected),
                archived_capture_count=len(wallet['reviews']), wallet_broadcasts=wallet['wallet_broadcasts'],
                extra_harness_submissions=wallet['harness_resubmissions'], transfer_events=wallet['transfer_events'],
                physical_payment='pending', outside_evaluation='deferred')


if __name__ == '__main__':
    print(json.dumps(verify(), indent=2))
