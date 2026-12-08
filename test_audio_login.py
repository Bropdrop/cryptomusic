"""Reproduce the local audio challenge-response experiment with ephemeral credentials."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
import secrets
import stat
import tempfile
from threading import Barrier
import unittest
from unittest.mock import patch
import wave

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
import audio_login as app


class AudioLoginTrial(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.scratch = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.scratch.cleanup)
        cls.root = Path(cls.scratch.name)
        cls.db = cls.root / "verifier.sqlite"
        cls.device_path = cls.root / "device.json"
        cls.phrase = secrets.token_urlsafe(20)
        app.enroll(cls.db, "listener", cls.device_path, cls.phrase)
        cls.device = app.read_json(cls.device_path)

    def challenge(self):
        return app.issue_challenge(self.db, "listener")

    def midi(self, challenge):
        target = self.root / (challenge["nonce"] + ".mid")
        app.write_response(app.sign(self.device, challenge), target)
        return target

    def test_audio_roundtrip_and_replay(self):
        challenge = self.challenge()
        path = self.root / "heard.wav"
        signature = app.sign(self.device, challenge)
        app.write_response(signature, path)
        self.assertEqual(app.read_response(path), signature)
        with wave.open(str(path)) as stream:
            duration = stream.getnframes() / stream.getframerate()
        print(f"Rendered audio login response: {duration:.1f} seconds", flush=True)
        self.assertTrue(app.verify(self.db, challenge, path, self.phrase))
        self.assertFalse(app.verify(self.db, challenge, path, self.phrase))

    def test_wrong_password_does_not_consume(self):
        challenge = self.challenge()
        path = self.midi(challenge)
        self.assertFalse(app.verify(self.db, challenge, path, self.phrase+"?"))
        self.assertTrue(app.verify(self.db, challenge, path, self.phrase))

    def test_different_pending_challenge_and_substituted_fields(self):
        first, other = self.challenge(), self.challenge()
        self.assertNotEqual(first["nonce"], other["nonce"])
        path = self.midi(first)
        self.assertFalse(app.verify(self.db, other, path, self.phrase))
        for field, value in (("expires", first["expires"]+5), ("account", "other"),
                             ("enrollment", "0"*32), ("verifier", "0"*32)):
            self.assertFalse(app.verify(self.db, {**first, field: value}, path, self.phrase))
        self.assertTrue(app.verify(self.db, first, path, self.phrase))

    def test_wrong_device_public_transport_and_pinning(self):
        challenge = self.challenge()
        signature = Ed25519PrivateKey.generate().sign(app.DOMAIN + app.canonical(challenge))
        path = self.root / "other-key.mid"
        app.write_response(signature, path)
        self.assertEqual(app.read_response(path), signature)
        self.assertFalse(app.verify(self.db, challenge, path, self.phrase))
        for field, value in (("account", "other"), ("verifier", "0"*32), ("enrollment", "0"*32)):
            with self.assertRaises(ValueError):
                app.sign(self.device, {**challenge, field: value})

    def test_expiry_before_and_during_verification(self):
        challenge = self.challenge()
        path = self.midi(challenge)
        with patch.object(app.time, "time", return_value=challenge["expires"]):
            self.assertFalse(app.verify(self.db, challenge, path, self.phrase))
            with self.assertRaises(ValueError):
                app.sign(self.device, challenge)
        with patch.object(app.time, "time", side_effect=[challenge["issued"], challenge["expires"]]):
            self.assertFalse(app.verify(self.db, challenge, path, self.phrase))

    def test_concurrent_consumption(self):
        challenge = self.challenge()
        path = self.midi(challenge)
        rendezvous = Barrier(2)
        read = app.read_response

        def synchronized_read(current):
            signature = read(current)
            rendezvous.wait(timeout=10)
            return signature

        with patch.object(app, "read_response", synchronized_read), ThreadPoolExecutor(max_workers=2) as pool:
            jobs = [pool.submit(app.verify, self.db, challenge, path, self.phrase) for _ in range(2)]
            self.assertEqual(sorted(job.result(timeout=20) for job in jobs), [False, True])
        self.assertFalse(app.verify(self.db, challenge, path, self.phrase))

    def test_challenge_output_collision_rolls_back(self):
        dest = self.root / "issued.json"
        first = app.issue_challenge(self.db, "listener", output=dest)
        with closing(app.connect(self.db)) as db:
            count = db.execute("SELECT count(*) FROM challenges").fetchone()
            with self.assertRaises(FileExistsError):
                app.issue_challenge(self.db, "listener", output=dest)
            self.assertEqual(count, db.execute("SELECT count(*) FROM challenges").fetchone())
        self.assertEqual(app.read_json(dest), first)

    def test_device_private_only_and_existing_output(self):
        self.assertEqual(stat.S_IMODE(self.device_path.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(self.db.stat().st_mode), 0o600)
        with closing(app.connect(self.db)) as db:
            rows = db.execute("SELECT pub,salt,password_hash FROM accounts").fetchall()
        self.assertEqual([len(x) for x in rows[0]], [32, 16, 32])
        self.assertNotEqual(rows[0][0], bytes.fromhex(self.device["private_key_hex"]))
        challenge = self.challenge()
        path = self.midi(challenge)
        old = path.read_bytes()
        with self.assertRaises(FileExistsError):
            app.write_response(app.sign(self.device, challenge), path)
        self.assertEqual(old, path.read_bytes())


if __name__ == "__main__":
    unittest.main(verbosity=2)
