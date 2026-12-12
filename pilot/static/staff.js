import {$,esc,date,money,icon,show,modal,confirmAction,pending,api,on,submit,operation,message,problem,scan,SIDE_B,logo,campaignQuery} from './ui.js'

let demo, role, campaigns, selected
const names = {
  listener_opened:'Listener opened',listening_started:'Listening started',candidate_decoded:'Signal candidate',
  campaign_resolved:'Campaign matched',offer_displayed:'Offer shown',claim_requested:'Claim requested',
  coupon_issued:'Coupon reserved',coupon_redeemed:'Coupon redeemed',allocation_released:'Reservation released'
}
const sourceNames={digital:'Digital demo',audio:'Microphone',qr:'QR',manual:'Manual',file:'File',link:'Direct link'}
const clean = text => text.replace(/[\s-]/g,'').toUpperCase()
const pair = (name,value)=>`<div class="label-pair"><span>${name}</span><b>${value}</b></div>`
const staffLabel = ()=>`<div class="row between"><span class="minor">${role==='manager'?'Campaign manager':'Merchant till'}</span>
  <button class="link" id="logout">Sign out</button></div>`
function logout() {
  on('#logout',async()=>{
    try { await api('logout',{}); location.reload() }
    catch { problem('network',()=>location.reload()) }
  })
}

export function staff(session, expected, entry) {
  campaigns=session.campaigns
  selected=entry
  demo=session.demo
  role=expected
  if (session.role!==role) {
    const title=role==='merchant'?'Merchant till':'Campaign manager'
    show(`<section class="panel card ink stack">
      <div class="eyebrow">${icon('lock')} Staff access</div>
      <h1>${title}</h1><p>${role==='merchant'?'Check a coupon and confirm the purchase meets its terms.':'Review offers, spending limits and results.'}</p>
      <form id="access" class="stack">${demo?`<p class="callout">Demo access · Fictional transactions only. Anyone with this demo can open the staff views.</p>`:
        '<label>One-time staff code<input name="token" type="password" autocomplete="one-time-code" required></label>'}
        <p role="alert" class="bad"></p><button id="login" class="btn">${demo?'Open demo':'Sign in'} ${icon('arrow')}</button>
      </form></section>`)
    submit('#access',async data=>{
      $('#login').disabled=true
      try {
        const result=await api('login',{role,...data})
        if (result.outcome==='success') return enter()
        $('.bad').textContent=message(result.reason)
      } catch { $('.bad').textContent=message('network') }
      $('#login').disabled=false
    })
  } else return enter()
}

function enter() {
  const manager=role==='manager'
  const prior=pending(manager?'config':'redeem')
  if (!prior) return manager?dashboard():till()
  const detail=manager
    ? Object.entries(prior).filter(([k])=>k!=='key').map(([k,v])=>pair(esc(k.replaceAll('_',' ')),esc(v))).join('')
    : pair('Counter',esc(prior.location))+pair('Coupon','•••• '+esc(prior.code.slice(-6)))
  show(`<section class="panel stack">${staffLabel()}<article class="card ink stack">
    <span class="tag grey">Pending</span><h1>Review prior request</h1>${detail}
    <p>Check the original order with staff before retrying. This can complete the request if it didn’t reach the service.</p>
    <button class="btn" id="reconcile">Retry original request</button>
    <p class="hint">If the request already succeeded, the same receipt will return. Never issue a second discount.</p>
  </article></section>`)
  logout()
  on('#reconcile',()=>manager?configure(prior):redeem(prior))
}

function till(location=selected.locations[0],reason='') {
  const stores=[...new Set(campaigns.flatMap(c=>c.locations))]
  show(`<section class="panel stack">
    ${staffLabel()}
    <article class="card ink stack">
      <div><h1>Check a coupon</h1><p>Scan the customer’s wallet QR or enter the code shown below it.</p></div>
      <form id="check" class="stack">
        <label>Participating location<select name="location" id="location">${stores.map(name=>`<option value="${esc(name)}" ${name===location?'selected':''}>${esc(name)}</option>`).join('')}</select></label>
        <label>Coupon code<input id="code" required name="code" placeholder="26 letters and digits" maxlength="48" autocapitalize="characters" autocomplete="off" spellcheck="false"></label>
        <button type="button" class="btn outline" id="scan">${icon('scan')} Scan QR</button>
        <p class="bad" role="alert">${reason?message(reason):''}</p>
        <button class="btn" id="validate">Validate coupon ${icon('arrow')}</button>
      </form>
    </article>
    <p class="hint">Checking a coupon doesn’t spend it. The till must be online for redemption.</p>
  </section>`)
  logout()
  on('#scan',()=>scan(value=>/^[A-Z2-7]{26}$/.test(value)?value:null,value=>{$('#code').value=value;$('#check').requestSubmit()}))
  submit('#check',async data=>{
    const code=clean(data.code)
    if (!/^[A-Z2-7]{26}$/.test(code)) {
      $('.bad').textContent='Enter all 26 characters, using letters A–Z and digits 2–7.'
      return
    }
    const location=data.location
    $('#validate').disabled=true
    try {
      const result=await api('validate',{code,location})
      if (result.outcome==='success') return review(result.coupon,location)
      if (result.reason==='unauthorized') return problem(result.reason)
      $('.bad').textContent=message(result.reason)
    } catch { $('.bad').textContent=message('network') }
    $('#validate').disabled=false
  })
}

function review(c,location) {
  const legacy=c.id===SIDE_B
  const field=legacy?'coffee':'eligible'
  const confirmation=legacy?'I confirm a regular or large brewed coffee purchase.':
    'I confirm the purchase meets all the offer conditions above.'
  show(`<section class="panel stack">${staffLabel()}
    <article class="card ink stack">
      <div class="row">${logo(c)}<b>${esc(c.name)}</b></div>
      <span class="tag">Valid · Reserved</span><div><h1>${esc(c.offer)}</h1><p>${esc(c.terms)}</p></div>
      <div class="stack tight">${pair('Counter',esc(location))}${pair('Coupon','•••• '+esc(c.code.slice(-6)))}
        ${pair('Discount',money(c.face_cents)+' CAD')}${pair('Expires',date(c.expires_at))}</div>
      <hr class="dash">
      <label class="row check"><input type="checkbox" id="${field}">${confirmation}</label>
      <p class="hint">Merchant attestation · ${demo?'Fictional sale. ':''}No cash register connection.</p>
      <button class="btn" disabled id="redeem">Redeem coupon ${icon('check')}</button>
    </article><button class="link" id="back">Cancel check</button>
  </section>`)
  logout()
  const consent=$('#'+field)
  consent.onchange=()=>{$('#redeem').disabled=!consent.checked}
  on('#back',()=>till(location))
  on('#redeem',()=>redeem({id:c.id,code:c.code,location,[field]:consent.checked}))
}
function redeem(data) {
  return operation('redeem',data,result=>{
    const q=result.coupon
    show(`<section class="panel stack">${staffLabel()}
      <article class="card ink stack">${q?`
        <span class="tag">Recorded online</span>
        <div><h1>Redeemed</h1><p>${esc(q.name)} · ${esc(q.offer)}</p></div>
        <div class="callout">${pair('Discount',money(q.face_cents)+' CAD')}${pair('Counter',esc(data.location))}</div>
        ${pair('Coupon','•••• '+esc(q.code.slice(-6)))}${pair('Recorded',date(q.redeemed_at))}`:
        `<h1>Redemption declined</h1><p class="bad" role="alert">${message(result.reason)}</p>`}
        <button class="btn" id="next">Check next coupon ${icon('arrow')}</button>
      </article>
    </section>`)
    logout()
    on('#next',()=>till(data.location))
  })
}

function conversion(row) {
  if (!row || !row.denominator) return '—'
  return `${row.converted}/${row.denominator} · ${Math.round(100*row.ratio)}%`
}
function reporting(d) {
  const sources=['audio','digital','link','qr','manual','file'].map(key=>[key,d.sources[key]||{}])
  const timings=Object.entries(d.latencies)
  const issues=Object.entries(d.errors)
  return `<div class="dashgrid">
    <section class="card stack"><h2>From listen to till</h2>
      <p class="hint">Browser sessions since ${date(d.from_at)}. Each step shows how many of the previous step’s sessions also reached it. Releases use issued sessions as the base.</p>
      <table><thead><tr><th>Stage</th><th>Sessions</th><th>Conversion</th></tr></thead><tbody>
        ${Object.entries(names).map(([k,name])=>`<tr><td>${name}${d.origins[k]==='client'?' *':''}</td><td>${d.counts[k]}</td><td>${conversion(d.conversions[k])}</td></tr>`).join('')}
      </tbody></table>
      <p class="hint">* Reported by the browser. Other steps come from service records. Codes can skip listening. Sessions can appear via several paths.</p>
      <h3>Access paths</h3>
      ${Object.keys(d.sources).length?'':'<p class="hint">No activity yet. Open the listener to see the first results.</p>'}
      <table id="access-paths"><thead><tr><th>Source</th><th>Shown</th><th>Issued</th><th>Used</th></tr></thead>
        <tbody>${sources.map(([k,s])=>`<tr data-source="${k}"><td>${esc(sourceNames[k])}</td><td>${s.offer_displayed||0}</td><td>${s.coupon_issued||0}</td><td>${s.coupon_redeemed||0}</td></tr>`).join('')}</tbody></table>
      <p class="hint">Event counts by access path. Shared codes and session changes are possible. These counts don’t prove ad exposure, unique people or additional sales.</p>
    </section>
    <div class="stack">
      <section class="card stack"><h3>Time to offer</h3>
        ${timings.length?`<table><thead><tr><th>Client stage</th><th>Events</th><th>Median</th><th>95th</th></tr></thead><tbody>
          ${timings.map(([k,t])=>`<tr><td>${esc(names[k])}</td><td>${t.n}</td><td>${(t.p50/1000).toFixed(2)}s</td><td>${(t.p95/1000).toFixed(2)}s</td></tr>`).join('')}</tbody></table>`:'<p class="hint">No timed events yet.</p>'}
        <p class="hint">Measured from listening start or code entry. Offer time includes service lookup and mixes access paths.</p>
        <hr><h3>Issues</h3>
        ${issues.length?issues.map(([k,count])=>pair(esc(k.replaceAll('_',' ')),count)).join(''):'<p class="hint">No issues reported.</p>'}
      </section>
      <section class="card stack"><h3>Activity log</h3>
        ${d.audit.map((a,i)=>`<div ${i>3?'class="older" hidden':''}><b>${esc(a.actor)} · ${esc(a.action)}</b><p>${esc(a.detail)}</p><small>${date(a.at)}</small></div>`).join('')}
        ${d.audit.length>4?'<button id="more" class="link">Show recent history</button>':''}
      </section>
    </div></div>`
}
async function dashboard(notice='') {
  let d
  const params=campaignQuery(selected.id)
  try {d=await api('dashboard'+params)} catch {return problem()}
  if (!d.campaign) return problem(d.reason)
  const c=d.campaign, closed=c.status==='revoked'
  show(`<section class="dashboard stack">
    ${staffLabel()}
    ${demo?`<div class="campaign-switch">
      <label>Campaign<select id="campaign-picker">${campaigns.map(option=>`<option value="${option.id}" ${option.id===c.id?'selected':''}>${esc(option.name)} · ${esc(option.offer)} · ${option.id.slice(-4)}</option>`).join('')}</select></label>
      <a href="/studio${params}" class="link">${params?'View in Studio':'Open Studio'} ${icon('arrow')}</a>
    </div>`:''}
    <div class="row between"><div class="row">${logo(c)}<h1>${esc(c.name)}</h1><span class="tag ${c.status==='active'?'':'grey'}">${esc(c.status)}</span></div>
      <div class="row"><button class="btn outline" id="reload" aria-label="Refresh">${icon('refresh')}<span>Refresh</span></button>
      ${closed?'':`<button class="btn outline" id="pause">${c.paused?'Resume':'Pause'} claims</button>
        <button class="btn" id="settings">Setup</button>`}</div></div>
    <div><p><b>${esc(c.offer)}</b> · ${esc(c.terms)} ${c.locations.map(esc).join(' & ')} · Ends ${date(c.ends_at)}</p>
      <p class="hint">${demo?'Evaluation data · Fictional sales · ':''}As of ${date(d.to_at)} · Amounts in CAD</p></div>
    ${notice?`<p role="status" class="callout">${esc(notice)}</p>`:''}
    <div class="grid3">
      <article class="card dark stack tight"><span class="minor">Remaining allocation</span>
        <div class="big">${c.remaining}<span> / ${c.quantity}</span></div>
        <progress aria-label="Allocation committed" max="${c.quantity}" value="${c.reserved+c.redeemed}"></progress>
        <p>${c.reserved} reserved · ${c.redeemed} redeemed</p></article>
      <article class="card stack tight"><span class="minor">Discounts settled</span><div class="big">${money(c.settled_cents)}</div>
        <p class="muted">${money(c.reserved_cents)} held for reservations</p></article>
      <article class="card stack tight"><span class="minor">Budget left</span><div class="big">${money(c.remaining_cents)}</div>
        <p class="muted">${money(c.budget_cents)} maximum liability</p></article>
    </div>
    <div class="row between"><p class="hint">Face value ${money(c.face_cents)} each. Fulfilment cost is tracked separately by the merchant.</p>
      <div class="row"><a class="link" download href="/api/export.csv${params}">Export CSV</a><a class="link" download href="/api/export.json${params}">JSON</a></div></div>
    ${reporting(d)}
  </section>`)
  logout()
  if ($('#campaign-picker')) $('#campaign-picker').onchange=e=>location.assign('/campaign?id='+e.target.value)
  on('#more',()=>{document.querySelectorAll('.older').forEach(el=>el.hidden=false);$('#more').remove()})
  on('#reload',()=>dashboard())
  on('#settings',()=>setup(c))
  on('#pause',()=>configure({action:c.paused?'resume':'pause'}))
}
function configure(data) {
  const request=data.key?data:{...data,id:selected.id}
  return operation('config',request,r=>{
    const id=request.id||SIDE_B
    if (id!==selected.id) return location.assign('/campaign?id='+id)
    return dashboard(r.outcome==='success'?
    ({pause:'Claims paused. Reserved coupons remain valid.',resume:'Pause removed. Dates and limits still apply.',edit:'Campaign settings saved.',revoke:'Campaign withdrawn. All active reservations released.'})[data.action]:
      message(r.reason))
  })
}
function setup(c) {
  if (c.id!==SIDE_B) {
    modal('Campaign setup',`<div class="stack">
      <p>Published terms are fixed. You can pause claims or withdraw the offer here.</p>
      ${pair('Starts',date(c.starts_at))}
      ${pair('Ends',date(c.ends_at))}
      ${pair('Quantity',c.quantity)}
      ${pair('Reservation',c.lifetime_minutes+' minutes')}
      ${pair('Liability cap',money(c.budget_cents)+' CAD')}
      <a class="btn" href="/studio?id=${c.id}">View in Studio ${icon('arrow')}</a>
      <button class="link" id="revoke">Emergency withdrawal</button></div>`)
    return bindRevoke()
  }
  const datetime=(key,label)=>`<label>${label} (UTC)<input type="datetime-local" step="1" required name="${key}" value="${c[key].slice(0,19)}"></label>`
  const dialog=modal('Campaign setup',`<form class="stack" id="edit">
    <p>${esc(c.offer)} · ${money(c.face_cents)} CAD each · ${c.locations.map(esc).join(' & ')}</p>
    <div class="grid2">
      <label>Quantity<input type="number" name="quantity" min="1" max="100000000" required value="${c.quantity}"></label>
      <label>Cap in CAD<input type="number" name="cap" step="0.01" min="0" max="1000000" required value="${(c.budget_cents/100).toFixed(2)}"></label>
    </div>
    <label>Reservation length in minutes<input type="number" name="duration" min="1" max="43200" required value="${c.lifetime_minutes}"></label>
    ${datetime('starts_at','Start')}${datetime('ends_at','End')}
    <p class="hint">Pausing stops new claims. Existing reservations keep their original expiry.</p>
    <button class="btn" id="save">Save changes</button></form>
    <hr><button class="link" id="revoke">Emergency withdrawal</button>`)
  submit('#edit',data=>{
    const request={action:'edit',quantity:Number(data.quantity),budget_cents:Math.round(Number(data.cap)*100),lifetime_minutes:Number(data.duration)}
    // Leave untouched limits alone if another manager changed them in the meantime.
    for (const key of ['quantity','budget_cents','lifetime_minutes']) {
      if (request[key]===c[key]) delete request[key]
    }
    for (const key of ['starts_at','ends_at']) {
      const value=new Date(data[key]+'Z').toISOString()
      if (value.slice(0,19)!==c[key].slice(0,19)) request[key]=value
    }
    dialog.close()
    configure(request)
  })
  bindRevoke()
}
function bindRevoke() {
  on('#revoke',()=>confirmAction('Withdraw this offer?', 'All reserved coupons will be revoked immediately. The service will log the action. This cannot be undone.', 'Withdraw and revoke',()=>configure({action:'revoke'})))
}
