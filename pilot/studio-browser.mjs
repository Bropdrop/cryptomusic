// Local Studio rehearsal. Uses the browser and fresh SQLite state, never an
// external channel, physical device, real customer or production account.
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import axe from 'axe-core'

const pilot=fileURLToPath(new URL('./',import.meta.url))
const cwd=join(pilot,'..')
const python=process.env.PYTHON||join(cwd,'.venv/bin/python')
const cli='node pilot/studio-browser.mjs'
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const file=name=>readFileSync(join(pilot,name))
mkdirSync(join(pilot,'studio-results'),{recursive:true})

if (process.argv.includes('--legacy')) {
  // Keep every original assertion and redirect only the output destination.
  const source=file('browser-tests.mjs').toString()
  const script=source.replace("'pilot/results/browser.json'","'pilot/studio-results/browser-legacy.json'")
  assert.notEqual(script,source,'Cannot redirect legacy results')
  const old=sha(file('results/browser.json'))
  execFileSync(process.execPath,['--input-type=module'],{
    cwd:pilot,input:script,stdio:['pipe','inherit','inherit']
  })
  assert.equal(sha(file('results/browser.json')),old)
  const result=JSON.parse(file('studio-results/browser-legacy.json'))
  result.command=cli+' --legacy'
  result.archivedReportUnchanged=old
  writeFileSync(join(pilot,'studio-results/browser-legacy.json'),JSON.stringify(result,null,2)+'\n')
  process.exit(0)
}

let commit
try {commit=execFileSync('git',['rev-parse','HEAD'],{cwd,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()}
catch {commit=null} // A source archive still has the input digests.
const results={
  category:'Headless Studio UI on loopback with fictional eligibility. Local file return only.',
  command:cli,commit,
  started:new Date().toISOString(),node:process.version,axe:axe.version,
  python:execFileSync(python,['--version'],{encoding:'utf8'}).trim(),
  ffmpeg:execFileSync('ffmpeg',['-version'],{encoding:'utf8'}).split('\n')[0],
  sha256:{},widths:[320,360,394,768,1280],axeWidth:360,
  screens:[],issues:[],passes:[],physicalTrials:0,externalDistributionTrials:0
}
for (const name of [
  'studio-browser.mjs','app.py','studio.py','studio_audio.py','ledger.py','manage.py','reporting.py',
  'package-lock.json','requirements.lock','migrations/002.sql','migrations/003-studio.sql',
  'static/studio.html','static/studio.js','static/studio.css','static/deck.svg','static/style.css','static/ui.js',
  'static/staff.js','static/app.js','static/receiver.js','static/decoder.mjs','audio/measure.mjs'
]) results.sha256['pilot/'+name]=sha(file(name))
function pass(text){results.passes.push(text);console.log('PASS',text)}

const home=mkdtempSync(join(tmpdir(),'cm-template-'))
const server=spawn(python,['-u','-c',`
from pilot.manage import initialize
initialize()
from pilot.app import app
from werkzeug.serving import make_server
s = make_server('127.0.0.1', 0, app, threaded=True)
print(s.server_port)
s.serve_forever()`],{cwd,env:{...process.env,CM_HOME:home,CM_ORIGIN:'',CM_MODE:'demo',OPENBLAS_NUM_THREADS:'1'},
  stdio:['ignore','pipe','ignore']})
let browser
try {
  const port=await new Promise((resolve,reject)=>{
    let log=''
    server.stdout.on('data',buf=>{
      log+=buf
      const match=log.match(/^(\d+)$/m)
      if(match)resolve(match[1])
    })
    server.on('error',reject)
    server.on('exit',()=>reject(Error('Failed to start test service')))
  })
  const origin='http://127.0.0.1:'+port
  browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium'})
  results.browser=browser.version()
  const p=await browser.newPage({viewport:{width:360,height:800},hasTouch:true,isMobile:true,timezoneId:'UTC'})
  p.setDefaultTimeout(15000)
  p.on('pageerror',e=>results.issues.push({error:e.message}))
  async function audit(screen,ready) {
    await p.waitForSelector(ready)
    await p.evaluate(()=>document.fonts.ready)
    for(const width of results.widths) {
      await p.setViewportSize({width,height:800})
      const actual=await p.evaluate(()=>document.documentElement.scrollWidth)
      if(actual!==width)results.issues.push({screen,width,actual})
    }
    await p.setViewportSize({width:results.axeWidth,height:800})
    if(!await p.evaluate(()=>!!window.axe))await p.evaluate(axe.source)
    const issues=await p.evaluate(async()=>{
      const opts={runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}}
      const {violations}=await window.axe.run(document,opts)
      return violations.map(v=>({rule:v.id,targets:v.nodes.map(n=>n.target)}))
    })
    results.issues.push(...issues.map(v=>({screen,...v})))
    results.screens.push(screen)
  }
  async function post(selector,path,status=200) {
    const pending=p.waitForResponse(r=>r.url()===origin+path && r.request().method()==='POST',{timeout:75000})
    await p.click(selector)
    const response=await pending
    const body=await response.json()
    assert.equal(response.status(),status,body.message)
    return body
  }

  await p.goto(origin+'/studio')
  await audit('Sign in','#login')
  await p.click('#login')
  await audit('Campaign list','#new')
  await p.click('#new')
  const form={name:'Marigold & Co.',offer:'Free basil plant',eligible:'Two potted herbs',
    locations:'Garden Shop, Market Hall',face:'4.00',budget:'36.00',quantity:'10'}
  for(const [k,v] of Object.entries(form)) await p.fill('[name='+k+']',v)
  await audit('Offer terms','#save')
  const draft=(await post('#save','/api/studio')).campaign
  const api='/api/studio/'+draft.id
  results.id=draft.id
  assert.equal(draft.budget_cents,3600)
  assert.deepEqual(draft.locations,['Garden Shop','Market Hall'])
  await p.click('#editTerms')
  await p.fill('[name=offer]','Free rosemary plant')
  const edited=(await post('#save',api)).campaign
  assert.equal(edited.revision,draft.revision+1)
  assert.equal(edited.offer,'Free rosemary plant')
  assert.equal((await p.request.get(origin+'/api/field/'+draft.id)).status(),404)
  pass('Edit a draft in place while the offer is absent from public lookup')

  await p.click('#uploadMode')
  assert.equal(await p.isChecked('#rights'),false)
  await p.setInputFiles('[name=audio]',{name:'broken.wav',mimeType:'audio/wav',buffer:Buffer.from('Invalid WAV')})
  await p.check('#rights')
  const bad=await post('#generate',api+'/generate',400)
  await p.getByText(bad.message,{exact:false}).first().waitFor()
  assert.equal((await (await p.request.get(origin+api)).json()).campaign.report,null)
  results.badAudioMessage=bad.message
  pass('Reject invalid WAV with feedback, without creating a playable invitation')

  await p.click('#templateMode')
  await p.check('#rights')
  await audit('Template','#generate')
  const generated=(await post('#generate',api+'/generate')).campaign
  const report=generated.report
  assert.equal(report.mode,'template')
  assert.equal(report.seconds,30)
  for (const format of ['wav','mp3']) assert.equal(report[format].recovered_id,draft.id)
  results.masters={wav:report.wav.sha256,mp3:report.mp3.sha256}
  await audit('Preview','#listenPreview')
  await p.click('#toTest')
  await p.waitForSelector('#toRelease:enabled',{timeout:60000})
  await audit('Separate test channels','#distribution')
  await p.click('#phone')
  await audit('Phone handoff','dialog #copyTest')
  assert.match(await p.innerText('dialog'),/HTTPS/)
  await p.click('#close')
  pass('Generate the repeated template, verify both final exports and reach release review')

  // The real return channel for this software check is a private loopback
  // HTTP download. No social platform, broadcast chain or re-encoding.
  const pendingDownload=p.waitForEvent('download')
  await p.click('a[download][href*="ad.mp3"]')
  const mp3=readFileSync(await (await pendingDownload).path())
  assert.equal(sha(mp3),report.mp3.sha256)
  await p.click('#distribution')
  const channel='Local Studio MP3 download over HTTP loopback'
  await p.fill('dialog [name=channel]',channel)
  await p.setInputFiles('dialog [name=audio]',{name:'local-return.mp3',mimeType:'audio/mpeg',buffer:mp3})
  await p.check('dialog [name=attest]')
  await audit('Local return','#verify')
  const checked=(await post('#verify',api+'/distribution')).campaign
  assert.equal(checked.trials.length,1)
  const [trial]=checked.trials
  assert.equal(trial.kind,'distribution')
  assert.equal(trial.channel,channel)
  assert.equal(trial.passed,true)
  assert.equal(trial.sha256,sha(mp3))
  assert.equal(trial.decoded_id,draft.id)
  results.localReturn=trial
  await p.locator('.testlist').getByText('1 of 1 matched').waitFor()
  assert.deepEqual(await p.locator('.testlist .tag').allTextContents(),['Passed','Pending','1 of 1 matched'])
  pass('Submit the actual loopback download separately from any phone measurement')

  await p.click('#toRelease')
  await audit('Approval','#approve')
  await p.check('#approve')
  const release=(await post('#release',api+'/release')).campaign
  assert.ok(release.released_at)
  assert.equal(release.remaining,9)
  await audit('Released','#package')
  assert.equal(await p.getAttribute('#results','href'),'/campaign?id='+draft.id)
  const guest=await browser.newPage({viewport:{width:360,height:800},isMobile:true,hasTouch:true})
  const claim=await p.locator('main a[href*="source=link"]').getAttribute('href')
  assert.equal(claim,origin+'/c?id='+draft.id+'&source=link')
  for (const paused of [true,false]) {
    await post('#pause','/api/config')
    await p.waitForSelector('#pause:enabled')
    const current=(await (await p.request.get(origin+'/api/dashboard?id='+draft.id)).json()).campaign
    assert.equal(current.paused,paused)
    assert.equal(current.remaining,9)
    await guest.goto(claim)
    if (paused) {
      await guest.getByText(/New claims are paused/).waitFor()
      assert.equal(await guest.locator('#claim').count(),0)
    } else await guest.waitForSelector('#claim')
    await p.locator('#pause').filter({hasText:paused?/resume/i:/pause/i}).waitFor()
  }
  pass('Release with budget limiting stock, pause and resume without changing allocation')
  await guest.click('#claim')
  await guest.waitForSelector('.credential')
  await p.click('#results')
  await audit('Campaign report','#campaign-picker')
  assert.equal(await p.inputValue('#campaign-picker'),draft.id)
  const issued=async source=>p.locator(`[data-source="${source}"] td`).nth(2).innerText()
  assert.equal(await issued('link'),'1')
  assert.equal(await issued('audio'),'0')
  assert.equal(await issued('digital'),'0')
  pass('Use the direct link after resuming, show one link issuance and zero audio issuances')
  assert.deepEqual(results.issues,[])
  pass('Responsive width checks and axe WCAG 2.0/2.1 A and AA checks on sampled states')
  results.passed=true
  writeFileSync(join(pilot,'studio-results/browser-studio.json'),JSON.stringify(results,null,2)+'\n')
} finally {
  console.log('Issues',JSON.stringify(results.issues))
  await browser?.close()
  server.kill()
  rmSync(home,{recursive:true,force:true})
}
