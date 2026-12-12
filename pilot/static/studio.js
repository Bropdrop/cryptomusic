import {$, esc, date, money, uid, on, submit, icon, qr, show, modal, confirmAction, media, validId} from './ui.js'

const endpoint = '/api/studio'
const picture = (c, file) => media(c.id, file+'.png')+'?v='+c.revision
const duration = seconds => Number(seconds.toFixed(2))+' s'
const available = c => Math.min(c.quantity,Math.floor(c.budget_cents/c.face_cents))
const alertBox = '<p class="bad" role="alert" hidden></p>'
const tag = (text, good=true) => `<span class="tag ${good?'':'grey'}">${esc(text)}</span>`
const status = c => tag(c.status,c.status==='active')
const pair = (label,value) => `<div class="label-pair"><span>${label}</span><b>${esc(value)}</b></div>`
const check = (id,label) => `<label class="check row"><input type="checkbox" name="${id}" id="${id}" value="yes" required><span>${label}</span></label>`
const next = (id,label) => `<button class="btn" id="${id}">${label} ${icon('arrow')}</button>`
const url = c => endpoint+'/'+c.id
const back = '<a class="link" href="/studio">All campaigns</a>'
let busy = false
async function request(path, data, method=data?'POST':'GET'){
  const multipart = data instanceof FormData
  const controller = new AbortController()
  const timer = setTimeout(()=>controller.abort(), 60000)
  try {
    const response = await fetch(path,{method,cache:'no-store',redirect:'error',signal:controller.signal,
      headers:data && !multipart?{'Content-Type':'application/json'}:{},
      body:multipart?data:JSON.stringify(data)})
    const r = await response.json()
    if(!response.ok || r.outcome!=='success') throw new Error(response.status===401 || response.status===403
      ? 'Open Studio again and sign in as a manager.' : (r.message || r.reason || 'Check your entries.'))
    return r
  } finally { clearTimeout(timer) }
}
async function run(action, selector, text='Saving…'){
  if(busy) return
  const button = selector && $(selector)
  const alert = $('dialog[open] [role=alert]') || $('main [role=alert]')
  const prior = button?.innerHTML
  if(alert) alert.hidden=true
  if(button){button.textContent=text;button.disabled=true}
  busy=true
  try { await action() }
  catch(e) {
    const msg = e instanceof TypeError || e instanceof DOMException || e instanceof SyntaxError
      ? 'Connection interrupted. Check your campaign before retrying. Your form is still here.' : e.message
    if(alert?.isConnected){alert.textContent=msg;alert.hidden=false;alert.scrollIntoView({block:'center'})}
    else {show(`<section class="card stack"><h1>Studio unavailable</h1><p role="alert">${esc(msg)}</p>${back}</section>`)}
  } finally {
    busy=false
    if(button){button.innerHTML=prior;button.disabled=false}
  }
}
function screen(content){
  document.querySelectorAll('audio').forEach(a=>a.pause())
  show(content)
}
function welcome(){
  screen(`<div class="hero welcome">
    <div class="stack roomy"><span class="minor">${icon('waves')} Business workspace</span>
    <h1>Turn your ad into an offer.</h1>
    <p class="lead">Bring your own audio or start with a musical template. Set a limit, check the finished ad and release your coupon.</p>
    <div>${next('login','Open demo Studio')}</div>${alertBox}
    <small>Shared evaluation space. Anyone with access can manage these campaigns. Use only permitted, non-sensitive files and fictional offers.</small></div>
    <div class="desk"><img alt="" src="/static/deck.svg"></div></div>`)
  on('#login',()=>run(async()=>{await request('/api/login',{role:'manager'});await open()},'#login','Opening…'))
}
async function open(){
  $('#logout').hidden=false
  const id = new URLSearchParams(location.search).get('id')
  if(validId(id)){
    const {campaign:c} = await request(endpoint+'/'+id)
    return c.released_at?monitor(c):c.report?preview(c):assets(c)
  }
  const [{campaigns},{campaign}] = await Promise.all([request(endpoint),request('/api/dashboard')])
  function row(c,seed=false){
    const src = seed?'/static/sleeve.svg':c.has_art?picture(c,'art'):c.has_logo?picture(c,'logo'):'/static/deck.svg'
    const metric = (num,label)=>`<div class="metric"><span class="value">${num}</span><small>${label}</small></div>`
    return `<article class="campaign-item card"><img class="thumb ${c.has_logo&&!c.has_art?'':'cover'}" src="${src}" alt="">
      <div><h3>${esc(c.name)}</h3><p>${esc(c.offer)}</p></div>${status(c)}
      ${metric(c.remaining??available(c),c.status==='draft'?'Planned':'Remaining')}${metric(c.redeemed??'–','Redeemed')}
      <a class="btn outline" href="${seed?'/campaign':'/studio?id='+c.id}">${c.status==='draft'?'Continue':'Manage'}</a></article>`
  }
  screen(`<div class="stack roomy"><section class="mast desk"><div class="stack"><h1>Your campaigns</h1>
    <p>Add a musical invitation to your ad and give each eligible listener their own coupon.</p>
    <button class="btn" id="new">＋ New campaign</button></div><img src="/static/deck.svg" alt=""></section>
    <section class="campaign-list"><div class="row between"><h2>Campaigns</h2><small>Shared evaluation workspace</small></div>
    ${campaigns.map(c=>row(c)).join('')}${row(campaign,true)}</section>${alertBox}</div>`)
  on('#new',()=>terms())
}

const steps = ['Offer','Audio','Preview','Test','Release']
function stage(c,index,title,subtitle,content){
  const released=!!c?.released_at
  const canVisit=i=>!released && c && i!==index && index>0 && (i<index || c.report)
  const nav = steps.map((label,i)=>`<li class="${i<index?'done':''}">
    <button id="step${i}" ${i===index?'aria-current="step"':''} ${canVisit(i)?'':'disabled'}>
    <b>${i<index?icon('check'):i+1}</b>${label}</button></li>`).join('')
  screen(`<div class="stepcontent">${released?'':'<ol aria-label="Campaign setup" class="steps">'+nav+'</ol>'}
    <div class="row between heading"><div><h1>${title}</h1><p class="muted">${esc(subtitle)}</p></div>
    ${c&&!released?'<button class="link" id="discard">Delete draft</button>':back}</div>${content}</div>`)
  ;[terms,assets,preview,tests,review].forEach((fn,i)=>{if(canVisit(i))on('#step'+i,()=>{if(!busy)fn(c)})})
  on('#discard',()=>confirmAction('Delete this draft?','This permanently removes the draft, its audio, artwork and checks.','Delete draft',
    ()=>run(async()=>{await request(url(c),{revision:c.revision},'DELETE');location.assign('/studio')})))
}
const local = value => {
  const d = new Date(value)
  return new Date(+d - d.getTimezoneOffset()*60000).toISOString().slice(0,16)
}
function terms(c){
  const key=uid()
  const field=(name,label,tip,len)=>`<label>${label}<input name="${name}" maxlength="${len}" required value="${esc(c?.[name])}" placeholder="${tip}"></label>`
  const number=(name,label,value,cad=false)=>`<label>${label}<input type="number" required inputmode="${cad?'decimal':'numeric'}" name="${name}" min="${cad ? 0.01 : 1}" step="${cad ? 0.01 : 1}" value="${value}"></label>`
  stage(c,0,'Create your offer','Customers see these terms when they find the campaign.',`
   <form id="terms"><div class="sections"><section class="card stack">
   ${field('name','Business name','Luna Cinema',60)}
   ${field('offer','Offer headline','Free small popcorn',90)}
   ${field('eligible','Eligible purchase','One adult cinema ticket',160)}
   <label>Participating locations <small>· Separate with commas</small><input name="locations" required placeholder="Riverside, Uptown" value="${esc(c?.locations.join(', '))}"></label>
   <label>Extra conditions <small>· Optional</small><textarea name="restrictions" rows="2" maxlength="320" placeholder="For example, valid at evening screenings only">${esc(c?.restrictions)}</textarea></label>
   </section><section class="card stack">
   <div class="numbers dates"><label>Start<input name="starts_at" type="datetime-local" required value="${local(c?.starts_at||Date.now())}"></label>
   <label>End<input name="ends_at" type="datetime-local" required value="${local(c?.ends_at||Date.now()+30*86400000)}"></label></div>
   <small>Times in ${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)} · Preview shows UTC</small>
   <div class="numbers">
   ${number('quantity','Quantity',c?.quantity??100)}
   ${number('lifetime_minutes','Hold in minutes',c?.lifetime_minutes??30)}
   ${number('face','Discount each (CAD)',((c?.face_cents??350)/100).toFixed(2),true)}
   ${number('budget','Max budget (CAD)',((c?.budget_cents??35000)/100).toFixed(2),true)}
   </div><div class="note stack tight"><b id="funded" aria-live="polite"></b>
   <p>One hold per browser session. Each claim sets aside stock and the full discount until use, cancellation or expiry. Holds end by campaign close.</p></div>
   </section></div>${alertBox}
   <div class="bottom row">${back}${c?.report?'<small>Saving starts a new test record.</small>':''}${next('save','Save & add audio')}</div></form>`)
  const form=$('#terms')
  const amounts = f => ({quantity:+f.quantity,face_cents:Math.round(100*f.face),budget_cents:Math.round(100*f.budget)})
  form.oninput=()=>{
    const a=amounts(Object.fromEntries(new FormData(form)))
    const n=a.face_cents>0?Math.max(0,Math.floor(available(a))):0
    $('#funded').textContent=`${n} funded coupons · CAD ${money(n*a.face_cents)} maximum exposure`
  }
  form.oninput()
  submit('#terms',f=>run(async()=>{
    const data={...amounts(f),key,name:f.name,eligible:f.eligible,offer:f.offer,restrictions:f.restrictions,
      locations:f.locations.split(',').map(v=>v.trim()),lifetime_minutes:+f.lifetime_minutes,
      starts_at:new Date(f.starts_at).toISOString(),ends_at:new Date(f.ends_at).toISOString(),revision:c?.revision}
    const {campaign}=await request(c?url(c):endpoint,data)
    history.replaceState(null,'','/studio?id='+campaign.id)
    assets(campaign)
  },'#save'))
}

function assets(c){
  const imageInput = (key,label)=>`<div class="uploadzone">
    <label>${label}<input type="file" name="${key}" accept="image/png,image/jpeg"></label>
    ${c['has_'+key]?`<img alt="" class="mini-logo" src="${picture(c,key)}"><label class="check row"><input type="checkbox" name="remove_${key}" value="yes">Remove existing ${label.toLowerCase()}</label>`:''}</div>`
  stage(c,1,'Add your audio',c.name+' · '+c.offer,`
    <form id="files"><div class="sections"><section class="card stack">
    <div class="pickers"><button id="uploadMode" type="button">Upload audio</button><button id="templateMode" type="button">Use template</button></div>
    <div id="upload" class="stack tight"><div class="uploadzone"><label>Your ad or music<input name="audio" type="file" accept="audio/wav,audio/mpeg,.mp3,.wav"></label>
    <small>WAV (PCM) or MP3 · up to 18 seconds · 12 MiB</small></div>
    ${c.original_name?`<small>Leave blank to reuse <a class="link" href="${media(c.id,'original')}">${esc(c.original_name)}</a>.</small>`:''}
    <p>We keep the original and append a 15-second musical invitation with spoken instructions.</p></div>
    <div id="template" class="stack tight"><h2>First Light</h2><p>A bright, spoken invitation over an original musical theme. Two complete invitations give late listeners a second chance.</p>
    ${c.original_name?'<small>This replaces your upload. Download the original before switching.</small>':''}</div>
    <div class="note" id="length" role="status"></div>
    </section><section class="card stack"><div><h2>Make it yours</h2>
    <small>Optional PNG or JPEG · 3 MiB and 8 MP each</small></div>
    ${imageInput('logo','Business logo')}${imageInput('art','Coupon artwork')}
    <small>Artwork is decorative. The terms you entered control the offer.</small></section></div>
    <div class="bottom row"><button class="link" type="button" id="editTerms">Edit offer</button>
    ${check('rights','I have permission to use these files in this shared demo.')}
    ${next('generate','Generate ad')}</div>${alertBox}
    <p class="samples"><small>Try Luna Cinema with our sample <a class="link" href="/studio/sample/luna.wav">ad</a>, <a class="link" href="/studio/sample/luna.png">logo</a> and <a class="link" href="/studio/sample/popcorn.png">artwork</a>.</small></p></form>`)
  const file=$('[name=audio]')
  let template=c.report?.mode==='template'
  let seconds=c.report?.input?.seconds
  function mode(value){
    template=value
    $('#upload').hidden=value
    $('#template').hidden=!value
    $('#uploadMode').setAttribute('aria-pressed',String(!value))
    $('#templateMode').setAttribute('aria-pressed',String(value))
    file.required=!value&&!c.original_name
    $('#length').textContent=value?'30 seconds · Two invitations':seconds?
      duration(seconds)+' + 15 s = '+duration(seconds+15)+' total':'Your recording + 15 seconds · Up to 33 seconds total'
  }
  mode(template)
  // Keep a draft change from being skipped via the step links.
  $('#files').onchange=()=>document.querySelectorAll('.steps li:nth-child(n+3) button').forEach(b=>b.disabled=true)
  on('#uploadMode',()=>mode(false))
  on('#templateMode',()=>mode(true))
  on('#editTerms',()=>terms(c))
  file.onchange=()=>{
    const selected=file.files[0]
    seconds=selected?null:c.report?.input?.seconds
    mode(template)
    if(!selected)return
    const source=URL.createObjectURL(selected)
    const player=new Audio()
    player.onloadedmetadata=player.onerror=()=>{
      URL.revokeObjectURL(source)
      if(file.files[0]===selected && Number.isFinite(player.duration) && $('#length')){
        seconds=player.duration
        mode(template)
      }
    }
    player.src=source
  }
  submit('#files',()=>run(async()=>{
    const data=new FormData($('#files'))
    for(const [key,v] of [...data]) if(v instanceof File&&!v.name)data.delete(key)
    if(template)data.delete('audio')
    data.set('mode',template?'template':data.has('audio')?'upload':'reuse')
    data.set('revision',c.revision)
    preview((await request(url(c)+'/generate',data)).campaign)
  },'#generate','Creating & checking files…'))
}

function ticket(c){
  return `<section class="card customer-preview">
    <div class="ticket-top media-line">${c.has_logo?`<img class="mini-logo" alt="" src="${picture(c,'logo')}">`:icon('wallet')}<h2>${esc(c.name)}</h2></div>
    ${c.has_art?`<img class="banner" alt="" src="${picture(c,'art')}">`:''}
    <div class="inside stack tight"><span class="minor">Customer offer</span><h2>${esc(c.offer)}</h2><p>${esc(c.terms)}</p><hr>
    ${pair('Locations',c.locations.join(' · '))}${pair('Ends',date(c.ends_at))}${pair('Hold',c.lifetime_minutes+' min or until close')}
    ${pair('Available at launch',available(c))}</div></section>`
}
const player = c=>`<audio controls id="listenPreview" preload="metadata" aria-label="Finished advertisement" src="${media(c.id,'ad.mp3')}?v=${c.revision}"></audio>`
const downloads = c=>['wav','mp3'].map(fmt=>`<a class="btn outline" download href="${media(c.id,'ad.'+fmt)}?download=1">↓ ${fmt.toUpperCase()}</a>`).join(' ')

// Plot actual PCM peaks from the signed 16-bit mono master, split at the join.
async function draw(c){
  const canvases=[...document.querySelectorAll('.timeline canvas')]
  const data=await (await fetch(media(c.id,'ad.wav'))).arrayBuffer()
  const n=c.report.samples
  const pcm=new Int16Array(data,data.byteLength-2*n,n)
  const cut=c.report.input?.samples
  for(const [i,canvas] of canvases.entries()){
    const start=i?cut:0, end=i||!cut?n:cut
    const ctx=canvas.getContext('2d')
    const w=canvas.width=Math.max(80,Math.floor(canvas.clientWidth))
    canvas.height=66
    ctx.fillStyle='#20231f'
    for(let x=1;x<w;x+=4){
      let peak=0
      for(let j=start+Math.floor(x/w*(end-start));j<Math.min(end,start+(x+4)/w*(end-start));j++)peak=Math.max(peak,Math.abs(pcm[j]))
      const height=Math.max(1,Math.round(32*peak/32768))
      ctx.fillRect(x,33-height,2,2*height)
    }
  }
}
function preview(c){
  const r=c.report, sec=r.input?.seconds||0
  const block=s=>`<div style="width:${100*s/r.seconds}%"><canvas></canvas></div>`
  stage(c,2,'Preview your campaign','Play the finished MP3 and check the terms your customer will see.',`
    <div class="sections"><section class="card stack">
    <div class="row between"><h2>Finished ad</h2>${tag(duration(r.seconds))}</div>
    <div class="timeline" aria-hidden="true">${sec?block(sec):''}${block(r.seconds-sec)}</div>
    <div class="legend">${sec?`<b>Your ad · ${duration(sec)}</b>`:''}<b>First Light · ${sec?'15 s':'30 s'}</b></div>
    ${player(c)}<div class="row">${downloads(c)}</div>
    <p class="note">Invite people to open the listener and tap Listen before playback. ${sec?'Allow a replay for anyone who arrives late.':'The invitation plays twice.'}</p>
    ${sec?`<a class="link" href="${media(c.id,'original')}">Download original · ${esc(c.original_name)}</a>`:''}
    </section>${ticket(c)}</div>${alertBox}
    <div class="row bottom"><button class="link" id="change">Change audio or art</button>${next('toTest','Review tests')}</div>`)
  draw(c).catch(()=>{if($('.timeline'))$('.timeline').hidden=true})
  on('#change',()=>assets(c))
  on('#toTest',()=>tests(c))
}
function summary(c){
  const phone=c.trials.filter(t=>t.kind==='phone')
  const physical=phone.filter(t=>t.mode==='physical')
  const channel=c.trials.filter(t=>t.kind==='distribution')
  const score=rows=>rows.length?rows.filter(t=>t.passed).length+' of '+rows.length+' matched':'Pending'
  return {phone:score(physical),distribution:score(channel),other:phone.length-physical.length}
}
const addressNote = origin=>/localhost|127\.0\.0\.1|\[::1\]/.test(origin)||!origin.startsWith('https:')
  ?'<p class="note">This address is for local use. Open Studio over phone-accessible HTTPS for a second device.</p>':''
function copy(selector,link){
  on(selector,async()=>{
    const el=$(selector)
    try {await navigator.clipboard.writeText(link);el.textContent='Copied'}
    catch {el.textContent='Select the link to copy it'}
  })
}
function phoneTest(c){
  const link=location.origin+'/studio/phone/'+c.phone_token
  const dialog=modal('Test with a phone',`
    <p>Scan on a second device. Record the conditions, tap Listen and allow microphone access. Then play this ad on the external speaker.</p>
    ${addressNote(location.origin)}<div class="center">${qr(link)}</div>
    <div class="row between"><a class="link" href="${link}" target="_blank" rel="noopener">Open phone test</a><button class="link" id="copyTest">${icon('copy')} Copy test link</button></div>
    ${player(c)}<small>This private test link can submit observations. Keep it with the test team.</small>
    <button class="btn" id="reload">Refresh results</button>${alertBox}`)
  copy('#copyTest',link)
  dialog.onclose=()=>dialog.querySelector('audio')?.pause()
  on('#reload',()=>run(async()=>{const r=await request(url(c));dialog.close();tests(r.campaign)},'#reload','Refreshing…'))
}
function distribution(c){
  const dialog=modal('Check a returned file',`
    <form id="return" class="stack"><p>Supply the file received after distribution. This checks that copy only. We rely on your channel description.</p>
    <label>Channel and path<input name="channel" required maxlength="80" placeholder="e.g. Lobby player, downloaded copy"></label>
    <label class="uploadzone">Returned WAV or MP3<input name="audio" required type="file" accept="audio/wav,audio/mpeg,.mp3,.wav"><small>Up to 33 seconds · 12 MiB</small></label>
    ${check('attest','This file came back from the named channel.')}${alertBox}
    <button class="btn" id="verify">Check returned audio</button></form>`)
  let key=uid()
  $('#return').oninput=()=>{key=uid()}
  submit('#return',()=>run(async()=>{
    const data=new FormData($('#return'))
    data.set('revision',c.revision)
    data.set('key',key)
    const r=await request(url(c)+'/distribution',data)
    dialog.close()
    tests(r.campaign)
  },'#verify','Decoding…'))
}
function tests(c){
  const s=summary(c), r=c.report
  const start=(title,type)=>`<div class="row title-row"><span class="test-icon">${icon(type)}</span><h2>${title}</h2></div>`
  stage(c,3,'Check the invitation','Only the digital file check is required for an evaluation release.',`
   <div class="grid3 testlist"><section class="card">${start('Digital files','waves')}${tag(r.passed?'Passed':'Failed',r.passed)}
    <p>Both exports produced the correct campaign reference.</p>
    ${pair('WAV',r.wav.passed?'Match':'Failed')}${pair('MP3',r.mp3.passed?'Match':'Failed')}
    <div class="row">${downloads(c)}</div></section>
   <section class="card">${start('Phone test','mic')}${tag(s.phone,false)}
    <p>Play the ad on a speaker and test with a phone. Conditions are self-reported.</p>
    ${s.other?`<small>${s.other} virtual or unverified attempts excluded.</small>`:''}
    <button class="btn outline" id="phone">Start phone test</button></section>
   <section class="card">${start('Distribution','play')}${tag(s.distribution,false)}
    <p>Test a copy returned by a channel. A match applies only to that file and the path you report.</p>
    <button class="btn outline" id="distribution">Test returned file</button></section></div>
    ${c.trials.length?`<section class="card"><h2>Recorded checks</h2>${c.trials.map(t=>`<details class="subrow"><summary>${esc(t.channel||t.mode)} · ${t.passed?'Match':t.mode&&t.mode!=='physical'?'Excluded':'No match'} · ${date(t.at)}</summary><pre>${esc(JSON.stringify(t,null,2))}</pre></details>`).join('')}</section>`:''}
    ${alertBox}<div class="row bottom"><button class="link" id="earlier">${c.released_at?'Back to campaign':'Back to preview'}</button>
    <button class="link" id="refresh">${icon('refresh')} Refresh</button>
    ${c.released_at?'':next('toRelease','Review release')}</div>`)
  on('#phone',()=>phoneTest(c))
  on('#distribution',()=>distribution(c))
  on('#refresh',()=>run(async()=>tests((await request(url(c))).campaign),'#refresh','Checking…'))
  on('#earlier',()=>c.released_at?monitor(c):preview(c))
  on('#toRelease',()=>review(c))
}

function review(c){
  const s=summary(c),key=uid()
  stage(c,4,'Approve your release','Release locks the terms and audio. The campaign accepts claims during its scheduled dates.',`
    <form id="review"><div class="sections"><section class="card stack tight">
    <h2>Campaign limits</h2>${pair('Starts',date(c.starts_at))}${pair('Quantity',c.quantity)}
    ${pair('Discount per coupon','CAD '+money(c.face_cents))}${pair('Maximum budget','CAD '+money(c.budget_cents))}
    <hr>${pair('Digital files','Passed')}${pair('Phone test',s.phone)}${pair('Distribution',s.distribution)}
    <div class="note">Release creates the package for ${esc(location.origin)}. You choose where to run the ad.</div>
    ${addressNote(location.origin)}</section>${ticket(c)}</div>${alertBox}
    <div class="row bottom"><button class="link" id="back" type="button">Review tests</button>
    ${check('approve','I approve these terms and limits for evaluation.')}
    ${next('release','Release campaign')}</div></form>`)
  on('#back',()=>tests(c))
  submit('#review',()=>run(async()=>{
    const result=await request(url(c)+'/release',{key,revision:c.revision,approved:true,origin:location.origin})
    monitor(result.campaign)
  },'#release','Releasing…'))
}
function monitor(c){
  const root=c.release_origin
  const listen=root+'/listen?id='+c.id
  const claim=root+'/c?id='+c.id+'&source=link'
  const link=(title,href,id)=>`<div class="stack tight"><b>${title}</b>
   <a href="${esc(href)}" target="_blank" rel="noopener">${esc(href)}</a>
   <button class="link" id="${id}">${icon('copy')} Copy link</button></div>`
  screen(`<div class="stepcontent"><div class="row between heading">
    <div><div class="media-line"><h1>${esc(c.name)}</h1>${status(c)}</div><p>${esc(c.offer)}</p></div>${back}</div>
    <div class="sections"><section class="card stack">
    <h2>Release package</h2><p>WAV, MP3, ${c.has_art||c.has_logo?'artwork, ':''}offer terms, QR codes, test summary and placement instructions.</p>
    <a class="btn" id="package" download href="${url(c)}/package">↓ Download package</a>
    ${player(c)}<div class="row">${downloads(c)}<button class="link" id="checks">Review tests</button></div>
    <hr><div class="url-block">${link('Listener · External speaker',listen,'listen')}${qr(listen)}</div>
    ${link('Claim offer · Same phone',claim,'direct')}${addressNote(root)}
    </section><div class="stack"><section class="summary stack">
    <div class="row between"><span class="minor">Coupons remaining</span><button class="link" id="update">${icon('refresh')} Refresh</button></div>
    <strong class="big">${c.remaining} <small>of ${c.quantity}</small></strong>
    ${pair('Reserved',c.reserved)}${pair('Redeemed',c.redeemed)}<hr>
    ${pair('Reserved discount',money(c.reserved_cents))}${pair('Settled discount',money(c.settled_cents))}
    ${pair('Budget left (CAD)',money(c.remaining_cents))}
    <a class="btn outline" id="results" href="/campaign?id=${c.id}">View results ${icon('arrow')}</a>
    </section><div class="card stack tight"><b>Ends ${date(c.ends_at)}</b>
    ${['revoked','ended'].includes(c.status)?'':'<p>Pausing stops new claims. Existing coupons keep their expiry.</p><button class="btn outline" id="pause">'+(c.paused?'Resume':'Pause')+' campaign</button>'}</div>
    ${alertBox}</div></div></div>`)
  copy('#listen',listen)
  copy('#direct',claim)
  on('#checks',()=>tests(c))
  const refresh=async()=>monitor((await request(url(c))).campaign)
  on('#update',()=>run(refresh,'#update','Refreshing…'))
  const key=uid()
  on('#pause',()=>run(async()=>{
    await request('/api/config',{id:c.id,key,action:c.paused?'resume':'pause'})
    await refresh()
  },'#pause'))
}
on('#logout',()=>run(async()=>{await request('/api/logout',{});location.assign('/studio')}))
run(async()=>{
  const session=await request('/api/session')
  if(session.role==='manager')await open()
  else welcome()
})
