// Independent checks of the exported, AAC-encoded short film.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {sha,readQR,readSignal} from './media.mjs'

const path = process.argv[2] || fileURLToPath(new URL('.', import.meta.url))
const read = name => readFileSync(join(path,name))
const report = JSON.parse(read('journey.json'))
const film = join(path,'Pay.mp4')
const streams = JSON.parse(execFileSync('ffprobe',['-v','error','-of','json',
  '-show_entries','stream=codec_name,width,height,duration,nb_frames',film])).streams
assert.equal(streams.length,2)
for(const stream of streams) assert.equal(+stream.duration,84)
assert.equal(streams[0].width,1920)
assert.equal(streams[0].height,1080)
execFileSync('ffmpeg',['-v','error','-xerror','-threads','2','-i',film,'-f','null','-'])
const video=read('Pay.mp4')
const signal=execFileSync('ffmpeg',['-v','error','-ss','27','-i',film,'-t','17.82',
  '-vn','-ar','44100','-ac','1','-f','wav','pipe:1'],{maxBuffer:2500000})
const recovered=readSignal(signal)
assert.equal(recovered.raw_bytes,report.signal.raw_bytes)
assert.equal(recovered.hash,report.receipt.hash)
assert.equal(recovered.sha256,report.signal.sha256)
assert.equal(report.submissions[0].raw_sha256,recovered.sha256)
assert.equal(report.submissions.length,1)
assert.deepEqual(report.after,report.after_replay)
const frame=execFileSync('ffmpeg',['-loglevel','error','-ss','10','-i',film,'-frames:v','1',
  '-vf','crop=540:1040:1110:20','-f','image2pipe','-c:v','png','-'],{maxBuffer:3000000})
const qr=readQR(frame)
assert(qr && sha(qr)===report.request.sha256)
const result = {movie_sha256:sha(video),report_sha256:sha(read('journey.json')),
  streams,signal_at_seconds:27,extracted_signal:recovered,request_qr_at_seconds:10,request_qr_matches:true}
if (process.argv.includes('--write')) writeFileSync(join(path,'Pay.json'),JSON.stringify(result,null,2)+'\n')
else assert.deepEqual(result,JSON.parse(read('Pay.json')))
console.log('Encoded media verified. The audible payload, receipt, submission hash and request QR match the browser run.')
