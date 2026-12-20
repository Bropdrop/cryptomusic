// Build an ESM evaluation tarball from the original, catalogued PAY-001 files.
// Run npm ci --prefix pay once. This script performs no registry publication.
import {createRequire} from 'node:module'
import {readFileSync, copyFileSync, mkdirSync, writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'

const here = fileURLToPath(new URL('.', import.meta.url))
const pay = join(here, '../pay')
const {build} = createRequire(join(pay, 'package.json'))('esbuild')
const out = join(here, 'dist')
const dest = join(out, 'sdk')
mkdirSync(dest, {recursive:true})
const {files} = JSON.parse(readFileSync(join(pay, 'results/manifest.json'), 'utf8'))
const read = name => readFileSync(join(pay, 'src', name), 'utf8')
for (const name of ['sound.js', 'chain.js']) {
  if (createHash('sha256').update(read(name)).digest('hex') !== files['pay/src/'+name]) {
    throw new Error('Review changed PAY-001 file before packaging: '+name)
  }
}

// Reuse just the original pure signature/terms check without changing the
// sealed release or including its RPC client, signer or wallet storage.
const result = await build({
  absWorkingDir:here, entryPoints:['sdk/handoff.mjs'], bundle:true, write:false,
  format:'esm', platform:'neutral', target:'es2022', external:['ethers'],
  plugins:[{name:'offline-inspection', setup(builder) {
    builder.onLoad({filter:/[/\\]pay[/\\]src[/\\]chain\.js$/}, () => ({
      contents:read('chain.js')+'\nexport {decode as inspectTransfer}\n', loader:'js'
    }))
  }}]
})
const code = result.outputFiles[0].text
if (/eth_sendRawTransaction|\bfetch\b|signTransaction|localStorage|createChain\(/.test(code)) {
  throw new Error('Unexpected authority in handoff artifact')
}
writeFileSync(join(dest, 'index.js'), code)
for (const name of ['package.json','index.d.ts','LICENSE','NOTICE']) {
  copyFileSync(join(here, 'sdk', name), join(dest, name))
}
// Node-only encryption research stays out of the default browser entry.
await build({
  absWorkingDir:here,entryPoints:['pq/protected.mjs'],bundle:true,platform:'node',
  target:'node24',format:'esm',external:['@cryptomusic/handoff'],outfile:join(dest,'protected.js')
})
copyFileSync(join(here,'pq/protected.d.ts'),join(dest,'protected.d.ts'))
copyFileSync(join(here,'pq/README.md'),join(dest,'PQ.md'))
writeFileSync(join(dest,'README.md'),readFileSync(join(here,'sdk/README.md'),'utf8').replace('(../pq/README.md)','(PQ.md)'))
const packed = JSON.parse(execFileSync('npm',['pack','--ignore-scripts','--offline','--json',
  '--pack-destination',out], {cwd:dest,encoding:'utf8'}))[0]
console.log(JSON.stringify({file:packed.filename,bytes:packed.size,integrity:packed.integrity}))
