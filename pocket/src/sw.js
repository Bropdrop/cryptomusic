const name='cm-pocket-__BUILD__'
const assets=__ASSETS__
self.addEventListener('install',e=>e.waitUntil(caches.open(name).then(c=>c.addAll(assets))))
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith('cm-pocket-')&&key!==name)await caches.delete(key)
  await self.clients.claim()
})()))
self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url)
  if(e.request.method!=='GET'||url.origin!==location.origin||!assets.includes(url.pathname))return
  e.respondWith((async()=>{
    const cache=await caches.open(name)
    // A new lab run has a different account scope. Prefer today's shell.
    if(e.request.mode==='navigate'){
      try {
        const res=await fetch(e.request,{signal:AbortSignal.timeout(4500)})
        if(res.ok && res.headers.get('x-pocket-build')!==name.slice(10))return res
      } catch {}
    }
    return await cache.match(url.pathname) || fetch(e.request)
  })())
})
