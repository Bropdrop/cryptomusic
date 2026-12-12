import {listen,stopPlayback} from './receiver.js'
import {$,esc,date,money,icon,qr,show,modal,confirmAction,read,save,api,on,submit,uid,pending,
  operation,message,problem,SIDE_B,validId,campaignQuery,media,logo} from './ui.js'

const path=location.pathname
const query=new URLSearchParams(location.search)
const requested=query.get('id')?.toUpperCase()
const sourceText={digital:'Digital demo',audio:'Microphone',qr:'QR code',manual:'Offer code',file:'Local file',link:'Direct link'}
const label={reserved:'Reserved',redeemed:'Redeemed',cancelled:'Cancelled',expired:'Expired',revoked:'Withdrawn'}
const fallback={id:SIDE_B,name:'Side B Coffee'}
let session, lastSource='manual', walletTimer, invitation

function active(href) {
  document.querySelectorAll('nav a').forEach(a => {
    if (a.pathname===href) a.setAttribute('aria-current','page')
    else a.removeAttribute('aria-current')
  })
}
function context(id) {
  const params=campaignQuery(id)
  $('#home').href=params?'/listen'+params:'/'
  $('#saved').href='/wallet'+(session.coupons.some(q=>q.id===id)?params:'')
  $('#merchant').href='/merchant'+params
  $('#results').href='/campaign'+params
  $('#speaker').href='/play'+params
  $('#studio').href='/studio'+params
  $('#notice').textContent=session.demo?(params?'Evaluation campaign · No cash value':'Fictional campaign · No cash value'):'Cryptomusic'
}
function event(name,source,key,id,ms,reason) {
  api('event',{event:name,source,key,id,ms,reason}).catch(()=>{}) // best effort only
}
function cachedCoupons(saved) {
  // Migrate the earlier single-coupon display cache on first use.
  return saved?.coupons ?? (saved?.coupon?[saved.coupon]:[])
}
function walletCount() {
  const count=session.coupons.filter(q=>q.status==='reserved').length
  $('#saved').textContent=count?'Wallet ('+count+')':'Wallet'
}
function remember(coupons) {
  session.coupons=coupons
  walletCount()
  save('wallet',coupons.length ? {coupons,marker:session.marker,at:Date.now(),demo:session.demo} : null)
}
function updateCoupon(q) {
  const saved=read('wallet')
  const current=saved?.marker===session.marker?cachedCoupons(saved):session.coupons
  const prior=current.find(c=>c.id===q.id)
  // Never overwrite newer entitlements or a final status with a replayed hold.
  if (prior && (prior.issued_at>q.issued_at || (prior.code===q.code && prior.status!=='reserved'))) return prior
  remember([q,...current.filter(c=>c.id!==q.id)])
  return q
}

function cover(bottom) {
  const c=invitation
  let art='<img class="art" src="/static/sleeve.svg" width="600" height="438" alt="Side B Coffee’s dancing coffee cup and vinyl record">'
  if (c.id!==SIDE_B) {
    art=c.has_art?`<img class="art campaign-art" src="${media(c.id,'art.png')}" alt="">`:
      `<div class="campaign-disc" aria-hidden="true"><div>${logo(c)||icon('waves')}</div></div>`
  }
  return `<figure class="poster">${art}${bottom}</figure>`
}
function listener(error) {
  active($('#home').pathname)
  const c=invitation, custom=c.id!==SIDE_B
  const seconds=custom?Math.ceil(c.seconds):15
  const title=custom?`<h1 class="headline brand-title">Listen for<br><span>${esc(c.name)}</span></h1>`:
    `<h1 class="headline">Hear the offer.<br>Claim your <span class="underline">coupon.<svg viewBox="0 0 245 16" aria-hidden="true" preserveAspectRatio="none"><path d="M2 13Q98-5 242 8Q241 12 233 12Q123 6 5 17Z" fill="#ff6037"/></svg></span></h1>`
  show(`<section class="hero">
    <div>
      <div class="eyebrow">${icon('waves')} ${custom?'Evaluation campaign':'Audio coupons'}</div>
      ${title}
      <p class="intro">${custom?'Tap Listen, allow the microphone, then play the ad on a nearby speaker. Keep this screen open for up to 35 seconds.':'Hear a participating ad nearby? Tap Listen and keep this screen open for up to 35 seconds.'}</p>
      ${error ? `<p class="bad" role="alert">${message(error)}</p>` : ''}
      <div class="actions">
        <button class="btn" id="listen">${icon('mic')} Listen</button>
        <button class="link" id="manual">${icon('key')} Enter a code</button>
      </div>
      <p class="privacy">${icon('lock')} Audio stays on your device.</p>
    </div>
    ${cover(`<figcaption class="row track">
      ${custom&&c.has_art?logo(c):''}
      <div><b>${esc(c.name)}</b><small>${session.demo?seconds+' sec · Digital demo, no mic':'Counter offer · Flip the Cup'}</small></div>
      <button class="btn bright" id="demo" ${session.demo?'':'hidden'}>${icon('play')} Play demo</button>
    </figcaption>`)}
  </section>`)
  on('#listen',()=>capture())
  on('#demo',()=>capture(custom?media(c.id,'ad.mp3'):'/audio/side-b-15.mp3',seconds))
  on('#manual',manual)
}
function manual() {
  const dialog=modal('Enter an offer code',`
    <form class="stack" id="manualForm">
      <label>12-character offer code<input required autocapitalize="characters" autocomplete="off" name="id" pattern="[A-Fa-f0-9]{12}" maxlength="12" placeholder="From the counter card"></label>
      <p class="hint">You can also scan the offer QR with your phone’s camera. To use an issued coupon, open your wallet.</p>
      <button class="btn">Find offer ${icon('arrow')}</button>
    </form>`)
  submit('#manualForm',data=>{dialog.close();resolve(data.id.toUpperCase(),'manual')})
}

async function capture(file,seconds=35) {
  const source=file?'digital':'audio', key=uid()
  show(`<div class="hero">
    <section class="live"><span class="minor">${file?'Digital demo · No mic':'Microphone'}</span>
      <h1 id="status" aria-live="polite">${file?'Loading the ad…':'Allow microphone access'}</h1>
      <canvas width="820" height="140" class="meter" aria-hidden="true"></canvas>
      <p id="guide">${file?'Playing the ad directly into the listener.':'Keep this screen open near the speaker. Audio stays on this device.'}</p>
      <div class="row between"><span class="clock" id="time">0:00 / 0:${seconds}</span>
      <button id="stop" class="btn">${icon('stop')} Stop</button></div>
    </section>
    ${cover(`<figcaption class="row track">${icon('waves')}<div><b>${esc(invitation.name)}</b><small>${file?'Digital playback':'Counter campaign'}</small></div></figcaption>`)}
  </div>`)
  const ctx=$('canvas').getContext('2d'), levels=Array(58).fill(5)
  let last=-1, start
  function draw(t,rms) {
    if (t-last<.045) return
    last=t
    levels.shift()
    levels.push(Math.min(125,6+rms*550))
    ctx.clearRect(0,0,820,140)
    ctx.lineWidth=8
    ctx.lineCap='round'
    levels.forEach((h,i)=>{
      ctx.strokeStyle=i>44?'#ff6037':'#fff4d8'
      ctx.beginPath();ctx.moveTo(8+i*14,70-h/2);ctx.lineTo(8+i*14,70+h/2);ctx.stroke()
    })
    $('#time').textContent='0:'+String(Math.floor(t)).padStart(2,'0')+' / 0:'+seconds
  }
  draw(0,0)
  on('#stop',stopPlayback)
  try {
    const report=await listen({file,play:!!file,
      onStart(){
        start=performance.now()
        event('listening_started',source,key,invitation.id)
        $('#status').textContent=file?'Playing & listening…':'Listening…'
      },
      onProgress:(t,limit,rms)=>draw(t,rms),
      onCandidate:report=>event('candidate_decoded',source,key,report.id || invitation.id,performance.now()-start)
    })
    // A two-frame demo can qualify after its first invitation. Don't
    // leave an entire second invitation playing behind the review screen.
    if (file && seconds-report.audioSeconds>2) stopPlayback()
    await resolve(report.id,source,key,start)
  } catch(e) {
    event('error',source,key,invitation.id,undefined,e.code || 'audio_error')
    listener(e.code || 'audio_error')
  }
}
function ticketHeader(c,offline=false) {
  return `<div class="row between ticket-top"><div class="row">${offline?'':logo(c)}<h2>${esc(c.name)}</h2></div>${icon('waves')}</div>
    ${c.has_art&&!offline?`<img class="ticket-art" src="${media(c.id,'art.png')}" alt="">`:''}`
}
async function resolve(id,source,key=uid(),start=performance.now()) {
  if (!validId(id)) return listener('unknown_campaign')
  lastSource=source
  show('<div class="panel card stack"><h2 aria-live="polite">Checking the offer…</h2><p>Looking up the terms and availability.</p></div>')
  let result
  try { result=await api('resolve',{id,key,source}) }
  catch { return problem('network',()=>resolve(id,source,key,start)) }
  if (!result.campaign || result.campaign.id!==id) return listener(result.reason || 'unknown_campaign')
  const {campaign:c,coupon:q}=result
  context(id)
  const held=['reserved','redeemed'].includes(q?.status)
  const ready=c.status==='active'
  show(`<section class="panel stack">
    <div class="row between"><span class="tag">Offer found</span><span class="hint">${sourceText[source]}</span></div>
    <article class="card ticket">
      ${ticketHeader(c)}
      <div class="stack inside">
        <div><h1>${esc(c.offer)}</h1><p>${esc(c.terms)}</p></div>
        <hr class="dash">
        <div class="stack tight">
          <div class="label-pair">Locations <b>${c.locations.map(esc).join(' · ')}</b></div>
          <div class="label-pair">Available <b>${c.remaining} of ${c.quantity}</b></div>
          ${id!==SIDE_B?`<div class="label-pair">Value <b>${money(c.face_cents)} CAD</b></div>`:''}
          <div class="label-pair">Offer ends <b>${date(c.ends_at)}</b></div>
        </div>
        ${held?`<p class="callout">You’ve already ${q.status==='reserved'?'claimed':'used'} this offer.</p><button id="existing" class="btn">View coupon</button>`:
          ready?`<p class="callout">Claim to reserve your ${id===SIDE_B?'oatcake':'coupon'} for ${c.lifetime_minutes} ${c.lifetime_minutes===1?'minute':'minutes'} or until the offer ends, whichever comes first.</p>
          <button id="claim" class="btn">Claim coupon ${icon('arrow')}</button>`:
          `<p class="bad">${message(c.status)} ${c.status==='scheduled'?date(c.starts_at):''}</p>`}
      </div>
    </article><a class="link" href="/listen${campaignQuery(id)}">Back to listener</a>
  </section>`)
  event('offer_displayed',source,key,id,performance.now()-start)
  on('#existing',()=>wallet(q))
  on('#claim',()=>mutate('claim',{id,source}))
}
function mutate(route,data) {
  clearTimeout(walletTimer)
  return operation(route,{...data,marker:session?.marker},async result=>{
    if (!result.coupon) return problem(result.reason,()=>resolve(data.id || SIDE_B,lastSource))
    const cached=updateCoupon(result.coupon)
    // An idempotent replay can contain an older state. Re-read the live wallet.
    try {
      const live=await api('wallet'+campaignQuery(cached.id))
      if (live.outcome!=='success') throw Error('network')
      wallet(live.coupon,false,cached.id)
    }
    catch { wallet(cached,true) }
  })
}
function wallet(q,offline=false,missingId) {
  clearTimeout(walletTimer)
  document.onvisibilitychange=null
  active('/wallet')
  if (!q && missingId) {
    if (!offline) remember(session.coupons.filter(c=>c.id!==missingId))
    return show(`<div class="panel card stack">
      <span class="eyebrow">${icon('wallet')} Wallet</span>
      <h1>No coupon for this offer</h1>
      <p>${offline?'No saved copy is available. Reconnect to check.':'This browser has no coupon for the requested offer.'}</p>
      ${session.coupons.length?'<a class="btn" href="/wallet">View other coupons</a>':''}
      <a class="link" href="/listen${campaignQuery(missingId)}">Open listener</a>
    </div>`)
  }
  if (!q) return show(`<div class="panel card stack">
    <span class="eyebrow">${icon('wallet')} Wallet</span><h1>No coupons yet</h1>
    <p>When you claim an offer, your coupon will appear here on this browser.</p>
    <a class="btn" href="/">Open listener ${icon('arrow')}</a></div>`)
  if (!offline) q=updateCoupon(q)
  const id=q.id
  context(id)
  const multiple=session.coupons.length>1
  history.replaceState(null,'','/wallet'+(multiple?'?id='+id:campaignQuery(id)))
  const valid=q.status==='reserved', elapsed=new Date(q.expires_at)<=new Date()
  show(`<section class="panel stack">
    ${multiple?`<label>Saved coupons
      <select id="coupon-picker">${session.coupons.map(item=>`<option value="${esc(item.id)}" ${item.id===id?'selected':''}>${esc(item.name)} · ${esc(item.offer)} · ${label[item.status]}</option>`).join('')}</select>
    </label>`:''}
    <div class="row between"><h1>Your coupon</h1><span class="tag ${valid&&!offline?'':'grey'}">${offline?'Saved copy':label[q.status]}</span></div>
    ${offline?`<p class="bad" role="status">Offline copy · Last known status was ${label[q.status].toLowerCase()}. ${elapsed?'The displayed expiry has passed.':''} Reconnect to check. The till must be online.</p>`:''}
    <article class="card ticket">
      ${ticketHeader(q,offline)}
      <div class="stack tight inside">
        <div><h2>${esc(q.offer)}</h2><p>${esc(q.terms)}</p></div>
        <b>${q.locations.map(esc).join(' · ')}</b>
        ${valid?`<hr class="dash"><div class="center">
          <p class="hint">Show this code to the cashier</p>
          ${qr(q.code)}
          <div class="credential">${esc(q.code.match(/.{6}$|.{4}/g).join(' '))}</div>
          <button class="link wide" id="copy">${icon('copy')} Copy code</button>
        </div><hr class="dash"><div class="label-pair">Expires <b>${date(q.expires_at)}</b></div>`:
          `<p class="callout">${q.redeemed_at?'Redeemed '+date(q.redeemed_at):message(q.status)}</p>`}
      </div>
    </article>
    <div class="row between"><button class="link" id="refresh">${icon('refresh')} Check status</button>
      ${valid&&!offline?'<button class="link" id="cancel">Cancel coupon</button>':''}
      ${!offline&&['expired','cancelled'].includes(q.status)?'<button class="btn" id="again">Claim again</button>':''}
    </div>
    <p class="hint">Keep this code private. A saved copy on this browser is available to anyone using the device.</p>
  </section>`)
  if (multiple) $('#coupon-picker').onchange=e=>{
    const target=e.target.value
    if (offline) return wallet(session.coupons.find(c=>c.id===target),true)
    location.assign('/wallet?id='+target)
  }
  on('#copy',async e=>{
    const btn=e.currentTarget
    try { await navigator.clipboard.writeText(q.code);btn.textContent='Copied' }
    catch { btn.textContent='Select the code above to copy' }
  })
  on('#cancel',()=>confirmAction('Release this reservation?', 'This code will stop working and someone else can claim the spot.', 'Cancel coupon',()=>mutate('cancel',{id,code:q.code})))
  on('#refresh',()=>location.reload())
  on('#again',()=>resolve(q.id,'manual'))
  const view=$('.credential')
  if (!view || offline) return
  function schedule() {
    walletTimer=setTimeout(check,Math.min(15000,Math.max(2000,new Date(q.expires_at)-Date.now()+500)))
  }
  async function check() {
    clearTimeout(walletTimer)
    if (document.hidden || !view.isConnected) return
    try {
      const live=await api('wallet'+campaignQuery(id))
      if (live.outcome!=='success') throw Error('network')
      const updated=live.coupon
      if (!view.isConnected) return
      if (updated?.status!=='reserved'||updated.code!==q.code) {
        $('dialog').close()
        wallet(updated,false,id)
      } else schedule()
    } catch {if (view.isConnected) wallet(q,true)}
  }
  document.onvisibilitychange=check
  schedule()
}

function speaker() {
  const {id,name}=invitation
  const direct=location.origin+'/c?id='+id
  const tracks=id===SIDE_B?[30,15].map(n=>['Flip the Cup · '+n+' seconds','/audio/side-b-'+n+'.mp3']):
    [[name+' · '+Math.ceil(invitation.seconds)+' seconds',media(id,'ad.mp3')]]
  show(`<section class="hero"><div class="stack">
    <div class="minor">Counter playback</div><h1>Play the ad</h1>
    <p>Use a second device to open the listener. Tap Listen, allow the microphone, then start the music here.</p>
    ${tracks.map(([name,url])=>`<label>${esc(name)}
      <audio controls preload="none" src="${url}"></audio></label>`).join('')}
    <p class="hint">Use an external speaker. Listening to audio inside the same phone isn’t supported.</p></div>
    <div class="card stack center ink"><h2>Open the listener</h2>${qr(location.origin+'/listen'+campaignQuery(id))}
    <p>Scan with your phone camera, then tap Listen.</p><hr class="dash">
    <details><summary>QR &amp; manual offer without sound</summary>${qr(direct)}
    <a class="link" href="${direct}">${id}</a></details></div></section>`)
  const players=[...document.querySelectorAll('audio')]
  players.forEach(t=>t.onplay=()=>players.forEach(x=>{if(x!==t)x.pause()}))
}

function help() {
  modal('How it works',`<section class="stack" id="how">
    <div><h3>1. Open and listen</h3><p>Scan the listener QR or open this page. Tap Listen before a nearby ad starts and allow microphone access. Stop anytime. The digital demo plays and reads a file directly.</p></div>
    <div><h3>2. Review and claim</h3><p>Check the terms and tap Claim coupon. Keep cookies enabled. Claims are limited by campaign and browser session.</p></div>
    <div><h3>3. Show your wallet</h3><p>Show the code at a participating location with an eligible purchase. The till checks it online.</p></div>
    <p class="hint">Audio stays here. We send offer codes and interaction events to this service. Your wallet is saved on this browser. Clear site data to remove the local copy and end access to this session.</p>
  </section>`)
}

async function main() {
  on('#help',help)
  let offline=false
  try {session=await api('session');if (session.outcome!=='success') throw Error()}
  catch {
    offline=true
    const saved=read('wallet')
    session={demo:saved?.demo,coupons:cachedCoupons(saved)}
  }
  session.coupons??=cachedCoupons(session)
  session.campaigns??=[fallback]
  const entryId=requested??SIDE_B
  const entry=session.campaigns.find(c=>c.id===entryId)
  invitation=entry || fallback
  $('#mode').textContent=offline?'Offline':session.demo?'Demo':'Pilot'
  $('#studio').hidden=!session.demo
  context(invitation.id)
  active(['/merchant','/campaign','/wallet'].includes(path)?path:$('#home').pathname)
  if (offline) walletCount()
  else remember(session.coupons)
  if (['/merchant','/campaign'].includes(path)) {
    if (offline || !entry) return problem(offline?'network':'unknown_campaign')
    const {staff}=await import('./staff.js')
    return staff(session,path==='/merchant'?'merchant':'manager',entry)
  }
  if (path==='/play') return entry?speaker():problem(offline?'network':'unknown_campaign')
  for (const route of ['claim','cancel']) {
    const previous=pending(route)
    if (!previous || offline) continue
    if (previous.marker!==session.marker) {
      show(`<div class="panel card stack"><h2>Browser session changed</h2><p>We can’t check the previous request from this session. No new request has been sent.</p><button class="btn" id="dismiss">Dismiss old request</button></div>`)
      on('#dismiss',()=>{save('pending:'+route+':'+previous.key,null); location.reload()})
      return
    }
    return mutate(route,previous)
  }
  if (path==='/wallet') {
    if (requested!==undefined) {
      if (!validId(requested)) return problem('unknown_campaign')
      return wallet(session.coupons.find(q=>q.id===requested),offline,requested)
    }
    const selected=session.coupons.find(q=>q.status==='reserved') || session.coupons[0]
    return !selected && offline ? problem() : wallet(selected,offline)
  }
  if (path==='/listen' && !entry) return problem(offline?'network':'unknown_campaign')
  const direct=path==='/c'
  const source=direct?(query.get('source')==='link'?'link':'qr'):undefined
  if (entry) event('listener_opened',source,uid(),entry.id)
  if (direct) return resolve(requested||'',source)
  listener()
}
main().catch(()=>problem())
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(()=>{})
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
window.addEventListener('online',()=>{if ($('#mode').textContent==='Offline' && location.pathname==='/wallet')location.reload()})
