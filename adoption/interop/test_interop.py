"""Run offline with python3 -B adoption/interop/test_interop.py [--json]."""

import hashlib
import json
from pathlib import Path
import platform
import subprocess
import sys
import unittest
from zlib import crc32

import cm_pay as cm

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PEER = HERE / "js_peer.mjs"
VECTORS = json.loads((HERE / "vectors.json").read_text())
ARCHIVE = ROOT / "pay/journey"
CHECKS = []


def digest(data):
    return hashlib.sha256(data).hexdigest()


def node(mode, data):
    return subprocess.run(["node", str(PEER), mode], input=data,
                          stdout=subprocess.PIPE, check=True, timeout=30).stdout


class Interop(unittest.TestCase):
    def test_frozen_vectors(self):
        self.assertEqual([len(bytes.fromhex(v["payload_hex"])) for v in VECTORS],
                         [1, 19, 105, 210])
        for v in VECTORS:
            with self.subTest(v["name"]):
                payload = bytes.fromhex(v["payload_hex"])
                f = cm.frame(payload)
                self.assertEqual(f[216:].hex(), v["crc32"])
                self.assertEqual(cm.protect(f[:110])[110:].hex(), v["parity_a"])
                self.assertEqual(cm.protect(f[110:])[110:].hex(), v["parity_b"])
                self.assertEqual("".join(f"{n:03x}" for n in cm.chords(f)),
                                 v["chords_hex"])

    def test_js_to_python(self):
        for v in VECTORS:
            with self.subTest(v["name"]):
                payload = bytes.fromhex(v["payload_hex"])
                blob = cm.wav(node("encode", payload))
                notes = cm.analyse(blob)
                recovered = cm.unpack(notes)
                self.assertEqual(digest(recovered), digest(payload))
                self.assertEqual("".join(f"{n:03x}" for n in notes), v["chords_hex"])
                CHECKS.append(dict(source="JS", receiver="Python", vector=v["name"],
                                   matched_chords=len(notes), size=len(recovered),
                                   sha256=digest(recovered)))

    def test_python_to_js(self):
        for v in VECTORS:
            with self.subTest(v["name"]):
                payload = bytes.fromhex(v["payload_hex"])
                blob = cm.encode(payload)
                got = json.loads(node("decode", cm.read_pcm(blob)))
                self.assertEqual(got, dict(size=len(payload), sha256=digest(payload)))
                CHECKS.append(dict(source="Python", receiver="JS", vector=v["name"],
                                   **got))

    def test_archived_pcm(self):
        # No raw signed data in assertions, subprocess arguments, files or logs.
        blob = (ARCHIVE / "played.wav").read_bytes()
        payload = cm.decode(blob)
        expected = json.loads((ARCHIVE / "journey.json").read_text())
        self.assertEqual(digest(blob), expected["signal"]["source_sha256"])
        self.assertEqual(digest(payload), expected["signal"]["sha256"])
        self.assertEqual(len(payload), expected["signal"]["raw_bytes"])
        self.assertEqual(digest(payload), expected["submissions"][0]["raw_sha256"])
        CHECKS.append(dict(source="pay/journey/played.wav", receiver="Python",
                           size=len(payload), sha256=digest(payload)))

    def test_correction(self):
        # 18 inverted 12-bit chords alter 27 consecutive interleaved bytes.
        payload = b"test-only"
        notes = list(cm.chords(cm.frame(payload)))
        for i in range(12, 30):
            notes[i] ^= 4095
        self.assertEqual(cm.unpack(notes), payload)
        data = bytes(range(110))
        damaged = bytearray(cm.protect(data))
        for i in range(15):
            damaged[(i * 59 + 13) % 138] ^= i + 1
            if i < 14:
                self.assertEqual(cm.recover(damaged), data)
        with self.assertRaisesRegex(ValueError, "Uncorrectable"):
            cm.recover(damaged)

    def test_framing_rejections(self):
        for payload in (b"", bytes(211)):
            with self.assertRaises(ValueError):
                cm.encode(payload)
        valid = cm.frame(b"x")
        # Give malformed frames correct parity. Isolate each validation check.
        for offset, value in [(0, 0), (4, 2), (5, 0), (5, 211), (7, 1)]:
            bad = bytearray(valid[:216])
            bad[offset] = value
            bad += crc32(bad).to_bytes(4, "big")
            with self.assertRaisesRegex(ValueError, "header"):
                cm.unpack(cm.chords(bad))
        bad = valid[:-1] + bytes([valid[-1] ^ 1])
        with self.assertRaisesRegex(ValueError, "CRC"):
            cm.unpack(cm.chords(bad))

    def test_pcm_rejections(self):
        quiet = cm.wav(bytes(2 * cm.SAMPLES))
        with self.assertRaisesRegex(ValueError, "preamble"):
            cm.decode(quiet)
        for blob in (b"none", quiet[:-10], quiet[:24] + (48000).to_bytes(4, "little") + quiet[28:]):
            with self.assertRaises(ValueError):
                cm.decode(blob)


if __name__ == "__main__":
    report = "--json" in sys.argv
    if report:
        sys.argv.remove("--json")
    suite = unittest.main(verbosity=2, exit=False)
    if not suite.result.wasSuccessful():
        sys.exit(1)
    if report:
        sources = [Path(__file__).resolve(), HERE / "cm_pay.py", PEER, HERE / "vectors.json",
                   ROOT / "pay/src/sound.js", ARCHIVE / "played.wav", ARCHIVE / "journey.json"]
        print(json.dumps({
            "scope": "Aligned digital PCM only. Four synthetic vectors plus archived local audio.",
            "command": "python3 -B adoption/interop/test_interop.py --json",
            "python": platform.python_version(),
            "node": subprocess.check_output(["node", "--version"], text=True).strip(),
            "inputs_sha256": {str(p.relative_to(ROOT)): digest(p.read_bytes()) for p in sources},
            "tests_passed": suite.result.testsRun,
            "failed": 0,
            "digests_matched": CHECKS
        }, indent=2))
