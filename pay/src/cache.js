// Only immutable public resources and the Base testnet shell. Never cache lab state, RPC or a payment.
const version='cm-pay-__VERSION__'
const assets=__FILES__
self.addEventListener('install',event=>event.waitUntil(caches.open(version).then(cache=>cache.addAll(assets))))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys()) if(name.startsWith('cm-pay-')&&name!==version)await caches.delete(name)
  await self.clients.claim()
})()))
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url)
  if(event.request.method!=='GET'||url.origin!==location.origin||!assets.includes(url.pathname))return
  event.respondWith(fetch(event.request).catch(async()=> (await caches.open(version)).match(url.pathname)))
})
