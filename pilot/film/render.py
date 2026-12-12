"""Edit the real captures into a captioned film. No server needed in this step."""
from array import array
from functools import lru_cache
import hashlib
import json
import math
from pathlib import Path
import shutil
import subprocess as sp
import sys
import textwrap
import wave

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

from pilot.audio.transport import read

FILM = Path(__file__).resolve().parent
PILOT = FILM.parent
INK, PAPER, TOMATO, TEAL = "#191a16", "#f7f4eb", "#ff6037", "#074f45"
GOLD, MINT = "#ffc459", "#81cabb"
WIDTH, HEIGHT, FPS, END = 1920, 1080, 20, 79.8
# Start, chapter, artwork or screenshot, headline, copy, backdrop, accent.
CUTS = [
    (0, "SIDE B COFFEE", "cover", "Hear the offer.\nClaim your\ncoupon.",
     "A free oatcake with an eligible coffee", PAPER, TOMATO),
    (4.8, "01   /   LISTENER", "listener", "The customer\nopts in.",
     "At the counter, scan a QR, tap Listen\nand allow the mic before the ad.", PAPER, TOMATO),
    (9.6, "02   /   DIGITAL INJECTION", "play", "Play the ad.",
     "Here, the browser reads a 15-second\ntrack directly. The microphone is off.", PAPER, TOMATO),
    (16.8, "02   /   DIGITAL INJECTION", "play", "A shared tune.",
     "A public code identifies the offer.\nAudio stays on the device.", PAPER, TOMATO),
    (24.6, "03   /   OFFER", "offer", "Review\nthe offer.",
     "The service finds Side B Coffee’s deal.\nCheck the locations and expiry before\nclaiming a free oatcake.", PAPER, TOMATO),
    (30.6, "04   /   WALLET", "wallet", "Reserve\nan oatcake.",
     "A claim holds one oatcake and CAD 3.50\nin discount for up to 30 minutes.", PAPER, TOMATO),
    (36.6, "04   /   WALLET", "pair", "One song.\nTwo codes.",
     "Two browser sessions claimed\nthe same offer. Each received a\ndifferent coupon.", PAPER, TOMATO),
    (42.6, "05   /   MERCHANT", "entered", "At the till.",
     "The merchant enters the code and\nconfirms an eligible coffee purchase.", TEAL, MINT),
    (49.8, "05   /   MERCHANT", "redeemed", "Redeem once.",
     "The shared service checks validity\nand records one redemption.", TEAL, MINT),
    (55.8, "05   /   MERCHANT", "repeat", "Already used.",
     "Present the same code again and the\ntill refuses a second discount.", TEAL, MINT),
    (61.8, "06   /   CAMPAIGN", "dashboard", "See the result.",
     "One coupon redeemed. One still held.\nEach accounts for CAD 3.50 of the\nCAD 350 limit.", PAPER, GOLD),
    (69, "06   /   CAMPAIGN", "settings", "Control\nspending.",
     "Managers can pause new claims while\nkeeping existing coupons valid.", PAPER, GOLD),
    (75, "SIDE B COFFEE", "cover", "Next, test at\nthe counter.",
     "Phone trials and a comparison with\nQR access are still ahead.", PAPER, TOMATO),
]
VOICE = json.loads((PILOT / "audio/manifest.json").read_text())["tracks"][0]["voice_cues"]


@lru_cache
def captions():
    cues = []
    for sec, line in sorted(VOICE.values()):
        caption = textwrap.fill(f"“{line}”", width=30 if len(line) > 60 else 32)
        assert len(caption.splitlines()) <= 3
        assert all(font(47, 800).getlength(row) < 860 for row in caption.splitlines())
        cues.append((sec, caption))
    return cues


@lru_cache
def font(size, weight=550, display=False):
    face = "bricolage-grotesque" if display else "dm-sans"
    f = ImageFont.truetype(str(PILOT / "static/vendor" / (face + ".woff2")), size)
    f.set_variation_by_axes([weight])
    return f


def letter(draw, pos, text, f, color, gap=3):
    x, y = pos
    for ch in text:
        draw.text((x, y), ch, font=f, fill=color, anchor="ls")
        x += f.getlength(ch) + gap


def lines(draw, x, y, text, f, color, step):
    for line in text.splitlines():
        draw.text((x, y), line, font=f, fill=color, anchor="ls")
        y += step


def artwork(out):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
        for asset, w, h in [("sleeve", 1200, 876), ("mark", 76, 76)]:
            page = browser.new_page(viewport={"width": w, "height": h})
            page.set_content("<style>body{margin:0}</style>" + (PILOT / "static" / (asset + ".svg")).read_text())
            page.screenshot(path=out / (asset + ".png"), omit_background=True)
        browser.close()


@lru_cache
def art(name):
    return Image.open(WORK / (name + ".png")).convert("RGBA")


@lru_cache
def dashboard_scroll():
    # Pan over the actual dashboard captures. Only join at an exact pixel match.
    upper, lower = (art(key).convert("RGB") for key in ("dashboard", "totals"))
    w, h = upper.size
    row = h//4
    band = lower.crop((0, row, w, 2*row)).tobytes()
    found = upper.tobytes().find(band)
    if found < 0 or found % (3*w) or found//(3*w) <= row:
        return None
    offset = found//(3*w) - row
    page = Image.new("RGB", (w, h+offset))
    page.paste(upper)
    page.paste(lower, (0, offset))
    return page


@lru_cache(maxsize=8)
def still(name, width, scroll):
    if scroll > 0 and (page := dashboard_scroll()) is not None:
        h = art("dashboard").height
        y = round((page.height-h)*scroll)
        src = page.crop((0, y, page.width, y+h))
    else:
        if scroll > .4:
            name = "totals"
        src = Image.open(WORK / (name + ".png")).convert("RGB")
    height = round(width * src.height / src.width)
    return src.resize((width, height), Image.Resampling.LANCZOS)


@lru_cache
def screen_mask(w, h, radius):
    mask = Image.new("L", (2*w, 2*h))
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, 2*w-1, 2*h-1), radius*2, 255)
    return mask.resize((w, h), Image.Resampling.LANCZOS)


def phone(image, name, x, w, pulse, scroll=0):
    shot = still(name, w, scroll)
    h = shot.height
    y = (HEIGHT-h)//2
    d = ImageDraw.Draw(image, "RGBA")
    for offset, radius, color, stroke in [(16, 46, "#10110f", "#151613"),
                                           (12, 42, INK, "#55574b")]:
        d.rounded_rectangle((x-offset, y-offset, x+w+offset-1, y+h+offset-1),
                            radius, color, stroke, width=2)
    image.paste(shot, (x, y), screen_mask(w, h, 31))
    if name in INFO["taps"] and 0 < pulse < 1:
        u, v = INFO["taps"][name]
        ratio = w/INFO["viewport"]["width"]
        cx, cy = x+u*ratio, y+v*ratio
        radius = 16 + 28*pulse
        d.ellipse((cx-radius, cy-radius, cx+radius, cy+radius),
                  (255, 196, 89, round(195*(1-pulse))), INK, width=7)
        d.ellipse((cx-radius, cy-radius, cx+radius, cy+radius), outline="white", width=4)


def disc(image, center, radius, accent):
    d = ImageDraw.Draw(image)
    cx, cy = center

    def ring(r):
        return (cx-r, cy-r, cx+r, cy+r)

    d.ellipse(ring(radius), INK)
    for arc in [23, 203]:
        d.pieslice(ring(radius-12), arc, arc+31, "#31332b")
    for r in range(radius-24, radius//2, -18):
        d.ellipse(ring(r), outline="#4d5048", width=2)
    for r, deg, length in [(24, 214, 30), (42, 221, 12), (96, 232, 14),
                           (42, 32, 20), (60, 43, 10), (78, 26, 7)]:
        d.arc(ring(radius-r), deg, deg+length, PAPER, width=4)
    d.ellipse(ring(radius//2 - 15), accent)


@lru_cache(maxsize=4)
def backdrop(bg, accent, is_cover):
    base = Image.new("RGB", (WIDTH, HEIGHT), bg)
    d = ImageDraw.Draw(base)
    fg = PAPER if bg == TEAL else INK
    split = 1075
    d.rectangle((split, 0, WIDTH, HEIGHT), accent)
    if is_cover:
        sleeve = art("sleeve").resize((920, 672), Image.Resampling.LANCZOS)
        base.paste(sleeve.crop((37, 0, 882, 672)), (1075, 187))
    else:
        disc(base, (1580, 540), 522, GOLD if accent != GOLD else TOMATO)
    mark = art("mark")
    base.paste(mark, (90, 69), mark)
    d.text((181, 126), "Cryptomusic", font=font(57,800,True), fill=fg, anchor="ls")
    return base


@lru_cache(maxsize=2)
def canvas(index):
    _, chapter, shot, title, body, bg, accent = CUTS[index]
    cover, pair = shot == "cover", shot == "pair"
    base = backdrop(bg, accent, cover).copy()
    d = ImageDraw.Draw(base)
    fg = PAPER if bg == TEAL else INK
    if pair:
        d.rectangle((919, 0, 1075, HEIGHT), TOMATO)
    x = 94
    color = MINT if bg == TEAL else TEAL
    top = 266 if shot == "play" else 309
    if cover:
        top = 254
    letter(d, (x, top), chapter, font(29, 850), color)
    max_width = 772 if pair else 916 if cover else 905
    size = 150 if cover else 133
    while max(font(size, 800, True).getlength(s) for s in title.splitlines()) > max_width:
        size -= 2
    y = top + size + 2
    lines(d, x-5, y, title, font(size,800,True), fg, size-7)
    body_y = y+(len(title.splitlines())-1)*(size-7)+90
    lines(d, x, body_y, body, font(43), fg, 53)
    letter(d, (x, 999), "DEMO    /    FICTIONAL TRANSACTIONS", font(25, 800), fg, 2)
    d.line((x, 936, 822 if pair else 948, 936), fg, 2)
    return base


@lru_cache
def ad_levels():
    with wave.open(str(PILOT / "audio/side-b-15.wav"), "rb") as wav:
        data = array("h", wav.readframes(wav.getnframes()))
        if sys.byteorder == "big":
            data.byteswap()
    bins = len(data) // 77
    rms = [math.sqrt(sum(x*x for x in data[i:i+bins])/bins) for i in range(0, len(data), bins)]
    return [max(4, round(34 * x/max(rms))) for x in rms[:77]]


def frame(t):
    i = max(i for i, cut in enumerate(CUTS) if t >= cut[0])
    start, _, name, _, _, bg, _ = CUTS[i]
    end = CUTS[i+1][0] if i+1 < len(CUTS) else END
    image = canvas(i).copy()
    d = ImageDraw.Draw(image)
    fg = PAPER if bg == TEAL else INK
    progress = 94 + (728 if name == "pair" else 854)*t/END
    d.line((94, 936, progress, 936), MINT if bg == TEAL else TOMATO, 9)
    d.ellipse((progress-10, 926, progress+10, 946), fg)
    if name == "cover":
        # Pulses follow the 100 bpm score. The sleeve itself is the app's original SVG.
        letter(d, (1208, 997), "ORIGINAL TRACK    /    FLIP THE CUP", font(25,850), INK)
        for j in range(26):
            h = 5 + 21*(.5 + .5*math.sin(t*math.tau/.6+j*.97))**2
            d.rounded_rectangle((1100+j*31, 104-h, 1112+j*31, 104+h), 6, INK)
    elif name == "pair":
        phone(image, "wallet", 942, 435, 0)
        phone(image, "another", 1425, 435, 0)
    else:
        scroll = 0
        if name == "play":
            at = t - 9.6
            name = max((shot for stamp, shot in INFO["progress"] if stamp <= at),
                       default=INFO["progress"][0][1])
            words = next((words for sec, words in reversed(captions()) if sec <= at), captions()[0][1])
            for j, height in enumerate(ad_levels()):
                x = 95 + j*11
                d.rounded_rectangle((x, 609-height, x+6, 609+height), 3,
                                    TOMATO if j < at*77/15 else INK)
            letter(d, (94, 702), "SIDE B COFFEE   /   AD AUDIO", font(26,850), TEAL)
            lines(d, 94, 778, words, font(47,800), fg, 58)
        elif name == "entered":
            if t < 45:
                end = 45
            elif t < 47.4:
                name, end = "attest", 47.4
            else:
                name = "eligible"
        elif name == "dashboard":
            u = max(0, min(1, (t-63)/.5, (67.5-t)/.5))
            scroll = .318*(1-math.cos(math.pi*u))
        phone(image, name, 1264, 451, (t-end+.55)/.55, scroll)
    if i and t-start < .32 and i not in (3, 5, 8):
        # A moving cut separates steps without altering the captured screens.
        old = frame(round(start - 1/FPS, 4))
        x = round(WIDTH*(1-(1-(t-start)/.32)**3))
        image.paste(old.crop((x, 0, WIDTH, HEIGHT)), (x, 0))
        d.rectangle((x, 0, x+14, HEIGHT), TOMATO)
    return image


def movie(path):
    # Pre-roll and bed are six-bar phrases from the original music stem.
    audio = PILOT / "audio"
    mix = ("[1:a]asplit=2[a][b];"
           "[a]atrim=start=5.4:end=15,asetpts=PTS-STARTPTS,volume=1.3,"
           "afade=in:d=0.1,afade=out:st=9.45:d=0.15[head];"
           "[b]atrim=start=0.6:end=15,asetpts=PTS-STARTPTS,aloop=loop=3:size=635040,"
           "atrim=end=55.2,volume=1.3,afade=in:d=0.12,afade=out:st=53.9:d=1.3[bed];"
           "[head][2:a][bed]concat=n=3:v=0:a=1[track]")
    cmd = ["ffmpeg", "-nostdin", "-loglevel", "error", "-y",
           "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{WIDTH}x{HEIGHT}",
           "-r", str(FPS), "-i", "-", "-i", str(audio/"side-b-30-music.wav"),
           "-i", str(audio/"side-b-15.wav"), "-filter_complex", mix, "-map", "0:v",
           "-map", "[track]", "-c:v", "libx264", "-threads", "3", "-preset", "veryfast",
           "-crf", "17", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k",
           "-movflags", "+faststart", "-metadata", "title=Cryptomusic | Side B Coffee", str(path)]
    with sp.Popen(cmd, stdin=sp.PIPE) as ff:
        for n in range(round(END*FPS)):
            ff.stdin.write(frame(n/FPS).tobytes())
        ff.stdin.close()
        if ff.wait():
            raise RuntimeError("FFmpeg failed to encode the film")
    # Re-read the complete exported AAC stream, without trimming or supplying the
    # decoder with timing hints. Score the ID against the source only afterwards.
    mixed = WORK / "soundtrack.wav"
    sp.run(["ffmpeg", "-loglevel", "error", "-y", "-i", path, "-vn",
            "-ac", "1", "-ar", "44100", mixed], check=True)
    result = read(mixed)
    source = read(audio / "side-b-15.wav")
    assert result["id"] == source["id"]
    sources = [path, audio/"side-b-30-music.wav", audio/"side-b-15.wav", audio/"side-b-15.mp3"]
    manifest = {
        "full_soundtrack_decode": result,
        "ad_voice_cues": VOICE,
        "ffmpeg": sp.check_output(["ffmpeg", "-version"], text=True).splitlines()[0],
        "source_decode": source,
        "capture": {k: v for k, v in INFO.items() if k not in ("steps", "progress", "taps")},
        "cuts": [{"seconds": start, "title": title.replace("\n", " ")}
                 for start, _, _, title, *_ in CUTS],
        "sha256": {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in sources},
        "probe": json.loads(sp.check_output(["ffprobe", "-loglevel", "error", "-of", "json",
                                             "-show_entries", "stream=codec_name,width,height,duration,nb_frames",
                                             path])),
    }
    streams = manifest["probe"]["streams"]
    assert {s["codec_name"] for s in streams} == {"h264", "aac"}
    assert all(abs(float(s["duration"])-END) < .1 for s in streams)
    path.with_suffix(".json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    WORK = Path(sys.argv[1])
    INFO = json.loads((WORK / "shots.json").read_text())
    if "app_sha256" in INFO:
        for name, digest in INFO["app_sha256"].items():
            if name.startswith("pilot/audio/"):
                assert hashlib.sha256((PILOT.parent / name).read_bytes()).hexdigest() == digest, name
    artwork(WORK)
    for i, cut in enumerate(CUTS):
        frame(cut[0]+1).save(WORK / f"cut-{i:02}.jpg", quality=95)
    if "--stills" not in sys.argv:
        movie(WORK / "Cryptomusic.mp4")
