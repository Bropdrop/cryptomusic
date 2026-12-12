"""Edit the completed Studio browser run into a digital walkthrough."""
from functools import lru_cache
import hashlib
import json
import math
from pathlib import Path
import subprocess as sp
import sys
import textwrap

import numpy as np
from PIL import Image, ImageDraw
from scipy.io import wavfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
from pilot.film import render as art
from pilot.film.render import font, letter, lines, screen_mask
from pilot.studio_audio import verify

WIDTH, HEIGHT, FPS, END = 1920, 1080, 20, 97.8
AD_START = 42
INK, PINK, GOLD, PAPER = '#241e4b', '#ff788d', '#ffd377', '#fff5df'
DESKTOP = {'studio', 'terms', 'assets', 'preview', 'checks', 'approve', 'release', 'results'}
# Start, capture name, chapter, headline and supporting copy.
SCENES = [
    (0, 'intro', 'LUNA CINEMA', 'Turn a spot\ninto an offer.', 'From a cinema ad to a coupon at the till.'),
    (4.8, 'studio', '01    STUDIO', 'Start a\ncampaign.', 'A cinema manager opens Studio in a fresh browser. No coding required.'),
    (8.4, 'terms', '02    OFFER', 'Set the\nlimits.', 'Free small popcorn with an adult ticket. Two locations, 40 coupons and a CAD 200 cap.'),
    (14.4, 'assets', '03    CREATIVE', 'Bring\nyour ad.', 'Add the cinema’s 8.4-second recording, logo and artwork. Confirm permission to use them.'),
    (20.4, 'preview', '04    PREVIEW', 'Hear the\nnew cut.', 'Studio adds a 15-second musical invitation after the original spot.'),
    (24, 'checks', '05    CHECKS', 'Check the\nexports.', 'Both files pass digital decoding. Phone and distribution checks remain open.'),
    (28.8, 'approve', '06    REVIEW', 'Sign off.', 'Review the terms and approve a limited evaluation release.'),
    (32.4, 'release', '07    RELEASE', 'Get the\nfiles.', 'Download the checked creative and the customer access link.'),
    (37.2, 'listener', '08    CUSTOMER', 'Open the\nlistener.', 'A second browser opens Luna’s page. In the field, tap Listen before an external speaker plays the ad.'),
    (42, 'play', '09    DIGITAL INJECTION', 'Luna’s spot.', 'The listener plays the released MP3 directly. The microphone stays off.'),
    (50.4, 'play', '09    DIGITAL INJECTION', 'The musical\ninvitation.', 'A public code points to the offer. The service checks it.'),
    (60.9, 'play', '09    DIGITAL INJECTION', 'Check the\nterms.', 'The customer reviews the deal before reserving a coupon.'),
    (65.4, 'offer', '10    CUSTOMER', 'Offer found.', 'Check where the offer applies, what to buy and how long the reservation lasts.'),
    (70.2, 'wallet', '11    CUSTOMER', 'A coupon to\npresent.', 'Claiming holds a small popcorn and CAD 5 of discount for this session.'),
    (75, 'till', '12    MERCHANT', 'At Riverside.', 'Staff enter the wallet code for an online validity check.'),
    (78.6, 'attested', '12    MERCHANT', 'Confirm\nthe ticket.', 'The merchant attests to a fictional adult ticket purchase.'),
    (82.2, 'redeemed', '12    MERCHANT', 'Redeemed.', 'The service records the redemption and settles CAD 5.'),
    (86.4, 'results', '13    RESULTS', 'See the\nresult.', 'One redemption. 39 coupons left. CAD 195 still available in Luna’s budget.'),
    (93, 'outro', 'LUNA CINEMA', 'Ready to\nfield-test.', 'Human usability, physical capture and distribution trials are still pending.'),
]
CAPTIONS = [(0, 'At Luna Cinema, get a free small popcorn with an adult ticket.'),
            (4.2, 'Tap Listen, then claim your coupon.'),
            (8.4, 'Open the offer page, tap Listen, and catch your coupon!'),
            (14, ''), (18.9, 'Review the terms, then tap Claim.')]


def fitted(draw, x, y, title, width, maximum, color):
    size = maximum
    while any(font(size, 800, True).getlength(line) > width for line in title.splitlines()):
        size -= 2
    lines(draw, x, y, title, font(size,800,True), color, size-4)
    return y+(len(title.splitlines())-1)*(size-4)


def wrapped(draw, x, y, body, width, size, color, weight=550):
    face = font(size, weight)
    for n in range(56, 10, -1):
        text = textwrap.fill(body, n, break_on_hyphens=False)
        if all(face.getlength(line) <= width for line in text.splitlines()):
            break
    lines(draw, x, y, text, face, color, round(size*1.26))


@lru_cache
def poster():
    return Image.open(HERE / 'sample/popcorn.png').convert('RGB')


@lru_cache(maxsize=3)
def layout(index):
    _, shot, chapter, title, body = SCENES[index]
    desktop = shot in DESKTOP
    cover = shot in ('intro', 'outro')
    image = Image.new('RGB', (WIDTH,HEIGHT), INK)
    d = ImageDraw.Draw(image)
    if cover:
        artboard = poster().resize((1060,663), Image.Resampling.LANCZOS)
        image.paste(artboard, (879,207))
        for x in range(926, 1885, 66):
            for y in [161, 898]:
                d.rounded_rectangle((x,y,x+34,y+21),4,GOLD)
    elif not desktop:
        artboard = poster().resize((1730,1080), Image.Resampling.LANCZOS)
        image.paste(artboard, (616,0))
        d.rectangle((0,0,985,1080),INK)
    image.paste(art.art("mark"), (67,63), art.art("mark"))
    d.text((155,117), 'Cryptomusic Studio', fill=PAPER, font=font(41,800,True), anchor="ls")
    letter(d, (74,264), chapter, font(25,850), GOLD)
    w = 490 if desktop else 791
    y = fitted(d, 68, 402, title, w, 91 if desktop else 125, PAPER)
    wrapped(d,74,y+88,body,w,36 if desktop else 41,PAPER)
    d.text((74,965), 'AUTOMATED DEMO', fill=GOLD, font=font(25,850), anchor="ls")
    d.text((74,1005), 'Fictional business and purchases', fill=PAPER, font=font(26,550), anchor='ls')
    if desktop:
        source = art.still(shot,1240,0)
        x = 609
        top = (HEIGHT-source.height)//2
        d.rounded_rectangle((x-8,top-8,x+1247,top+source.height+7),26, '#554980')
        image.paste(source,(x,top),screen_mask(1240,source.height,20))
    return image


@lru_cache
def signal():
    _, pcm = wavfile.read(WORK / "ad.wav")
    values = pcm.astype(float) / 32768.
    rms = np.sqrt(np.mean(np.square(values.reshape(98, -1)), axis=1))
    return np.maximum(3, np.rint(30*rms/rms.max())).astype(int)


def frame(t):
    i = max(j for j,row in enumerate(SCENES) if row[0]<=t)
    start, name, *_ = SCENES[i]
    end = SCENES[i+1][0] if i+1<len(SCENES) else END
    image = layout(i).copy()
    d = ImageDraw.Draw(image)
    p = (t-end+.5)/.5
    x = 74 + 426*t/END
    d.line((74,906,500,906), '#6b608d', 3)
    d.line((74,906,x,906), PINK, 8)
    d.ellipse((x-9,897,x+9,915), GOLD)
    if name in ('intro','outro'):
        for j in range(38):
            height = 7+18*math.sin(t*math.pi/.6 + j*.32)**2
            d.rounded_rectangle((74+j*17,797-height,81+j*17,797+height),4,PINK)
    elif name in DESKTOP:
        if 0 < p < 1 and name in art.INFO["taps"]:
            x, y = art.INFO['taps'][name]
            x = 609+x*1240/1200
            y = (HEIGHT - art.still(name,1240,0).height)//2+y*1240/1200
            r = 9 + p*25
            d.ellipse((x-r,y-r,x+r,y+r), outline=INK, width=8)
            d.ellipse((x-r,y-r,x+r,y+r), outline=GOLD, width=5)
    else:
        if name == 'play':
            at = t - AD_START
            name = next((key for stamp,key in reversed(art.INFO['progress']) if stamp <= at),
                        art.INFO['progress'][0][1])
            words = next((line for sec,line in reversed(CAPTIONS) if sec<=at), '')
            if words:
                wrapped(d,74,743,'“'+words+'”',820,39,GOLD,750)
            for j, level in enumerate(signal()):
                left = 74+j*8
                d.rounded_rectangle((left,844-level,left+4,844+level), 2,
                                    PINK if j < at*98/23.4 else '#716998')
        art.phone(image,name,1237,458,p)
    if i and t-start < .3 and SCENES[i][1] not in ('play', 'wallet', 'attested','redeemed'):
        old = frame(round(start - 1/FPS, 3))
        u = 1 - (1-(t-start)/.3)**3
        x = round(WIDTH*u)
        image.paste(old.crop((x,0,WIDTH,HEIGHT)),(x,0))
        d.rectangle((x,0,x+12,HEIGHT),GOLD)
    return image


def soundtrack():
    sr, ad = wavfile.read(WORK / 'ad.wav')
    assert sr == 44100 and len(ad) == round(23.4*sr)
    bed = np.zeros(round(END*sr))
    # Original underscore. Leave the entire downloaded advertisement untouched.
    for i in range(math.ceil(END/2.4)):
        root, chord = [(38,[57,62,66,73]),(35,[54,59,62,69]),
                       (31,[55,59,62,69]),(33,[52,57,61,71])][i%4]
        for beat in range(8):
            midi = ([root] + chord + [root+12,chord[1],chord[2]])[beat]
            start = round((i*2.4 + beat*.3)*sr)
            view = bed[start:start+2*sr]
            t = np.arange(len(view))/sr
            phase = 2*np.pi*440*2**((midi-69)/12)*t
            view += (.14 if beat in (0,5) else .115)*np.exp(-3.7*t)*np.minimum(1,t/.018)*(
                np.sin(phase)+.25*np.sin(phase*2.005)+.08*np.sin(phase*3.98))
            if beat in (0,4):
                view += .16*np.sin(2*np.pi*(54*t+1.7*(1-np.exp(-55*t))))*np.exp(-19*t)
    start = round(AD_START*sr)
    stop = start + len(ad)
    bed[:sr] *= np.linspace(0,1,sr)
    bed[start-sr:start] *= np.linspace(1,0,sr)
    bed[stop:stop+sr] *= np.linspace(0,1,sr)
    bed[-2*sr:] *= np.linspace(1,0,2*sr)
    mixed = np.rint(bed*32767).astype('<i2')
    mixed[start:stop] = ad
    wavfile.write(WORK / 'mix.wav', sr, mixed)


def export():
    soundtrack()
    target = WORK / 'Studio.mp4'
    cmd = ['ffmpeg','-nostdin','-y','-v','error','-f','rawvideo','-pix_fmt','rgb24',
           '-s','1920x1080','-r',str(FPS),'-i','-','-i',str(WORK/'mix.wav'),
           '-c:v','libx264','-threads','3','-preset','veryfast','-crf','17','-pix_fmt','yuv420p',
           '-c:a','aac','-b:a','160k','-movflags','+faststart','-metadata',
           'title=Cryptomusic Studio | Luna Cinema',str(target)]
    with sp.Popen(cmd, stdin=sp.PIPE) as ff:
        for n in range(round(FPS*END)):
            ff.stdin.write(frame(n/FPS).tobytes())
        ff.stdin.close()
        if ff.wait():
            raise RuntimeError("Encoding failed")
    clip = WORK / "movie-ad.wav"
    sp.run(['ffmpeg','-y','-v','error','-ss',str(AD_START),'-i',target,
            '-t','23.4','-vn','-ar','44100','-ac','1',clip], check=True)
    checked = verify(clip.read_bytes())
    assert checked['recovered_id'] == json.loads((WORK/'acceptance.json').read_text())['campaign_id']
    info = dict(movie_sha256=hashlib.sha256(target.read_bytes()).hexdigest(),
                ad_segment_seconds=[42,65.4], extracted_ad_check=checked,
                streams=json.loads(sp.check_output(['ffprobe','-v','error','-of','json',
                    '-show_entries','stream=codec_name,width,height,duration,nb_frames',target]))['streams'])
    (WORK/'Studio.json').write_text(json.dumps(info, indent=2)+'\n')


if __name__ == "__main__":
    WORK = art.WORK = Path(sys.argv[1])
    art.INFO = json.loads((WORK/'shots.json').read_text())
    art.INFO['viewport'] = {'width':394, 'height':828}
    art.artwork(WORK)
    for i,row in enumerate(SCENES):
        frame(row[0]+1).resize((800,450)).save(WORK/f'cut-{i:02}.jpg',quality=95)
    if '--stills' not in sys.argv:
        export()
