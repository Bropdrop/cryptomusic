/** Static test-wallet host. Only --lab loads a local EVM or accepts RPC requests. */
import http from 'node:http'
import https from 'node:https'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const env=process.env
const host=env.HOST || '127.0.0.1', port=Number(env.PORT || 3030)
const labEnabled=process.argv.includes('--lab')
const origin='http://localhost'
const read=path=>readFile(new URL(path,import.meta.url))
const bytes = new Map()
for(const [name, src] of Object.entries({
  '/pay/brand.svg':'src/brand.svg','/pay/look.css':'src/look.css',
  '/pay/dm.woff2':'../pilot/static/vendor/dm-sans.woff2',
  '/pay/display.woff2':'../pilot/static/vendor/bricolage-grotesque.woff2',
  '/pay/input-worklet.js':'src/input-worklet.js',
})) bytes.set(name,await read(src))
for(const [out,src] of [['/pay/main.js','main'],['/pay/listen-worker.js','listen-worker']]){
  const result=await build({entryPoints:[fileURLToPath(new URL('./src/'+src+'.js',import.meta.url))],
    write:false,bundle:true,format:'esm',minify:true,target:'es2022',platform:'browser'})
  bytes.set(out,result.outputFiles[0].contents)
}
const shell=(await read('src/index.html')).toString()
bytes.set('/pay',Buffer.from(shell.replace('LAB_SESSION','')))
const worker=(await read('src/cache.js')).toString()
const hash=createHash('sha256').update(worker)
for(const v of bytes.values())hash.update(v)
const revision=hash.digest('hex').slice(0,16)
bytes.set('/pay/cache.js',Buffer.from(worker.replace('__VERSION__',revision).replace('__FILES__',JSON.stringify([...bytes.keys()]))))
const lab=labEnabled?await (await import('./lab.mjs')).startLab():null
if(lab) bytes.set('/pay/lab',Buffer.from(shell.replace('LAB_SESSION',lab.id)))
const mime={js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',woff2:'font/woff2',svg:'image/svg+xml'}
const handler=async(req,res)=>{
  const send=(code,body='',type='text/plain')=>{
    res.writeHead(code,{'Content-Type':type})
    res.end(req.method==='HEAD'?undefined:body)
  }
  const json=(body,code=200)=>send(code,JSON.stringify(body),'application/json')
  try {
    const path=new URL(req.url,origin).pathname
    const connect=path==='/pay/lab' ? '' : ' https://sepolia.base.org https://sepolia-sequencer.base.org'
    res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self'"+connect+
      "; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; img-src 'self' data:; worker-src 'self'; media-src 'self' blob:")
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Permissions-Policy','microphone=(self),camera=(self),geolocation=()')
    res.setHeader('Cache-Control','no-store')
    if(req.method==='POST' && lab && (path==='/rpc'||path==='/lab/fund')){
      if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return send(415)
      const site=req.headers['sec-fetch-site']
      if(site && !['same-origin','none'].includes(site)) return send(403)
      if(req.headers.origin && site!=='same-origin' && new URL(req.headers.origin).host!==req.headers.host) return send(403)
      const chunks=[]
      let size=0
      for await(const chunk of req){
        size+=chunk.length
        if(size>32768) return send(413)
        chunks.push(chunk)
      }
      const data=JSON.parse(Buffer.concat(chunks).toString())
      if(path==='/rpc')return json(await lab.rpc(data))
      try{return json(await lab.fund(data.address))}
      catch{return json({error:'Local credit unavailable. Each wallet can be funded once per rehearsal.'},409)}
    }
    if(!['GET','HEAD'].includes(req.method))return send(405)
    if(path==='/'||path==='/pay/'){
      res.setHeader('Location','/pay')
      return send(302)
    }
    if(path==='/pay/cache.js')res.setHeader('Service-Worker-Allowed','/pay')
    if(bytes.has(path))return send(200,bytes.get(path),mime[path.split('.').at(-1)]||'text/html; charset=utf-8')
    return send(404,'Unavailable. For an isolated rehearsal start the host with --lab.')
  } catch {return send(400,'Invalid request')}
}
const tls=env.TLS_CERT&&env.TLS_KEY
if(!!env.TLS_CERT!==!!env.TLS_KEY)throw Error('Set both TLS_CERT and TLS_KEY')
const server=tls?https.createServer({cert:await readFile(env.TLS_CERT),key:await readFile(env.TLS_KEY)},handler):http.createServer(handler)
server.listen(port,host,()=>console.log('Cryptomusic Pay • '+(tls?'https':'http')+'://'+host+':'+server.address().port+'/pay'+(lab?' • local EVM at /pay/lab':'')))
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{
  server.close()
  server.closeAllConnections()
  await lab?.close()
  process.exit(0)
})
