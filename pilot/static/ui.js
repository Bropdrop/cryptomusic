import qrcode from './vendor/qr.js'

export const $ = selector => document.querySelector(selector)
export const esc = s => String(s ?? '').replace(/[&<>"']/g, k => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[k])
export const date = value => new Intl.DateTimeFormat('en-GB', {
  day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', second:'2-digit',
  timeZone:'UTC', timeZoneName:'short'
}).format(new Date(value))
export const money = cents => (cents/100).toLocaleString('en-CA', {style:'currency',currency:'CAD'})
export const uid = () => [...crypto.getRandomValues(new Uint8Array(16))].map(n => n.toString(16).padStart(2,'0')).join('')
export const on = (selector, fn) => { if ($(selector)) $(selector).onclick = fn }
export const submit = (selector, fn) => {
  $(selector).onsubmit = e => { e.preventDefault(); fn(Object.fromEntries(new FormData(e.target))) }
}
export const SIDE_B = '53B10C0FFEE1'
export const validId = id => typeof id==='string' && /^[A-F0-9]{12}$/.test(id)
export const campaignQuery = id => validId(id) && id!==SIDE_B ? '?id='+id : ''
export const media = (id, file) => '/studio/media/'+encodeURIComponent(id)+'/'+file
export function logo(c) {
  if (!c.has_logo || !validId(c.id)) return ''
  return `<img class="brand-logo" src="${media(c.id,'logo.png')}" width="48" height="48" alt="">`
}
const paths = {
  mic:'M9 5a3 3 0 1 1 6 0v6a3 3 0 1 1-6 0z M5 10v1a7 7 0 1 0 14 0v-1M12 18v4M9 22h6',
  play:'M6 4v16l13-8Z', stop:'M5 5h14v14H5Z', close:'M6 6l12 12M18 6 6 18',
  key:'M2 5h20v14H2zM6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8',
  lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 15v2',
  waves:'M2 11v2M6 7v10M10 3v18M14 6v12M18 9v6M22 11v2',
  check:'M4 13l5 5L20 6', copy:'M9 9h11v12H9zM5 15H4V3h11v2',
  wallet:'M21 8H4c-2 0-2-4 0-4h14v4M2.5 6v13a2 2 0 0 0 2 2H21V8M21 12h-6v5h6',
  scan:'M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5M3 12h18',
  arrow:'M3 12h17m-7-7 7 7-7 7', refresh:'M3 10a9 9 0 1 1 2 8M3 4v6h6'
}
export function icon(name) {
  return `<svg class="ico" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round"
    stroke-linejoin="round" fill="${['play','stop'].includes(name)?'currentColor':'none'}" aria-hidden="true"><path d="${paths[name]}"/></svg>`
}
export function qr(value) {
  const q = qrcode(0, 'M')
  q.addData(value)
  q.make()
  return `<div class="qr" role="img" aria-label="QR code">${q.createSvgTag({cellSize:6,margin:24})}</div>`
}
export function show(html) {
  $('main').innerHTML = html
  $('main').focus({preventScroll:true})
  window.scrollTo(0,0)
}
export function modal(title, content) {
  const dialog = $('dialog')
  dialog.innerHTML = `<div class="stack"><div class="row between"><h2 id="dialog-title">${title}</h2>
    <button class="iconbtn" id="close" aria-label="Close">${icon('close')}</button></div>${content}</div>`
  on('#close', () => dialog.close())
  if (!dialog.open) dialog.showModal()
  return dialog
}
export function confirmAction(title, text, action, callback) {
  const dialog = modal(title,`<p>${text}</p><button class="btn danger" id="confirm">${action}</button>
    <button class="link" id="keep">Go back</button>`)
  on('#keep', () => dialog.close())
  on('#confirm', () => {dialog.close(); callback()})
}
export function read(key) {
  try { return JSON.parse(localStorage.getItem('cm:'+key)) } catch { return null }
}
export function save(key, data) {
  try {
    if (data) localStorage.setItem('cm:'+key, JSON.stringify(data))
    else localStorage.removeItem('cm:'+key)
    return true
  } catch { return false }
}
export async function api(route, data) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 8500)
  try {
    const r = await fetch('/api/'+route, {
      signal:ctrl.signal, cache:'no-store', redirect:'error',
      ...(data ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)} : {})
    })
    const body = await r.json()
    if (r.status >= 500 || !body.outcome) throw Error('network')
    return body
  } finally { clearTimeout(timer) }
}

const errors = {
  network:'Connection needed. Check your internet connection and try again.',
  unsupported:'Use Chrome on Android over HTTPS, or enter the offer code.',
  denied:'Allow microphone access in your browser’s site settings, then tap Listen again. You can also use a code.',
  stopped:'Your microphone is off. Tap Listen when the ad starts.',
  background:'Listening stopped when you left this screen. Keep it open for the next ad.',
  audio_error:'We couldn’t read the sound. Close other audio apps and try again.',
  no_offer:'No offer detected. Move closer to the speaker and start listening before the next ad.',
  unknown_campaign:'This offer code isn’t registered. Check it and try again.',
  paused:'New claims are paused. Existing reservations are still valid.',
  scheduled:'This offer hasn’t started yet.', ended:'This offer has ended.',
  revoked:'This offer has been withdrawn.', cancelled:'This reservation was cancelled.',
  exhausted:'All available coupons are reserved or redeemed. Check back for released spots.',
  already_used:'Already used. This coupon cannot be redeemed again.', expired:'This coupon has expired.',
  wrong_location:'This location is outside the offer.', wrong_merchant:'This coupon belongs to a different merchant.',
  unknown_coupon:'Coupon unavailable. Check the code and participating merchant.',
  rate_limited:'Too many requests. Please wait one minute before retrying.',
  eligibility_required:'Confirm the eligible purchase and offer conditions before redeeming.',
  campaign_mismatch:'This code belongs to another campaign. Check the campaign and try again.',
  frozen_terms:'Published campaign terms are fixed. Create a new version in Studio.',
  coffee_required:'Confirm an eligible coffee purchase before redeeming.',
  unauthorized:'Staff access needed. Sign in again.', session_changed:'Your session changed. Open the wallet to check before trying again.', session_required:'Enable cookies and reopen the listener.',
  frozen_window:'The dates would invalidate a current reservation.',
  committed_allocation:'Keep enough stock and budget for every reserved and redeemed coupon.',
  invalid_request:'Check the entries and try again.', key_conflict:'This request conflicts with a saved operation.',
}
export const message = reason => errors[reason] || 'Unable to complete that request. Please try again.'
export function problem(reason='network', retry=()=>location.reload()) {
  show(`<div class="panel card stack"><h1>Let’s try again</h1><p role="alert">${message(reason)}</p>
    <button id="retry" class="btn">Try again</button><a class="link" href="/">Back to listener</a></div>`)
  on('#retry',retry)
}

// Keep intents separate even if two tabs submit at the same time.
export function pending(route) {
  const prefix = 'cm:pending:'+route+':'
  try {
    return Object.keys(localStorage).filter(k=>k.startsWith(prefix))
      .map(k=>read(k.slice(3))).find(body=>body?.key)
  } catch { return null }
}

// A retry supplies the original body and key. It can only clear its own journal entry.
export function operation(route, data, finish) {
  const body = data.key ? data : {...data, key:uid()}
  const store = 'pending:'+route+':'+body.key
  const persisted = save(store, body)
  let uncertain = Boolean(data.key)
  const run = async () => {
    show(`<div class="panel card stack"><h2 aria-live="polite">Checking with the service…</h2><p>Keep this screen open.</p></div>`)
    try {
      const result = await api(route, body)
      if (result.reason === 'unauthorized' || result.reason === 'session_required') {
        // A first attempt rejected before execution has nothing to reconcile.
        if (!uncertain) save(store, null)
        return problem(result.reason)
      }
      if (result.outcome === 'temporary_error' && result.reason !== 'rate_limited') throw Error('temporary')
      save(store, null)
      return finish(result)
    } catch {
      uncertain = true
      show(`<div class="panel card stack"><span class="tag grey">Pending</span><h1>Connection needed</h1>
        <p role="alert">We can’t confirm the result yet. Reconnect and check the same request.${route==='redeem'?' Wait for confirmation before handing over the item.':''}</p>
        ${persisted?'':'<p>Keep this tab open. Your browser can’t save this request.</p>'}
        <button class="btn" id="retry">Check result</button></div>`)
      on('#retry',run)
    }
  }
  return run()
}

// Camera is optional. Treat even a QR as text. Never navigate to its contents.
export async function scan(match, done) {
  const dialog = modal('Scan QR code',`<p id="scanNotice" role="status">Allow camera access to scan the code.</p>
    <video autoplay playsinline muted hidden></video><button id="type" class="link">Use manual entry</button>`)
  on('#type', () => dialog.close())
  const video = $('dialog video')
  let stream, closed=false, timer
  function stop() {
    closed = true
    clearTimeout(timer)
    stream?.getTracks().forEach(t => t.stop())
    document.removeEventListener('visibilitychange',dismiss)
    window.removeEventListener('pagehide',dismiss)
  }
  function dismiss() { if (document.hidden) dialog.close() }
  document.addEventListener('visibilitychange',dismiss)
  window.addEventListener('pagehide',dismiss)
  dialog.addEventListener('close',stop,{once:true})
  timer = setTimeout(()=>dialog.close(),30000)
  try {
    const detector = new BarcodeDetector({formats:['qr_code']})
    stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}})
    if (closed || !dialog.open) return stop()
    video.hidden=false
    video.srcObject=stream
    await video.play()
    $('#scanNotice').textContent='Hold the code in view.'
    while (!closed && dialog.open) {
      const found = await detector.detect(video)
      if (found.length && !closed) {
        const value = match(found[0].rawValue)
        if (value) { stop(); dialog.close(); return done(value) }
        $('#scanNotice').textContent='Wrong code format. Try another code.'
      }
      await new Promise(r=>setTimeout(r,180))
    }
  } catch {
    stop()
    if (dialog.open) $('#scanNotice').textContent='Camera scanning unavailable here. Enter the printed code instead.'
  }
}
