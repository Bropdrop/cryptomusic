"""Cut the recorded payment journey into a local-only, 84-second demonstration."""
from bisect import bisect_right
from functools import lru_cache
from pathlib import Path
import json
import math
import subprocess as sp
import sys
import textwrap
import wave

import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE=Path(__file__).resolve().parent
VENDOR=HERE.parents[1]/'pilot/static/vendor'
WORK=Path(sys.argv[1])
RUN=json.loads((WORK/'journey.json').read_text())
UI=json.loads((WORK/'scenes.json').read_text())
W,H,FPS,END=1920,1080,20,84
DARK='#171c21'
PAPER='#fbf7ee'
YELLOW='#ffc655'
CORAL='#ff673e'
TEAL='#005949'
MINT='#b6f2d3'
WIDTH=UI['viewport']['width']
PAY=27
with wave.open(str(WORK/'transfer.wav')) as stream:
    assert stream.getframerate()==44100 and stream.getnchannels()==1 and stream.getsampwidth()==2
    PCM=np.frombuffer(stream.readframes(stream.getnframes()),dtype='<i2')
assert len(PCM)==785862
BYTES=RUN['signal']['raw_bytes']
# Time, screen, chapter, headline, supporting copy
CUTS=[
    (0,'intro','LOCAL REHEARSAL','A payment\nin music.','Two browser wallets. One signed transfer. No real money.'),
    (3.6,'pair','01    WALLETS','Start with\ntwo wallets.','Two fresh profiles on a private test chain. Only the sender needs tokens and gas.'),
    (7.8,'request','02    RECEIVER','Share a\nrequest.','A QR gives the sender the destination, network and amount.'),
    (12.6,'send','03    SENDER','Check the\nrecipient.','The sender pastes the request read from the QR. Check the full address together.'),
    (17.4,'review','04    SENDER','Review\nbefore signing.','Send 1.000000 LAB-USDC. The wallet estimates the fee and caps the gas cost.'),
    (22.8,'signed','05    SENDER','Sign locally.','The wallet keeps its key. Anyone with the signed audio can relay this exact transfer.'),
    (27,'play','06    VIRTUAL MICROPHONE','Play the\nsignature.',f'The full {BYTES}-byte signed transaction travels in a 17.82-second phrase.'),
    (33,'play','06    VIRTUAL MICROPHONE','Listen in a\nsecond wallet.','Chromium feeds the exported WAV into the receiver’s microphone input. No speaker or phone is involved.'),
    (39,'play','06    VIRTUAL MICROPHONE','Wait for a\nvalid transfer.','The receiver checks the signature, network, token, destination and amount.'),
    (45,'verified','07    RECEIVER','Check first.\nThen submit.','The audio has arrived. The balances are unchanged. The receiver now submits to the local chain.'),
    (51,'finalized','08    LOCAL CHAIN','Read the\nreceipt.','Anvil mines the transfer and two more blocks. The wallet checks the receipt and local finality.'),
    (57,'replay','09    REPLAY','Same file.\nSame receipt.','Import the WAV again. The wallet recognizes the transaction hash. No second payment.'),
    (63,'after','10    BALANCES','Count the\ntransfer.','The sender holds four test tokens. The receiver holds one. The sender also paid the local gas fee.'),
    (69,'ledger','11    INDEPENDENT CHECK','Verify the\nledger.','A separate read of the local chain confirms one transfer and the same balances after replay.'),
    (78,'outro','LOCAL REHEARSAL','Signed once.\nSettled once.','This scripted run used a virtual microphone and local test tokens. Physical reception remains untested here.'),
]
TIMES=[s[0] for s in CUTS]
ACTUAL=[f[0] for f in UI['frames']]

@lru_cache(None)
def font(size,weight=550,display=False):
    file='bricolage-grotesque.woff2' if display else 'dm-sans.woff2'
    face=ImageFont.truetype(str(VENDOR/file),size)
    face.set_variation_by_axes([weight])
    return face

def write(d,x,y,s,size,c=PAPER,w=550,big=False,anchor='ls'):
    d.text((x,y),s,fill=c,font=font(size,w,big),anchor=anchor)

def logo(d,x,y,r):
    d.ellipse((x-r,y-r,x+r,y+r),CORAL)
    for i,h in enumerate((.2,.54,.27,.44,.21)):
        a=x+(i-2)*r*.29
        d.rounded_rectangle((a-r*.083,y-r*h-r*.083,a+r*.083,y+r*h+r*.083),r*.083,DARK)

@lru_cache(12)
def screen(name,width):
    raw=Image.open(WORK/'screens'/(name+'.png')).convert('RGB')
    return raw.resize((width,round(raw.height*width/raw.width)),Image.Resampling.LANCZOS)

@lru_cache(10)
def mask(w,h):
    layer=Image.new('L',(w,h))
    ImageDraw.Draw(layer).rounded_rectangle((0,0,w-1,h-1),30,255)
    return layer

def phone(canvas,name,cx,width,action=0):
    d=ImageDraw.Draw(canvas)
    capture=screen(name,width)
    x=cx-width//2
    y=(H-capture.height)//2
    h=capture.height
    for inset,colour in [(16,'#374047'),(13,'#0e1518'),(3,'#06090b')]:
        d.rounded_rectangle((x-inset,y-inset,x+width+inset-1,y+h+inset-1),inset+30,colour)
    canvas.paste(capture,(x,y),mask(width,h))
    if name in UI['taps'] and 0<action<1:
        px,py=UI['taps'][name]
        a,b=x+px*width/WIDTH,y+py*width/WIDTH
        r=8+27*action
        for colour,weight in [(DARK,9),(YELLOW,5)]:
            d.ellipse((a-r,b-r,a+r,b+r),outline=colour,width=weight)

def card(d):
    receipt=RUN['receipt']
    def cents(when,who):
        return f"{int(RUN[when][who]['units'])/1e6:.6f}"
    def eth(wei):
        whole, fraction=divmod(int(wei),10**18)
        return f'{whole}.{fraction:018d}'.rstrip('0')
    d.rounded_rectangle((928,128,1832,956),46,PAPER)
    write(d,992,223,'Read-only chain check',52,DARK,800,True)
    write(d,992,284,'ANVIL     /     CHAIN 31337     /     LAB-USDC',28,TEAL,850)
    for i,(a,b,c) in enumerate([
        ('Wallet','Before','After replay'),
        ('Sender',cents('before','sender'),cents('after_replay','sender')),
        ('Receiver',cents('before','receiver'),cents('after_replay','receiver')),
    ]):
        y=370+i*76
        for text,x,anchor in [(a,992,'ls'),(b,1455,'rs'),(c,1766,'rs')]:
            write(d,x,y,text,33 if i==0 else 40,TEAL if i==0 else DARK,770,False,anchor)
    d.line((990,564,1766,564),'#c8c6ba',3)
    for i,(a,b) in enumerate([
        ('Transfer events',str(receipt['transfer_logs'])),
        ('Block',str(receipt['receipt_block'])),
        ('Gas used',f"{receipt['gas_used']:,}"),
        ('Test ETH fee',eth(receipt['fee_wei'])),
    ]):
        y=630+i*60
        write(d,992,y,a,33,DARK,580)
        write(d,1766,y,b,34,DARK,800,False,'rs')
    h=receipt['hash']
    write(d,992,896,'Transaction    '+h[:16]+'…'+h[-14:],32,TEAL,760)

@lru_cache(3)
def base(i):
    start,name,chapter,title,body=CUTS[i]
    cover=name in ('intro','outro')
    duo=name in ('pair','play','after')
    canvas=Image.new('RGB',(W,H),DARK)
    d=ImageDraw.Draw(canvas)
    cx=1384
    if name!='ledger':
        radius=472 if cover else 422
        for j in range(8):
            r=radius+j*24
            if j==0:
                d.ellipse((cx-r,540-r,cx+r,540+r),TEAL)
            else:
                # Limit the rings to the right of the copy.
                d.arc((cx-r,540-r,cx+r,540+r),-139,139,'#27453f',5)
        for x,y in [(952,196),(1710,199),(1816,753),(1005,864)]:
            shape=[(x+(47 if j%2==0 else 13)*math.cos(j*math.pi/4),
                    y+(47 if j%2==0 else 13)*math.sin(j*math.pi/4)) for j in range(8)]
            d.polygon(shape,fill=YELLOW)
    logo(d,113,102,39)
    write(d,170,118,'Cryptomusic',47,PAPER,800,True)
    write(d,484,118,'Pay',47,MINT,800,True)
    write(d,82,270,chapter,26,YELLOW,850)
    size=139 if cover else 116
    while max(font(size,800,True).getlength(s) for s in title.splitlines())>787:
        size-=2
    last=0
    for n,line in enumerate(title.splitlines()):
        last=425+n*(size-3)
        write(d,76,last,line,size,PAPER,800,True)
    ft=font(39)
    for n in range(48,10,-1):
        lines=textwrap.wrap(body,n,break_on_hyphens=False)
        if max(ft.getlength(s) for s in lines)<760: break
    for j,s in enumerate(lines):
        write(d,82,last+83+j*50,s,39)
    write(d,82,966,'SCRIPTED DEMO    /    LOCAL ANVIL 31337',27,MINT,850)
    write(d,82,1011,'Virtual microphone   •   No real funds',30,PAPER,550)
    if name=='ledger': card(d)
    if duo:
        for text,c,clr in [('SENDER',1145,YELLOW),('RECEIVER',1624,MINT)]:
            write(d,c,63,text,26,clr,850,False,'ms')
    return canvas

def frame(t):
    i=bisect_right(TIMES,t)-1
    start,name= CUTS[i][:2]
    end=TIMES[i+1] if i+1<len(CUTS) else END
    canvas=base(i).copy()
    d=ImageDraw.Draw(canvas)
    p=(t-end+.5)*2
    x=82+545*t/END
    d.line((82,903,627,903),'#40514e',5)
    d.line((82,903,x,903),CORAL,9)
    d.ellipse((x-8,895,x+8,911),YELLOW)
    if name in ('intro','outro'):
        for n in range(34):
            angle=(n+.16*t)*math.pi/17
            h=381+16*math.cos(12*angle-t*2)
            d.ellipse((1377+h*math.sin(angle),533+h*math.cos(angle),1391+h*math.sin(angle),547+h*math.cos(angle)),MINT)
        logo(d,1384,540,316+6*math.cos(t*math.pi/.3))
    elif name in ('pair','after','play'):
        if name=='play':
            elapsed=t-PAY
            key=UI['frames'][max(0,bisect_right(ACTUAL,elapsed)-1)][1]
            left,right='s-'+key,'r-'+key
            # A moving window over the actual musical payment.
            pos=round(elapsed*44100)
            for j in range(73):
                n=pos+(j-36)*760
                h=2 if n<0 or n>=len(PCM) else 3+np.max(np.abs(PCM[n:n+760].astype(int)))*.00148
                a=82+j*10
                d.rounded_rectangle((a,832-h,a+6,832+h),3,CORAL if j<=36 else '#546362')
            d.line((445,777,445,886),YELLOW,4)
        else:
            left,right=('funded','receive') if name=='pair' else ('debited','credited')
        phone(canvas,left,1145,406)
        phone(canvas,right,1624,406,p)
    elif name!='ledger':
        phone(canvas,name,1384,454,p)
    if i and start<=t<start+.25 and name not in ('play','signed','send','finalized','replay'):
        prev=frame(round(start-.05,2))
        x=round(W*(1-(1-(t-start)/.25)**3))
        canvas.paste(prev.crop((x,0,W,H)),(x,0))
        d.rectangle((x,0,x+11,H),YELLOW)
    return canvas

def audio():
    # Original jazz-funk bed. No backing track or gain changes during the payment.
    rate=44100
    music=np.zeros(END*rate)
    rng=np.random.default_rng(3417)
    for i in range(END*10//3):
        pos=round(i*.3*rate)
        chord=([41,53,57,60,64],[40,52,55,59,62],[38,50,53,57,60],[43,53,57,59,62])[i//8%4]
        beat=i%8
        chunk=music[pos:pos+rate]
        t=np.arange(len(chunk))/rate
        if beat in [0,3,5]:
            chunk+=.19*np.sin(2*np.pi*(51*t+2*(1-np.exp(-40*t))))*np.exp(-19*t)
            h=chord[0]+(12 if beat==3 else (7 if beat==5 else 0))
            chunk+=.122*np.sin(2*np.pi*440*2**((h-69)/12)*t)*np.exp(-6*t)*np.minimum(1,65*t)
        if beat in [2,6]:
            chunk+=.035*rng.normal(size=len(chunk))*np.exp(-18*t)
        for key in (chord[1:] if beat in [0,3] else [chord[1+i%4]+12]):
            ang=2*np.pi*440*2**((key-69)/12)*t
            chunk+=(.042 if beat in [0,3] else .065)*(np.sin(ang)+.19*np.sin(ang*2.003))*np.exp(-5*t)*np.minimum(1,110*t)
    start=PAY*rate
    stop=start+len(PCM)
    music[:rate]*=np.linspace(0,1,rate)
    music[start-rate:start]*=np.linspace(1,0,rate)
    music[stop:stop+rate]*=np.linspace(0,1,rate)
    music[-rate*2:]*=np.linspace(1,0,rate*2)
    samples=np.rint(np.clip(music,-1,1)*32767).astype('<i2')
    samples[start:stop]=PCM
    with wave.open(str(WORK/'music.wav'),'wb') as w:
        w.setparams((1,2,rate,0,'NONE','not compressed'))
        w.writeframes(samples.tobytes())

for i,row in enumerate(CUTS):
    frame(row[0]+1).resize((800,450)).save(WORK/f'cut-{i:02}.jpg',quality=95)
if '--stills' not in sys.argv:
    audio()
    with sp.Popen(['ffmpeg','-y','-v','error','-f','rawvideo','-pix_fmt','rgb24','-s','1920x1080',
        '-r',str(FPS),'-i','-','-i',WORK/'music.wav','-c:v','libx264','-threads','3','-crf','16',
        '-preset','veryfast','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-movflags','+faststart',
        '-metadata','title=Cryptomusic Pay | Local rehearsal',WORK/'Pay.mp4'],stdin=sp.PIPE) as ff:
        for n in range(FPS*END):
            ff.stdin.write(frame(n/FPS).tobytes())
        ff.stdin.close()
        if ff.wait():
            raise RuntimeError('Film export failed')
    sp.run(['node',HERE/'check.mjs',WORK,'--write'],check=True)
