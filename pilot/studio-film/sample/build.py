"""Original Luna Cinema creative. No campaign code is embedded here."""
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.signal import resample_poly
from scipy.io import wavfile

HERE = Path(__file__).resolve().parent
SR = 44100
SECONDS = 8.4
INK, PINK, GOLD, PAPER = '#241e4b', '#ff788d', '#ffd377', '#fff5df'


def audio():
    track = np.zeros(round(SR*SECONDS))
    for index, chord in enumerate([(38,50,57,62,66,73), (35,47,54,59,62,69),
                                   (31,43,55,59,62,69), (33,45,52,57,61,71),
                                   (38,50,54,57,66,74)]):
        for j, midi in enumerate(chord):
            start = round((1.8*index + j*.078)*SR)
            section = track[start:start+round(1.95*SR)]
            t = np.arange(len(section))/SR
            phase = 2*np.pi*440*2**((midi-69)/12)*t
            tone = (np.sin(phase) + .28*np.sin(phase*2.002) + .16*np.sin(phase*3.98))
            env = np.minimum(1,t/.018)*np.exp(-t*(2.2+j*.45))
            section += .10*env*tone
    track *= 1.6
    rate, data = wavfile.read(HERE/'voices/luna.wav')
    voice = resample_poly(data.astype(float), SR, rate)
    start = round(.35*SR)
    assert start + len(voice) < len(track)
    track[start:start+len(voice)] += .82*voice/np.max(np.abs(voice))
    track[-2205:] *= np.linspace(1,0,2205)
    wavfile.write(HERE/'luna.wav', SR, (track*29200/np.max(np.abs(track))).astype('<i2'))


def logo():
    base = Image.new('RGB', (1536,1536), INK)
    d = ImageDraw.Draw(base)
    d.ellipse((387,105,1137,855), GOLD)
    d.ellipse((565,30,1165,630), INK)
    for x,y,r,color in [(980,295,151,PINK),(725,400,72,PAPER),
                         (1203,596,51,PAPER),(307,236,49,PAPER)]:
        d.polygon([(x,y-r),(x+r*.24,y-r*.27),(x+r,y),(x+r*.24,y+r*.27),
                   (x,y+r),(x-r*.24,y+r*.27),(x-r,y),(x-r*.24,y-r*.27)],color)
    font = HERE.parents[1] / 'static/vendor/bricolage-grotesque.woff2'
    for title, y, size, color in [('LUNA',1198,430,PAPER),('C I N E M A',1400,168,PINK)]:
        d.text((768,y),title,font=ImageFont.truetype(str(font),size),anchor='ms',fill=color)
    base.resize((512,512),Image.Resampling.LANCZOS).save(HERE/'luna.png')


def artwork():
    """Screen-width art with a centre-safe bucket and an illustrated night sky."""
    base = Image.new('RGB', (2400,1500), INK)
    d = ImageDraw.Draw(base)
    dark, blush = '#171530', '#ea4469'
    for i in range(0, 18, 2):
        d.pieslice((-560,-744,2960,2776), i*20+8, i*20+27, '#302962')
    d.ellipse((592,80,1808,1296), GOLD)
    d.ellipse((790,2,1800,1012), INK)
    for x, y, r, col in [(1555,247,145,PINK), (594,358,82,PAPER), (1874,657,135,GOLD),
                          (437,958,110,PINK), (1910,1179,54,PAPER), (296,376,46,GOLD),
                          (1117,289,69,PAPER), (1740,1038,73,GOLD), (2118,512,41,PINK)]:
        d.polygon([(x,y-r),(x+r*.22,y-r*.25),(x+r,y),(x+r*.22,y+r*.25),
                   (x,y+r),(x-r*.22,y+r*.25),(x-r,y),(x-r*.22,y-r*.25)], col)
    d.ellipse((580,1277,1820,1397), dark)

    def kernel(x,y,r):
        for inflate,color in [(14,dark),(0,PAPER)]:
            for dx,dy in [(-.56,.1),(.52,.12),(.07,-.5),(-.03,.48)]:
                a,b=x+dx*r,y+dy*r
                d.ellipse((a-r*.76-inflate,b-r*.79-inflate,a+r*.76+inflate,b+r*.79+inflate), color)
        d.arc((x-r*.65, y-r*.7, x+r*.2,y+r*.33),282,393,GOLD,11)
        d.arc((x-r*.09, y-r*.15,x+r*.70,y+r*.75),150,251,GOLD,11)
    for args in [(438,594,67),(1724,420,58),(2050,995,66),(860,320,44),
                 (1059,526,115),(1258,466,130),(1453,526,99),(904,613,111),
                 (1147,626,115),(1366,650,130),(1519,640,104)]:
        kernel(*args)
    d.polygon([(755,721),(1645,721),(1494,1321),(906,1321)],dark)
    d.polygon([(784,721),(1616,721),(1474,1298),(926,1298)],PINK)
    for i in [1,3,5]:
        d.polygon([(784+i*119,721),(903+i*119,721),(1004+i*78,1298),
                   (926+i*78,1298)],PAPER)
    d.rounded_rectangle((730,680,1670,800),45,blush,dark,19)
    d.rounded_rectangle((771,709,1618,744),15,PINK)
    d.ellipse((1030,853,1370,1193),INK,dark,14)
    d.ellipse((1096,908,1304,1116),GOLD)
    d.ellipse((1166,881,1336,1051),INK)
    d.polygon([(1261,914),(1278,955),(1320,968),(1278,980),(1261,1021),
               (1244,980),(1202,968),(1244,955)],PINK)
    base.resize((1200,750),Image.Resampling.LANCZOS).save(HERE/'popcorn.png')


if __name__ == '__main__':
    logo()
    artwork()
    audio()
