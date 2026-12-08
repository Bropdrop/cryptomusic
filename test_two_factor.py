#!/usr/bin/env python3
"""Exercise possession + knowledge checks on actual music and the published CLI."""
from contextlib import redirect_stdout, redirect_stderr
from io import StringIO
import json
import os
from pathlib import Path
from secrets import token_urlsafe
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from cryptography.exceptions import InvalidTag
import codec_v2
import cryptomusic as cli
import two_factor as tf
import wolfsonic


def invoke(arguments, *answers):
    """Run the real CLI parser/dispatcher while supplying only the hidden-prompt responses."""
    stdout, stderr = StringIO(), StringIO()
    code = 0
    with patch('sys.argv', ['cryptomusic.py', *map(str, arguments)]), \
            patch('getpass.getpass', side_effect=answers), redirect_stdout(stdout), redirect_stderr(stderr):
        try:
            cli.main()
        except SystemExit as exc:
            code = exc.code
    return code, stdout.getvalue(), stderr.getvalue()


class TwoFactorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = TemporaryDirectory()
        cls.addClassCleanup(cls.temp.cleanup)
        cls.folder = Path(cls.temp.name)
        cls.token_path = cls.folder / 'token.bin'
        cls.other_path = cls.folder / 'other.bin'
        for path in (cls.token_path, cls.other_path):
            if invoke(['token-gen', path])[0] != 0:
                raise RuntimeError('token creation failed')
        cls.token = tf.read_token(cls.token_path)
        cls.phrase = token_urlsafe(24)
        cls.message = b'The second key is yours.'
        source = cls.folder / 'source.txt'
        source.write_bytes(cls.message)
        cls.song = cls.folder / 'song'
        code, _, error = invoke(['encode', '--token', cls.token_path, '--message-file', source, '--out', cls.song],
                                cls.phrase, cls.phrase)
        if code:
            raise RuntimeError(error)
        cls.midi = cls.song / 'cipher_no_2.mid'
        cls.wav = cls.song / 'cipher_no_2.wav'
        cls.envelope = codec_v2.decode_frame(codec_v2.read_midi_symbols(cls.midi))[0]

    def test_01_correct_factors_release_from_midi_and_waveform(self):
        for path in (self.midi, self.wav):
            with self.subTest(file=path.name):
                code, output, _ = invoke(['decode', path, '--token', self.token_path, '--json'], self.phrase)
                self.assertEqual(code, 0)
                result = json.loads(output)
                self.assertTrue(result['authenticated'])
                self.assertEqual(result['key_mode'], 'token-and-passphrase')
                self.assertEqual(result['message'].encode(), self.message)
                self.assertEqual(result['frame_sha256'], cli.fingerprint(self.envelope))

    def test_02_each_wrong_factor_and_both_wrong(self):
        wrong_phrase = token_urlsafe(24)
        for token, phrase in ((self.token_path, wrong_phrase), (self.other_path, self.phrase),
                              (self.other_path, wrong_phrase)):
            with self.subTest(token=token.name):
                code, output, error = invoke(['decode', self.midi, '--token', token, '--json'], phrase)
                self.assertEqual(code, 1)
                self.assertEqual(output, '')
                self.assertIn('authentication failed', error)

    def test_03_missing_factors_and_invalid_token(self):
        for arguments, answers in (
            (['decode', self.midi], []),
            (['decode', self.midi, '--token', self.token_path], ['']),
            (['decode', self.midi, '--token', self.folder / 'missing'], []),
        ):
            with self.subTest(command=arguments[-1]):
                code, output, _ = invoke(arguments, *answers)
                self.assertNotEqual(code, 0)
                self.assertEqual(output, '')
        short = self.folder / 'short'
        for count in (0, 31, 33):
            short.write_bytes(bytes(count))
            with self.assertRaises(ValueError):
                tf.read_token(short)

    def test_04_no_single_key_downgrade(self):
        single_key = self.folder / 'key.hex'
        single_key.write_text(self.token.hex())
        for args in (
            ['decode', self.midi, '--key', single_key],
            ['decode', self.midi, '--key', single_key, '--token', self.token_path],
            ['decode', self.midi, '--token', self.token_path, '--protocol', '001'],
        ):
            with self.subTest(args=args[-1]):
                code, output, _ = invoke(args, self.phrase)
                self.assertNotEqual(code, 0)
                self.assertEqual(output, '')
        inner = self.envelope[tf.PREFIX_BYTES:]
        derived = tf._key(self.token, self.phrase, self.envelope[len(tf.MAGIC):tf.PREFIX_BYTES])
        with self.assertRaises(InvalidTag):
            wolfsonic.unseal(inner, derived)

    def test_05_fresh_salt_nonce_and_tamper_rejection(self):
        second = tf.seal(self.message, self.token, self.phrase)
        self.assertNotEqual(self.envelope[len(tf.MAGIC):tf.PREFIX_BYTES], second[len(tf.MAGIC):tf.PREFIX_BYTES])
        nonce = slice(tf.PREFIX_BYTES + 5, tf.PREFIX_BYTES + 17)
        self.assertNotEqual(self.envelope[nonce], second[nonce])
        self.assertEqual(tf.unseal(second, self.token, self.phrase), self.message)
        for offset in (len(tf.MAGIC), -1):
            changed = bytearray(self.envelope)
            changed[offset] ^= 1
            with self.assertRaises(InvalidTag):
                tf.unseal(bytes(changed), self.token, self.phrase)

    def test_06_token_storage_and_no_exported_secrets(self):
        self.assertEqual(len(self.token), 32)
        self.assertNotEqual(self.token, tf.read_token(self.other_path))
        if os.name == 'posix':
            self.assertEqual(self.token_path.stat().st_mode & 0o077, 0)
        with self.assertRaises(FileExistsError):
            tf.token_gen(self.token_path)
        self.assertEqual(self.token, tf.read_token(self.token_path))
        self.assertEqual({f.name for f in self.song.iterdir()}, {
            'cipher_no_2.mid', 'cipher_no_2.wav', 'signing_public_key.hex', 'manifest.sig', 'manifest.json'
        })
        for path in self.song.iterdir():
            raw = path.read_bytes()
            self.assertNotIn(self.phrase.encode(), raw)
            self.assertNotIn(self.token, raw)

    def test_07_confirmation_and_size_checks(self):
        output = self.folder / 'unused'
        code, text, _ = invoke(['encode', '--message', 'Hello', '--out', output,
                                '--token', self.token_path], self.phrase, token_urlsafe(24))
        self.assertEqual(code, 1)
        self.assertEqual(text, '')
        self.assertFalse(output.exists())
        limit = codec_v2.MAX_MESSAGE_BYTES - tf.PREFIX_BYTES
        with self.assertRaises(ValueError):
            cli.compose(b'x' * (limit + 1), None, output, token=self.token, passphrase=self.phrase)
        self.assertFalse(output.exists())
        cap = tf.seal(b'x' * limit, self.token, self.phrase)
        self.assertEqual(len(cap), codec_v2.MAX_INNER_BYTES)
        self.assertEqual(codec_v2.decode_frame(codec_v2.encode_frame(cap))[0], cap)

    def test_08_ordinary_track_keeps_its_own_key_mode(self):
        ordinary = wolfsonic.seal(self.message, self.token)
        path = self.folder / 'ordinary.mid'
        codec_v2.write_media(ordinary, midi_path=path)
        self.assertEqual(cli.decode(path, self.token)['message'].encode(), self.message)
        code, output, _ = invoke(['decode', path, '--token', self.token_path], self.phrase)
        self.assertEqual(code, 1)
        self.assertEqual(output, '')


if __name__ == '__main__':
    unittest.main(verbosity=2)
