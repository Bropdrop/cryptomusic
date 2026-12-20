// Print locally. Branded vector art, fonts and the release QR are embedded at build time.
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const require=createRequire(new URL('../../pay/package.json',import.meta.url))
const {chromium}=require('playwright')
const qr=require('qrcode-generator')
const jsQR=require('jsqr')
const {PNG}=require('pngjs')
const base=new URL('.',import.meta.url)
const read=(file,enc='utf8')=>readFileSync(new URL(file,base),enc)
const tag='cryptomusic-adoption-001-v0.1.1'
const root='https://github.com/Bropdrop/cryptomusic'
const url=root+'/releases/tag/'+tag
const repo=root+'/blob/'+tag+'/adoption/'
const report=JSON.parse(read('../consumer/result.json'))
const speed=JSON.parse(read('../speed/results.json'))
assert.equal(report.package.version,'0.1.1')
{
  assert(report.passed)
  assert.equal(report.payment.exact_captures,4)
  assert.equal(report.payment.amount_units,'1000000')
  assert.equal(report.chain_id,31337)
  assert.deepEqual(report.reviews.map(row=>row.status),['captured','captured','submitted','finalized'])
  assert.equal(report.wallet_history_rows,1)
  assert.equal(report.wallet_broadcasts,1)
  assert.equal(report.harness_resubmissions,1)
  assert.equal(report.harness_outcome,'rejected_by_local_chain')
  assert.equal(report.transfer_events,1)
  assert.deepEqual(report.after_replay,report.after)
  assert.deepEqual(report.after_harness_resubmission,report.after)
  assert.deepEqual([report.before.sender.units,report.before.recipient.units,report.after.sender.units,
    report.after.recipient.units],['5000000','0','4000000','1000000'])
  assert.equal(report.after.sender.nonce,report.before.sender.nonce+1)
}
assert.equal(speed.mediaSeconds,17.82)
assert.equal(speed.encode.attempts,100)
assert.equal(speed.decode.attempts,100)
assert.equal(speed.encode.failures+speed.decode.failures,0)
assert.equal(speed.decode.threadCpuMs.p50.toFixed(2),'23.98')
assert.equal(speed.encode.threadCpuMs.p50.toFixed(2),'71.89')
const code=qr(0,'M')
code.addData(url)
code.make()
const qrImage=code.createSvgTag({cellSize:4,margin:16,scalable:true})
const wave=Array.from({length:37},(_,i)=>{
  let h=3+31*Math.sin((i+1)*.45)**2*(.48+.52*Math.cos((i-17)*.14)**2)
  return '<path d="M'+(62+i*5.35)+' '+(43-h)+'v'+(h*2)+'"/>'
}).join('')
const grooves=Array.from({length:15},(_,i)=>'<circle r="'+(44+i*3.25)+'"/>').join('')
const html=read('brief.html').replaceAll('@URL@',url).replaceAll('@REPO@',repo)
  .replace('@QR@',qrImage).replace('@WAVE@',wave).replace('@GROOVES@',grooves)
  .replace('@DISPLAY@',read('../../pilot/static/vendor/bricolage-grotesque.woff2','base64'))
  .replace('@DM@',read('../../pilot/static/vendor/dm-sans.woff2','base64'))
const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium'})
try {
  const page=await browser.newPage({viewport:{width:1000,height:1350},deviceScaleFactor:3})
  await page.route('**/*',route=>route.abort())
  await page.emulateMedia({media:'print'})
  await page.setContent(html)
  await page.evaluate('document.fonts.ready')
  const layout=await page.locator('.sheet').evaluateAll(sheets=>sheets.map(page=>{
    const last=page.querySelector('main').getBoundingClientRect()
    return {clearance:page.querySelector('footer').getBoundingClientRect().top-last.bottom,
      over:page.scrollWidth-page.clientWidth}
  }))
  console.log(layout)
  const qrPNG=PNG.sync.read(await page.locator('#release-qr').screenshot())
  assert.equal(jsQR(new Uint8ClampedArray(qrPNG.data),qrPNG.width,qrPNG.height)?.data,url)
  const pdf=await page.pdf({preferCSSPageSize:true,printBackground:true,tagged:true,outline:true})
  const pages=pdf.toString('latin1').match(/\/Type\s*\/Page\b/g).length
  console.log('Pages',pages)
  assert.equal(pages,2)
  assert(layout.every(v=>v.clearance>=10 && !v.over),'Layout exceeds print margins')
  writeFileSync(fileURLToPath(new URL('Wallet-Brief.pdf',base)),pdf)
} finally {await browser.close()}
