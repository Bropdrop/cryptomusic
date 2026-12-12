# Studio audio • First Light

**Use the template for a new ad. Use the upload option to keep an existing ad and follow it with the coupon invitation.** A finished Studio master contains an audible melody. The spoken lines give the customer instructions. Offer details come from the registered campaign. Review the voice, timing, rights and text together before release.

| Format | What the audience hears | When the identifier starts |
|---|---|---|
| First Light | Two 15-second invitations, 30 seconds total | 2.10 s and 17.10 s |
| Upload | Your clip followed by one 15-second invitation | Clip length + 2.10 s |
| Example using [Luna Cinema](../studio-film/sample/luna.wav) | 8.40 s clip followed by 15 seconds, 23.40 seconds total | 10.50 s |

Each invitation begins with “Open the offer page, tap Listen, and catch your coupon!” The second line, “Review the terms, then tap Claim,” begins at 10.50 seconds into the invitation. The face value, eligible purchase, locations and end date belong in the approved terms and, where needed, in the uploaded creative. The template does not speak custom terms.

For a speaker test, have the listener open the page, tap Listen and grant permission **before** playback. Starting in response to the spoken instruction can miss the first preamble. The second pass in the 30-second template gives another opportunity. An appended invitation has only one pass. Let late joiners replay the ad or use the printed fallback. At the maximum clip length, a 33-second master leaves about two seconds of headroom in the 35-second capture window. Avoid starting the listener too early.

## Supported inputs and output

- A source clip must be a nonempty PCM WAV or MP3 up to 18 seconds and 12 MiB. Use one or two channels at 8–96 kHz. Accepted WAV codecs are unsigned 8-bit, signed little-endian 16/24/32-bit PCM and little-endian 32-bit float. Use a finalized WAV header. MP3 duration depends on decoded samples and encoder padding.
- The application keeps the exact upload separately. The working copy is decoded, downmixed to mono and resampled to 44.1 kHz. The renderer attenuates peaks above full scale and tapers the final 10 ms at the join. Review stereo sources in mono for cancellation. The original program and the melodic invitation play in sequence.
- Outputs are a 44.1 kHz, 16-bit, mono PCM WAV and a 192 kb/s MP3. The check counts samples after decoding each export. A container may show a slightly longer MP3 duration.
- Studio handles manager-supplied media on the server. It uses local temporary files removed after processing. It accepts bytes only and supplies FFmpeg and FFprobe with a generated local path, a forced WAV or MP3 format, a local file protocol restriction and time limits. It never fetches user-provided URLs or invokes a shell. No speech cloud, platform upload or external media analysis is involved. The customer microphone flow remains local to that browser.

### Quality gate

[The generator](../studio_audio.py) uses the existing [CM-ID-1 framing](audio.md). Each invitation has 12 preamble notes, 30 protected notes and a 150 ms guard, reserving 12.75 seconds within 15 seconds. The public profile and CRC give no spending authority.

For each **finished** file, FFmpeg produces mono PCM. The [Node harness](../audio/measure.mjs) sends 2,048-sample blocks through a fresh instance of the [production streaming decoder](../static/decoder.mjs). Only samples and sample rate enter that process. No campaign registry, name or expected ID enters the decoder. It continues through the end to surface conflicting IDs.

`verify(audio_bytes)` checks a WAV or MP3 of up to 33 seconds. It returns `passed` when the set of CRC-valid IDs has exactly one member. Repeated copies of that ID are allowed. Absence or conflicting IDs return `passed: false` and no `recovered_id`. A valid ID can belong to a different campaign. The caller must compare it against the intended ID.

`generate(campaign_id, original=None)` returns `(wav_bytes, mp3_bytes, report)`. Each result must have the intended format, the exact master sample count, the requested ID and a successful frame within 150 ms of every scheduled preamble. A failed check raises `ValueError` and returns no pair. The report contains input and output SHA-256 digests, decoded lengths, frame timings, corrections and acquisition times. The first successful block end is expressed in seconds of source samples. It excludes permission, decoding overhead, network and display time. Matching a file digest at release confirms the checked bytes are unchanged.

## Reproduce

Run from the repository root with the pilot Python dependencies, Node 24, FFmpeg and FFprobe including the libmp3lame encoder. This example writes a fresh temporary folder using a test ID. It creates no campaign.

```sh
python - <<'PY'
from pathlib import Path
from tempfile import mkdtemp
import json
from pilot.studio_audio import generate, verify

out = Path(mkdtemp(prefix='first-light-'))
ad = Path('pilot/studio-film/sample/luna.wav').read_bytes()
for name, code, original in [('template', 'ABCDEF123456', None), ('luna', '7416B9E050D2', ad)]:
    wav, mp3, report = generate(code, original)
    for kind, data in [('wav', wav), ('mp3', mp3)]:
        path = out / f'{name}.{kind}'
        path.write_bytes(data)
        assert verify(path.read_bytes())['recovered_id'] == code
    (out / f'{name}.json').write_text(json.dumps(report, indent=2))
print(out)
PY
OPENBLAS_NUM_THREADS=1 python -m pilot.studio_assets.check
```

**Measured at `80f6701`.** The [replay logs](../studio_assets/evidence.json) cover six IDs, including all zeroes and all ones. Cases include three templates, Luna as PCM and as MP3, and an 18-second stereo 48 kHz source. The Node listener recovered 18 of 18 scheduled frames across 12 final masters with no corrected symbols. A separate Python adaptive receiver recovered the requested ID from each of those 12 files. The latter reads one frame per file.

| Cases | WAV and MP3s matched | First valid ID, seconds of input |
|---|---:|---:|
| Templates | 6 / 6 | 14.86–15.00 |
| Luna | 4 / 4 | 23.27–23.40 |
| Maximum-length source | 2 / 2 | 32.88–32.97 |

All 14 control cases produced the expected rejection, including an ordinary recording with no invitation, invalid source files, an uploaded ad carrying a conflicting ID, a distribution file with two IDs, a missing MP3 and swapped WAV or MP3 output. Local generation including both streaming checks took 1.52–2.31 seconds across the six cases. These are digital checks. No field recovery rate, public distribution channel, customer comprehension or live campaign performance was measured.

### Original assets and voice

First Light combines original synthesized tremolo keys, answering bass, shaker and tuned chimes at 100 BPM. All copy was written for this demonstration. The two supplied spoken takes use a local Kokoro ONNX model and af_heart voice distributed under [Apache 2.0](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX). The normal build uses the finished takes. To render them afresh in a scratch checkout, use the optional voice environment and model downloads in [audio notes](audio.md), then run `"$T/voice/bin/python" -m pilot.studio_assets.speak "$T"` from the root. CPU inference can vary across platforms.

The offline Whisper base.en spot check on the `ABCDEF123456` template MP3 recognized the invitation and review instruction on both passes without a supplied transcript. Human listening and real phone tests are pending. Keep owner rights checks and playback review separate from the digital gate.
