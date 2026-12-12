/** Exercise the local print path without contacting an origin or opening a camera. */
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import jsQR from 'jsqr'
import {PNG} from 'pngjs'

const root = fileURLToPath(new URL('./', import.meta.url))
const tmp = mkdtempSync(join(tmpdir(), 'counter-print-'))
const pdf = join(tmp, 'signs.pdf')
const origin = 'https://counter.example.invalid'
const run = (cmd, ...args) => execFileSync(cmd, args, {encoding:'utf8', cwd:root})
try {
  assert.match(run('pdfinfo','brief.pdf'), /^Pages:\s+1$/m)
  run(process.execPath, 'print.mjs', '--cards', origin, '2027-01-08T16:00:00Z', pdf)
  assert.match(run('pdfinfo', pdf), /^Pages:\s+2$/m)
  run('pdftoppm', '-scale-to', '1200', '-png', pdf, join(tmp, 'page'))
  const links = ['/listen', '/c?id=53B10C0FFEE1'].map((suffix, index) => {
    const {data, width, height} = PNG.sync.read(readFileSync(join(tmp, `page-${index+1}.png`)))
    const result = jsQR(new Uint8ClampedArray(data), width, height)
    assert.equal(result?.data, origin + suffix)
    return result.data
  })
  console.log(JSON.stringify({kind:'digital PDF inspection only', brief_pages:1, card_page_links:links}))
} finally {
  rmSync(tmp, {recursive:true, force:true})
}
