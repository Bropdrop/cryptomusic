"""WOLFSONIC adaptive WAV receiver. All timing and tuning come from the audio."""
import math

import numpy as np
from scipy import signal
from scipy.io import wavfile

SAMPLE_RATE = 8000
ENVELOPE_HOP = 32  # 4 ms
HOP_SECONDS = ENVELOPE_HOP / SAMPLE_RATE
CARRIER_HZ = 440.0 * 2**((np.array([72, 74, 76, 77, 79, 81, 83, 84]) - 69) / 12)
PREAMBLE = (0, 15, 4, 11, 6, 9, 2, 13, 8, 7, 10, 5)
SLOT_SECONDS = 0.3
MIN_PERIOD = SLOT_SECONDS * 0.8
MAX_PERIOD = SLOT_SECONDS * 1.2


def _load_mono(path):
    rate, audio = wavfile.read(path)
    if rate < 4000 or audio.size == 0 or audio.ndim not in (1, 2):
        raise ValueError("Expected a nonempty PCM or floating-point WAV at 4 kHz or above")
    if audio.dtype == np.uint8:
        audio = (audio.astype(np.float32) - 128) / 128
    elif audio.dtype.kind == "i":
        audio = audio.astype(np.float32) / (2.0**(audio.dtype.itemsize * 8 - 1))
    else:
        audio = audio.astype(np.float32)
    if audio.ndim == 2:
        audio = audio.mean(axis=1)
    if not np.all(np.isfinite(audio)):
        raise ValueError("WAV contains nonfinite samples")
    if rate != SAMPLE_RATE:
        divisor = math.gcd(SAMPLE_RATE, rate)
        audio = signal.resample_poly(audio, SAMPLE_RATE // divisor, rate // divisor)
    return audio


def _carrier_envelope(audio):
    # The lead has the highest fundamental. Exclude most accompaniment and
    # percussion; RMS envelopes remain useful after phase and gain changes.
    band = signal.butter(5, [387, 1430], btype="bandpass", fs=SAMPLE_RATE, output="sos")
    carrier = signal.sosfilt(band, audio)
    complete = (len(carrier) // ENVELOPE_HOP) * ENVELOPE_HOP
    blocks = carrier[:complete].reshape(-1, ENVELOPE_HOP)
    return np.sqrt(np.mean(blocks * blocks, axis=1))


def _template(period):
    sample_times = (np.arange(round(len(PREAMBLE) * period / HOP_SECONDS)) + 0.5) * HOP_SECONDS
    slot_ids = np.minimum((sample_times / period).astype(int), len(PREAMBLE) - 1)
    phase = sample_times / period - slot_ids
    ends = np.where(np.asarray(PREAMBLE)[slot_ids] % 2, 0.8, 0.4)
    values = np.clip(phase / 0.04, 0.0, 1.0) * np.clip((ends - phase) / 0.07, 0.0, 1.0)
    values *= 0.78 + 0.22 * np.exp(-1.2 * phase)
    return values - values.mean()


def _sync_candidates(envelope, max_sync_seconds):
    start_bins = round(max_sync_seconds / HOP_SECONDS) + 1
    envelope = envelope[:start_bins + math.ceil(len(PREAMBLE) * MAX_PERIOD / HOP_SECONDS)]
    running = np.r_[0.0, np.cumsum(envelope)]
    squared = np.r_[0.0, np.cumsum(envelope**2)]
    candidates = []
    for period in np.linspace(MIN_PERIOD, MAX_PERIOD, 61):
        template = _template(period)
        length = len(template)
        if len(envelope) < length:
            continue
        power = squared[length:] - squared[:-length]
        mean_term = (running[length:] - running[:-length])**2 / length
        norm = np.sqrt(np.maximum(power - mean_term, 0.0)) * np.linalg.norm(template)
        corr = signal.correlate(envelope, template, mode="valid", method="fft")
        corr = np.divide(corr, norm, out=np.zeros_like(corr), where=norm > 1e-14)[:start_bins]
        peaks, _ = signal.find_peaks(np.pad(corr, 1, constant_values=-2), distance=25, height=0.28)
        peaks = peaks - 1
        peaks = sorted(peaks, key=lambda p: corr[p], reverse=True)[:16]
        candidates.extend((float(corr[p]), float(p*HOP_SECONDS), float(period)) for p in peaks)
    candidates.sort(reverse=True)
    selected = []
    for score, start, period in candidates:
        if any(abs(start-s) < 0.045 and abs(period-p) < 0.009 for _, s, p in selected):
            continue
        selected.append((score, start, period))
        if len(selected) == 80:
            break
    return selected


def _window(audio, start, end):
    a, b = round(start * SAMPLE_RATE), round(end * SAMPLE_RATE)
    if a < 0 or b > len(audio) or b-a < 16:
        raise ValueError("Audio ends before the next complete carrier measurement")
    return audio[a:b]


def _peak_frequency(early):
    # Quadratic interpolation within a zero-padded spectrum estimates common
    # tuning independently of tempo. The spectrum also scores local tonality.
    fft_size = 2048
    spectrum = np.abs(np.fft.rfft(early * np.hanning(len(early)), n=fft_size))
    low = int(390 * fft_size / SAMPLE_RATE)
    high = int(1385 * fft_size / SAMPLE_RATE)
    peak = low + int(np.argmax(spectrum[low:high]))
    left, center, right = np.log(np.maximum(1e-20, spectrum[peak-1:peak+2]))
    curvature = left - 2*center + right
    delta = np.clip(0.5*(left-right)/curvature, -0.5, 0.5) if curvature < -1e-10 else 0.0
    frequency = (peak+delta) * SAMPLE_RATE / fft_size
    prominence = spectrum[peak] / max(1e-15, np.median(spectrum[low:high]))
    return float(frequency), float(prominence)


def _amplitude(samples, frequency):
    window = np.hanning(len(samples))
    phase = np.arange(len(samples)) * (-2j * np.pi * frequency / SAMPLE_RATE)
    return 2 * abs(np.dot(samples * window, np.exp(phase))) / window.sum()


def _measure(audio, start, period):
    early = _window(audio, start + period*0.075, start + period*0.335)
    frequency, prominence = _peak_frequency(early)
    late = _window(audio, start + period*0.595, start + period*0.755)
    ratio = _amplitude(late, frequency) / max(1e-15, _amplitude(early, frequency))
    return frequency, ratio, prominence


def _duration_bit(audio, start, period, frequency, ratio, threshold):
    # Most notes are clear from the late/early amplitude ratio alone. Echoes
    # can make that ratio ambiguous. In that case compare the coherent change
    # in tone amplitude across each of the two possible note-off times.
    margin = ratio - threshold
    if abs(margin) >= 0.25 or start + 0.91*period > len(audio)/SAMPLE_RATE:
        return int(margin > 0)

    def phasor(left, right):
        a = round((start + period*left) * SAMPLE_RATE)
        b = round((start + period*right) * SAMPLE_RATE)
        weights = np.hanning(b-a)
        phase = (np.arange(a, b)/SAMPLE_RATE-start) * (-2j*np.pi*frequency)
        return np.dot(audio[a:b]*weights, np.exp(phase)) / weights.sum()

    releases = []
    for edge in (0.4, 0.8):
        before = phasor(edge-0.105, edge-0.035)
        after = phasor(edge+0.035, edge+0.105)
        releases.append(abs(before-after))
    release_evidence = (releases[1]-releases[0]) / max(1e-15, sum(releases))
    return int(margin + 0.25*release_evidence > 0)


def _acquire(audio, envelope, max_sync_seconds):
    expected = CARRIER_HZ[np.array(PREAMBLE) >> 1]
    bits = np.asarray(PREAMBLE) % 2
    best = None
    for correlation, start, period in _sync_candidates(envelope, max_sync_seconds):
        if start + (len(PREAMBLE) - 0.2) * period > len(audio) / SAMPLE_RATE:
            continue
        measures = np.array([_measure(audio, start+i*period, period) for i in range(len(PREAMBLE))])
        frequencies, ratios, prominence = measures.T
        tuning = float(np.median(frequencies / expected))
        if not 0.78 <= tuning <= 1.27:
            continue
        # A short note reaches the late window chiefly through echoes. Learn
        # the duration threshold from this particular recording's preamble.
        short = float(np.median(ratios[bits == 0]))
        long = float(np.median(ratios[bits == 1]))
        threshold = float(np.clip((short+long)/2, 0.20, 0.72))
        pitch_error = np.abs(np.log2(frequencies / (expected * tuning))) * 1200
        good = (pitch_error < 45) & ((ratios > threshold) == bits) & (prominence > 4)
        matches = int(np.sum(good))
        if matches < 10:
            continue
        rank = (matches, correlation)
        if best is None or rank > best[0]:
            best = (rank, start, period, tuning, threshold)
        if matches == len(PREAMBLE):
            break
    if best is None:
        raise ValueError("WOLFSONIC preamble could not be synchronized")
    (matches, correlation), start, period, tuning, threshold = best
    return start, period, tuning, threshold, {"preamble_matches": matches,
                                            "envelope_correlation": round(correlation, 4)}


def _onset(envelope_prefix, predicted, period):
    # Search locally for a rise between the previous note's tail and the
    # beginning of the current note. Missing notes free-run on the clock.
    center = round(predicted / HOP_SECONDS)
    radius = round(0.15*period / HOP_SECONDS)
    candidates = np.arange(center-radius, center+radius+1)
    outer = round(0.11 * period / HOP_SECONDS)
    inner = max(1, round(0.025 * period / HOP_SECONDS))
    candidates = candidates[(candidates >= outer) & (candidates+outer < len(envelope_prefix))]
    if not len(candidates):
        return predicted
    before = (envelope_prefix[candidates-inner]-envelope_prefix[candidates-outer]) / (outer-inner)
    after = (envelope_prefix[candidates+outer]-envelope_prefix[candidates+inner]) / (outer-inner)
    rises = after-before
    # A wide quiet gap permits equally strong placements. A mild prior
    # suppresses timing jitter while letting sustained drift pull the clock.
    distance = (candidates-center) / max(1, radius)
    score = rises - 0.08*np.maximum(after, before)*distance**2
    k = int(np.argmax(score))
    if rises[k] < 0.24*max(1e-12, after[k]):
        return predicted
    return float(candidates[k] * HOP_SECONDS)


def decode_audio(path, header_symbols, payload_symbol_count, *, max_sync_seconds=12.0):
    """Return post-preamble nibbles and timing diagnostics from a WAV.

    payload_symbol_count(header) determines the complete nibble count,
    including those already read. Accepting the data requires a subsequent
    authenticated decryption by the caller. This function needs no key.
    """
    if header_symbols <= 0 or not 0 <= max_sync_seconds <= 120:
        raise ValueError("Invalid header size or sync search range")
    audio = _load_mono(path)
    if len(audio) < round(len(PREAMBLE)*MIN_PERIOD*SAMPLE_RATE):
        raise ValueError("Audio too short for preamble")
    envelope = _carrier_envelope(audio)
    start, period, tuning, threshold, report = _acquire(audio, envelope, max_sync_seconds)
    report.update({"start_seconds": round(start, 4), "initial_slot_seconds": round(period, 5),
                   "initial_pitch_ratio": round(tuning, 6), "duration_threshold": round(threshold, 4)})
    envelope_prefix = np.r_[0.0, np.cumsum(envelope)]
    # Lock through the preamble as well so the first payload slot benefits
    # from the continuous tracker and the initial slot-length refinement.
    predicted = start
    recovered = []
    wanted = header_symbols
    i = 0
    weak_tones = 0
    min_period = max_period = period
    while len(recovered) < wanted:
        observed = _onset(envelope_prefix, predicted, period)
        residual = observed - predicted
        current = predicted + 0.55*residual
        period = float(np.clip(period + 0.065*residual, MIN_PERIOD, MAX_PERIOD))
        min_period = min(min_period, period)
        max_period = max(max_period, period)
        if i >= len(PREAMBLE):
            frequency, ratio, prominence = _measure(audio, current, period)
            detunings = np.log2(frequency / (CARRIER_HZ*tuning))
            pitch = int(np.argmin(np.abs(detunings)))
            too_weak = prominence < 5 or abs(detunings[pitch])*1200 > 45
            weak_tones += int(too_weak)
            if not too_weak:
                # Clip each update so a missing/corrupt note cannot retune
                # the receiver by an entire semitone.
                tuning *= 2**float(np.clip(0.4*detunings[pitch], -0.003, 0.003))
            duration = _duration_bit(audio, current, period, frequency, ratio, threshold)
            recovered.append(2*pitch + duration)
            if len(recovered) == header_symbols:
                wanted = int(payload_symbol_count(recovered.copy()))
                available = math.ceil(len(audio)/SAMPLE_RATE/MIN_PERIOD) + 1
                if not header_symbols <= wanted <= available:
                    raise ValueError("Decoded length exceeds the available recording")
        predicted = current + period
        i += 1
    report.update({"data_nibbles": len(recovered), "weak_data_tones": weak_tones,
                   "min_tracked_slot_seconds": round(min_period, 5),
                   "max_tracked_slot_seconds": round(max_period, 5),
                   "final_pitch_ratio": round(tuning, 6)})
    return recovered, report
