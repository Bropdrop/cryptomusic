"""Studio's local, deterministic First Light arrangement and independent export gate."""
from functools import lru_cache
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import struct
import subprocess as sp
from tempfile import TemporaryDirectory
import wave

import numpy as np
from scipy import signal
from scipy.io import wavfile

from .audio.transport import encode, packet, w

HERE = Path(__file__).resolve().parent
ASSETS = HERE / "studio_assets"
SR = 44100
MAX_UPLOAD = 12 * 1024 * 1024
MAX_SECONDS = 18
MAX_EXPORT = 33
FRAME_OFFSET = 2.1
TEMPLATE = "First Light"
MEDIA_ERROR = "Use a playable PCM WAV or MP3 file with one or two channels."
CHECK_ERROR = "The audio check could not finish. Try again before using this recording."
ID_ERROR = "The recording needs one clear offer. Remove other coupon music and try again."


def _run(args, data=None, error=CHECK_ERROR):
    try:
        return sp.run(args, input=data, stdout=sp.PIPE, stderr=sp.DEVNULL,
                      check=True, timeout=15).stdout
    except (OSError, sp.SubprocessError):
        raise ValueError(error) from None


def _format(data):
    if not isinstance(data, bytes) or not data:
        raise ValueError(MEDIA_ERROR)
    if len(data) > MAX_UPLOAD:
        raise ValueError("Choose an audio file no larger than 12 MiB.")
    if data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        if int.from_bytes(data[4:8], "little") + 8 > len(data):
            raise ValueError("The WAV appears incomplete. Export it again and retry.")
        return "wav"
    # ID3 metadata or MPEG audio frame sync. A forced MP3 decoder must confirm it.
    if data[:3] == b"ID3" or len(data) >= 2 and data[0] == 255 and data[1] & 224 == 224:
        return "mp3"
    raise ValueError(MEDIA_ERROR)


def _read(data, max_seconds):
    kind = _format(data)
    with TemporaryDirectory(prefix="cm-read-") as folder:
        path = Path(folder) / "input"
        path.write_bytes(data)
        # No client paths, playlists or format guessing. The decoder reads one
        # local, seekable byte copy so MP3 encoder delay and padding are honored.
        source = ["-v", "error", "-protocol_whitelist", "file", "-f", kind, "-i", path]
        info = _run(["ffprobe", *source, "-select_streams", "a",
                     "-show_entries", "stream=codec_name,channels,sample_rate", "-of", "json"],
                    error=MEDIA_ERROR)
        try:
            stream, = json.loads(info)["streams"]
            codec = stream["codec_name"]
            rate = int(stream["sample_rate"])
            channels = stream["channels"]
        except (KeyError, TypeError, ValueError):
            raise ValueError(MEDIA_ERROR) from None
        permitted = ({"pcm_u8", "pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_f32le"}
                     if kind == "wav" else {"mp3"})
        if codec not in permitted or channels not in (1, 2) or not 8000 <= rate <= 96000:
            raise ValueError(MEDIA_ERROR)
        raw = _run(["ffmpeg", "-nostdin", "-xerror", "-threads", "1", *source,
                    "-map", "0:a:0", "-vn", "-sn", "-dn", "-map_metadata", "-1",
                    "-t", str(max_seconds + .1), "-ar", str(SR), "-ac", "1",
                    "-f", "f32le", "pipe:1"], error=MEDIA_ERROR)
    if not raw or len(raw) % 4:
        raise ValueError(MEDIA_ERROR)
    pcm = np.frombuffer(raw, "<f4")
    if not np.isfinite(pcm).all():
        raise ValueError(MEDIA_ERROR)
    if len(pcm) > max_seconds * SR:
        raise ValueError(f"Choose a recording no longer than {max_seconds} seconds.")
    return pcm, dict(codec=kind, sha256=sha256(data).hexdigest(), bytes=len(data),
                     sample_rate=SR, samples=len(pcm), seconds=len(pcm)/SR,
                     source_rate=rate, source_channels=channels)


def verify(audio_bytes: bytes) -> dict:
    """Decode bytes with the real streaming listener. No registry or ID hint."""
    pcm, report = _read(audio_bytes, MAX_EXPORT)
    wire = struct.pack("<II", SR, pcm.nbytes) + pcm.tobytes()
    try:
        frames = json.loads(_run(["node", HERE / "audio" / "measure.mjs"], wire))
        valid = [frame for frame in frames if frame["id"]]
        ids = {frame["id"] for frame in valid}
        if any(not re.fullmatch("[0-9A-F]{12}", i) for i in ids):
            raise ValueError(CHECK_ERROR)
        passed = len(ids) == 1
        return dict(report, passed=passed, candidates=len(frames), frames=frames,
                    recovered_id=valid[0]["id"] if passed else None,
                    acquisition_s=valid[0]["detectedAt"] if passed else None,
                    reason=None if passed else ("conflicting_ids" if ids else "no_offer"))
    except (KeyError, TypeError, ValueError):
        raise ValueError(CHECK_ERROR) from None


def _time(duration):
    return np.arange(round(SR*duration)) / SR


def _add(stem, offset, tone):
    start = round(offset * SR)
    stem[start:start+len(tone)] += tone[:len(stem)-start]


@lru_cache(maxsize=1)
def _backing():
    """Six bars. Mellow tremolo keys, answering bass, finger snaps and shaker."""
    stem = np.zeros(15*SR)
    rng = np.random.default_rng(0xCAFE)
    harmony = [(41, (52, 55, 57, 60)), (43, (50, 53, 57, 59)),
               (40, (50, 55, 59, 62)), (33, (48, 55, 59, 64)),
               (38, (53, 57, 60, 64)), (36, (52, 55, 57, 62))]
    for bar, (root, chord) in enumerate(harmony):
        t0 = .3 + bar*2.4
        for off, d, gain in [(0, 1.3, .045), (.93, .42, .020), (1.52, .78, .038)]:
            t = _time(d)
            tremolo = .86 + .14*np.cos(2*np.pi*4*t)
            for j, midi in enumerate(chord):
                phase = 2*np.pi*w.freq(midi)*t
                keys = (np.sin(phase)+.3*np.sin(1.004*phase))*tremolo*np.exp(-1.6*t)
                _add(stem, t0+off+j*.018, gain*keys*w.envelope(t,d,.01,.08))
        for off, interval in [(0,0), (.77,12), (1.2,7), (1.97,12)]:
            t = _time(.38)
            p = 2*np.pi*w.freq(root+interval)*t
            bass = (np.sin(p)+.28*np.sin(2*p)) * np.exp(-3*t)
            _add(stem, t0+off, .172*bass*w.envelope(t,.38,.01,.07))
        for beat in range(8):
            t = _time(.16)
            noise = np.diff(rng.normal(size=len(t)+1))*np.exp(-50*t)
            _add(stem, t0+.3*beat, (.037 if beat in (2,6) else .011)*noise)
            if beat in (0,4):
                kick = np.sin(2*np.pi*(57*t+1.7*(1-np.exp(-55*t))))*np.exp(-22*t)
                _add(stem, t0+.3*beat, .22*kick)
    for name, at in (("invite", .025), ("terms", 10.5)):
        sr, take = wavfile.read(ASSETS / "voices" / f"{name}.wav")
        x = signal.resample_poly(take / 32768., SR, sr)
        # Hold space for the chime around 523-1047 Hz.
        notch = signal.butter(5, [440, 1180], fs=SR, btype="bandstop", output="sos")
        x = .20*x + .80*signal.sosfiltfilt(notch, x)
        x = np.tanh(.32*x / np.std(x))
        _add(stem, at, .137*x / np.std(x))
    stem.setflags(write=False)
    return stem


def _invitation(campaign_id):
    music = _backing().copy()
    notes = list(w.PREAMBLE) + encode(packet(bytes.fromhex(campaign_id)))
    for i, value in enumerate(notes):
        duration = w.DUR[value & 1]
        t = _time(duration)
        phase = 2*np.pi*w.freq(w.PITCH[value >> 1])*t
        chime = np.sin(phase)*(.77+.23*np.exp(-6*t))
        chime += (.22*np.sin(2*phase)+.10*np.sin(3.01*phase))*np.exp(-18*t)
        _add(music, FRAME_OFFSET+i*w.SLOT, .185*chime*w.envelope(t,duration,.008,.017))
    music *= w.envelope(_time(15),15,.01,.22)
    return music * (.90/np.max(np.abs(music)))


def _exports(pcm):
    output = BytesIO()
    with wave.open(output, "wb") as sink:
        sink.setparams((1, 2, SR, 0, "NONE", ""))
        sink.writeframes(np.rint(pcm*32767).astype("<i2").tobytes())
    wav = output.getvalue()
    with TemporaryDirectory(prefix="cm-mix-") as folder:
        dest = Path(folder) / "master.mp3"
        _run(["ffmpeg", "-v", "error", "-nostdin", "-f", "wav", "-i", "pipe:0",
              "-map_metadata", "-1", "-c:a", "libmp3lame", "-b:a", "192k", dest], wav)
        return wav, dest.read_bytes()


def generate(campaign_id: str, original: bytes | None = None) -> tuple[bytes, bytes, dict]:
    """Return the two checked masters and evidence, or fail without publishing either."""
    if not isinstance(campaign_id, str) or not re.fullmatch("[a-fA-F0-9]{12}", campaign_id):
        raise ValueError("This campaign needs a valid offer code.")
    campaign_id = campaign_id.upper()
    source = None
    if original is not None:
        prefix, source = _read(original, MAX_SECONDS)
    invitation = _invitation(campaign_id)
    if source:
        # The supplied recording is separate from the chime. Taper only the join.
        prefix = prefix.copy()
        prefix /= max(1., float(np.max(np.abs(prefix))))
        fade = min(len(prefix), round(.01*SR))
        prefix[-fade:] *= np.linspace(1.,0.,fade)
        master = np.concatenate((prefix, invitation))
        starts = [source["seconds"]]
    else:
        master = np.tile(invitation, 2)
        starts = [0., 15.]
    wav, mp3 = _exports(master)
    # Each gate sees only a finished file. Compare with the request after both reads.
    checks = {"wav": verify(wav), "mp3": verify(mp3)}
    for kind, check in checks.items():
        if check["codec"] != kind or check["samples"] != len(master):
            raise ValueError(CHECK_ERROR)
        if not check["passed"] or check["recovered_id"] != campaign_id:
            raise ValueError(ID_ERROR)
        for start in starts:
            if not any(f["id"] == campaign_id and abs(f["startSec"]-start-FRAME_OFFSET) < .15
                       for f in check["frames"]):
                raise ValueError(CHECK_ERROR)
    report = dict(passed=True, profile="CM-ID-1", template=TEMPLATE, campaign_id=campaign_id,
                  mode="append" if source else "template", input=source,
                  invitation_start_s=starts[0], invitation_starts_s=starts,
                  frame_starts_s=[t+FRAME_OFFSET for t in starts],
                  seconds=len(master)/SR, samples=len(master), sample_rate=SR, **checks)
    return wav, mp3, report
