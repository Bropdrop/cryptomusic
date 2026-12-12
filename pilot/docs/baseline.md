# Reconciling the December record

## What was available

The workspace started without a checkout. On 12 December 2026 a clean clone of [Bropdrop/cryptomusic](https://github.com/Bropdrop/cryptomusic) resolved the default branch to `331455e9cadf857878bb133e9b4102e5bbb58b7c`. Work started on `pilot/cryptomusic-001` at that SHA. No AGENTS.md file, local edits or tags were present. The other advertised branch, `track-13-encore` at `91bfe08`, contains a guitar experiment. Neither branch documented a Deals by Sound checkout or JINGLE-001.

The two requested files, **Cryptomusic-Jingle-Report.md** and **Cryptomusic-Jingle-Lab.zip**, were absent from workspace files and both branches. Searches of accessible Pages, attachment metadata and indexed project code did not locate them. Google Drive was disconnected. No authenticated lab, integration bridge or Deals by Sound repository location could be established. No repository path was inferred. There is no evidence here of running or modifying that application. This branch implements the specified business flow directly in Cryptomusic. Obtain the original files, source URL and revision before making any claims about bridge or wire compatibility. Compare a byte vector and decode the original WAV in both directions before introducing a compatibility reader.

## Three different bodies of evidence

| Material | Status and interpretation |
|---|---|
| Original WOLFSONIC-001 and 002 | Available. Signed research assets, FEC, two-factor and musical login code left intact. The 001 and 002 archived songs are separate research packets. |
| 9 December JINGLE-001 and earlier bridge | The owner’s supplied historical summary is the source for the figures below. No independent replay of the 216 cases here. |
| Side B Coffee CM-ID-1 | Independent reconstruction from the stated capacity and existing codec primitives. Its [exact byte layout and measurement conditions](audio.md) are versioned here. A new service implements the path from a fixed ID to a reservation, coupon, attested till action and report. |

The historical framing used 4-bit notes, 300 ms slots, 12 preamble notes and complete RS(15,11) words. The described 9-byte profile/48-bit ID/CRC packet reserves 12.75 s. A narrow 27-byte shared HMAC bearer fits 26.25 s. At 75 bytes Ed25519 would require 66.75 s under those assumptions. That last figure is capacity arithmetic only. The profile values, CRC convention and padding in this branch are explicit reconstruction choices. No inference from a matching duration establishes interoperability.

The owner reported **187 exact recoveries, 188 transport candidates and zero incorrect authenticated packets across 216 synthetic trials**. That denominator includes negative controls and seven overlapping-music recovery failures. The breakdown is insufficient to assign outcomes to every other trial. The report records **zero physical trials**. Zero incorrect authenticated packets does not turn a CRC-protected ID into an authenticated packet.

The earlier bridge, as described, recovered the ID from generated WAV bytes, resolved fictional trusted terms, issued per browser session, consumed stock at redemption and rejected reuse. Here, successful claims reserve stock and maximum face liability immediately. The till settles an existing reservation. The 5.28-second Deals by Sound FSK overlay has a different transport. None of its timing or performance is credited to this implementation. Historical keys, seeds and IDs are public fixtures. No shipped research material grants authority in the pilot.

## Legacy replay

The two restored WAVs verified against the release digests, the 002 signature and three file hashes verified, and the 001 decode returned “Freedom through mathematics”. The six FEC tests include all 23,850 bounded one- and two-symbol substitutions on one reference word. Eight two-factor tests and eight login tests also passed. The separate 38-case suite met 38 expected outcomes including deliberate rejections. On the eleven archived 001 trials the fixed receiver recovered two and the adaptive receiver recovered eleven. The preserved JSON differed from the original only in the Python patch version (3.12.14 here vs 3.12.16 recorded). The original evidence file remains untouched.

Reproduce from the repository root after activating the locked pilot environment. FFmpeg is required. Each run generates local WAVs and can write new measurements outside the tracked research record.

```sh
python restore_wavs.py
python cryptomusic.py verify demo --public-key demo/signing_public_key.hex --expect-signer 384174f2c64983773d6976d68f63da4c18d0ac9e7f9d1cee04a54c1c10779679
python cryptomusic.py decode baseline/cipher_no_1.wav --protocol 001 --key baseline/demo_key.hex
python test_fec.py
python test_two_factor.py
python test_audio_login.py
OPENBLAS_NUM_THREADS=1 python validate_002.py --output /tmp/cm-legacy-replay.json
```

[Command output](../results/legacy/replay.txt) · [Replay records and input hashes](../results/legacy/validation_results.json) · [Original record](../../evidence/validation_results.json)
