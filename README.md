# Cryptomusic

WOLFSONIC compositions carry an encrypted message in the lead melody. Each pitch carries three bits and each duration carries a fourth.

## CRYPTOMUSIC-001

The archived demo carries “Freedom through mathematics.” The [MP3](baseline/cipher_no_1.mp3), [MIDI](baseline/cipher_no_1.mid), [original code and instructions](baseline/README.md) and [test record](baseline/test_results.json) are preserved here. The demonstration key is public.

To regenerate the signed WAV on the reference environment, install the baseline requirements and run this from the repository root.

```sh
cd baseline
python -c "import wolfsonic as w; w.render(w.read_midi('cipher_no_1.mid'), 'cipher_no_1.wav')"
python wolfsonic.py verify . --public-key signing_public_key.hex
```
