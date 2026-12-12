import {formatEther, formatUnits, getBytes} from 'ethers'
import qr from 'qrcode-generator'
import {createChain} from './chain.js'
import {destination,generate,keepCapture,pendingOutgoing,requestText,signOnce,storage,unlock} from './wallet.js'
import {play,listen,stop,wav,readAudio,scanQR} from './listen.js'
import {MAX_SECONDS,MAX_BYTES} from './sound.js'

const labId=document.documentElement.dataset.lab
const lab=!!labId
const scope=lab?'lab-'+labId:'base'
const chain=createChain(lab?'local':'base')
const net=chain.network, unit=lab?'LAB-USDC':'test USDC'
const store=storage(scope)
const $=s=>document.querySelector(s)
const esc=text=>String(text??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const short=address=>address.slice(0,8)+'…'+address.slice(-6)
const money=wei=>formatEther(wei)+' '+(lab?'lab':'test')+' ETH'
const clock=ms=>new Date(ms).toLocaleString('en-CA',{dateStyle:'medium',timeStyle:'short'})
const click=(id,fn)=>{const element=$('#'+id);if(element)element.onclick=fn}
const button=(id,label,theme='primary')=>`<button type="button" id="${id}" class="btn ${theme}">${label}</button>`
const pair=(k,v)=>`<div class="pair"><span>${k}</span><b>${esc(v)}</b></div>`
const addr=(title,value,id='')=>`<div class="address"><small>${title}</small><code ${id?'id="'+id+'"':''}>${esc(value)}</code></div>`
const warning='<p class="bad" role="alert" hidden></p>'
const tag=lab?'Local EVM · No real funds':'Base Sepolia · Test only'
const arrow='<svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19 19 5M7 5h12v12"/></svg>'
const triangle='<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M5 3v18l16-9Z"/></svg>'
const amount=`<div class="amount">1 <span>${unit}</span></div>`
const dial=`<svg class="dial" viewBox="0 0 320 222" aria-hidden="true">
  <g stroke="currentColor" stroke-width="2.5" fill="none">
  <path d="M7 109Q39 16 105 92T214 106T311 91M5 133Q44 37 105 115T214 123T313 117"/>
  <circle fill="#171c21" cx="160" cy="111" r="101"/>
  ${[96,90,84,78,72,66,60,54].map(r=>`<circle stroke="#566464" stroke-width="1" cx="160" cy="111" r="${r}"/>`).join('')}
  <circle fill="#ff693e" cx="160" cy="111" r="47"/>
  <path stroke-width="5" stroke-linecap="round" d="M134 106v10m13-20v30m13-40v50m13-40v30m13-20v10"/>
  <path fill="#fbf7ee" d="M258 24l5 16 15 6-15 5-5 17-5-17-16-5 16-6zM58 149l5 15 15 5-15 6-5 15-5-15-15-6 15-5z"/>
  </g></svg>`
const mediaErrors={stopped:'Stopped. Nothing was sent.',background:'Capture or playback stopped when this tab left the screen.',
  unsupported:'Use a current browser over trusted HTTPS on this device.',denied:'Permission was denied. Check browser permissions, then try again.',
  timeout:'Time ran out. Check permissions and try again.',
  audio_error:'Audio unavailable. Check your device and try again.',no_request:'No complete payment found. Start listening before playback, move closer or choose a complete signed WAV.',
  file_error:'Choose a complete WAV recording of up to 25 seconds.',camera_error:'Camera unavailable. Paste the request instead.'}
let wallet,epoch=0,timer,locking,lockedAt=0
const $main=$('main')
function view(html,wide=false){
  epoch++
  stop()
  clearTimeout(timer)
  $('#lock').hidden=!wallet
  $main.className='wrap'+(wide?' wide':'')
  $main.innerHTML=html
  $main.focus({preventScroll:true})
  window.scrollTo(0,0)
}
function showError(e){
  const spot=$('main [role=alert]')
  if(!spot)return
  spot.textContent=mediaErrors[e.code]||e.message||'Try again.'
  spot.hidden=false
  spot.scrollIntoView({block:'nearest'})
}
async function run(id,loading,action){
  const element=$('#'+id)
  if(!element||element.disabled)return
  const previous=element.innerHTML, current=epoch
  element.disabled=true
  element.textContent=loading
  const msg=$('main [role=alert]')
  if(msg)msg.hidden=true
  try{await action(()=>epoch===current)}
  catch(e){if(epoch===current)showError(e)}
  finally{if(epoch===current){element.disabled=false;element.innerHTML=previous}}
}
function save(blob,name){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(blob)
  a.download=name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
function copy(id,value){
  click(id,async()=>{const b=$('#'+id);try{await navigator.clipboard.writeText(value);b.textContent='Copied'}catch{b.textContent='Select and copy the text above'}})
}
function modal(title,html){
  $('dialog').innerHTML=`<section class="stack"><h2 id="title">${title}</h2>${html}${button('done','Close')}</section>`
  click('done',()=>$('dialog').close())
  $('dialog').showModal()
}
const eyebrow=text=>`<div class="eyebrow">${text}</div>`
function welcome(){
  view(`<div class="intro"><div class="stack">${eyebrow(tag)}
    <h1>Send value<br>through sound.</h1>
    <p class="lead">Play a signed payment to another phone. Your recipient checks it, then submits it to the network.</p>
    ${button('create','Create test wallet <span>→</span>')}
    <small>${lab?'Private rehearsal on a local blockchain. Tokens reset with the server.':'Only for Circle test USDC. Never send real assets to this wallet.'}</small>
  </div><div class="cover">${dial}<div class="sleeve"><b>1 ${unit}</b><span>17.82 seconds</span></div></div></div>`,true)
  click('create',()=>access(true))
}
function access(fresh=false){
  const vault=store.read().vault
  if(!fresh&&!vault)return welcome()
  view(`<form class="stack panel" id="entry">${eyebrow(tag)}
    <h1>${fresh?'Create a test wallet':'Unlock wallet'}</h1>
    ${fresh?'<p>Choose a new passphrase just for this test. Your key stays encrypted in this browser. Clearing site data or losing the passphrase loses access.</p>':addr('This device',vault.address)}
    <label>Passphrase<input id="pass" autocomplete="${fresh?'new-password':'current-password'}" type="password" minlength="12" required placeholder="12 or more characters"></label>
    ${fresh?'<label>Repeat passphrase<input type="password" id="repeat" autocomplete="new-password" required minlength="12"></label>':''}
    ${warning}<button class="btn primary" id="${fresh?'save':'unlock'}">${fresh?'Create wallet':'Unlock'}</button>
    <small>Test funds only. Never enter a seed phrase, private key or an existing wallet password.</small></form>`)
  $('#entry').onsubmit=e=>{
    e.preventDefault()
    run(fresh?'save':'unlock','Opening…',async active=>{
      const pass=$('#pass').value
      let opened
      if(fresh){
        if(pass!==$('#repeat').value)throw Error('The passphrases must match.')
        const generated=await generate(scope,pass)
        await store.update(s=>{
          if(s.vault)throw Error('This wallet already exists. Reload to unlock it.')
          s.vault=generated.vault
        })
        opened=generated.wallet
      }else opened=await unlock(scope,vault,pass)
      if(active()){wallet=opened;touch();home()}
    })
  }
}
function lock(){
  wallet=null
  clearTimeout(locking)
  $('dialog').close()
  access()
}
function touch(){
  if(!wallet)return
  clearTimeout(locking)
  lockedAt=Date.now()+300000
  locking=setTimeout(lock,300000)
}
function home(){
  if(!wallet)return access()
  const s=store.read(), pending=pendingOutgoing(s), address=wallet.address
  view(`<section class="stack">
    <div class="balance stack">${eyebrow(tag)}<div class="amount"><b id="balance">—</b> <span>${unit}</span></div>
    <div class="row"><span id="gas">Checking balances…</span><button id="refresh">Refresh</button></div>
    ${addr('My wallet',address,'address')}<div class="row"><button id="copy">Copy address</button>
    ${lab?'<button id="fund">Add lab funds</button>':'<button id="funding">Get test funds</button>'}</div></div>
    <div class="twin">${button('send',arrow+'Send')}${button('receive',arrow+'Receive','coral')}</div>
    ${warning}
    ${pending?`<div class="panel stack"><b>Signed payment saved</b><p>Replay or check its status before signing another.</p>${button('resume','Open payment','light')}</div>`:''}
    <div class="stack history"><h2>On this device</h2>${s.history.length?s.history.map((row,i)=>{
      const out=row.direction==='out'
      return `<button class="historyrow" id="history${i}"><span>${out?'Signed':'Captured'} · 1 ${unit}<small>${clock(row.at)} · ${short(row.hash)}</small></span><b>${row.final&&row.lastState!=='failed'?'Finalized':row.last||'Check'} →</b></button>`
    }).join(''):'<p>Signed and captured payments will appear here.</p>'}</div>
    <small>Each wallet belongs to this browser. This is a test system. No real money.</small></section>`)
  copy('copy',address)
  click('send',()=>pending?receipt(pending):send())
  click('receive',receive)
  click('resume',()=>receipt(pending))
  s.history.forEach((record,i)=>click('history'+i,()=>receipt(record)))
  click('funding',()=>modal('Get test funds',`<p>On Base Sepolia, the sender needs at least 1 test USDC and some test ETH for fees. Use your public address only.</p>${addr('Sender wallet',address)}
    <a href="https://faucet.circle.com/" target="_blank" rel="noopener">Circle test USDC faucet →</a>
    <a href="https://portal.cdp.coinbase.com/products/faucet" target="_blank" rel="noopener">Coinbase test ETH faucet →</a>
    <small>Choose Base Sepolia on each site. Faucet access and sign-in rules are set by the providers. Return and refresh.</small>`))
  click('fund',()=>run('fund','Adding…',async active=>{
    const result=await fetch('/lab/fund',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({address})})
    if(!result.ok)throw Error('Lab credit is available once per wallet. Refresh your balance.')
    if(active())home()
  }))
  async function refresh(){
    const current=epoch
    try{
      const b=await chain.balances(address)
      if(current!==epoch)return
      $('#balance').textContent=formatUnits(b.token,6).replace(/\.0$/,'')
      $('#gas').textContent=money(b.eth)
    } catch(e){if(current===epoch){$('#gas').textContent='Balance unavailable';showError(e)}}
  }
  click('refresh',()=>run('refresh','Checking…',refresh))
  refresh()
}
function send(value=''){
  view(`<section class="panel stack">${eyebrow(tag)}<h1>Send by sound</h1>${amount}
    <p>Ask the recipient to open Receive. Scan their QR or paste their request or full address.</p>
    ${button('scan','Scan request','light')}<video id="camera" muted autoplay playsinline hidden></video>
    <label>Recipient<input id="destination" autocomplete="off" spellcheck="false" placeholder="0x… or payment request" value="${esc(value)}"></label>
    ${warning}${button('review','Review payment →')}<small>Only test wallets. Compare the full address on both phones before signing.</small></section>`)
  click('scan',async()=>{
    if(!$('#camera').hidden){stop();return}
    const current=epoch,video=$('#camera')
    $('#destination').value=''
    $('main [role=alert]').hidden=true
    video.hidden=false
    $('#scan').textContent='Stop camera'
    try{
      const text=await scanQR({video})
      if(current===epoch)$('#destination').value=destination(text,net,wallet.address)
    }catch(e){if(current===epoch&&e.code!=='stopped')showError(e)}
    finally{if(current===epoch){video.hidden=true;$('#scan').textContent='Scan request'}}
  })
  click('review',()=>run('review','Checking network & fee…',async active=>{
    stop()
    const to=destination($('#destination').value,net,wallet.address)
    const quote=await chain.prepare(wallet.address,to)
    if(active())review(quote)
  }))
}
function review(q){
  view(`<section class="stack panel">${eyebrow('Wallet approval')}<h1>Check payment</h1>${amount}
    ${addr('Compare this recipient on both phones',q.to)}
    ${pair('Network',net.name+' · '+net.chainId)}${pair('Expected fee',money(q.estimatedCost))}
    ${pair('Execution cap',money(q.maxFeePerGas*q.gasLimit))}
    ${lab?'':pair('L1 + operator estimate',money(q.l1Fee+q.operatorFee))+'<small>Additional protocol fees can change before inclusion.</small>'}
    <details><summary>From, contract &amp; fee details</summary>${addr('Sender',q.from)}${addr('Token',net.token)}
    ${pair('Account nonce',q.nonce)}${pair('Gas limit',q.gasLimit)}${pair('Max price per gas',money(q.maxFeePerGas))}</details>
    <p class="notice">Signing authorizes this transfer. Anyone with the recording can submit it to the named recipient. There is no expiry.</p>
    ${warning}${button('approve','Approve & sign')}${button('edit','Go back','quiet')}</section>`)
  click('edit',()=>send(q.to))
  click('approve',()=>run('approve','Signing…',async active=>{
    try{
      const record=await signOnce(store,chain,q,wallet)
      if(active())receipt(record)
    }catch(e){if(active()){send(q.to);showError(e)}}
  }))
}

function receive(){
  const account=wallet.address
  const text=requestText(net,account)
  const code=qr(0,'M')
  code.addData(text);code.make()
  view(`<section class="panel stack">${eyebrow(tag)}<h1>Receive 1 ${unit}</h1>
    <div id="requestQR" role="img" aria-label="Payment request QR">${code.createSvgTag({cellSize:6,margin:24})}</div>
    <code>${account}</code>
    <input id="request" type="hidden" value="${esc(text)}">
    <button id="copy">Copy payment request</button>
    <p>Show the QR to the sender. Once they’ve signed, tap Listen before they play.</p>
    ${button('listen','Listen for payment','coral')}
    <label class="btn light">Read a WAV file<input type="file" id="file" class="sr" accept="audio/wav,.wav"></label>
    ${warning}<small>Up to ${MAX_SECONDS} seconds. Audio stays on this phone. Capturing a payment won’t submit it.</small></section>`)
  copy('copy',text)
  click('listen',()=>capture())
  $('#file').onchange=e=>{if(e.target.files[0])capture(e.target.files[0])}
}
function meter(label){
  return `<div class="meter stack"><b id="signal">${label}</b><progress id="time" value="0" max="1"></progress>
    <small id="duration"></small>${button('stop','Stop','light')}</div>`
}
function onProgress(t,limit){
  if(!$('#time'))return
  $('#time').value=t/limit
  $('#duration').textContent=t.toFixed(1)+' s / '+limit.toFixed(2)+' s'
}
async function capture(file){
  const account=wallet.address
  view(`<section class="stack panel">${eyebrow(file?'Local file':'Microphone')}<h1>${file?'Reading WAV':'Listen for payment'}</h1>
    ${dial}${meter(file?'Decoding the recording…':'Allow microphone access')}
    <p>Keep this tab open. Audio stays here. The payment must be addressed to this wallet.</p>${warning}</section>`)
  const current=epoch
  const observation={source:file?'file':'microphone',capturedAt:new Date().toISOString()}
  click('stop',()=>{stop();receive()})
  let started=performance.now()
  try{
    const bytes=file?await readAudio(file):await listen({onStart({settings,rate}){
      started=performance.now()
      observation.settings=settings
      observation.rate=rate
      $('#signal').textContent='Listening · Play now'
    },onProgress})
    if(epoch!==current)return
    observation.elapsedMs=Math.round(performance.now()-started)
    if(!bytes?.length||bytes.length>MAX_BYTES)throw Error('No signed payment decoded.')
    const saved=await keepCapture(store,chain,bytes,account,observation)
    if(epoch===current)receipt(saved.record,saved.repeat)
  }catch(e){if(current===epoch){receive();showError(e)}}
}
const labels={pending:'Submitted',included:'Included',confirmed:'Confirmed',finalized:'Finalized',failed:'Reverted',refused:'Refused'}
function receipt(record,repeat=false){
  const out=record.direction==='out', address=wallet.address
  let tx
  try{tx=chain.inspect(record.raw,out?undefined:address,out?address:undefined)}
  catch(e){home();showError(e);return}
  const bytes=getBytes(tx.raw)
  view(`<section class="panel stack">${eyebrow(tag)}
    <h1>${repeat?'Already captured':out?'Payment signed':'Payment captured'}</h1>${amount}
    <div class="result" data-state="unknown"><strong id="status" role="status">${out?'Signed':'Captured'}</strong><p id="reason">Awaiting network confirmation.</p></div>
    ${repeat?'<p class="notice">Same transaction hash. Replaying this recording cannot pay twice.</p>':''}
    ${addr(out?'Recipient':'Signed by',out?tx.to:tx.from)}
    ${out?`<p>Have the recipient tap Listen first. Play the full 17.82 seconds with the speaker facing their phone.</p>
    <div id="player" hidden></div>${button('play',triangle+'Play payment','coral')}
    ${button('download','Save signed WAV','light')}`:
    `<p>${record.source==='file'?'WAV file':'Microphone input'} · Signed for this wallet. The sender pays the network fee.</p>
    <button id="submit" class="btn coral" hidden>Submit to network</button>`}
    ${warning}
    <div class="row"><button id="check">Check status</button><button id="back">Wallet home</button></div>
    ${addr('Transaction hash',tx.hash,'hash')}
    ${lab?'':`<a target="_blank" rel="noopener" href="https://sepolia.basescan.org/tx/${tx.hash}">Check BaseScan →</a>`}
    <details><summary>Transfer proof &amp; test log</summary>
    ${addr('From',tx.from)}${addr('To',tx.to)}${addr('Token',tx.token)}
    ${pair('Account nonce',tx.nonce)}${pair('Signed bytes',bytes.length)}
    ${pair('Network',net.chainId)}<div id="proof"></div>
    <button class="btn light" id="export">Save public test record</button>
    <small>Includes public addresses, hash and device metadata. No secret key or recording.</small></details>
    ${out?'<small>Keep the audio private until handoff. A recording authorizes submission to this recipient.</small>':''}</section>`)
  const here=epoch
  click('back',home)
  click('download',()=>save(wav(bytes),'cryptomusic-'+tx.hash.slice(2,12)+'.wav'))
  click('play',async()=>{
    $('#player').hidden=false
    $('#player').innerHTML=meter('Playing signed transfer')
    $('#play').hidden=true
    click('stop',stop)
    try{await play(bytes,{onProgress})}
    catch(e){if(here===epoch&&e.code!=='stopped')showError(e)}
    finally{if(here===epoch){$('#play').hidden=false;$('#player').hidden=true;$('#player').replaceChildren()}}
  })
  let latest,working=false
  function paint(r){
    const seen=['finalized','included','confirmed','failed','pending'].includes(r.state)
    const title=labels[r.state]||(record.attempted?'Awaiting confirmation':out?'Signed':'Captured')
    $('#status').textContent=title
    $('.result').dataset.state=r.state
    const block=r.blockNumber?'Block '+r.blockNumber+' · '+r.confirmations+' confirmation'+(r.confirmations===1?'':'s'):''
    $('#reason').textContent=r.state==='finalized'?
      (lab?'Local simulation only. ':'Verified USDC transfer. ')+block:
      r.state==='unknown'?(record.final?'Previously settled. Rechecking. ':record.attempted?'Awaiting network confirmation. ':out?'Ready to play. ':'Saved on this device. ')+
        (r.reason==='This hash is not visible on the network.'&&!record.attempted?'Awaiting network submission.':(r.reason||'')):
      r.reason||block+' · Awaiting finality.'
    $('#proof').innerHTML=(r.blockHash?addr('Block hash',r.blockHash):'')+pair('Initial source',record.source)+pair('Repeated captures',record.replays||0)
    if(!out){
      $('#submit').hidden=seen||record.final===true
      $('#submit').textContent=record.attempted?'Retry same transaction':'Submit to network'
    }
  }
  async function sync(submit=false){
    if(working||here!==epoch)return
    clearTimeout(timer)
    working=true
    $('#check').disabled=true
    if(!out)$('#submit').disabled=true
    try{
      if(submit){
        await store.update(s=>{
          const row=s.history.find(v=>v.hash===tx.hash)
          if(!row||row.final)throw Error('Reopen this payment to see its latest status.')
          row.attempted=true
        })
        if(here!==epoch)return
        record.attempted=true
        $('#status').textContent='Submitting…'
      }
      latest=await (submit?chain.submit:chain.status)(tx.raw,tx.to,tx.from)
      if(here!==epoch)return
      paint(latest)
      if(labels[latest.state]&&(latest.state!==record.lastState||latest.failureFinal&&!record.final)){
        await store.update(s=>{
          const row=s.history.find(v=>v.hash===tx.hash)
          if(!row||row.final)return
          row.lastState=latest.state
          row.last=labels[latest.state]
          if(latest.state==='finalized'||latest.failureFinal)row.final=true
          Object.assign(record,row)
        })
      }
    }catch(e){if(here===epoch)showError(e)}
    finally{
      working=false
      if(here===epoch){
        $('#check').disabled=false
        if(!out)$('#submit').disabled=false
        if(latest?.state!=='finalized'&&!latest?.failureFinal)timer=setTimeout(()=>sync(),lab?2400:10000)
      }
    }
  }
  click('check',()=>sync())
  click('submit',()=>sync(true))
  click('export',()=>{
    const {raw,...fields}=record
    const {raw:_,...status}=latest||{}
    save(new Blob([JSON.stringify({mode:net.name,browser:navigator.userAgent,exported:new Date().toISOString(),
      ...fields,status},(_,v)=>typeof v==='bigint'?v.toString():v,2)],{type:'application/json'}),'proof-'+tx.hash.slice(2,12)+'.json')
  })
  sync()
}

click('help',()=>modal('Two phones, one payment',`
  <p>Each person creates a dedicated test wallet. The recipient chooses Receive. The sender checks the request, approves the transfer and plays the music.</p>
  <p>The signed transaction travels in sound. It can be heard and submitted by others, but the recipient is fixed. The receiving wallet verifies the signature and asks before submitting.</p>
  <p>Captured means saved locally. Submitted means the network has seen the hash. Included means a successful transfer event is in a block. Confirmed requires two confirmations. Finalized uses the network’s finalized block.</p>
  <p>${lab?'The lab simulates finality on a local EVM. Lab tokens have no value.':'Only use dedicated wallets on Base Sepolia. Fees are in test ETH. Wait for finality before treating a transfer as settled.'}</p>
  <small>Lock the wallet when done. Five minutes without interaction also locks it.</small>`))
click('home',home)
click('lock',lock)
for(const name of ['pointerdown','keydown'])window.addEventListener(name,touch)
window.addEventListener('pagehide',()=>{stop();if(wallet)lock()})
document.addEventListener('visibilitychange',()=>{if(wallet&&Date.now()>=lockedAt)lock()})
function connection(){$('#connection').textContent=navigator.onLine?'Test funds only':'Offline · Settlement needs a network'}
window.addEventListener('online',connection)
window.addEventListener('offline',connection)
connection()
$('#environment').textContent=tag
try{
  if(!isSecureContext||!crypto.subtle||!navigator.locks)throw Error('Open this page in current Chrome over trusted HTTPS or desktop localhost.')
  if('serviceWorker' in navigator)navigator.serviceWorker.register('/pay/cache.js',{scope:'/pay'}).catch(()=>{})
  access()
}catch(e){view(`<section class="panel stack"><h1>Wallet unavailable</h1><p>${esc(e.message)}</p><p>Check browser storage and secure access.</p></section>`)}
