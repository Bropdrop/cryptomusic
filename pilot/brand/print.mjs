import {writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import qrcode from '../static/vendor/qr.js'

const [mode, origin, end, path] = process.argv.slice(2)
const cards = mode === '--cards'
if (mode && !cards || cards && (!origin || !end || !path?.endsWith('.pdf'))) {
  throw new Error('Use node print.mjs or node print.mjs --cards HTTPS_ORIGIN END_ISO_UTC OUTPUT.pdf')
}
if (cards && (new URL(origin).origin !== origin || !origin.startsWith('https://') ||
    origin.length > 100 || !end.endsWith('Z') || !Number.isFinite(Date.parse(end)))) {
  throw new Error('Use a bare HTTPS origin without trailing slash and an ISO UTC end time ending in Z')
}
const format = cards ? 'cards' : 'brief'
const browser = await chromium.launch({executablePath: process.env.CHROMIUM || '/usr/bin/chromium'})
try {
  const page = await browser.newPage({viewport: {width:816,height:1056}})
  await page.emulateMedia({media: 'print'})
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'https://brief.invalid' ||
        !/^\/(brand\/(brief|cards)\.html|static\/(mark\.svg|sleeve\.svg|vendor\/[a-z-]+\.woff2))$/.test(url.pathname))
      return route.abort()
    await route.fulfill({path:fileURLToPath(new URL('..' + url.pathname, import.meta.url))})
  })
  await page.goto('https://brief.invalid/brand/' + format + '.html')
  if (cards) {
    const svg = ['/listen', '/c?id=53B10C0FFEE1'].map(suffix => {
      const q = qrcode(0,'M')
      q.addData(origin + suffix)
      q.make()
      return q.createSvgTag({cellSize: 6, margin: 24, scalable: true})
    })
    await page.evaluate(({origin, end, svg}) => {
      const a = document.querySelector('main')
      a.querySelector('.url').textContent = origin + '/listen'
      a.querySelector('time').textContent = new Date(end).toUTCString().slice(5,-4) + ' UTC'
      const b = a.cloneNode(true)
      b.querySelector('h2').textContent = 'Scan to claim.'
      b.querySelector('.scan p').textContent = 'Review the offer and tap Claim. The phone can open the offer directly. No microphone is needed.'
      b.querySelector('footer span:last-child').textContent = 'Side B'
      b.querySelector('.code p').firstChild.textContent = 'No camera? Enter '
      document.body.append(b)
      for (const [i, main] of [a,b].entries())
        main.querySelector('.scan').insertAdjacentHTML('afterbegin',svg[i])
    },{origin, end, svg})
  }
  const height = await page.evaluate(async () => {
    await document.fonts.ready
    if (Array.from(document.images).some(i => !i.naturalWidth) ||
        Array.from(document.fonts).some(f => f.status !== 'loaded'))
      throw new Error('Check the local illustrations and fonts')
    return Math.max(...Array.from(document.querySelectorAll('main'), m => m.getBoundingClientRect().height))
  })
  if (height > 1056) throw new Error(`Layout exceeds one page by ${height - 1056}px`)
  const pdf = await page.pdf({preferCSSPageSize: true, printBackground: true, tagged: true})
  if (cards) await writeFile(path,pdf,{flag:'wx'})
  else await writeFile(new URL('./brief.pdf',import.meta.url),pdf)
} finally {
  await browser.close()
}
