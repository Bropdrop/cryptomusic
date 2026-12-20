// Read the final movie back from disk. No RPC calls and no signing keys.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {keccak256} from 'ethers'
import jsQR from 'jsqr'
import {PNG} from 'pngjs'
import {decode} from '../../pay/src/sound.js'
import {sha, wavBytes} from '../test/journey/media.mjs'
import {invoice, approval, status} from '../test/journey/observe.mjs'

const here = fileURLToPath(new URL('.',import.meta.url))
const args = process.argv.slice(2)
const build = args[0] === '--build'
assert([0,2].includes(args.length) && !build || build && args.length === 3,
  'Pass [--build CAPTURE_DIR | RUN_JSON] EDIT_DIR or no arguments for the published check.')
const out = args.at(-1) || here
const source = build ? join(args[1],'run.json') : args[0] || join(here,'../results/journey.json')
const raw = readFileSync(source)
const run = JSON.parse(raw)
const movie = join(out,'Pocket-Change.mp4')
const manifest = join(out,'film.json')
const recorded = build ? null : JSON.parse(readFileSync(manifest))
const ffmpeg = (...opts) => execFileSync('ffmpeg',['-v','error','-threads','2',...opts],
  {maxBuffer:8_000_000})
const probed = JSON.parse(execFileSync('ffprobe',['-v','error','-of','json','-show_entries',
  'stream=codec_name,width,height,duration,nb_frames,sample_rate,channels',movie]))
const [video,audio] = probed.streams
assert.deepEqual([video.codec_name,video.width,video.height,+video.duration,+video.nb_frames],
  ['h264',1920,1080,87,1740])
assert.deepEqual([audio.codec_name,+audio.sample_rate,audio.channels],['aac',44100,1])
assert(Math.abs(+audio.duration - 87) < .05)
ffmpeg('-xerror','-i',movie,'-f','null','-')

// Extract audio before consulting any expected bytes. The soundtrack uses ordinary AAC.
const wave = ffmpeg('-ss','25','-i',movie,'-t','17.82','-vn','-ar','44100','-ac','1','-f','f32le','pipe:1')
assert.equal(wave.length,785862 * 4)
const samples = new Float32Array(wave.buffer.slice(wave.byteOffset,wave.byteOffset + wave.byteLength))
const signal = decode(samples,44100)
assert(signal,'No complete authorization in the final soundtrack')
const recovered = Buffer.from(signal)
assert.equal(recovered.length,121)

function phoneQR(second,left) {
  const image = ffmpeg('-ss',String(second),'-i',movie,'-vf','crop=414:896:'+left+':118',
    '-frames:v','1','-f','image2pipe','-c:v','png','pipe:1')
  const {data,width,height} = PNG.sync.read(image)
  const result = jsQR(new Uint8ClampedArray(data),width,height)
  assert(result && /^PC1\.[A-Za-z0-9_-]+$/.test(result.data),'No usable QR at second '+second)
  return Buffer.from(result.data.slice(4),'base64url')
}

const input = {request:[11,1402],authorization:[45,872],status:[68,1402]}
const packets = {}, frames = {}
for (const [name,[second,left]] of Object.entries(input)) {
  const packet = packets[name] = phoneQR(second,left)
  const expected = run.media[name]
  assert.equal(packet.length,expected.bytes)
  assert.equal(sha(packet),expected.sha256)
  if (build) {
    const wav = readFileSync(join(args[1],name+'.wav'))
    assert.equal(sha(wav),expected.wavSha256)
    assert(packet.equals(wavBytes(wav)),name+' WAV and MP4 QR differ')
  }
  frames[name] = {second,bytes:packet.length,packetSHA256:sha(packet),sourceWavSHA256:expected.wavSha256}
}
assert(recovered.equals(packets.authorization),'MP4 audio and MP4 QR differ')
const {observer:o,rpc,offlineReceipt,verifiedReceipt} = run
const order = invoice(packets.request,o.merchant)
assert.deepEqual(order,run.invoice)
const auth = approval(recovered,order,o.payer)
assert.equal(auth.id,run.authorization.id)
assert.equal(auth.nonce,run.authorization.nonce)
assert.equal(keccak256(auth.input),run.authorization.calldataDigest)
const receipt = status(packets.status,order,auth,o.hash)
assert.deepEqual(receipt,run.report)
assert.equal(receipt.feeWei,o.feeWei)

// Confirm that the edit has the stated boundaries and outcome in its companion trace.
assert(run.passed && run.noExternalHttp && run.virtual.recovered && run.chainId === 31337)
assert.equal(run.firstCompletedAuthorization,'Chromium file-backed microphone')
assert.equal(run.firstStatusSource,'QR image')
assert.equal(run.virtual.sourceSha256,run.media.authorization.wavSha256)
assert.deepEqual(rpc.payerOfflineMethods,[])
assert(rpc.payerReconnectMethods.includes('eth_getTransactionReceipt'))
assert.equal(rpc.broadcasts.length,1)
const [tx] = rpc.broadcasts
assert(tx.savedBeforeSending && tx.accepted && tx.droppedReply && tx.hash === o.hash)
assert.equal(offlineReceipt.provenance,'merchant report only')
assert.equal(offlineReceipt.networkObservations.length,0)
assert.equal(verifiedReceipt.provenance,'local network check')
assert.equal(verifiedReceipt.networkObservations[0].hash,o.hash)
assert.deepEqual(verifiedReceipt.merchantReported,offlineReceipt.merchantReported)
assert(o.canonical && o.authorizationUsed && o.transferEvents === 1 && o.receiptStatus === 1)
assert(o.calldataMatches && o.amount === '1000000' && o.finalizedBlock >= o.block)
assert(run.replay.sameAuthorization && run.replay.unchangedBalancesAndNonces)
for (const [role,delta] of [['payer',-1000000],['merchant',1000000]]) {
  const before = +run.before[role].units, after = +run.after[role].units
  assert(before % 1e6 === 0 && after-before === delta)
}

const evidence = {
  scope:run.scope, sourceCommit:run.checkout || null, chromium:run.chromium,
  journeySHA256:sha(raw), movieSHA256:sha(readFileSync(movie)), durationSeconds:87, frames:1740,
  format:'1920×1080 H.264, 20 fps, mono 44100 Hz AAC', fullStreamDecode:true,
  audio:{startSeconds:25,endSeconds:42.82,samples:samples.length,
    authorizationBytes:recovered.length,packetSHA256:sha(recovered),matchesFilmQR:true},
  qrFromMovie:frames, verifiedSignatures:['merchant request','payer authorization','merchant report'],
  requestId:order.request, authorizationId:auth.id, localTransaction:o.hash,
  comparison:'Signed report and trace agree. Network reads were made by the original local journey only.'
}
if (build) {
  const versions = {node:process.version,ffmpeg:execFileSync('ffmpeg',['-version'],{encoding:'utf8'}).split('\n')[0]}
  writeFileSync(manifest,JSON.stringify({versions,evidence},null,2)+'\n')
} else {
  assert.deepEqual(evidence,recorded.evidence)
}
console.log('Movie OK. Three signed QR messages and the AAC authorization agree with the local journey.')
