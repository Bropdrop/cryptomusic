// Private, static PWA host. The public profile contacts Base Sepolia directly.
import http from 'node:http'
import https from 'node:https'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {build} from 'esbuild'

const files=new Map()
const load=p=>readFile(new URL(p,import.meta.url))
const lab=process.argv.includes('--lab')?await (await import('./lab/start.mjs')).startLab():null
const root=lab?'/pocket/lab':'/pocket'
const set=(p,data)=>files.set('/pocket/'+p,Buffer.from(data))
for(const [dest,path] of Object.entries({
  'body.woff2':'../pilot/static/vendor/dm-sans.woff2',
  'title.woff2':'../pilot/static/vendor/bricolage-grotesque.woff2',
  'style.css':'src/style.css','icon-192.png':'src/icon-192.png','icon-512.png':'src/icon-512.png'
}))set(dest,await load(path))
for(const entry of ['app','listen-worker','input-worklet']){
  const output=await build({entryPoints:[fileURLToPath(new URL('src/'+entry+'.js',import.meta.url))],
    bundle:true,write:false,minify:true,format:'esm',target:'es2022',platform:'browser',legalComments:'inline'})
  set(entry+'.js',output.outputFiles[0].contents)
}
const shell=String(await load('src/index.html'))
const worker=String(await load('src/sw.js'))
for(const local of lab?[false,true]:[false]){
  const path=local?'/pocket/lab':'/pocket'
  const manifest=local?'lab.webmanifest':'pay.webmanifest'
  set(manifest,JSON.stringify({name:local?'Pocket Change Lab':'Pocket Change • Base Sepolia',
    short_name:local?'Pocket Lab':'Pocket Change',id:path,start_url:path,scope:'/pocket',
    display:'standalone',theme_color:'#faf8ee',background_color:'#faf8ee',
    icons:[192,512].map(n=>({src:'/pocket/icon-'+n+'.png',type:'image/png',sizes:n+'x'+n,purpose:'any maskable'}))}))
  files.set(path,Buffer.from(shell.replace('__MANIFEST__',manifest).replace('__LOCAL__',local?lab.id:'')))
}
const hash=createHash('sha256').update(worker)
for(const [file,bytes] of files)hash.update(file).update(bytes)
const buildId=hash.digest('hex').slice(0,16)
set('sw.js',worker.replace('__BUILD__',buildId).replace('__ASSETS__',JSON.stringify([...files.keys()])))
const mime={js:'text/javascript',css:'text/css',png:'image/png',webmanifest:'application/manifest+json',woff2:'font/woff2'}
async function handler(req,res){
  const url=new URL(req.url,'http://localhost')
  const path=url.pathname
  const send=(code,data='',type='text/plain')=>{
    res.writeHead(code,{'Content-Type':type})
    res.end(req.method==='HEAD'?undefined:data)
  }
  const json=body=>send(200,JSON.stringify(body),'application/json')
  const connect=path==='/pocket'?' https://sepolia.base.org https://sepolia-sequencer.base.org':''
  res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self'"+connect+
    "; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; img-src 'self' data: blob:; worker-src 'self'; media-src 'self' blob:")
  res.setHeader('Permissions-Policy','microphone=(self),camera=(self),geolocation=()')
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('X-Pocket-Build',buildId)
  if(path==='/pocket/sw.js')res.setHeader('Service-Worker-Allowed','/pocket')
  if(path==='/'||path==='/pocket/'){res.setHeader('Location',root);return send(302)}
  if(req.method==='POST'&&lab&&['/pocket/rpc','/pocket/fund'].includes(path)){
    const site=req.headers['sec-fetch-site']
    if(site&&!['same-origin','none'].includes(site))return send(403)
    if(req.headers.origin && site!=='same-origin' && new URL(req.headers.origin).host!==req.headers.host)return send(403)
    if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return send(415)
    if(url.searchParams.has('session')&&url.searchParams.get('session')!==lab.id)return send(409)
    let n=0
    const chunks=[]
    for await(const chunk of req){
      n+=chunk.length
      if(n>20_480)return send(413)
      chunks.push(chunk)
    }
    const msg=JSON.parse(Buffer.concat(chunks))
    if(path.endsWith('fund'))return json(await lab.fund(msg.address))
    return json(await lab.rpc(msg))
  }
  if(!['GET','HEAD'].includes(req.method))return send(405)
  if(!files.has(path))return send(404,'Unavailable. Start the server with --lab for local EVM access.')
  send(200,files.get(path),mime[path.split('.').at(-1)]||'text/html; charset=utf-8')
}
const {TLS_KEY,TLS_CERT,HOST='127.0.0.1',PORT='3040'}=process.env
if(!!TLS_KEY!==!!TLS_CERT)throw Error('Specify both TLS_KEY and TLS_CERT')
const listener=(req,res)=>handler(req,res).catch(()=>{res.writeHead(400);res.end('Request refused')})
const server=TLS_KEY?https.createServer({key:await readFile(TLS_KEY),cert:await readFile(TLS_CERT)},listener):http.createServer(listener)
server.listen(Number(PORT),HOST,()=>console.log('Pocket Change • '+(TLS_KEY?'https':'http')+'://'+HOST+':'+server.address().port+root+' • '+buildId))
for(const sig of ['SIGINT','SIGTERM'])process.once(sig,async()=>{
  server.close()
  server.closeAllConnections()
  await lab?.close()
  process.exit(0)
})
