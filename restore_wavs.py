"""Regenerate the two signed demo WAVs from their committed MIDI carriers."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import codec_v2
import wolfsonic

ROOT = Path(__file__).resolve().parent


def restore(folder, stem, render):
    directory = ROOT / folder
    wav = directory / f"{stem}.wav"
    expected = json.loads((directory / "manifest.json").read_text())["files"][wav.name]
    if wav.exists():
        if wolfsonic.sha(wav) != expected:
            raise SystemExit(f"{wav.name} already exists with a different hash")
        print(f"Verified existing {folder}/{wav.name}")
        return
    with TemporaryDirectory(dir=directory) as scratch:
        candidate = Path(scratch) / wav.name
        render(directory / f"{stem}.mid", candidate)
        if wolfsonic.sha(candidate) != expected:
            raise SystemExit(f"{wav.name} did not match its signed hash on this platform")
        candidate.replace(wav)
    print(f"Restored and verified {folder}/{wav.name}")


def render_old(midi, wav):
    wolfsonic.render(wolfsonic.read_midi(midi), wav)


def render_new(midi, wav):
    frame, _ = codec_v2.decode_frame(codec_v2.read_midi_symbols(midi))
    codec_v2.write_media(frame, wav_path=wav)


if __name__ == "__main__":
    restore("baseline", "cipher_no_1", render_old)
    restore("demo", "cipher_no_2", render_new)
