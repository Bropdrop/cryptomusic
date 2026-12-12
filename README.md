# Cryptomusic

**Send value through sound.**

[Run Cryptomusic Pay](pay/README.md) · [Watch the 84-second transfer](pay/journey/Pay.mp4) · [Listen to a signed local payment](pay/journey/played.wav) · [Two-phone checklist](pay/docs/phone-card.pdf)

PAY-001 encodes a complete signed transaction in a 17.82-second musical phrase. The recipient verifies the signature, amount, token and destination before choosing to submit. The recorded payment uses two browser wallets, a virtual microphone and an isolated local blockchain. Base Sepolia support is test-only. The funded Motorola-to-Samsung field run is pending.

The [evidence index](pay/results/manifest.json) covers this release. For version-specific verification of Studio, use the preserved PILOT-002 revision `1c3754c`. The coupon service and Studio remain available independently.

## Audio coupons

**Hear the offer. Claim your coupon.** [Run the Side B Coffee evaluation](pilot/README.md) · [Watch the walkthrough](pilot/film/Cryptomusic.mp4) · [Read the evidence](pilot/docs/evidence.md) · [Brand brief](pilot/brand/brief.pdf)

## Cryptomusic Studio

**Bring an ad, approve the offer and release a campaign without editing code.** [Run Studio](pilot/STUDIO.md) · [Watch the 88-second Luna Cinema pitch](pilot/studio-film/Brief.mp4) · [Read the business brief](pilot/studio-brief/Studio.pdf) · [Review the checks](pilot/STUDIO.md#what-we-verified)

Studio is a private evaluation workspace. The cinema demonstration uses scripted browser sessions and digital playback. Speaker-to-phone results, third-party distribution and uncoached use remain pending.

## Research archive

**Listen to Edgar Allan Poe’s 1843 cipher.** The complete cryptogram from *The Gold-Bug* becomes a two-minute piece for lead, bass, plucked notes and low chords. Each printed sign gets its own two-note figure. At 5.1 and 5.7 seconds, the two consecutive double daggers sound alike. Decoding the MP3 recovered all 203 signs, and applying Poe’s substitution reproduced the edition’s solution. [Play The Gold-Bug (MP3)](https://raw.githubusercontent.com/Bropdrop/cryptomusic/main/historic/the-gold-bug.mp3) · [Score, source and decoder](historic/README.md)

A separate [audio two-factor login experiment](#audio-two-factor-login-experiment) plays a one-time signed challenge response. You can also [lock a private song](#two-factor-decryption-for-private-songs) with a token file and passphrase.

## CRYPTOMUSIC-002

**The Returning Howl** is a 56.7-second electronic piece that carries the sentence “We howl in harmony.” The high lead plays the ciphertext over a repeating eight-bar chord progression. The same decoder can read a MIDI score or listen to the notes in a recording. [Listen to the MP3](https://raw.githubusercontent.com/Bropdrop/cryptomusic/main/demo/cipher_no_2.mp3) · [Download MIDI](demo/cipher_no_2.mid)

## What changed in CRYPTOMUSIC-002

We replayed the signed 001 recording on eleven digital inputs. The original decoder recovered the exact message on two. The adaptive decoder recovered it on all eleven, including the exact 1% stretch that broke the first experiment, playback at 0.95× and 1.05×, and pitch-preserving tempo changes. The receiver uses the opening twelve notes to estimate slot length, pitch shift and short/long note duration. It follows note onsets for the rest of the song.

The new score spreads its data over ten Reed–Solomon codewords. We replaced twenty consecutive notes in the body of its WAV with different pitches. Those six seconds produced two errors in each codeword. All twenty were corrected and the message authenticated. Muting three seconds of the body also preserved recovery. Three carefully chosen wrong notes in one codeword produced a *different* valid correction. The message authentication check rejected it.

| Evidence | Result |
|---|---|
| 001 comparison on identical input files | Original 2/11 exact, adaptive 11/11 exact |
| 002 digital room model | Exact recovery with changing speed, reflections and 12 dB white noise |
| Error correction unit tests | All 23,850 one- and two-substitution patterns corrected on one reference codeword |
| Full digital trial suite | 38/38 expected outcomes, including rejection controls, zero incorrect authenticated messages |

These measurements cover the archived 001 recording, the new composition, and two additional public test messages. Physical speaker-to-microphone recovery is open. The [trial record](evidence/validation_results.json) includes the input hashes, decoder outputs and failure reasons. The [original 001 experiment](baseline/README.md) has its own [recording](baseline/cipher_no_1.mp3) and [results](baseline/test_results.json).

## Listen, record and verify

Play **The Returning Howl** from a speaker. Start a second device's voice recorder one or two seconds before playback, capture the whole track, and keep the original recording. On a phone, an M4A, MP3, WAV or other audio format supported by FFmpeg can be used. A successful field trial requires both message authentication and an exact match to the reference frame below. The recording itself will have a different file hash.

From the repository root, with Python 3.12 and FFmpeg available, run the following commands. FFmpeg is needed for compressed audio. Both example keys in this repository are intentionally public.

```sh
python -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt

python cryptomusic.py decode demo/cipher_no_2.mp3 --key demo/demo_key.hex
python cryptomusic.py decode my_recording.m4a --key demo/demo_key.hex --json \
  --expect-frame 65cdcc4ef888777c24cdaab6fa3df245d5c804537d0a390b15aab95fab6ba8f1
```

## Compose and replay the experiment

An ordinary 002 message can contain up to 96 UTF-8 bytes. To compose with a new private key, keep that key separate from the music. The output directory must be new. Each composition uses a fresh nonce and an independent signing key.

```sh
mkdir -p -m 700 .private
python cryptomusic.py keygen .private/my_key.hex
python cryptomusic.py encode --message-file my_text.txt --key .private/my_key.hex --out my_song --mp3
python cryptomusic.py decode my_song/cipher_no_2.wav --key .private/my_key.hex
```

The MIDI and MP3 are tracked in Git. The WAVs can be regenerated byte-for-byte from the committed MIDI on the reference environment. Each regenerated WAV must match the SHA-256 digest in its release manifest. The signed manifest covers the exact MIDI, MP3 and WAV release files. The decoded frame digest identifies the message-bearing frame across transformations. A recording's successful decoding does not identify its performer or establish its recording history.

```sh
python restore_wavs.py
python cryptomusic.py verify demo --public-key demo/signing_public_key.hex \
  --expect-signer 384174f2c64983773d6976d68f63da4c18d0ac9e7f9d1cee04a54c1c10779679
python cryptomusic.py decode baseline/cipher_no_1.wav --protocol 001 --key baseline/demo_key.hex
python test_fec.py
OPENBLAS_NUM_THREADS=1 python validate_002.py
```

## Two-factor decryption for private songs

Use a new random token file and a memorized passphrase to protect a message of up to 77 UTF-8 bytes. The encoder and decoder prompt for the passphrase with echo disabled. Store the token separately from the song. Both inputs are required to derive its decryption key.

```sh
mkdir -p -m 700 .private
python cryptomusic.py token-gen .private/token.bin
python cryptomusic.py encode --message-file .private/message.txt --token .private/token.bin --out private_song
python cryptomusic.py decode private_song/cipher_no_2.wav --token .private/token.bin
python test_two_factor.py
```

The versioned envelope carries a fresh 16-byte salt and a 12-byte encryption nonce. The per-song key uses scrypt with N = 131072, r = 8 and p = 1. The authenticated data binds the mode and salt. The token is a copyable 32-byte file. Someone with both the song and a copy of the token can test passphrase guesses offline. Choose a strong passphrase and keep a separate backup of the token. [scrypt specification](https://www.rfc-editor.org/rfc/rfc7914)

## Audio two-factor login experiment

A local verifier issues a fresh challenge. A signing device turns its signed reply into a 92.7-second piece of music. The verifier requires the correct passphrase, recovers the signature from the reply, verifies it against the enrolled device’s public key, and consumes the challenge in SQLite. The audio transport key is public. The device’s signing key stays in its credential file.

For a local trial, run these commands from the repository root. The passphrase is entered at the terminal. For a two-device setup, keep the database with the verifier, move the private device credential to the signing device, and pass the public challenge to that device. The shorter MIDI file carries the same proof as the WAV.

```sh
mkdir -p -m 700 .private
python audio_login.py enroll --db .private/verifier.sqlite --account listener --device .private/device.json
python audio_login.py challenge --db .private/verifier.sqlite --account listener --out .private/challenge.json
python audio_login.py respond --device .private/device.json --challenge .private/challenge.json --out .private/reply.wav
python audio_login.py verify --db .private/verifier.sqlite --challenge .private/challenge.json --response .private/reply.wav
python test_audio_login.py
```

Repeating the verification command after a successful login must fail. Each new challenge and response needs a fresh output filename. The default response window is ten minutes. Tests cover a wrong password, a signature from another device, altered challenge fields, expiry during verification and two simultaneous submissions. Exactly one concurrent submission succeeded. [Login test results](evidence/audio_login_tests.txt)

This is a local authentication experiment. The credential file is copyable, and a valid unused response can be relayed to the verifier by someone who also has the passphrase. Acceptance establishes neither physical proximity nor a web login session. No external account is connected.

## Score and framing

At 100 BPM, each note starts in a 300 ms slot. The eight pitches from C5 through C6 select three bits. Short and long notes select a fourth. The outer header is protected independently, then the body is encoded in 15-note codewords carrying 11 data notes apiece and interleaved by column. The preamble must be recognizable within the receiver's first 12 seconds. Error correction applies to substitutions within aligned codewords. The 12-note preamble, optional final fill, accompaniment and timing have different roles in the score. The authenticated payload is the inner frame.

The crypto primitives are [ChaCha20-Poly1305](https://www.rfc-editor.org/rfc/rfc8439) for the message and [Ed25519](https://www.rfc-editor.org/rfc/rfc8032) for the detached release manifest. Independently pinning the signer is necessary when trusting an external release. The public examples are for reproducible listening experiments.
