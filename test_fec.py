#!/usr/bin/env python3
"""Run the exhaustive one- and two-substitution test, length bounds and an AEAD control."""
from itertools import combinations
from tempfile import TemporaryDirectory
from pathlib import Path
import unittest

from cryptography.exceptions import InvalidTag
import codec_v2 as codec
import wolfsonic as original


class OuterCodeTests(unittest.TestCase):
    def test_every_bounded_substitution(self):
        """225 single errors + 23,625 double errors on a fixed nonzero codeword."""
        message = list(range(codec.DATA_SYMBOLS))
        encoded = codec._encode_block(message)
        self.assertEqual(codec._syndrome(encoded), 0)
        tested = 0
        for position in range(len(encoded)):
            altered = encoded.copy()
            for delta in range(1, 16):
                altered[position] = encoded[position] ^ delta
                self.assertEqual(codec._decode_block(altered), (message, 1))
                tested += 1
        for left, right in combinations(range(len(encoded)), 2):
            altered = encoded.copy()
            for a in range(1, 16):
                altered[left] = encoded[left] ^ a
                for b in range(1, 16):
                    altered[right] = encoded[right] ^ b
                    self.assertEqual(codec._decode_block(altered), (message, 2))
                    tested += 1
        self.assertEqual(tested, 23850)

    def test_supported_message_lengths(self):
        key = bytes(range(32))
        for n in range(codec.MAX_MESSAGE_BYTES + 1):
            with self.subTest(length=n):
                message = bytes(range(n))
                inner = original.seal(message, key)
                notes = codec.encode_frame(inner)
                self.assertEqual(len(notes), codec.encoded_symbol_count(notes[:codec.HEADER_SYMBOLS]))
                recovered, stats = codec.decode_frame(notes)
                self.assertEqual(stats['corrected_symbols'], 0)
                self.assertEqual(inner, recovered)
                self.assertEqual(message, original.unseal(recovered, key))
        with self.assertRaises(ValueError):
            codec.encode_frame(original.seal(b'x' * (codec.MAX_MESSAGE_BYTES + 1), key))

    def test_burst_and_header(self):
        key = bytes(range(32))
        message = b'WOLFSONIC: boundary test.'
        inner = original.seal(message, key)
        altered = codec.encode_frame(inner)
        _, stats = codec.decode_frame(altered)
        depth = stats['body_blocks']
        for offset in (0, 13):
            altered[offset] ^= 9
        for offset in range(2 * depth):
            altered[codec.HEADER_SYMBOLS + offset] ^= offset % 15 + 1
        self.assertEqual(codec.encoded_symbol_count(altered[:codec.HEADER_SYMBOLS]), len(altered))
        recovered, stats = codec.decode_frame(altered)
        self.assertEqual(stats['corrected_symbols'], 2 + 2 * depth)
        self.assertEqual(stats['body_blocks_corrected'], depth)
        self.assertEqual(message, original.unseal(recovered, key))

    def test_beyond_radius_can_miscorrect_but_cannot_release_this_message(self):
        """Three substitutions select an alternate codeword at distance two. AEAD rejects."""
        key = bytes(range(32))
        inner = original.seal(b'Beyond the correction radius', key)
        altered = codec.encode_frame(inner)
        blocks = codec.decode_frame(altered)[1]['body_blocks']
        # A minimum-weight codeword with a single different data nibble.
        difference = codec._encode_block([0] * (codec.DATA_SYMBOLS - 1) + [1])
        indices = [i for i, v in enumerate(difference) if v]
        self.assertEqual(len(indices), 5)
        body_block = 4  # Nibble 54 is in the encrypted body for this payload.
        for i in indices[:3]:
            altered[codec.HEADER_SYMBOLS + i * blocks + body_block] ^= difference[i]
        decoded, stats = codec.decode_frame(altered)
        self.assertNotEqual(inner, decoded)
        self.assertEqual(stats['body_corrections'], 2)
        with self.assertRaises(InvalidTag):
            original.unseal(decoded, key)

    def test_invalid_input(self):
        inner = original.seal(b'x', bytes(32))
        notes = codec.encode_frame(inner)
        for invalid in (notes[:-1], notes + [1], [16] + notes[1:], notes[:4]):
            with self.subTest(count=len(invalid)), self.assertRaises(ValueError):
                codec.decode_frame(invalid)
        with self.assertRaises(ValueError):
            codec.encode_frame(inner + b'x')

    def test_v2_midi_round_trip(self):
        key = bytes(range(32))
        message = 'A wolf answers. 🐺'.encode()
        inner = original.seal(message, key)
        with TemporaryDirectory() as folder:
            midi_path = Path(folder) / 'test.mid'
            codec.write_media(inner, midi_path=midi_path)
            symbols = codec.read_midi_symbols(midi_path)
        self.assertEqual(symbols, codec.encode_frame(inner))
        self.assertEqual(original.unseal(codec.decode_frame(symbols)[0], key), message)


if __name__ == '__main__':
    unittest.main(verbosity=2)
