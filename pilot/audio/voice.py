"""Optional offline performance of the ad copy. The normal build uses the included takes."""
import hashlib
import json
from pathlib import Path
import sys
import wave

import numpy as np
import onnxruntime as ort

HERE = Path(__file__).resolve().parent
WEIGHTS = {
    'af_heart.bin': 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b',
    'model_quantized.onnx': 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478',
    'tokenizer.json': '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34',
}

# Hand-timed English copy in the model's phonetic alphabet. No cloud speech service.
LINES = {
    'start': 'ˈOpən kɹˈɪptO mjˈuzɪk. tˈæp lˈɪsən.',
    'offer': 'æt sˈId bˈi kˈɔfi, bˈI ə ɹˈɛɡjəlɚ ɔɹ lˈɑɹʤ bɹˈud kˈɔfi ænd ɡɛt ə fɹˈi ˈOʊt kˌAk.',
    'claim': 'klˈAm jʊɹ kˈupɑn. wˌIl səplˈIz lˈæst.',
    'repeat': 'mˈɪst ðə tˈun? tˈæp lˈɪsən nˈW!',
    'terms': 'ʧˈɛk ðə tˈɜɹmz, ðɛn tˈæp klˈAm.',
    'show': 'ʃˈO jʊɹ kˈupɑn æt ʧˈɛkˌWt.',
    'brand': 'sˈId bˈi kˈɔfi.',
    'conversation': 'wɪʧ tɹˈAn ɪz ðə fˈæstəst? wi ʃʊd ɡˈO tə ðə stˈAʃən bɪfˈɔɹ lˈʌnʧ.',
}


def main(weights):
    for name, digest in WEIGHTS.items():
        if hashlib.sha256((weights / name).read_bytes()).hexdigest() != digest:
            raise ValueError(f'Unexpected TTS source {name}')
    vocab = json.loads((weights / 'tokenizer.json').read_text())['model']['vocab']
    voice = np.fromfile(weights / 'af_heart.bin', '<f4').reshape(-1, 256)
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 1
    model = ort.InferenceSession(str(weights / 'model_quantized.onnx'), sess_options=opts,
                                 providers=['CPUExecutionProvider'])
    for label, line in LINES.items():
        pcm = model.run(None, {
            'input_ids': np.array([[0] + [vocab[ch] for ch in line] + [0]], np.int64),
            'style': voice[[len(line)]],
            'speed': np.array([1.03], np.float32),
        })[0].ravel()
        print(label, len(pcm) / 24000)
        with wave.open(str(HERE / 'voices' / f'{label}.wav'), 'wb') as wav:
            wav.setparams((1, 2, 24000, 0, 'NONE', ''))
            wav.writeframes((32767 * np.clip(pcm, -1, 1)).astype('<i2').tobytes())


if __name__ == '__main__':
    main(Path(sys.argv[1]))
