"""Package a clean Git checkout plus exactly the validated generated outputs."""
from hashlib import sha256
from pathlib import Path
import argparse
import json
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED
from check import ROOT, APP, DIST, TAR, verify


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT).decode().strip()


def sums(path):
    return ''.join(sha256(p.read_bytes()).hexdigest()+'  '+p.relative_to(path).as_posix()+'\n'
                   for p in sorted(path.rglob('*')) if p.is_file() and p != path/'SHA256SUMS')


def release(target):
    frozen = 'ec6134c49058ae8bdca62be0f41c41b25e761718'
    revision = git('rev-parse', 'HEAD')
    if git('status','--porcelain') or git('diff','--name-only',frozen,'HEAD','--','.',':(exclude)adoption'):
        raise ValueError('Require a clean checkout with the earlier milestones unchanged.')
    git('merge-base','--is-ancestor',frozen,revision)
    metadata = dict(source_commit=revision, adoption_001=frozen, **verify())
    target.mkdir(parents=True, exist_ok=False)
    for source in (TAR, DIST/'Cryptomusic-Try.html', DIST/'THIRD-PARTY.txt',
                   APP/'brief/Wallet-Brief.pdf', APP/'sdk/LICENSE', ROOT/'pay/docs/phone-card.pdf'):
        shutil.copyfile(source,target/source.name)
    (target/'RELEASE.json').write_text(json.dumps(metadata,indent=2)+'\n')
    def link(match):
        href = match[1]
        if '://' in href:
            return match[0]
        return '](https://github.com/Bropdrop/cryptomusic/blob/'+revision+'/adoption/'+href+')'
    (target/'CM-PAY-1.md').write_text(re.sub(r'\]\(([^)]+)\)',link,(APP/'SPEC.md').read_text()))
    with TemporaryDirectory() as scratch:
        parent = Path(scratch)
        kit = parent/'Cryptomusic-0.1.1'
        contents = git('ls-files','-z').removesuffix('\0').split('\0')
        for name in contents:
            src, out = ROOT/name, kit/name
            if not src.is_file() or src.is_symlink():
                raise ValueError('Expected ordinary tracked files only.')
            out.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(src,out)
        (kit/'adoption/dist').mkdir()
        for file in (TAR, DIST/'Cryptomusic-Try.html', DIST/'THIRD-PARTY.txt'):
            shutil.copyfile(file, kit/'adoption/dist'/file.name)
        for name in ('RELEASE.json','THIRD-PARTY.txt'):
            shutil.copyfile(target/name,kit/name)
        (kit/'START-HERE.md').write_text((APP/'release/START-HERE.md').read_text().replace('](../../adoption/','](adoption/'))
        (kit/'SHA256SUMS').write_text(sums(kit))
        with ZipFile(target/'Cryptomusic-Evaluation-0.1.1.zip','w',ZIP_DEFLATED,compresslevel=5) as z:
            for p in sorted(kit.rglob('*')):
                if p.is_file():
                    z.writestr(p.relative_to(parent).as_posix(),p.read_bytes())
    (target/'SHA256SUMS').write_text(sums(target))
    print(json.dumps(metadata,indent=2))


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('new_directory',type=Path)
    release(parser.parse_args().new_directory.resolve())
