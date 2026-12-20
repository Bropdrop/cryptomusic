"""Edit real Chromium viewport captures and preserve the full payment soundtrack."""
from bisect import bisect_right
from functools import lru_cache
from pathlib import Path
import json
import math
import subprocess
import sys
import wave

import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
VENDOR = HERE.parents[1] / 'pilot/static/vendor'
SHOTS = Path(sys.argv[1])
OUT = Path(sys.argv[2])
OUT.mkdir(exist_ok=True)
RUN = json.loads((SHOTS / 'run.json').read_text())
SR, FPS, WIDTH, HEIGHT = 44100, 20, 1920, 1080
START, END = 25, 87
with wave.open(str(SHOTS / 'authorization.wav')) as wav:
    assert (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) == (SR, 1, 2)
    PAYMENT = np.frombuffer(wav.readframes(wav.getnframes()), '<i2')
assert len(PAYMENT) == 785862
DURATION = len(PAYMENT) / SR
DARK, TEAL, MINT = '#102a24', '#065447', '#b8f0cc'
CREAM, YELLOW, ORANGE = '#faf8ee', '#ffcf50', '#fd784a'
INK, LINE = '#081e19', '#356050'
# Times are film edit points. Each screen is a captured frame, never a reconstructed UI.
SCENES = [
    (0, 'payer-home', 'merchant-home', 'POWERED BY CRYPTOMUSIC', 'Send by\nsound.',
     'Two disposable browser wallets. One test token on a local chain.'),
    (4.5, 'payer-offline', 'merchant-home', '01   /   DISCONNECT', 'One wallet\ngoes offline.',
     'Chromium blocks the payer’s network before the merchant creates the invoice.'),
    (9, 'payer-receive', 'merchant-request', '02   /   REQUEST', 'A fresh\ninvoice.',
     'The payer opens the full request from a QR image. No lookup is needed.'),
    (13.5, 'payer-review', 'merchant-request', '03   /   REVIEW', 'Check the\ndestination.',
     'Compare the full recipient address, amount and network. The merchant pays gas.'),
    (17.5, 'payer-signed', 'merchant-request', '04   /   APPROVE', 'Sign once.',
     'The offline wallet approves exactly one LAB-USDC for this recipient.'),
    (21, 'payer-stopping', 'merchant-request', '05   /   INTERRUPT', 'Stop. Reopen.',
     'We interrupt playback. A reload restores the identical signed message offline.'),
    (25, 'play', 'listen', '06   /   DIGITAL AUDIO', 'Hear the\napproval.',
     'This is the complete 17.82-second recording from the payer’s wallet.'),
    (31, 'play', 'listen', '06   /   VIRTUAL MICROPHONE', 'One musical\nmessage.',
     'Chromium feeds the same WAV to the merchant’s virtual microphone.'),
    (37, 'play', 'listen', '06   /   AUTHORIZATION', '121 bytes.',
     'The payer’s signature binds the invoice, amount, recipient and time window.'),
    (43, 'payer-signed', 'merchant-captured', '07   /   CAPTURE', 'Still unpaid.',
     'The merchant verified the signature. Sending the same approval by QR adds no payment.'),
    (48, 'payer-signed', 'merchant-quote', '08   /   SUBMIT', 'Review gas.',
     'The merchant signs and submits one transaction. The payer remains offline.'),
    (52, 'payer-signed', 'merchant-uncertain', '09   /   LOST RESPONSE', 'The reply\nis lost.',
     'We deliberately drop the response after the local chain accepts the transaction.'),
    (56.5, 'payer-signed', 'merchant-finalized', '10   /   RECOVER', 'Find the\noriginal.',
     'After reopening, the terminal checks its saved transaction hash and finds the transfer.'),
    (61, 'payer-signed', 'merchant-replayed', '11   /   REPLAY', 'Same order.\nOne debit.',
     'Importing the original WAV again returns the same payment. The token enforces single use.'),
    (66, 'payer-reported', 'merchant-status', '12   /   RETURN STATUS', 'Receipt\nby QR.',
     'The offline payer saves the merchant’s signed report from the QR image.'),
    (70.5, 'payer-offline-reloaded', 'merchant-status', '13   /   SAVED OFFLINE', 'The report\nsurvives.',
     'The payer reloads offline. This is still the merchant’s statement.'),
    (75, 'payer-verified', 'merchant-finalized', '14   /   RECONNECT', 'Now check\nthe chain.',
     'Back online, the payer verifies the transfer and keeps the original merchant report.'),
    (80, 'ledger', None, '15   /   INDEPENDENT READ', 'One transfer.\nOne receipt.',
     'A separate observer checks the local chain. Public settlement and physical phone tests remain pending.')
]
TIMES = [s[0] for s in SCENES]
X1, X2, PW, PH, Y = 1080, 1610, 414, 896, 118
X, RIGHT = 88, 770
DIGITAL = 'Scripted Chromium demo  •  Local Anvil  •  Test funds'
LOGO = Image.open(HERE.parent / 'src/icon-192.png').convert('RGB').resize((86, 86), Image.Resampling.LANCZOS)
LEVELS = [float(np.sqrt(np.mean((w.astype(float) / 32768)**2))) for w in np.array_split(PAYMENT, 87)]
LEVELS = [int(8 + 66 * n / max(LEVELS)) for n in LEVELS]


@lru_cache(None)
def font(size, weight=550, display=False):
    face = ImageFont.truetype(str(VENDOR / ('bricolage-grotesque.woff2' if display else 'dm-sans.woff2')), size)
    face.set_variation_by_axes([weight])
    return face


def text(draw, x, y, string, size, colour=CREAM, weight=550, display=False, anchor='ls'):
    draw.text((x, y), string, fill=colour, font=font(size, weight, display), anchor=anchor)


def paragraph(draw, x, y, string, width, size, colour):
    face = font(size)
    line = ''
    for word in string.split():
        trial = (line + ' ' + word).strip()
        if face.getlength(trial) > width:
            text(draw, x, y, line, size, colour)
            line = word
            y += round(size * 1.32)
        else:
            line = trial
    text(draw, x, y, line, size, colour)
    return y


@lru_cache(32)
def shot(name):
    raw = Image.open(SHOTS / (name + '.png')).convert('RGB')
    assert raw.size == (780, 1688), (name, raw.size)
    return raw.resize((PW, PH), Image.Resampling.LANCZOS)


@lru_cache(None)
def mask(w, h, r):
    im = Image.new('L', (w, h))
    ImageDraw.Draw(im).rounded_rectangle((0, 0, w - 1, h - 1), r, fill=255)
    return im


def phone(canvas, name, cx, who, online):
    x = cx - PW // 2
    d = ImageDraw.Draw(canvas)
    fg = MINT if online else YELLOW
    text(d, x, 70, who, 29, CREAM, 850)
    text(d, x + PW, 70, 'ONLINE' if online else 'OFFLINE', 25, fg, 850, anchor='rs')
    d.ellipse((x + PW - 140, 52, x + PW - 126, 66), fg)
    for inset, fill in ((15, '#6a9181'), (12, INK), (2, DARK)):
        d.rounded_rectangle((x - inset, Y - inset, x + PW + inset - 1, Y + PH + inset - 1), 32 + inset, fill)
    canvas.paste(shot(name), (x, Y), mask(PW, PH, 32))


def ledger(d):
    r = RUN['observer']
    d.rounded_rectangle((850, 136, 1830, 940), 44, CREAM)
    text(d, 913, 222, 'Local settlement check', 57, DARK, 800, True)
    text(d, 913, 280, 'ANVIL    /    31337    /    LAB-USDC', 27, TEAL, 840)
    for i, name in enumerate(['account', 'payer', 'merchant']):
        y = 375 + 90 * i
        mp = (name.capitalize(), 'Before', 'After replay') if not i else (
            name.capitalize(), str(int(RUN['before'][name]['units']) // 1000000),
            str(int(RUN['after'][name]['units']) // 1000000))
        for string, x, anchor in zip(mp, [913, 1410, 1760], ['ls', 'rs', 'rs']):
            text(d, x, y, string, 31 if not i else 46, TEAL if not i else DARK, 800, False, anchor)
    d.line((913, 593, 1760, 593), '#b4c9c1', 3)
    for i, (a, b) in enumerate([
        ('Token transfers', str(r['transferEvents'])),
        ('Merchant submissions', str(len(RUN['rpc']['broadcasts']))),
        ('Finalized block', str(r['finalizedBlock'])),
        ('Transaction', r['hash'][:11] + '…' + r['hash'][-9:])]):
        y = 663 + 65 * i
        text(d, 913, y, a, 34, DARK)
        text(d, 1760, y, b, 34, TEAL, 800, False, 'rs')


@lru_cache(5)
def scene(idx, offset):
    start, payer, merchant, chapter, heading, body = SCENES[idx]
    active = payer == 'play'
    canvas = Image.new('RGB', (WIDTH, HEIGHT), DARK)
    d = ImageDraw.Draw(canvas)
    for j in range(21):
        radius = 164 + 30 * j
        d.ellipse((1390 - radius, 561 - radius, 1390 + radius, 561 + radius),
                  outline='#164237' if active else '#173b32', width=2)
    # Keep captions on one uniform ground.
    d.rectangle((0, 0, 811, HEIGHT), DARK)
    canvas.paste(LOGO, (X, 65), mask(86, 86, 20))
    text(d, X + 110, 126, 'Pocket Change', 53, CREAM, 800, True)
    text(d, X, 254, chapter, 28, MINT, 850)
    face = 116 if idx == 0 else 100
    while max(font(face, 800, True).getlength(s) for s in heading.split('\n')) > RIGHT - X:
        face -= 1
    assert face >= 70
    lines = heading.split('\n')
    top = 375 if len(lines) == 2 else 418
    gap = round(face * .99)
    for j, line in enumerate(lines):
        text(d, X - 4, top + gap * j, line, face, YELLOW if idx == 0 else CREAM, 800, True)
    bottom = paragraph(d, X, 588, body, RIGHT - X - 16, 39, CREAM)
    assert bottom < 771, (idx, bottom)
    if payer == 'ledger':
        ledger(d)
    else:
        suffix = '-' + str(offset) if offset else ''
        if active:
            payer = 'payer-playing' + suffix
            merchant = 'merchant-listening' + suffix
        phone(canvas, payer, X1, 'PAYER', idx in [0, 16])
        phone(canvas, merchant, X2, 'MERCHANT', True)
    if not active:
        # Quiet music motif with chapter highlights.
        for j in range(18):
            x = X + j * 37
            h = 11 + 21 * abs(math.sin(j * .72))
            colour = ORANGE if j == idx else MINT if j < idx else LINE
            d.rounded_rectangle((x, 865 - h, x + 12, 865 + h), 6, colour)
    text(d, X, 984, DIGITAL, 25, MINT, 760)
    d.rounded_rectangle((X, 1011, RIGHT, 1018), 4, LINE)
    return canvas


def frame(t):
    idx = bisect_right(TIMES, t) - 1
    start = TIMES[idx]
    active = START <= t < START + DURATION
    offset = min(4, max(0, int((t - START) / 3.56))) if idx in (6, 7, 8) else 0
    if offset and not (SHOTS / f'payer-playing-{offset}.png').is_file():
        offset = 0
    canvas = scene(idx, offset).copy()
    if idx and t - start < .2 and idx not in (7, 8):
        previous = scene(idx - 1, 4 if idx == 9 else 0)
        factor = .5 - .5 * math.cos((t - start) / .2 * math.pi)
        canvas = Image.blend(previous, canvas, factor)
    d = ImageDraw.Draw(canvas)
    if active or idx == 8:
        frac = min(1, (t - START) / DURATION)
        for j, h in enumerate(LEVELS):
            x = X + j * 7.72
            d.rounded_rectangle((x, 834 - h, x + 4.6, 834 + h), 2, YELLOW if j / len(LEVELS) <= frac else LINE)
        text(d, X, 938, 'SIGNED AUDIO', 23, MINT, 820)
        text(d, RIGHT - 7, 938, f'{frac * DURATION:05.2f} / 17.82 s', 24, YELLOW, 800, False, 'rs')
        for i in range(5):
            x = 1320 + 13 * i
            h = 6 + 17 * abs(math.sin(t * 6 - i * .65))
            d.rounded_rectangle((x, 560 - h, x + 6, 560 + h), 3, YELLOW)
    d.rounded_rectangle((X, 1011, X + max(8, (RIGHT - X) * t / END), 1018), 4, ORANGE)
    return canvas


def audio():
    """Original electric keys and bass. Payment PCM replaces the music for its full duration."""
    song = np.zeros(END * SR)
    rng = np.random.default_rng(31037)
    beat = .54
    chords = [(45, 60, 64, 67, 71), (41, 60, 64, 67, 69), (48, 59, 62, 64, 67), (43, 57, 60, 62, 65)]

    def note(when, key, seconds, amplitude, bass=False):
        a = round(when * SR)
        out = song[a:a + round(seconds * SR)]
        t = np.arange(len(out)) / SR
        phase = 2 * math.pi * (440 * 2 ** ((key - 69) / 12)) * t
        edge = np.minimum(1, t * 120) * np.clip((seconds - t) * 6, 0, 1)
        tone = np.sin(phase) + .22 * np.sin(phase * 2.007) + .07 * np.cos(phase * 3.015)
        out += amplitude * edge * np.exp((-2.6 if bass else -3.4) * t) * tone

    for bar in range(math.ceil(END / (4 * beat))):
        root, *keys = chords[bar % 4]
        start = bar * 4 * beat
        for pos, key, vel in [(0, root - 12, .12), (1.55, root, .072), (2.5, root - 5, .082)]:
            note(start + pos * beat, key, 1.05, vel, True)
        for j, key in enumerate(keys):
            note(start + .026 * j, key, 1.7, .052)
        for pos, key in [(1.5, keys[-1]), (2.25, keys[2]), (3.1, keys[1])]:
            note(start + pos * beat, key + (12 if bar % 4 == 0 else 0), .84, .045)
        for step in range(8):
            a = round((start + step * beat / 2) * SR)
            hit = song[a:a + 4100]
            t = np.arange(len(hit)) / SR
            if step in (0, 4):
                hit += .067 * np.sin(2 * np.pi * (51 * t + 1 - np.exp(-75 * t))) * np.exp(-36 * t)
            noise = np.diff(rng.normal(size=len(hit) + 1))
            hit += noise * .010 * np.exp(-70 * t) * min(1, .85 + .15 * (step % 2))
    song[:SR] *= np.linspace(0, 1, SR)
    song[-2 * SR:] *= np.linspace(1, 0, 2 * SR)
    left, right = START * SR, START * SR + len(PAYMENT)
    song[left - SR:left] *= np.linspace(1, 0, SR)
    song[right:right + SR] *= np.linspace(0, 1, SR)
    samples = np.rint(np.clip(song, -1, 1) * 32767).astype('<i2')
    samples[left:right] = PAYMENT
    with wave.open(str(OUT / 'mix.wav'), 'wb') as out:
        out.setparams((1, 2, SR, 0, 'NONE', 'not compressed'))
        out.writeframes(samples.tobytes())


def main():
    for idx, cut in enumerate(TIMES):
        frame(cut + 1).resize((800, 450)).save(OUT / f'cut-{idx:02}.jpg', quality=95)
    if '--stills' in sys.argv:
        return
    audio()
    with subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
                           '-s', '1920x1080', '-r', str(FPS), '-i', '-', '-i', OUT / 'mix.wav',
                           '-c:v', 'libx264', '-threads', '3', '-preset', 'veryfast',
                           '-crf', '16', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k',
                           '-movflags', '+faststart', '-metadata', 'title=Pocket Change • Send by sound',
                           OUT / 'Pocket-Change.mp4'], stdin=subprocess.PIPE) as proc:
        for i in range(END * FPS):
            proc.stdin.write(frame(i / FPS).tobytes())
        proc.stdin.close()
        if proc.wait():
            raise RuntimeError('Movie export failed')


if __name__ == '__main__':
    main()
