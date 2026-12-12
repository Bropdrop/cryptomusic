"""Create and verify an 88.2 s pitch cut using only the recorded 97.8 s Studio film."""
from argparse import ArgumentParser
from hashlib import sha256
import json
from pathlib import Path
import subprocess as sp
import sys
import tempfile

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
from pilot.studio_audio import verify


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def probe(movie):
    return json.loads(sp.check_output([
        'ffprobe', '-v', 'error', '-of', 'json', '-show_entries',
        'stream=codec_name,width,height,duration,nb_frames', movie
    ]))['streams']


def render(source, target):
    # 42s -> 36s, then 23.4s unchanged, then 32.4s -> 28.8s.
    # Exact frame and sample numbers keep the complete ad at its original speed.
    graph = ';'.join([
        '[0:v]trim=end_frame=840,setpts=(PTS-STARTPTS)*6/7,fps=20[v0]',
        '[0:v]trim=start_frame=840:end_frame=1308,setpts=PTS-STARTPTS[v1]',
        '[0:v]trim=start_frame=1308:end_frame=1956,setpts=(PTS-STARTPTS)*8/9,fps=20[v2]',
        '[v0][v1][v2]concat=n=3:v=1:a=0[v]',
        '[0:a]atrim=end_sample=1852200,asetpts=PTS-STARTPTS,atempo=7/6,'
        'apad=whole_len=1587600,atrim=end_sample=1587600[a0]',
        '[0:a]atrim=start_sample=1852200:end_sample=2884140,asetpts=PTS-STARTPTS[a1]',
        '[0:a]atrim=start_sample=2884140,asetpts=PTS-STARTPTS,atempo=9/8,'
        'apad=whole_len=1270080,atrim=end_sample=1270080[a2]',
        '[a0][a1][a2]concat=n=3:v=0:a=1[a]',
    ])
    sp.run(['ffmpeg','-y','-nostdin','-v','error','-threads','2','-i',source,
            '-filter_complex_threads','2','-filter_complex',graph,
            '-map','[v]','-map','[a]','-r','20','-c:v','libx264','-threads','3',
            '-preset','veryfast','-crf','15','-pix_fmt','yuv420p','-c:a','aac','-b:a','160k',
            '-movflags','+faststart','-metadata','title=Cryptomusic Studio | Luna Cinema pitch',target],
           check=True)


def check(work, source, movie):
    streams = probe(movie)
    assert [s['codec_name'] for s in streams] == ['h264','aac']
    assert int(streams[0]['nb_frames']) == 1764
    assert all(abs(float(s['duration']) - 88.2) < .01 for s in streams)
    with tempfile.TemporaryDirectory() as folder:
        clip = Path(folder) / 'ad.wav'
        sp.run(['ffmpeg','-v','error','-ss','36','-i',movie,
                '-t','23.4','-vn','-ar','44100','-ac','1',clip], check=True)
        recovered = verify(clip.read_bytes())
    assert recovered['passed'] and recovered['samples'] == 1031940
    assert recovered['recovered_id'] == json.loads((work/'acceptance.json').read_text())['campaign_id']
    # Check the full commercial at zero time offset, including the part before the payload.
    def audio(file, start):
        data = sp.check_output(['ffmpeg','-v','error','-ss',str(start),'-i',file,'-vn',
                                '-t','23.4','-ar','44100','-ac','1','-f','f32le','-'])
        return np.frombuffer(data,dtype='<f4')
    original, edit = audio(source,42), audio(movie,36)
    assert original.size == edit.size == 1031940
    correlation = float(np.corrcoef(original,edit)[0,1])
    assert correlation > .99
    return dict(movie_sha256=digest(movie), source_sha256=digest(source),
                acceptance_sha256=digest(work/'acceptance.json'),
                source_ad_segment_seconds=[42, 65.4], ad_segment_seconds=[36, 59.4],
                ad_correlation_at_zero_lag=correlation,
                extracted_ad_check=recovered, streams=streams)


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path, help='Folder containing Studio.mp4, Studio.json and acceptance.json')
    parser.add_argument('--check', action='store_true', help='Verify existing pitch cut without writing files')
    args = parser.parse_args()
    work = args.folder.resolve()
    source, movie, report = work/'Studio.mp4', work/'Brief.mp4', work/'Brief.json'
    assert digest(source) == json.loads((work/'Studio.json').read_text())['movie_sha256']
    if not args.check:
        render(source, movie)
    actual = check(work, source, movie)
    if args.check:
        recorded = json.loads(report.read_text())
        for key in ('movie_sha256','source_sha256','acceptance_sha256','streams'):
            assert actual[key] == recorded[key]
        assert actual['extracted_ad_check']['recovered_id'] == recorded['extracted_ad_check']['recovered_id']
    else:
        report.write_text(json.dumps(actual, indent=2) + '\n')
    sp.run(['node', HERE/'check-video.mjs', '--brief', work], check=True)
