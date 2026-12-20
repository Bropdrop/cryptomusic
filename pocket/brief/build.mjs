// Print a self-contained handout. Test credentials live for this build only.
// The capture report is deliberately "captured". No network settlement is simulated.
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {Wallet,getBytes,hexlify} from 'ethers'
import {chromium} from 'playwright'
import {authorize,createRequest,createStatus} from '../src/wire.js'
import {parseQR,qrText,wav} from '../src/transport.js'
import {decode} from '../../pay/src/sound.js'

const cfg={chainId:31337,token:'0x1000000000000000000000000000000000000001',name:'Cryptomusic Lab USD',version:'2'}
const merchant=Wallet.createRandom()
const req=await createRequest(cfg,merchant)
const payment=await authorize(cfg,req,Wallet.createRandom())
const status=await createStatus(cfg,req,payment,{status:'captured'},merchant)
const seconds=[]
for(const {hex} of [req,payment,status]){
  assert.equal(hexlify(parseQR(qrText(hex))),hex)
  const bytes=Buffer.from(await wav(hex).arrayBuffer())
  assert.equal(bytes.toString('ascii',0,4),'RIFF')
  const rate=bytes.readUInt32LE(24)
  const samples=new Float32Array(bytes.readUInt32LE(40)/2)
  for(let i=0;i<samples.length;i++)samples[i]=bytes.readInt16LE(44+i*2)/32768
  assert.equal(hexlify(decode(samples,rate)),hex)
  seconds.push(samples.length/rate)
  console.log(getBytes(hex).length,'bytes,',seconds.at(-1),'s, digital WAV and QR text verified')
}
assert.deepEqual(seconds,[17.82,17.82,17.82])
const read=(path,encoding='utf8')=>readFileSync(new URL(path,import.meta.url),encoding)
for(const [template,output] of [['brief.html','Pocket-Change-Brief.pdf'],['checklist.html','Phone-Checklist.pdf']]){
const rendered=read(template)
 .replace('@LOGO@',read('../src/icon-192.png','base64'))
 .replace('@BODY@',read('../../pilot/static/vendor/dm-sans.woff2','base64'))
 .replace('@DISPLAY@',read('../../pilot/static/vendor/bricolage-grotesque.woff2','base64'))
 .replace('@SINGLE@',seconds[0].toFixed(2))
 .replace('@TOTAL@',seconds.reduce((a,b)=>a+b).toFixed(2))
const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium'})
try{
  const page=await browser.newPage()
  await page.route('**/*',route=>route.abort())
  await page.emulateMedia({media:'print'})
  await page.setContent(rendered)
  await page.evaluate(()=>document.fonts.ready)
  const bounds=await page.evaluate(()=>{
    const box=selector=>document.querySelector(selector).getBoundingClientRect()
    const widthOverflow=document.querySelector('article').scrollWidth-document.querySelector('article').clientWidth
    return {bottomMargin:box('footer').top-box('main').bottom,widthOverflow}
  })
  console.log('Print layout in CSS pixels',bounds)
  const pdf=await page.pdf({printBackground:true,preferCSSPageSize:true,tagged:true,outline:true})
  if(process.env.CM_BRIEF_PREVIEW)writeFileSync(process.env.CM_BRIEF_PREVIEW+'-'+output,pdf)
  assert.equal(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g).length,1)
  assert(bounds.bottomMargin>=14 && bounds.widthOverflow<=0,'Printed content exceeds safe margins')
  writeFileSync(new URL(output,import.meta.url),pdf)
}finally{await browser.close()}
}
