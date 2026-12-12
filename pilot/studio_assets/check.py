"""Repeatable Studio export tests on synthetic and fictional source material."""
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import subprocess as sp
from tempfile import TemporaryDirectory
from time import perf_counter
from unittest.mock import patch

import numpy as np
from scipy.io import wavfile

from pilot import studio_audio as studio
from pilot.audio.transport import read as reference_read


def digest(data):
    return sha256(data).hexdigest()


def wav(seconds, *, stereo=False):
    stream = BytesIO()
    rate = 48000
    x = np.arange(round(rate*seconds)) / rate
    samples = np.int16(np.sin(440*2*np.pi*x)*8000)
    wavfile.write(stream, rate, np.stack([samples, samples],axis=1) if stereo else samples)
    return stream.getvalue()


def main():
    files = ["studio_audio.py", "studio_assets/check.py", "audio/measure.mjs",
             "static/decoder.mjs", "audio/transport.py", "studio-film/sample/luna.wav",
             "studio_assets/voices/invite.wav", "studio_assets/voices/terms.wav"]
    results = {
        "category": "Offline synthetic inputs and fictional ad only. No physical playback.",
        "command": "OPENBLAS_NUM_THREADS=1 python -m pilot.studio_assets.check",
        "commit": sp.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
        "ffmpeg": sp.check_output(["ffmpeg", "-version"], text=True).splitlines()[0],
        "node": sp.check_output(["node", "--version"],text=True).strip(),
        "sha256": {name:digest((studio.HERE/name).read_bytes()) for name in files},
        "exports": [], "controls": [],
    }
    controls = results["controls"]
    def reject(name, action):
        try:
            action()
        except ValueError as exc:
            controls.append(dict(name=name, rejected=True, message=str(exc)))
        else:
            raise AssertionError(f"Unexpected success for {name}")

    with TemporaryDirectory(prefix="studio-check-") as folder:
        directory = Path(folder)
        luna = (studio.HERE/"studio-film/sample/luna.wav").read_bytes()
        source = directory/"input.mp3"
        sp.run(["ffmpeg", "-v", "error", "-i", "pipe:0", "-c:a", "libmp3lame",
                "-b:a", "128k", source], input=luna, check=True)
        cases = [
            ("template", "ABCDEF123456", None, 30),
            ("template-low", "000000000000", None, 30),
            ("template-high", "FFFFFFFFFFFF", None, 30),
            ("Luna PCM", "7416B9E050D2", luna, 23.4),
            ("Luna MP3", "38f7fe73ef05", source.read_bytes(), 23.4),
            ("48k stereo PCM limit", "C5694ABE7001", wav(18, stereo=True), 33),
        ]
        for label, code, prefix, seconds in cases:
            start = perf_counter()
            wave, mp3, report = studio.generate(code, prefix)
            wall = round((perf_counter()-start)*1000)
            assert report["passed"] and report["seconds"] == seconds
            if prefix is not None:
                assert report["input"]["sha256"] == digest(prefix)
            expected = 1 if prefix is not None else 2
            python_ids = {}
            for fmt, blob in (("wav", wave), ("mp3", mp3)):
                detail = report[fmt]
                assert detail["sha256"] == digest(blob)
                assert detail["samples"] == round(seconds*studio.SR)
                assert detail["recovered_id"] == code.upper()
                assert len(detail["frames"]) == expected
                # Cross-check with a different DSP. It returns a single lock.
                path = directory/"check.wav"
                if fmt == "mp3":
                    path_mp3 = directory/"check.mp3"
                    path_mp3.write_bytes(blob)
                    sp.run(["ffmpeg", "-y", "-v", "error", "-i", path_mp3, path], check=True)
                else:
                    path.write_bytes(blob)
                python_ids[fmt] = reference_read(path)["id"]
                assert python_ids[fmt] == code.upper()
            results["exports"].append(dict(label=label, wall_ms=wall, python_ids=python_ids, **report))
            if label == "template":
                first = wave, mp3
            elif label == "template-high":
                second = wave, mp3

        # The source bytes and the server's own exports must both pass their checks.
        code = cases[0][1]
        reject("invalid campaign ID", lambda:studio.generate("bad id"))
        for name, bad in [
            ("empty", b""), ("URL text", b"https://example.org/example.mp3"),
            ("plain text", b"not audio"), ("invalid mp3", b"ID3" + bytes(90)),
            ("truncated wav", luna[:-20]), ("byte limit", bytes(studio.MAX_UPLOAD+1)),
            ("duration over 18s", wav(18.01)), ("two different invitations", (studio.HERE/
                "audio/side-b-15.wav").read_bytes()),
        ]:
            reject(name, lambda:studio.generate(code, bad))
        assert studio.verify(wav(15))["reason"] == "no_offer"
        controls.append(dict(name="ordinary audio has no offer", rejected=True))
        combined = np.concatenate([wavfile.read(BytesIO(master[0]))[1][:15*studio.SR]
                                   for master in (first,second)])
        stream = BytesIO()
        wavfile.write(stream, studio.SR, combined)
        conflict = studio.verify(stream.getvalue())
        assert conflict["reason"] == "conflicting_ids"
        assert not conflict["passed"] and conflict["recovered_id"] is None
        controls.append(dict(name="conflict in distribution file", rejected=True, check=conflict))
        for label, broken in (("wrong WAV", (second[0],first[1])),
                              ("wrong MP3", (first[0],second[1])),
                              ("missing MP3", (first[0],b""))):
            with patch.object(studio, "_exports", return_value=broken):
                reject(label, lambda:studio.generate(code))
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
