// Produce one portable, self-contained demo. No remote URLs, signer or RPC.
import {readFileSync, writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {decode} from '../pay/src/sound.js'
import {createChain} from '../pay/src/chain.js'

const root = fileURLToPath(new URL('.',import.meta.url))
const pay = join(root,'../pay')
const vendor = join(root,'../pilot/static/vendor')
const modules = join(pay,'node_modules')
const {build} = createRequire(join(pay,'package.json'))('esbuild')
const text = path => readFileSync(path,'utf8')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const journey = JSON.parse(text(join(pay,'journey/journey.json')))
const recording = readFileSync(join(pay,'journey/played.wav'))
if (digest(recording)!==journey.signal.source_sha256 || recording.length!==44+2*journey.signal.samples)
  throw new Error('Unexpected sample')
const samples = Float32Array.from({length:journey.signal.samples}, (_,i)=>recording.readInt16LE(44+2*i)/32768)
const signed = decode(samples,44100)
const {sender,receiver:recipient,hash} = journey.receipt
if (createChain('local').inspect(signed,recipient,sender).hash!==hash) throw new Error('Unexpected transfer')

// Reuse the archived capture and decoder. Inline only their static resources
// so an evaluator can use the file offline without placing them at /pay/.
const options = {absWorkingDir:root,write:false, minify:true, bundle:true, platform:'browser',
  format:'iife',target:'es2022', nodePaths:[modules],legalComments:'inline'}
const worker = (await build({...options,entryPoints:['../pay/src/listen-worker.js']})).outputFiles[0].text
const worklet = text(join(pay,'src/input-worklet.js'))
const sources = JSON.parse(text(join(pay,'results/manifest.json'))).files
for (const file of ['listen.js','listen-worker.js','input-worklet.js']) {
  if (digest(text(join(pay,'src',file)))!==sources['pay/src/'+file]) throw new Error('Review updated '+file)
}
const bundle = await build({...options,entryPoints:['web/app.mjs'],metafile:true,
  define:{DEMO_TERMS:JSON.stringify({sender,recipient,hash}), LAB_SAMPLE:JSON.stringify([...signed])},
  plugins:[{name:'inline-audio',setup(builder){
    builder.onLoad({filter:/[/\\]pay[/\\]src[/\\]listen\.js$/},()=>{
      let code=text(join(pay,'src/listen.js'))
      for (const [asset,script] of [['listen-worker.js',worker],['input-worklet.js',worklet]]) {
        const label="'/pay/"+asset+"'"
        if (!code.includes(label)) throw new Error('Missing media asset '+asset)
        code=code.replace(label,()=>'URL.createObjectURL(new Blob(['+JSON.stringify(script)+'],{type:"text/javascript"}))')
      }
      // Tie the generated object URLs to the existing task lifecycle.
      const contents=code.replaceAll('URL.createObjectURL(new Blob(', 'assetURL(task,new Blob(') +
        '\nfunction assetURL(task,blob){ const url=URL.createObjectURL(blob); task.clean(()=>URL.revokeObjectURL(url)); return url }\n'
      return {contents,loader:'js'}
    })
  }}]})
const js=bundle.outputFiles[0].text
if (js.includes('eth_sendRawTransaction') || js.includes('localStorage')) throw new Error('Outbound or storage code in demo')
const inputs=Object.entries(Object.values(bundle.metafile.outputs)[0].inputs).filter(([,value])=>value.bytesInOutput)
const libs=[...new Set(inputs.map(([name])=>name.match(/node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1]).filter(Boolean))]
const notices=libs.map(name=>{
  for (const filename of ['LICENSE','LICENSE.md','LICENSE.txt']) {
    try { return name+'\n'+text(join(modules,name,filename)) } catch {}
  }
  throw new Error('Missing notice '+name)
})
for (const font of ['bricolage-grotesque','dm-sans']) notices.push(text(join(vendor,font+'-LICENSE.txt')))
writeFileSync(join(root,'dist/THIRD-PARTY.txt'),notices.join('\n\n'))
notices.unshift(text(join(root,'sdk/LICENSE')),text(join(root,'sdk/NOTICE')))
const css=text(join(root,'web/style.css')).replace(/font:([a-z-]+)\.woff2/g,(_,name)=>
  'data:font/woff2;base64,'+readFileSync(join(vendor,name+'.woff2')).toString('base64'))
const html=text(join(root,'web/index.html')).replace('/* STYLE */',()=>css)
  .replace('/* PROGRAM */',()=>js.replace(/<\/script/gi,'<\\/script'))
  .replace('<!-- LICENSES -->',()=>notices.join('\n\n').replaceAll('&','&amp;').replaceAll('<','&lt;'))
writeFileSync(join(root,'dist/Cryptomusic-Try.html'),html)
console.log(JSON.stringify({file:'Cryptomusic-Try.html',hash,bytes:Buffer.byteLength(html),sha256:digest(html),libs}))
