"""Check the PAY-001 release from a checkout or archive, using Python's standard library."""
from pathlib import Path
from hashlib import sha256
import argparse
import json
import subprocess

ROOT = Path(__file__).resolve().parents[1]
INDEX = 'pay/results/manifest.json'
BASE = '1c3754c6a2ae978d655ac4f9eb8a30ff46b8709c'


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def read(name):
    return json.loads((ROOT/name).read_bytes())


def check(condition, explanation):
    if not condition:
        raise ValueError(explanation)


def digest(name):
    return sha256((ROOT/name).read_bytes()).hexdigest()


def build():
    check(not git('status','--porcelain'), 'Commit the inputs first')
    check(not git('diff','--name-only',BASE,'HEAD','--','pilot'), 'Earlier pilot tree changed')
    files = {name:digest(name) for name in git('ls-files','-z').decode().split('\0') if name and name!=INDEX}
    runs = []
    for name in files:
        if not name.endswith('.json') or not name.startswith(('pay/results/', 'pay/lab/', 'pay/journey/')):
            continue
        obj = read(name)
        rev = obj.get('commit',obj.get('checkout',obj.get('verifier_commit')))
        inputs = obj.get('sha256') or obj.get('sourceSHA256') or obj.get('inputs') or {}
        if name.endswith('historical.json'):
            inputs = {'pay/'+path[3:] if path.startswith('../') else 'pay/tests/'+path[2:]:value
                      for path,value in obj['sources_sha256'].items()}
        if name.endswith('observer.json'):
            inputs = {'pay/verify.mjs':obj['verifier_sha256']}
        for path,value in inputs.items():
            key = path if path.startswith('pay/') else 'pay/'+path
            actual = sha256(git('show',rev+':'+key)).hexdigest() if rev else files[key]
            check(actual==value, f'Input mismatch in {name} for {key}')
        runs.append(dict(report=name, tested_revision=rev, input_digests=len(inputs),
                         command=obj.get('command') or {
                             'pay/journey/Pay.json':'node pay/journey/check.mjs',
                             'pay/results/base-readonly.json':'node --use-env-proxy pay/tests/chain-public.mjs'
                         }.get(name)))
    runs.append(dict(report='pay/results/unit.txt',tested_revision=read('pay/results/fresh-journey.json')['checkout'],
                     command='npm test --prefix pay',input_digests=0))
    data = {
        'release':'CRYPTOMUSIC-PAY-001','prior_commit':BASE,'indexed_commit':git('rev-parse','HEAD').decode().strip(),
        'guide':'pay/README.md', 'field_template':'pay/docs/field-template.json',
        'scope':'Private test-only app. New transfers only on a local chain. No physical phones or public sends.',
        'base_sepolia':{'chain_id':84532, 'new_payments':0, 'amount_units_target':1000000,
                        'historical_example_count':1, 'historical_read_only':True},
        'physical':{'attempts':0, 'status':'pending'},
        'limits':['The historical observer and acoustic checks concern the same unrelated transaction.',
                  'Earlier misses in the media and synthetic checks are retained.',
                  'A null tested revision means an auxiliary observation with source or result hashes only.',
                  'Git history is required to rebuild this index. The archive is unsigned.'],
        'runs':runs, 'files':files,
    }
    (ROOT/INDEX).write_text(json.dumps(data,indent=2)+'\n')


def verify():
    data = read(INDEX)
    for name,value in data['files'].items():
        check(digest(name)==value,'Changed file '+name)
    check(data['prior_commit']==BASE,'Unexpected baseline')
    for run in data['runs']:
        check(run['report'] in data['files'], 'Uncatalogued report')
    for name in ('pay/journey/journey.json','pay/results/fresh-journey.json'):
        x=read(name)
        check(x['chain_id']==31337 and x['result']=='passed', 'Rehearsal result')
        check(len(x['submissions'])==1 and x['after']==x['after_replay'],'Replay evidence')
        check(x['after']['receiver']['units']=='1000000' and x['after']['sender']['units']=='4000000','Balances')
        check(x['signal']['hash']==x['receipt']['hash'],'Receipt and signal disagree')
    film = read('pay/journey/Pay.json')
    check(film['movie_sha256']==digest('pay/journey/Pay.mp4'),'Film digest')
    check(film['report_sha256']==digest('pay/journey/journey.json'),'Film report')
    check(read('pay/journey/journey.json')['signal']['source_sha256']==digest('pay/journey/played.wav'),'WAV digest')
    print(json.dumps(dict(indexed_commit=data['indexed_commit'],files=len(data['files']),reports=len(data['runs']),
                          input_hashes=sum(x['input_digests'] for x in data['runs']))))


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--build',action='store_true')
    if parser.parse_args().build:
        build()
    verify()
