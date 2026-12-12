"""Verify checked-in assets and recreate the mix in an isolated directory."""
from hashlib import sha256
import json
from pathlib import Path
import shutil
import subprocess as sp
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np
from scipy.io import wavfile

import render
from render import HERE
from trials import decode_media


def main():
    manifest = json.loads((HERE/'manifest.json').read_text())
    release = {'revision':sp.check_output(['git','rev-parse','HEAD'],cwd=HERE,text=True).strip(),
               'command':'python pilot/audio/check_release.py',
               'manifest':sha256((HERE/'manifest.json').read_bytes()).hexdigest(),
               'tracks':[]}
    for track in manifest['tracks']:
        prefix = HERE / f"side-b-{track['seconds']}"
        sr, master = wavfile.read(f'{prefix}.wav')
        assert sr == 44100 and len(master) == track['seconds']*sr
        stems = [wavfile.read(f'{prefix}-{name}.wav')[1].astype(np.int32)
                 for name in ['music','voice','data']]
        assert np.array_equal(master, sum(stems))
        mp3 = decode_media(f'{prefix}.mp3')
        assert len(master) == len(mp3)
        release['tracks'].append(dict(filename=prefix.name, wav_samples=len(master),
                                      mp3_decoded_samples=len(mp3), stems_match=True))
    with TemporaryDirectory() as workspace:
        target = Path(workspace)
        shutil.copytree(HERE/'voices', target/'voices')
        with patch.object(render,'HERE',target):
            render.main()
        rebuilt = json.loads((target/'manifest.json').read_text())
        release['engine'] = rebuilt['engine']
        for path, digest in manifest['sha256'].items():
            assert sha256((HERE/path).read_bytes()).hexdigest() == digest, path
        assert rebuilt['sha256'] == manifest['sha256'], 'renderer differs from release toolchain'
        release['matching_outputs'] = sum(name.startswith('side-b-') for name in rebuilt['sha256'])
    print(json.dumps(release,indent=2))


if __name__ == '__main__':
    main()
