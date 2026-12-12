// Real test service + headless Chromium. Audio comes from a virtual device, never a speaker.
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {execFileSync,spawn} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {fileURLToPath} from 'node:url'
import {chromium,request} from 'playwright'

const cwd = fileURLToPath(new URL('../../',import.meta.url))
const home = mkdtempSync(join(tmpdir(),'studio-phone-'))
const python = process.env.PYTHON || join(cwd,'.venv/bin/python')
const exe = process.env.CHROMIUM || '/usr/bin/chromium'
const env = {...process.env, CM_MODE:'test', CM_HOME:home, CM_ORIGIN:'', OPENBLAS_NUM_THREADS:'1'}
const run = {cwd,env,encoding:'utf8'}
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const fileHash = path => sha(readFileSync(join(cwd,path)))
const service = spawn(python, ['-u','-c',`
from pilot.manage import initialize
initialize()
from pilot.app import app
from werkzeug.serving import make_server
server = make_server('127.0.0.1', 0, app, threaded=True)
print(server.server_port)
server.serve_forever()`],{...run,stdio:['ignore','pipe','ignore']})
const browserList = []
let manager
const report = {
  class:'Headless browser software tests only. Virtual microphone, no physical captures or people.',
  command:'node pilot/studio-phone-tests/check.mjs', started_at:new Date().toISOString(),
  git_head:execFileSync('git',['rev-parse','HEAD'],run).trim(),
  sha256:{}, node:process.version, python:execFileSync(python,['--version'],run).trim(),
  ffmpeg:execFileSync('ffmpeg',['-version'],run).split('\n')[0],
  database:'New temporary SQLite, test mode. One local threaded WSGI service over HTTP loopback.',
  viewport:[360,780], stages:[], attempts:[], field_measurements:0
}
for (const name of ['studio-phone-tests/check.mjs','studio.py','app.py','studio_audio.py','static/ui.js',
    'static/style.css','static/studio-phone.html','static/studio-phone.css','static/studio-phone.js',
    'static/receiver.js','static/decoder.mjs','static/decoder-worklet.js','audio/side-b-15.wav',
    'package-lock.json','requirements.lock']) report.sha256['pilot/'+name] = fileHash('pilot/'+name)

try {
  const port = await new Promise((resolve,reject)=>{
    let text=''
    service.stdout.on('data',x=>{
      text+=x
      const match=text.match(/^([0-9]+)$/m)
      if (match) resolve(match[1])
    })
    service.once('exit',()=>reject(new Error('Temporary test service stopped')))
    service.once('error', reject)
  })
  const origin = 'http://127.0.0.1:'+port
  manager = await request.newContext({baseURL:origin})
  async function data(res) {
    assert.equal(res.status(),200, 'Manager HTTP '+res.status())
    const body = await res.json()
    assert.equal(body.outcome,'success')
    return body.campaign
  }
  await data(await manager.post('/api/login',{data:{role:'manager'}}))
  const params = {
    key:randomUUID(),name:'Orchard & Oven',offer:'A free pear tart', eligible:'A large cider',
    restrictions:'While available.',locations:['West End'],starts_at:new Date(Date.now()-60000).toISOString(),
    ends_at:new Date(Date.now()+86400000).toISOString(),quantity:10,budget_cents:3000,face_cents:300,lifetime_minutes:30
  }
  const initial = await data(await manager.post('/api/studio',{data:params}))
  const path = '/api/studio/'+initial.id
  const draft = await data(await manager.post(path+'/generate',{
    multipart:{revision:String(initial.revision),mode:'template',rights:'yes'}}))
  assert.match(draft.phone_token,/^[\w-]{20,}$/)
  const pageURL = origin+'/studio/phone/'+draft.phone_token
  const endpoint = '/api/studio/phone/'+draft.phone_token
  const mp3 = await (await manager.get('/studio/media/'+draft.id+'/ad.mp3')).body()
  assert.equal(sha(mp3),draft.report.mp3.sha256)
  const wav = join(home,'virtual.wav')
  const quiet = join(home,'silence.wav')
  writeFileSync(join(home,'ad.mp3'),mp3)
  execFileSync('ffmpeg',['-v','error','-i',join(home,'ad.mp3'),'-ac','1','-ar','44100',wav],run)
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','anullsrc=r=44100:cl=mono','-t','36',quiet],run)
  report.creative = {id:draft.id, revision:draft.revision, mp3:sha(mp3),
    virtual_wav:sha(readFileSync(wav)), silence:sha(readFileSync(quiet)),
    recipe:'studio_audio.generate(id) template MP3 decoded by FFmpeg to mono PCM WAV, 44.1 kHz. ID is fresh each run.'}

  const errors = []
  async function open(input,mode,screenChecks=false) {
    const b = await chromium.launch({executablePath:exe,args:['--use-fake-device-for-media-stream',
      '--use-file-for-fake-audio-capture='+input]})
    browserList.push(b)
    report.browser = 'Chromium '+b.version()
    const context = await b.newContext({permissions:['microphone'],viewport:{width:360,height:780}})
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror',error=>errors.push(error.message))
    const posts = []
    page.on('request',req=>{
      const url = new URL(req.url())
      if (url.origin !== origin || (url.pathname.startsWith('/api/') && url.pathname !== endpoint))
        errors.push('Unexpected network destination')
      if (req.method() === 'POST') {
        if (url.pathname !== endpoint || req.headers()['content-type'] !== 'application/json')
          errors.push('Unexpected outgoing request')
        else posts.push(req.postDataJSON())
      }
    })
    await page.addInitScript(()=>{
      const actual = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      window.testTracks = []
      navigator.mediaDevices.getUserMedia = async opts => {
        const stream = await actual(opts)
        window.testTracks.push(...stream.getTracks())
        return stream
      }
    })
    if (screenChecks) await page.addInitScript({path:join(cwd,'pilot/node_modules/axe-core/axe.min.js')})
    async function audit(stage) {
      if (!screenChecks) return
      const checks = await page.evaluate(async()=>({
        width:document.documentElement.scrollWidth,
        violations:(await axe.run()).violations.map(v=>v.id)
      }))
      assert.equal(checks.width,360)
      assert.deepEqual(checks.violations,[])
      report.stages.push({stage,...checks})
    }
    const response = await page.goto(pageURL)
    assert.match(response.headers()['cache-control'],/no-store/)
    assert.equal(response.headers()['referrer-policy'],'no-referrer')
    await page.waitForSelector('#mode')
    assert.ok(await page.isDisabled('[value=physical]'))
    await audit('Input')
    await page.check('[value='+mode+']')
    await page.click('#mode button')
    await audit('Setup')
    const details = {receiver:'Virtual device',os:'Linux',browser:report.browser,
      speaker:'Chromium fake audio capture',volume:'N/A',distance:'N/A',environment:'Software only',orientation:'N/A'}
    for (const [k,v] of Object.entries(details)) await page.fill('[name='+k+']',v)
    await page.click('#conditions button')
    await audit('Before capture')
    return {page,posts,details,audit}
  }
  async function checkAttempt(state,outcome,id=null) {
    const {page,posts,details} = state
    await page.waitForSelector('#again',{timeout:42000})
    const trial = posts.at(-1)
    assert.equal(trial.outcome,outcome)
    assert.equal(trial.decoded_id,id)
    assert.equal(trial.mp3_sha256,sha(mp3))
    assert.equal(trial.revision,draft.revision)
    assert.deepEqual(trial.conditions,details)
    assert.deepEqual(Object.keys(trial).sort(),['candidates','conditions','decoded_id','elapsed_ms','key',
      'mode','mp3_sha256','outcome','revision','sample_rate'])
    assert.notEqual(trial.mode,'physical')
    assert.match(await page.innerText('#declaration'),/does not count as a physical test/)
    assert.ok(await page.evaluate(()=>testTracks.every(t=>t.readyState==='ended')))
    const {key,conditions,...redacted} = trial
    report.attempts.push({...redacted,title:await page.innerText('h1')})
  }

  const [matched,mismatch,silence] = await Promise.all([
    open(wav,'virtual',true), open(join(cwd,'pilot/audio/side-b-15.wav'),'unverified'),open(quiet,'virtual')
  ])
  // Commit the first POST but drop the response before the page can read it.
  let committed = false
  await matched.page.route('**/api/studio/phone/*',async route=>{
    if (committed || route.request().method() !== 'POST') return route.continue()
    const reply = await route.fetch()
    const result = await reply.json()
    committed = result.outcome === 'success' && result.passed === false
    await route.abort()
  })
  await Promise.all([matched,mismatch,silence].map(s=>s.page.click('#ready button')))
  await matched.page.waitForFunction(()=>document.querySelector('#cue')?.textContent==='Play now')
  await matched.audit('Microphone live')
  const silenceDone = checkAttempt(silence,'no_offer')
  await matched.page.waitForSelector('#retry',{timeout:41000})
  assert.ok(committed)
  await matched.page.click('#retry')
  await checkAttempt(matched,'decoded',draft.id)
  await matched.audit('Result')
  assert.equal(matched.posts.length,2)
  assert.deepEqual(matched.posts[0],matched.posts[1])
  await checkAttempt(mismatch,'decoded','53B10C0FFEE1')
  assert.match(await mismatch.page.innerText('h1'),/Different/)
  const page = matched.page
  for (const action of ['stopped','background','denied']) {
    await page.click('#again')
    if (action === 'denied') await page.evaluate(()=>{
      navigator.mediaDevices.getUserMedia = async()=>{throw new DOMException('Blocked','NotAllowedError')}
    })
    await page.click('#ready button')
    if (action !== 'denied') {
      await page.waitForFunction(()=>document.querySelector('#cue')?.textContent==='Play now')
      if (action==='stopped') await page.click('#stop')
      else await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
    }
    await checkAttempt(matched,action)
  }
  await silenceDone
  const saved = await data(await manager.get(path))
  assert.equal(saved.trials.length,6)
  assert.ok(saved.trials.every(t=>t.kind==='phone' && !t.passed))
  const db = new DatabaseSync(join(home,'pilot.sqlite'),{readOnly:true})
  const totals = Object.fromEntries(['events','coupons','redemptions']
    .map(table => [table, db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n]))
  db.close()
  assert.deepEqual(totals,{events:0,coupons:0,redemptions:0})
  report.saved = {attempts:saved.trials.length, physical_passes:0, ledger:totals,
    lost_response_after_commit:'Recovered with identical body and key. One row for two POSTs.'}
  const revised = await data(await manager.post(path,{data:{...params,revision:draft.revision,offer:'One free pear tart'}}))
  assert.ok(revised.revision>draft.revision && revised.phone_token!==draft.phone_token)
  assert.deepEqual(revised.trials,[])
  await page.reload()
  await page.waitForSelector('text=Test link unavailable')
  report.revision_change = 'Old QR rejected. New revision starts without any carried-over attempt.'
  assert.deepEqual(errors,[])
  report.limits = 'Simulated pagehide, permission denial and response loss. No proof of hardware, phone OS, room performance, distribution or human completion.'
  console.log(JSON.stringify(report,null,2))
} finally {
  for (const browser of browserList) await browser.close()
  await manager?.dispose()
  service.kill()
  rmSync(home,{recursive:true,force:true})
}
