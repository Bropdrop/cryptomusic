// Decode visible QR symbols from the final movie pixels, never from the browser DOM.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import jsQR from 'jsqr'
import {PNG} from 'pngjs'

const file = process.argv[2] || fileURLToPath(new URL('./Cryptomusic.mp4', import.meta.url))
function code(seconds, x) {
  const pixels = execFileSync('ffmpeg', [
    '-v', 'error', '-ss', String(seconds), '-i', file, '-frames:v', '1',
    '-vf', 'crop=480:1080:' + x + ':0', '-f', 'image2pipe', '-c:v', 'png', '-'
  ], {maxBuffer: 3_000_000})
  const {data, width, height} = PNG.sync.read(pixels)
  const result = jsQR(new Uint8ClampedArray(data), width, height)
  assert.match(result?.data || '', /^[A-Z2-7]{26}$/)
  return result.data
}

const first = code(33, 1250)
assert.equal(first, code(39, 920))
assert.notEqual(first, code(39, 1402))
console.log('Decoded three visible demo QRs. The first wallet repeats on the left and differs from the right.')
