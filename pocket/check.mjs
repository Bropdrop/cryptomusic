// Verify the recorded snapshot without contacting an RPC or using any account.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {dirname, join, resolve} from 'node:path'
import {execFileSync} from 'node:child_process'

const home = dirname(fileURLToPath(import.meta.url))
const root = dirname(home)
const read = name => readFileSync(join(home,name))
const json = name => JSON.parse(read(name))
const result = name => json('results/'+name+'.json')
const manifest = result('manifest')
let checks = 0
function check(base, records) {
  assert.ok(records && Object.keys(records).length)
  for (const [file,expected] of Object.entries(records)) {
    const path=resolve(base,file)
    assert.ok(path.startsWith(root+'/'))
    assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'),expected,file)
    checks++
  }
}
check(root,manifest.sha256)
for (const [file, field, relative] of [
  ['journey','sha256','.'], ['journey-qr-first','sha256','.'],
  ['audio','sources','.'], ['audio-browser','sources','.'], ['sample','inputsSHA256','.'],
  ['base-readonly','sourceSha256','public'], ['base-trials','sourceSha256','public'],
  ['pq-demo','sourceSha256RelativeToDemo','pq'], ['pq-audio','sourceSHA256','.'],
  ['rail','sourceSha256RelativeToTest','test']
]) check(join(home,relative),result(file)[field])

for (const name of ['journey','journey-qr-first']) {
  const run=result(name)
  assert.ok(run.passed)
  assert.deepEqual(run.inputChanges,[])
  assert.deepEqual(run.rpc.payerOfflineMethods,[])
  assert.equal(run.rpc.broadcasts.length,1)
  assert.equal(run.after.payer.units,'4000000')
  assert.equal(run.after.merchant.units,'6000000')
}
const install = result('install')
assert.equal(install.profiles.length,2)
for(const profile of install.profiles){
  assert.ok(profile.secure && profile.micApi && profile.offlineReload)
  assert.deepEqual(profile.installabilityErrors,[])
}
const local = result('three-local')
assert.ok(local.passed && result('sample').passed && result('rail').passed)
assert.equal(local.transactions.length,3)
assert.equal(new Set(local.transactions.map(t=>t.receipt.transactionHash)).size,3)
const live = result('base-trials')
assert.equal(live.totals.revertedSimulations,3)
assert.equal(live.transactionsBroadcast,0)
assert.equal(live.settled,0)
const software = read('results/software.tap').toString()
assert.match(software,/^# pass 39$/m)
assert.match(software,/^# fail 0$/m)
const film = json('film/film.json').evidence
check(home,{'film/Pocket-Change.mp4':film.movieSHA256,'results/journey.json':film.journeySHA256})
const pq=result('pq-demo')
assert.ok(pq.passed && pq.offline.exactEnvelope)
for(const probe of [pq.offline.beforeRequest,pq.offline.afterStatus]) assert.equal(probe.result,'EPERM')
const recording=JSON.parse(execFileSync(process.execPath,[
  'pq/demo.mjs','--inspect','results/Pocket-PQ-2.wav','results/pq-demo.json'
],{cwd:home}))
assert.equal(recording.recoveredBytes,pq.music.envelopeBytes)
console.log(JSON.stringify({checks,source:manifest.source.commit,recording,
  scope:'Stored file integrity and evidence consistency only. No new network or physical observation.'},null,2))
