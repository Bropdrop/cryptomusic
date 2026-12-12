// Cache only public app files on this origin. No API or credential-bearing response enters CacheStorage.
const version='cm-shell-1'
const files=['index.html','app.js','style.css','mark.svg','sleeve.svg','ui.js','receiver.js','decoder.mjs',
  'decoder-worklet.js','vendor/bricolage-grotesque.woff2','vendor/dm-sans.woff2','vendor/qr.js']
  .map(name=>'/static/'+name)
self.addEventListener('install',e=>e.waitUntil(caches.open(version).then(c=>c.addAll(files))))
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const key of await caches.keys()) if(key.startsWith('cm-shell-')&&key!==version) await caches.delete(key)
  await self.clients.claim()
})()))
self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url)
  if(url.origin!==location.origin||e.request.method!=='GET') return
  const shell=['/','/listen','/c','/wallet'].includes(url.pathname)
  if(!shell&&!files.includes(url.pathname)) return
  e.respondWith(fetch(e.request).catch(async()=>{
    const cached=await caches.open(version)
    return (await cached.match(shell?'/static/index.html':url.pathname)) || Response.error()
  }))
})
