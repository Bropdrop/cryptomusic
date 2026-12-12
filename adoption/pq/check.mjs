// Exercise the actual tarball in an empty consumer. Never use a remote wallet.
import {mkdtempSync,rmSync,copyFileSync,readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {tmpdir} from 'node:os'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'

const root=fileURLToPath(new URL('../../',import.meta.url))
const archive=join(root,'adoption/dist/cryptomusic-handoff-0.1.1.tgz')
const dir=mkdtempSync(join(tmpdir(),'cm-pq-'))
try {
  for (const file of ['package.json','package-lock.json']) {
    copyFileSync(join(root,'adoption/consumer',file),join(dir,file))
  }
  copyFileSync(archive,join(dir,'sdk.tgz'))
  copyFileSync(join(root,'adoption/pq/exercise.mjs'),join(dir,'exercise.mjs'))
  execFileSync('npm',['install','--ignore-scripts','--no-audit','--no-fund','--offline','./sdk.tgz'],{cwd:dir})
  const {exercise} = await import(pathToFileURL(join(dir,'exercise.mjs')))
  const result = await exercise(pathToFileURL(join(root,'pay/src/sound.js')))
  const report = JSON.stringify({
    scope:'Disposable local signer, software PCM and in-memory authenticated setup assumption only. No physical, network or production security claim.',
    command:'node adoption/pq/check.mjs',node:process.version,openssl:process.versions.openssl,
    package_sha256:createHash('sha256').update(readFileSync(archive)).digest('hex'),...result
  },null,2)+'\n'
  if(process.argv[2]==='--record') writeFileSync(join(root,'adoption/pq/results.json'),report)
  process.stdout.write(report)
} finally { rmSync(dir,{force:true,recursive:true}) }
