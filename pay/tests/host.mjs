// Fresh Base shell with a disposable empty wallet. No transaction creation or writes to a chain.
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {randomBytes,createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
const root=fileURLToPath(new URL('../',import.meta.url))
const report={started:new Date().toISOString(),command:'cd pay && node tests/host.mjs',node:process.version,
  host:'localhost default mode on an ephemeral port, no lab, Chromium',
  limit:'Opening and unlocking an empty test wallet. No submission, phone or funded public payment.',
  checks:[], publicMethods:[],sha256:{}}
const pass=()=>randomBytes(24).toString('base64')
for(const path of ['package-lock.json','server.mjs','src/index.html','src/cache.js','src/main.js','src/chain.js','src/wallet.js','tests/host.mjs']){
  report.sha256['pay/'+path]=createHash('sha256').update(readFileSync(root+path)).digest('hex')
}
try{report.commit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()}catch{}
const server=spawn(process.execPath,['server.mjs'],{cwd:root,env:{...process.env,PORT:'0',HOST:'127.0.0.1',TLS_CERT:'',TLS_KEY:''},stdio:['ignore','pipe','inherit']})
let browser
try{
  const announced=await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('No host')})])
  const origin=announced[0].toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
  assert.equal((await fetch(origin+'/pay/lab')).status,404)
  for(const path of ['/rpc','/lab/fund'])assert.equal((await fetch(origin+path,{method:'POST'})).status,405)
  const shell=await fetch(origin+'/pay')
  assert.equal(shell.status,200)
  assert(shell.headers.get('content-security-policy').includes("frame-ancestors 'none'"))
  assert.match(await shell.text(),/data-lab=""/)
  report.checks.push('Default host excludes lab, RPC proxy and funding. Frame restriction present.')
  browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium'})
  report.chromium=browser.version()
  const context=await browser.newContext({viewport:{width:360,height:780}})
  const page=await context.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.name))
  // A disposable public address is the only account detail used for reads.
  await page.route('https://**/*',async route=>{
    const req=route.request()
    if(req.url()!=='https://sepolia.base.org/')return route.abort()
    const {method}=req.postDataJSON()
    if(!['eth_chainId','eth_getBalance','eth_getCode','eth_call'].includes(method))return route.abort()
    report.publicMethods.push(method)
    return route.continue()
  })
  await page.goto(origin+'/pay')
  await page.click('#create')
  const secret=pass()
  await page.fill('#pass',secret)
  await page.fill('#repeat',secret)
  await page.click('#save')
  const address=await page.textContent('#address')
  assert.match(address,/^0x[0-9a-fA-F]{40}$/)
  assert.equal(await page.locator('#fund').count(),0)
  await page.waitForFunction(()=>!document.querySelector('#gas').textContent.startsWith('Checking'))
  report.balanceRead=(await page.textContent('#balance'))==='0'?'empty balance verified':'unavailable'
  report.checks.push('Generated an empty encrypted test wallet in Chromium. Lab funding absent.')
  await page.evaluate(async()=>{await navigator.serviceWorker.ready})
  await page.click('#lock')
  await page.fill('#pass',pass())
  await page.click('#unlock')
  await page.locator('[role=alert]').waitFor({state:'visible'})
  assert.equal(await page.locator('#address').count(),0)
  report.checks.push('Incorrect passphrase rejected.')
  server.kill()
  await once(server,'exit')
  await page.reload()
  await page.fill('#pass',secret)
  await page.click('#unlock')
  assert.equal(await page.textContent('#address'),address)
  await page.click('#receive')
  assert.match(await page.inputValue('#request'),/^ethereum:0x036CbD53842c5426634e7929541eC2318f3dCF7e@84532\/transfer\?address=0x[0-9a-fA-F]{40}&uint256=1000000$/)
  assert.equal(await page.evaluate(()=>document.body.scrollWidth),360)
  report.checks.push('Stopped the host. Warm shell reloaded, unlocked the same wallet and generated the fixed Base payment request.')
  assert.deepEqual(errors,[])
  console.log(JSON.stringify(report,null,2))
}finally{
  server.kill()
  await browser?.close()
}
