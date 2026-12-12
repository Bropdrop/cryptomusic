import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {fileURLToPath} from 'node:url'

const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium'})
try{
  const page=await browser.newPage()
  const read=name=>readFileSync(new URL(name,import.meta.url))
  const source=read('phone-card.html').toString()
  await page.setContent(source.replace(/(\.\.\/[^)" ]+\.(woff2|svg))/g,(_,file,format)=>
    'data:'+(format==='svg'?'image/svg+xml':'font/woff2')+';base64,'+read(file).toString('base64')))
  await page.evaluate(()=>document.fonts.ready)
  await page.pdf({preferCSSPageSize:true,printBackground:true,path:fileURLToPath(new URL('phone-card.pdf',import.meta.url))})
}finally{await browser.close()}
