// Independently inspect the encoded streams and read the fictional wallet QR from the pixels.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import jsQR from 'jsqr'
import {PNG} from 'pngjs'

const path = process.argv[2] || fileURLToPath(new URL('.', import.meta.url))
const read = name => readFileSync(join(path, name))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const session = JSON.parse(read('acceptance.json'))
const exportInfo = JSON.parse(read('Studio.json'))
const film = join(path, 'Studio.mp4')
assert.equal(sha(read('Studio.mp4')), exportInfo.movie_sha256)
assert.equal(exportInfo.extracted_ad_check.recovered_id, session.campaign_id)
for (const stream of exportInfo.streams) assert(Math.abs(+stream.duration - 97.8) < 0.1)
execFileSync('ffmpeg', ['-v','error','-xerror','-i',film,'-f','null','-'])
const png = execFileSync('ffmpeg', [
  '-loglevel','error','-ss','72','-i',film,'-frames:v','1',
  '-vf','crop=500:1080:1210:0','-f','image2pipe','-c:v','png','-'
], {maxBuffer: 3_000_000})
const {data,width,height} = PNG.sync.read(png)
const qr = jsQR(new Uint8ClampedArray(data), width, height)
assert(qr && sha(qr.data) === session.wallet_demo_code_sha256)
console.log('Encoded media check passed. The QR at 72 seconds matches the redeemed demonstration code.')
