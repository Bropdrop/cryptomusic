#!/usr/bin/env python3
"""Play and read Edgar Allan Poe's complete 1843 cryptogram as repeated musical motifs."""
import argparse
from contextlib import contextmanager
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import wave

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent))
import adaptive
import wolfsonic

EDITION_GLYPHS = 203
CIPHER_SHA256 = '91cae127d43158966da3a72773e4d7d0159f888d25cfdcf99889d809a5f8c9cb'
SOLUTION_SHA256 = '93130d5fa01618c330c7ac15c24eb6e1255fd92b91c2454a9b85d685fe53e65b'

# The first note identifies a family; the second distinguishes the four signs
# within it. Nibbles use the published 002 pitch and duration convention.
FAMILIES = (
    ('8(.:', 0, (2, 1, 4, 0)),
    (';†6¶', 1, (3, 0, 2, 4)),
    ('4‡9?', 2, (4, 1, 0, 5)),
    (')*1—', 4, (2, 5, 3, 1)),
    ('5230', 5, (4, 7, 5, 3)),
)
MOTIFS = {}
for glyphs, anchor, destinations in FAMILIES:
    for i, (glyph, destination) in enumerate(zip(glyphs, destinations)):
        initial_long = i % 2
        final_long = 1 - initial_long
        MOTIFS[glyph] = (2 * anchor + initial_long, 2 * destination + final_long)
GLYPHS = {pair: sign for sign, pair in MOTIFS.items()}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def check_edition(ciphertext):
    if digest(ciphertext.encode('utf-8')) != CIPHER_SHA256:
        raise ValueError('recovered glyphs differ from the 1843 source fingerprint')


def solve_letters(ciphertext):
    mapping = json.loads((ROOT / 'substitution.json').read_text(encoding='utf-8'))
    result = ''.join(mapping[glyph] for glyph in ciphertext)
    if digest(result.encode('ascii')) != SOLUTION_SHA256:
        raise ValueError('classical decryption differs from the published solution fingerprint')
    return result


def printed_solution(ciphertext):
    # Poe's cryptogram omits word boundaries, punctuation and capitalization.
    # Restore the editorial display only after checking the decoded letters.
    widths = (1, 4, 5, 2, 3, 7, 6, 2, 3, 6, 4, 8, 7, 3, 8, 7, 9, 3, 2, 5, 4, 6, 7,
              4, 4, 4, 5, 4, 3, 4, 3, 2, 3, 10, 1, 3, 4, 4, 3, 4, 7, 3, 4, 5, 4, 3)
    punctuation = {5: [(6, "'")], 9: [(5, "'")], 11: [(5, '-')], 33: [(6, '-'), (5, "'")]}
    letters = solve_letters(ciphertext)
    words = []
    start = 0
    for i, width in enumerate(widths):
        word = letters[start:start+width]
        for pos, mark in punctuation.get(i, ()):
            word = word[:pos] + mark + word[pos:]
        words.append(word)
        start += width
    return ' '.join(words).capitalize() + '.'


def arrangement(note_count):
    """Low strings, repeating bass pedal and a plucked answer rise under the printed cipher."""
    harmony = (
        (45, (52, 55, 59, 60)), (45, (50, 53, 57, 60)),
        (41, (52, 53, 57, 60)), (43, (50, 55, 59, 62)),
        (38, (50, 53, 57, 60)), (40, (52, 55, 59, 62)),
        (41, (52, 53, 57, 60)), (43, (50, 55, 57, 60)),
    )
    bars = (note_count + 7) // 8
    for bar in range(bars):
        root, chord = harmony[bar % len(harmony)]
        if bar == bars - 1:
            root, chord = 36, (48, 52, 55, 60)
        start = bar * 8
        for pitch in chord:
            yield start, 7.8, pitch, 37 if bar < 2 else 44, 1
        yield start, 2.8, root, 61, 2
        if bar % 2:
            yield start + 5, 1.4, root + 7, 50, 2
        if bar < 2 or bar == bars - 1:
            continue
        for pos, voice in ((1, 0), (3, 2), (5, 1), (7, 3)):
            yield start + pos, 0.72, chord[voice], 44 - (pos % 3), 3


def render(ciphertext, midi, wav):
    if len(ciphertext) != EDITION_GLYPHS:
        raise ValueError('expected a complete 203-glyph score')
    carrier = bytes(first << 4 | second for first, second in (MOTIFS[glyph] for glyph in ciphertext))
    if midi is not None:
        wolfsonic.make_midi(carrier, midi, accompaniment=arrangement, title='The Gold-Bug | WOLFSONIC')
    if wav is not None:
        wolfsonic.render(carrier, wav, accompaniment=arrangement)


def ffmpeg(args):
    subprocess.run(['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', *map(str, args)], check=True)


@contextmanager
def pcm(path):
    if path.suffix.lower() == '.wav':
        yield path
        return
    with tempfile.TemporaryDirectory() as tmp:
        dest = Path(tmp) / 'capture.wav'
        ffmpeg(['-protocol_whitelist', 'file,pipe', '-i', path.resolve(), '-map', '0:a:0',
                '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', dest])
        yield dest


def raw_receive(path):
    if path.suffix.lower() in ('.mid', '.midi'):
        symbols = wolfsonic.read_midi_carrier(path)
        k = len(wolfsonic.PREAMBLE)
        if tuple(symbols[:k]) != tuple(wolfsonic.PREAMBLE):
            raise ValueError('unrecognized carrier preamble')
        received = symbols[k:]
        metrics = {}
    else:
        with pcm(path) as audio:
            received, metrics = adaptive.decode_audio(audio, 2, lambda _: 2 * EDITION_GLYPHS)
    if len(received) != EDITION_GLYPHS * 2:
        raise ValueError('incorrect number of motif notes')
    try:
        text = ''.join(GLYPHS[pair] for pair in zip(received[::2], received[1::2]))
    except KeyError as exc:
        raise ValueError('unrecognized two-note motif') from exc
    return text, metrics


def decode(path):
    text, metrics = raw_receive(path)
    check_edition(text)
    return text, metrics


def build_files(output):
    text = (ROOT / 'ciphertext.txt').read_bytes().decode('utf-8')
    check_edition(text)
    output.mkdir(parents=True, exist_ok=True)
    midi = output / 'the-gold-bug.mid'
    mp3 = output / 'the-gold-bug.mp3'
    evidence = output / 'verification.json'
    if any(p.exists() for p in (midi, mp3, evidence)):
        raise FileExistsError('choose a directory without previously generated score files')
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        wav = tmp / 'the-gold-bug.wav'
        render(text, midi, wav)
        ffmpeg(['-i', wav, '-vn', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', '128k', mp3])
        report = {}
        for name, path in (('midi', midi), ('wav', wav), ('mp3', mp3)):
            observed, metrics = decode(path)
            if observed != text:
                raise RuntimeError('decoded source mismatch')
            report[name] = {'file_sha256': digest(path.read_bytes()), 'recovered_glyphs': len(observed),
                            'recovered_utf8_sha256': digest(observed.encode('utf-8')), 'receiver': metrics}
        with wave.open(str(wav)) as stream:
            duration = stream.getnframes() / stream.getframerate()
        # Substitute one valid motif at the source. First recover the changed
        # glyph, then exercise the ordinary edition check on that same MP3.
        n = 50
        new_glyph = '8' if text[n] != '8' else '3'
        altered = text[:n] + new_glyph + text[n+1:]
        render(altered, None, wav)
        changed_mp3 = tmp / 'different.mp3'
        ffmpeg(['-i', wav, '-vn', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', '128k', changed_mp3])
        decoded, _ = raw_receive(changed_mp3)
        if decoded != altered:
            raise RuntimeError('unexpected result in altered-motif control')
        try:
            decode(changed_mp3)
        except ValueError as exc:
            if str(exc) != 'recovered glyphs differ from the 1843 source fingerprint':
                raise
        else:
            raise RuntimeError('changed historical score passed its reference check')
        report['altered_motif_mp3'] = {'glyph_position_one_based': n+1, 'original': text[n],
                                       'replacement': new_glyph, 'heard_replacement': decoded[n],
                                       'known_edition_check': 'rejected'}
        plain = solve_letters(text)
    report['source'] = {'glyphs': len(text), 'distinct_glyphs': len(set(text)), 'utf8_bytes': len(text.encode('utf-8')),
                        'preamble_notes': len(wolfsonic.PREAMBLE), 'motif_notes': len(text)*2,
                        'duration_seconds': duration, 'solution_letters': len(plain),
                        'normalized_solution_sha256': digest(plain.encode('ascii'))}
    evidence.write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')


def build(output):
    if output.exists():
        raise FileExistsError('choose a new destination directory')
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as temporary:
        stage = Path(temporary) / 'score'
        build_files(stage)
        stage.rename(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    cmds = parser.add_subparsers(dest='action', required=True)
    read = cmds.add_parser('decode', help='read the 203 signs, then verify their published reference')
    read.add_argument('recording', type=Path)
    read.add_argument('--solve', action='store_true', help='apply the historical substitution after reading the notes')
    write = cmds.add_parser('build', help='compose and validate a fresh copy of both media files')
    write.add_argument('directory', type=Path)
    args = parser.parse_args()
    try:
        if args.action == 'build':
            build(args.directory)
        else:
            text, _ = decode(args.recording)
            print(printed_solution(text) if args.solve else text)
    except (ValueError, OSError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f'{exc}\n')


if __name__ == '__main__':
    main()
