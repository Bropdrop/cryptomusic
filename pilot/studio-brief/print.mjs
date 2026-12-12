import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

const record = JSON.parse(await readFile(new URL('../studio-film/acceptance.json',import.meta.url)))
const c = record.campaign
assert.deepEqual([c.name,c.offer,c.seconds,c.face_cents,c.quantity,c.budget_cents,c.lifetime_minutes],
  ['Luna Cinema','Free small popcorn',23.4,500,40,20000,30])
assert.deepEqual([record.counts.coupon_issued,c.redeemed,c.remaining,c.remaining_cents,c.settled_cents,c.reserved],
  [1,1,39,19500,500,0])
assert.deepEqual([record.physical,record.human_acceptance,record.release_checks.phone.attempts,record.release_checks.distribution.attempts],
  [false,false,0,0])
assert.ok(record.same_mp3 && record.wav.passed && record.mp3.passed && record.release_hashes_verified)
const browser = await chromium.launch({executablePath: process.env.CHROMIUM || '/usr/bin/chromium'})
try {
  const page = await browser.newPage({viewport:{width:816,height:1056}})
  await page.emulateMedia({media:'print'})
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'https://studio.invalid' || !/^\/(studio-brief\/Studio\.html|static\/(mark\.svg|vendor\/[a-z-]+\.woff2)|studio-film\/sample\/(popcorn|luna)\.png)$/.test(url.pathname))
      return route.abort()
    return route.fulfill({path:fileURLToPath(new URL('..'+url.pathname,import.meta.url))})
  })
  await page.goto('https://studio.invalid/studio-brief/Studio.html')
  const height = await page.evaluate(async()=>{
    await document.fonts.ready
    if ([...document.images].some(img=>!img.naturalWidth) || [...document.fonts].some(f=>f.status!=='loaded'))
      throw new Error('Missing artwork or font')
    return document.querySelector('main').getBoundingClientRect().height
  })
  assert.ok(height<=1056,'Layout height '+height+' exceeds 1056 px')
  await page.pdf({path:fileURLToPath(new URL('./Studio.pdf',import.meta.url)),
                  preferCSSPageSize:true,printBackground:true,tagged:true})
} finally {
  await browser.close()
}
