// Run the installed package from an ordinary, isolated project outside this tree.
import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'

const [, , archive, flag] = process.argv
if (!archive?.endsWith('.tgz') || (flag && flag !== '--record') || process.argv.length > 4) {
  throw new Error('Usage: node adoption/consumer/check.mjs SDK.tgz [--record]')
}
const root = new URL('../../', import.meta.url)
const local = name => new URL(name, import.meta.url)
const files = ['package.json', 'package-lock.json', 'wallet.mjs', 'receive.mjs']
const fixtures = ['pay/package-lock.json', 'pay/lab.mjs', 'pay/lab/LabUSD.sol']
const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const version = (name, args) => execFileSync(name, args, {encoding:'utf8'}).trim()
const sandbox = mkdtempSync(join(tmpdir(), 'handoff-consumer-'))
const started = new Date().toISOString()
try {
  const tarball = join(sandbox, 'handoff.tgz')
  copyFileSync(resolve(archive), tarball)
  for (const name of files) copyFileSync(local(name), join(sandbox, name))
  // Locked ethers and transitive tarballs come from the npm cache warmed by
  // npm ci --prefix pay. The only new package is the supplied local archive.
  const install = ['install', '--offline', '--ignore-scripts', '--no-fund', '--no-audit', './handoff.tgz']
  execFileSync('npm', install, {cwd: sandbox, stdio: ['ignore','ignore','inherit']})
  const lock = JSON.parse(readFileSync(join(sandbox, 'package-lock.json')))
  const pinned = JSON.parse(readFileSync(local('package-lock.json'))).packages
  for (const [name, pkg] of Object.entries(pinned)) {
    if (name) assert.equal(lock.packages[name].integrity, pkg.integrity)
  }
  const sdk = 'node_modules/@cryptomusic/handoff'
  const entry = lock.packages[sdk]
  assert.equal(entry.version, '0.1.1')
  assert.equal(entry.resolved, 'file:handoff.tgz')
  assert.deepEqual(Object.keys(lock.packages).sort(), [...Object.keys(pinned), sdk].sort())
  assert.equal(entry.integrity, 'sha512-' + createHash('sha512').update(readFileSync(tarball)).digest('base64'))
  assert.equal(realpathSync(join(sandbox, sdk)), join(realpathSync(sandbox), sdk))
  const lab = new URL('pay/lab.mjs', root)
  const run = spawnSync(process.execPath, ['wallet.mjs', lab.href], {
    cwd: sandbox, env: {}, encoding: 'utf8', timeout: 90000
  })
  if (run.status !== 0) {
    // Never forward RPC data, keys, transactions or full assertion dumps.
    const location = run.stderr?.match(/(?:wallet|receive)\.mjs:\d+/)?.[0]
    throw new Error('Local wallet check failed' + (location ? ' at ' + location : ''))
  }
  const result = JSON.parse(run.stdout)
  const inputs = [...fixtures, ...files.concat('check.mjs').map(f => 'adoption/consumer/' + f)]
  const fixtureVersions = JSON.parse(readFileSync(new URL('pay/package-lock.json', root))).packages
  const report = {
    passed: true, started, completed: new Date().toISOString(),
    command: 'node adoption/consumer/check.mjs adoption/dist/cryptomusic-handoff-0.1.1.tgz --record',
    scope: 'A separate npm project run by this team. Digital mono PCM and a simulated local EVM only. No public transaction, hardware measurement or independent adoption.',
    environment: {
      node: process.version, npm: version('npm', ['--version']), platform: process.platform, arch: process.arch,
      locked_anvil: fixtureVersions['node_modules/@foundry-rs/anvil-linux-amd64'].version,
      locked_solc: fixtureVersions['node_modules/solc'].version
    },
    package: {name: '@cryptomusic/handoff', version: entry.version, sha256: sha256(tarball), install: 'npm ' + install.join(' ')},
    input_sha256: Object.fromEntries(inputs.map(name => [name, sha256(new URL(name, root))])),
    ...result
  }
  const json = JSON.stringify(report, null, 2) + '\n'
  if (flag === '--record') writeFileSync(local('result.json'), json)
  process.stdout.write(json)
} finally {
  rmSync(sandbox, {recursive: true, force: true})
}
