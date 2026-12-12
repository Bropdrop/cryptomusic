"""Optional open-vocabulary speech sanity check on the exported ads."""
from hashlib import sha256
from importlib.metadata import version
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
from pywhispercpp.model import Model

HERE = Path(__file__).resolve().parent


def main(path):
    digest = sha256(path.read_bytes()).hexdigest()
    if digest != 'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002':
        raise ValueError('unexpected model')
    recognizer = Model(str(path.resolve()), n_threads=3, print_realtime=False, print_progress=False)
    result = {
        'method': 'offline machine transcription without supplied copy or prompts',
        'command': 'python pilot/audio/check_copy.py base.en.bin',
        'revision': subprocess.check_output(['git','rev-parse','HEAD'], cwd=HERE, text=True).strip(),
        'model': 'whisper.cpp base.en',
        'sha256_model': digest,
        'pywhispercpp': version('pywhispercpp'),
        'files': [],
    }
    for p in sorted(HERE.glob('side-b-*.mp3')):
        data = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', p, '-f', 'f32le',
                                        '-ac', '1', '-ar', '16000', '-'])
        transcript = recognizer.transcribe(np.frombuffer(data, '<f4'))
        result['files'].append({'file':p.name, 'sha256':sha256(p.read_bytes()).hexdigest(),
                                'segments':[s.text.strip() for s in transcript]})
    (HERE.parent/'results'/'audio-copy.json').write_text(json.dumps(result, indent=2)+'\n')


if __name__ == '__main__':
    main(Path(sys.argv[1]))
