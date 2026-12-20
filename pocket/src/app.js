import {formatEther,formatUnits,hexlify,keccak256} from 'ethers'
import * as media from './transport.js'
import * as rail from './rail.js'
import {kind} from './wire.js'
import {deviceWallet} from './wallet.js'
import {browserJournal,checkout,stage,reported,latest,txHash,receipt} from './checkout.js'

const local=document.documentElement.dataset.local
const query=local?'?session='+local:''
const config=local?{...rail.LOCAL,rpc:rail.LOCAL.rpc+query}:rail.BASE
const scope=local?'lab-'+local:'base-sepolia'
const title=local?'Local Anvil':'Base Sepolia'
const token=local?'LAB-USDC':'test USDC'
const journal=browserJournal(scope)
const wallet=deviceWallet(config,scope)
const book=checkout({config,journal,wallet,rail})
const $=id=>document.getElementById(id)
const app=$('app'),nav=document.querySelector('nav'),dialog=$('exchange')
let page='home',id=null,packet=null,expect='',review='',fee=null,busy=false,lockTimer
let nextRecording=false,clip=null,installPrompt=null,cacheReady=false
const sec=()=>Math.floor(Date.now()/1000)
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const short=s=>s?s.slice(0,8)+'…'+s.slice(-5):'—'
const time=ms=>new Date(ms).toLocaleString([], {dateStyle:'medium',timeStyle:'short'})
const exact=s=>new Date(1000*s).toISOString().replace('T',' ').replace('.000Z',' UTC')
const label=s=>s[0].toUpperCase()+s.slice(1)
const btn=(key,text,cls='')=>'<button type="button" id="'+key+'" class="'+cls+'">'+text+'</button>'
const info=(k,v)=>'<div class="info"><span>'+esc(k)+'</span><strong>'+esc(v)+'</strong></div>'
const code=(k,v)=>'<div class="code"><span>'+esc(k)+'</span><code>'+esc(v)+'</code></div>'
const head=(sub,main,copy='')=>'<p class="eyebrow">'+esc(sub)+'</p><h1>'+esc(main)+'</h1>'+(copy?'<p class="intro">'+esc(copy)+'</p>':'')
const note=t=>'<p class="note">'+esc(t)+'</p>'
const box=t=>'<section class="card">'+t+'</section>'
const next=(k,t)=>btn(k,t,'secondary')
const alt=(k,t)=>btn(k,t,'plain')
const eth=w=>w==null?'Unknown':formatEther(w)+' ETH'
const dateLabel=ms=>new Date(ms).toLocaleDateString()
function message(value,fail=false){
  const slot=fail?$('alert'):$('notice')
  slot.textContent=value
  slot.hidden=!value
  if(value)slot.scrollIntoView({block:'center'})
}
function safeError(error){
  if(error.name==='QuotaExceededError')return 'Storage is full. Keep this app’s data and free space before retrying.'
  if(error instanceof TypeError||error.code&&!/^[a-z_]+$/.test(error.code))return 'Operation could not be confirmed. Reopen Activity before retrying.'
  return String(error.message||'Try again.').slice(0,210)
}
function download(name,content){
  const blob=content instanceof Blob?content:new Blob([JSON.stringify(content,null,2)],{type:'application/json'})
  const link=document.createElement('a')
  link.download=name
  link.href=URL.createObjectURL(blob)
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),15000)
}
function refreshLine(){
  $('connection').textContent=navigator.onLine?'Online':'Offline'
  $('connection').classList.toggle('offline',!navigator.onLine)
  $('network').textContent=local?'Rehearsal':'Testnet only'
  $('profile').textContent=title+' · '+token
}
const stamp=(r)=>'<span class="tag '+(stage(r)==='finalized'?'ok':'')+'">'+esc(label(stage(r)))+'</span>'
const navIcon={
  home:'M3 10 12 3 21 10V21H15V14H9V21H3Z',
  activity:'M2 12H7L10 4 14 20 17 12H22',
  settings:'M4 6H12M16 6H20M4 18H7M11 18H20M12 3V9H16V3ZM7 15V21H11V15Z',
  pay:'M5 19 19 5M6 5H19V18',get:'M19 5 5 19M18 19H5V6'
}
const icon=key=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+navIcon[key]+'"/></svg>'
function hero(){
  return '<div class="cover" aria-hidden="true"><div class="disc"></div><div class="sleeve"><b>Pocket<br>Change</b><i></i></div></div>'
}
function gate(){
  const locked=!!book.read().vault
  return (!locked?hero():'')+head(locked?'Your test wallet':'Powered by Cryptomusic',locked?'Welcome back':'Send by sound.',
    locked?'Unlock this profile to resume your payments.':'Approve a payment offline. The merchant submits it and pays the network fee.')+
    (locked?code('Account',book.read().vault.address):'')+
    '<form id="access"><label for="pass">'+(locked?'Wallet passphrase':'Choose a test passphrase')+'</label>'+
    '<input id="pass" type="password" required minlength="12" maxlength="256" autocomplete="'+(locked?'current':'new')+'-password" placeholder="At least 12 characters">'+
    '<button id="unlock">'+(locked?'Unlock wallet':'Create test wallet')+'</button></form>'+
    note('Disposable browser wallet. Use a unique test passphrase. There is no backup or recovery if you forget it or clear this browser’s storage. Never enter a seed phrase.')+
    '<p id="offlineReady">'+readyText()+'</p>'
}
const readyText=()=>cacheReady?'Offline app saved on this device.':'Keep this page online until offline setup finishes.'
function list(rows){
  if(!rows.length)return box('<h3>No payments yet</h3><p>Open Pay to receive an invoice or Get paid to create one.</p>')
  let content='',date=''
  for(const r of rows){
    const today=dateLabel(r.created)
    if(page==='activity'&&today!==date){date=today;content+='<h3>'+esc(date)+'</h3>'}
    const outgoing=r.direction==='out'
    content+='<button class="record" data-order="'+esc(r.request.id)+'"><span class="circle">'+icon(outgoing?'pay':'get')+
      '</span><span><b>'+(outgoing?'Pay':'Collect')+' 1 '+token+'</b><small>'+esc(short(r.request.invoice))+' · '+esc(new Date(r.created).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}))+'</small></span>'+stamp(r)+'</button>'
  }
  return content
}
function home(){
  const s=book.read(),b=s.balance
  const needFunds=local&&!s.funded
  return '<section class="balance">'+hero()+'<p class="eyebrow">Test balance</p><strong>'+(b?esc(formatUnits(b.units,6).replace(/\.0$/,'')):'—')+'</strong> '+token+
    '<p>'+(b?'Last checked '+esc(time(b.at)):'No balance check yet')+'</p><p class="account">'+esc(short(wallet.address))+' · '+(b?esc(eth(b.wei)):'Gas unknown')+'</p></section>'+
    '<div class="buttons">'+btn('pay',icon('pay')+'Pay')+btn('get',icon('get')+'Get paid','secondary')+'</div>'+
    (needFunds?btn('fund','Add lab funds','outline'):next('balance','Refresh balance'))+
    (!local?alt('funding','Get test funds'):'')+
    '<div class="section"><h2>Activity</h2>'+alt('all','See all')+'</div>'+list(s.history.slice(0,3))+
    '<p id="offlineReady">'+readyText()+'</p>'
}
function funding(){
  return head('Base Sepolia','Test funds only','The payer needs 1 native test USDC. The merchant needs test ETH for gas. Use dedicated, separate browser profiles.')+
    code('This test wallet',wallet.address)+next('address','Copy wallet address')+
    '<a class="link" href="https://faucet.circle.com/" target="_blank" rel="noreferrer">Circle test USDC faucet ↗</a>'+
    '<a class="link" href="https://portal.cdp.coinbase.com/onchain-tools/faucet" target="_blank" rel="noreferrer">Base Sepolia ETH faucet ↗</a>'+
    note('Select Base Sepolia only. Never send valuable assets or paste a key into a faucet.')+next('balance','Refresh balance')
}
function details(r){
  const req=r.request
  return box(info('Invoice',short(req.invoice))+info('Network',title)+info('Payment','1 '+token)+
    info('Gas paid by','Merchant')+info('Valid before',exact(req.expiresAt))+
    code('Recipient',req.to)+(r.auth?code('Payer',r.auth.from):''))
}
function inbound(){
  const labels={request:['Pay','Receive a request','Ask the merchant to play the request after you tap Listen, or scan their QR.'],
    authorization:['Get paid','Receive payment','Ask the payer to play their approval after you start listening.'],
    status:['Receipt','Receive a status','Listen to the merchant’s report or scan its QR. You can check it independently when you reconnect.']}
  return head(...labels[expect])+(id?note('Invoice '+short(book.row(id).request.invoice)):'')+
    '<div class="listen-art" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>'+
    btn('listen','Listen for '+(expect==='authorization'?'payment':expect))+
    next('scan','Scan QR code')+
    '<label class="file">Open a WAV or QR image<input id="file" type="file" accept=".wav,.jpg,.jpeg,.png,audio/wav,image/png,image/jpeg"></label>'+
    '<label for="paste">Or paste the full QR message</label><textarea rows="2" id="paste" maxlength="304" spellcheck="false" autocomplete="off" placeholder="PC1.…"></textarea>'+
    next('import','Use message')+note(nextRecording?'Diagnostic recording enabled for the next microphone attempt.':'Microphone stays local. Listening ends within 25 seconds of capture or when you leave this screen.')+
    (id?alt('back','Back to payment'):'')
}
function outbound(r,p){
  packet=p
  const type=kind(p.hex)
  const message=type==='request'?'Show this to the payer':type==='authorization'?'Send your approval':'Return the report'
  const action=type==='request'?'Receive payment':type==='authorization'?'Receive merchant status':'Back to receipt'
  return head('Invoice '+short(r.request.invoice),message)+
    '<div class="summary"><b>1 '+token+'</b>'+stamp(r)+'</div>'+
    (type==='status'?note('Merchant report · '+label(p.status)+'. The payer will check the network separately.'):
      type==='authorization'?note('Signed for '+short(r.request.to)+'. Stopping playback leaves your approval active.'):
      note('Compare the recipient address. Start playback when the other screen says Listening.'))+
    '<div id="qr">'+media.qrSvg(p.hex)+'</div>'+
    btn('play','Play '+(type==='authorization'?'payment':type)+' · 17.82 s')+
    next(type==='status'?'back':'receive',action)+
    '<div class="buttons compact">'+alt('wav','Save WAV')+alt('copy','Copy QR text')+'</div>'+
    code('Merchant address',r.request.to)+note('Same message by sound, WAV or QR. Public to anyone in range.'+(type==='status'?'':' Approval valid before '+exact(r.request.expiresAt)+'.'))+
    (type==='authorization'?alt('check','Check network'):'')
}
function payReview(r){
  review=r.request.hex
  const b=book.read().balance
  return head('Review payment','Pay 1 '+token+'?','Compare the full recipient address with the merchant’s screen. The signature proves control of that address. Business identity is unverified.')+
    details(r)+code('Your account',wallet.address)+
    note((b?'Last checked '+time(b.at)+' · '+formatUnits(b.units,6)+' '+token+'. ':'Balance unknown. ')+
      'Approving lets only this recipient collect 1 token before expiry. Your gas fee is zero. Once signed, it cannot be cancelled here.')+
    btn('approve','Approve 1 '+token)+alt('cancel','Cancel request')+
    '<details><summary>Token and authorization</summary>'+code('Token contract',r.request.token)+code('Request ID',r.request.id)+info('Valid after',exact(r.request.issuedAt-60))+'</details>'
}
function outcome(r){
  const obs=latest(r),rep=reported(r),state=stage(r),out=r.direction==='out'
  const summary={
    captured:['Payment captured','The payer signed this invoice. Nothing has been submitted yet. Check the fee before collecting.'],
    submitted:['Submitted','The network acknowledged this transaction. Check for a receipt before completing the sale.'],
    unresolved:['Outcome unresolved','Keep this payment. Reconnect and check the same transaction. Never ask the payer to sign again to recover a timeout.'],
    confirmed:['Confirmed','The transfer is in a canonical block with two or more confirmations. Finality is still pending.'],
    included:['Included','A matching token transfer is in a block. Check again for confirmations.'],
    finalized:['Payment finalized','The network check found this exact transfer and authorization in a finalized block.'],
    failed:['Transaction failed','Finalized revert. Gas was spent but no token moved. The signed authority may remain valid until its deadline.'],
    expired:['Authorization expired','The network confirms this authorization was unused past the deadline.'],
    cancelled:['Request cancelled','You left before signing. No payment was approved.'],
    'invoice expired':['Invoice expired','The review window closed. A signed authorization, if one exists, requires a network check.'],
    reported:['Merchant reported '+(rep?.status||''),'Saved on this device. Reconnect and check the network yourself to verify this report.']
  }
  const flow=summary[state]||['Pending','Review the saved invoice.']
  const report=out&&rep?box('<h3>Merchant-reported · '+esc(rep.status)+'</h3><p>Received offline or by direct exchange. This is the recipient’s statement.</p>'+info('Observed',exact(rep.observedAt))):''
  let buttons=''
  if(!out&&state==='captured'){
    if(fee && fee.authorizationId===r.auth.id){
      buttons=box('<h3>Merchant fee review</h3>'+info('Estimate',eth(fee.estimatedFeeWei))+info('Execution cap',eth(fee.maxFeeWei))+
        info('Additional estimate',eth(fee.extraWei))+info('Review by',exact(fee.expiresAt))+
        note('The cap covers execution only. Data and operator fees can vary. The merchant pays gas even on a revert.'))+
        btn('submit','Sign & submit')
    }else buttons=btn('quote','Check fee')
  }
  if(r.auth){
    if(!['finalized','expired'].includes(state)||(r.submission&&state==='expired'))buttons+=(buttons?next:btn)('check','Check network')
    if(!out&&state==='unresolved'&&r.submission&&sec()<r.request.expiresAt)buttons+=next('retry','Retry same transaction')
    if(!out&&state!=='expired')buttons+=next('report','Return status')
    if(out&&state!=='finalized'&&state!=='expired')buttons+=alt('resend','Show original payment')
    buttons+=alt('receive',out?'Receive merchant status':'Receive same approval again')
  }
  return head(out?'Payment receipt':'Merchant terminal',flow[0],flow[1])+
    '<div class="summary"><b>1 '+token+'</b>'+stamp(r)+'</div>'+report+
    (obs?box(info('Source',obs.source==='broadcast response'?'Submission attempt':'Network check')+info('Observed',exact(obs.observedAt))+
      (obs.blockNumber!=null?info('Block',obs.blockNumber):'')+(obs.feeWei?info('Execution fee',eth(obs.feeWei)):'')+
      (obs.l1FeeWei?info('Data fee',eth(obs.l1FeeWei)):'')+(obs.reason?note(obs.reason):'')):'')+
    buttons+details(r)+(txHash(r)?code('Transaction hash',txHash(r)):'')+next('receipt','Save receipt JSON')+
    '<details><summary>Technical details</summary>'+code('Request ID',r.request.id)+code('Authorization ID',r.auth?.id||'Pending')+
    code('Contract',r.request.token)+info('Messages received',r.deliveries)+info('Submission attempts',r.submission?.attempts.length||0)+'</details>'
}
function settings(){
  return head('Wallet & device','Settings')+box(info('Selected network',title)+info('Chain ID',config.chainId)+
    code('Account',wallet.address)+code('Token',config.token)+info('Wallet','Internal test signer')+
    info('App storage',cacheReady?'Offline ready':'Waiting for cache'))+
    next('address','Copy account')+btn('lock','Lock this wallet')+
    note('Locks after five minutes of inactivity. This browser profile holds the encrypted test key. There is no key import or recovery service.')+
    (installPrompt?next('install','Install Pocket Change'):note('In Android Chrome, open the browser menu and choose Add to Home screen, then Install.'))+
    '<h2>Microphone</h2>'+note('Only Listen starts capture. Stop ends the current attempt. Revoke permission in Chrome site settings at any time. Sound and QR are public.')+
    next('field','Field tests & diagnostics')+note('EIP-3009 · Disposable EOA · Public test authorization. The optional post-quantum profile runs in a separate research tool.')
}
const fields={receiver:'Receiver model and OS',sender:'Playback model and OS',distance:'Distance and orientation',
  volume:'Volume step',room:'Room and background sound',timing:'Trial ID and playback timing'}
function field(){
  const s=book.read()
  return head('Engineering','Field test','Enter test conditions before an exchange. Export after each trial. Never enter keys or personal information.')+
    info('Transport attempts',s.attempts.length)+Object.entries(fields).map(([k,v])=>'<label for="f-'+k+'">'+v+
      '</label><input id="f-'+k+'" maxlength="140" value="'+esc(s.field[k])+'">').join('')+
    btn('conditions','Save conditions')+
    next('export','Export session log')+note('No audio is included in the log. Diagnostic audio can include nearby voices. Obtain consent from everyone present.')+
    next('consent',nextRecording?'Disable recording':'Record next mic attempt locally')+
    (clip?next('recording','Save microphone WAV')+alt('discard','Discard recording'):'')+
    note('Diagnostic recordings stay in memory until discarded, locked or closed. The ordinary checkout sends no ambient audio to a server.')+
    next('done','Return home')
}
function render(){
  refreshLine()
  nav.hidden=!wallet.address
  if(wallet.address){
    nav.innerHTML=['home','activity','settings'].map(k=>btn(k,icon(k)+label(k),page===k?'here':'')).join('')
    nav.querySelector('.here')?.setAttribute('aria-current','page')
  }else nav.innerHTML=''
  packet=null
  const r=id&&wallet.address?book.row(id):null
  const status=r?stage(r):page
  let content
  if(!wallet.address)content=gate()
  else if(page==='home')content=home()
  else if(page==='field')content=field()
  else if(page==='funding')content=funding()
  else if(page==='settings')content=settings()
  else if(page==='activity')content=head('This browser','Activity','Open a payment to resume it or check the latest receipt.')+list(book.read().history)
  else if(page==='incoming')content=inbound()
  else if(page==='resend')content=outbound(r,r.auth)
  else if(page==='return')content=outbound(r,reported(r))
  else if(r){
    if(status==='review')content=payReview(r)
    else if(status==='requested')content=outbound(r,r.request)
    else if(status==='signed')content=outbound(r,r.auth)
    else content=outcome(r)
  }
  app.dataset.stage=!wallet.address?'locked':page==='incoming'?'receiving':status
  app.innerHTML=content
  scrollTo(0,0)
}
function show(name='home',active=null){
  page=name
  id=active
  fee=null
  render()
}
function open(order){show('order',order)}
function lock(){
  clearTimeout(lockTimer)
  media.stop()
  wallet.lock()
  nextRecording=false
  clip=null
  $('notice').hidden=$('alert').hidden=true
  show()
}
function resetLock(){
  clearTimeout(lockTimer)
  if(wallet.address)lockTimer=setTimeout(lock,300000)
}
function incoming(type,active=null){
  expect=type
  show('incoming',active)
}
async function access(){
  const input=$('pass')
  const phrase=input.value
  input.value=''
  const saved=book.read().vault
  if(saved)await wallet.select(saved,phrase)
  else {
    try{
      await journal.update(async s=>{
        if(s.vault)throw Error('A wallet was created in another tab. Reload to unlock it.')
        s.vault=await wallet.create(phrase)
      })
    }catch(err){wallet.lock();throw err}
  }
  resetLock()
  show(location.hash==='#field'?'field':'home')
}
function reference(obj){return obj?{id:obj.id,kind:kind(obj.hex),digest:keccak256(obj.hex)}:null}
async function exchange(mode,file){
  const sending=!!packet
  const active=id
  const messageType=sending?kind(packet.hex):expect
  const a={id:crypto.randomUUID(),started:Date.now(),channel:mode,message:messageType,
    direction:sending?'send':'receive',requestId:active,outcome:'interrupted',progress:0}
  const elapsed=performance.now()
  const pending=journal.update(s=>{
    s.attempts.push({...a,conditions:s.field})
    if(active)s.history.find(r=>r.request.id===active).attempts.push({...a})
  })
  pending.catch(()=>media.stop())
  // Start the user-gesture gated audio context synchronously.
  const opts={
    onStart:({settings,rate,seconds})=>{
      a.settings=settings
      a.rate=rate
      a.windowSeconds=seconds
      $('operation').textContent=mode==='microphone'?'Listening · play now':mode==='sound'?'Playing '+messageType:'Scanning QR'
    },
    onProgress:(t,max)=>{
      a.progress=Math.round(100*t/max)
      $('meter').value=t
      $('meter').max=max
      $('opText').textContent=Math.ceil(max-t)+' s left · '+(sending?'Stopping will only stop playback.':'Keep this screen open.')
    }
  }
  if(mode==='microphone'&&nextRecording){
    nextRecording=false
    opts.onRecording=blob=>{clip=blob}
  }
  const timed=['sound','camera','microphone'].includes(mode)
  if(timed){
    $('meter').value=0
    $('camera').hidden=mode!=='camera'
    $('operation').textContent=mode==='sound'?'Starting audio':'Waiting for permission'
    $('opText').textContent='Allow access for this attempt. Use Stop to leave.'
    dialog.showModal()
  }
  let target=null,success=false
  try{
    let bytes
    if(mode==='sound')await media.play(packet.hex,opts)
    else if(mode==='camera')bytes=await media.scanQR({video:$('camera'),...opts})
    else if(mode==='microphone')bytes=await media.listen(opts)
    else if(mode==='wav')bytes=await media.readAudio(file,opts)
    else if(mode==='image')bytes=await media.readQR(file,opts)
    else if(mode==='text')bytes=media.parseQR($('paste').value.trim())
    else if(mode==='download')download('Pocket-'+messageType+'.wav',media.wav(packet.hex))
    else if(mode==='copy')await navigator.clipboard.writeText(media.qrText(packet.hex))
    await pending
    if(bytes){
      const hex=hexlify(bytes)
      const r=await book.receive(hex,messageType,active)
      target=r.request.id
      a.requestId=target
      a.digest=keccak256(hex)
      a.outcome='accepted'
    }else{
      a.digest=reference(packet).digest
      a.outcome=mode==='sound'?'played':mode==='copy'?'copied':'saved'
    }
    success=true
    a.progress=100
  }catch(error){
    a.outcome=error.code||'rejected'
    if(error.code==='stopped')message('Stopped. You can try again or use QR.')
    else throw error
  }finally{
    if(dialog.open)dialog.close()
    a.durationMs=Math.round(performance.now()-elapsed)
    await pending
    await journal.update(s=>{
      Object.assign(s.attempts.find(x=>x.id===a.id),a)
      if(a.requestId){
        const list=s.history.find(r=>r.request.id===a.requestId)?.attempts
        const entry=list?.find(x=>x.id===a.id)
        if(entry)Object.assign(entry,a)
        else list?.push(a)
      }
    })
  }
  if(!wallet.address)return
  if(success&&target){
    open(target)
    navigator.vibrate?.(35)
  }else if(mode==='copy')message('Full message copied. Keep it private.')
  else if(mode==='sound')message('Playback ended. Check the other device for capture.')
}
async function handle(key,file){
  if(key==='access')return access()
  if(!wallet.address)return
  const active=id
  switch(key){
    case 'all':return show('activity')
    case 'settings':case 'home':case 'activity':case 'funding':case 'field':return show(key)
    case 'done':return show()
    case 'lock':return lock()
    case 'address':await navigator.clipboard.writeText(wallet.address);return message('Copied account address.')
    case 'install':await installPrompt?.prompt();installPrompt=null;return render()
    case 'fund':{
      if(!local)throw Error('Only the isolated rehearsal has lab funds.')
      const response=await fetch('/pocket/fund'+query,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({address:wallet.address}),signal:AbortSignal.timeout(15000)})
      if(!response.ok)throw Error('Unable to add funds. Each lab wallet can be funded once. Refresh your balance.')
      await journal.update(s=>{s.funded=true})
    }
    // falls through
    case 'balance':await book.refreshBalance();return show()
    case 'pay':return incoming('request')
    case 'get':return open((await book.issue()).request.id)
    case 'resend':return show('resend',active)
    case 'back':return open(id)
    case 'receive':return incoming(book.row(id).direction==='in'?'authorization':'status',id)
    case 'cancel':await book.cancel(id);return show()
    case 'approve':await book.approve(id,review);return open(active)
    case 'play':return exchange('sound')
    case 'wav':return exchange('download')
    case 'copy':return exchange('copy')
    case 'listen':return exchange('microphone')
    case 'scan':return exchange('camera')
    case 'import':return exchange('text')
    case 'file':return exchange(/\.wav$/i.test(file.name)||file.type.startsWith('audio/')?'wav':'image',file)
    case 'quote':fee=await book.quote(id);return render()
    case 'submit':await book.submit(active,fee);return open(active)
    case 'retry':await book.retry(id);return open(active)
    case 'check':await book.reconcile(active);return open(active)
    case 'report':await book.report(id);return show('return',active)
    case 'receipt':return download('Pocket-Change-receipt.json',receipt(book.row(id)))
    case 'conditions':{
      const field=Object.fromEntries(Object.keys(fields).map(k=>[k,$('f-'+k).value.trim()]))
      await journal.update(s=>{s.field=field})
      return message('Conditions saved for new attempts.')
    }
    case 'consent':nextRecording=!nextRecording;return render()
    case 'recording':return download('Pocket-Change-consented.wav',clip)
    case 'discard':clip=null;return render()
    case 'export':{
      const s=book.read()
      return download('Pocket-Change-field.json',{format:'PC1',testOnly:true,profile:title,browser:navigator.userAgent,
        exported:new Date().toISOString(),conditions:s.field,attempts:s.attempts,receipts:s.history.map(receipt)})
    }
  }
}
async function operate(key,file){
  if(busy)return
  busy=true
  app.setAttribute('aria-busy','true')
  $('alert').hidden=$('notice').hidden=true
  const control=$(key==='access'?'unlock':key)
  if(control?.tagName==='BUTTON')control.disabled=true
  try{await handle(key,file)}
  catch(error){
    if(key==='submit'||key==='retry'||key==='quote'){
      fee=null
      render()
    }
    message(safeError(error),true)
  }finally{
    if(control)control.disabled=false
    app.removeAttribute('aria-busy')
    busy=false
  }
}
function boot(){
  if(!window.isSecureContext||!navigator.locks||!crypto.subtle)throw Error('Open this app in Chrome using trusted HTTPS or localhost.')
  render()
  if('serviceWorker'in navigator)navigator.serviceWorker.register('/pocket/sw.js',{scope:'/pocket'}).then(()=>navigator.serviceWorker.ready).then(()=>{
    cacheReady=true
    if($('offlineReady'))$('offlineReady').textContent=readyText()
  }).catch(()=>message('Offline installation failed. Check site storage and reload online.',true))
}
document.addEventListener('click',event=>{
  const button=event.target.closest('button')
  if(!button||button.id==='unlock')return
  if(button.id==='stop'){media.stop();return}
  if(button.dataset.order&&!busy){$('alert').hidden=$('notice').hidden=true;return open(button.dataset.order)}
  void operate(button.id)
})
document.addEventListener('change',ev=>{
  if(ev.target.id!=='file')return
  const file=ev.target.files[0]
  ev.target.value=''
  if(file)void operate('file',file)
})
document.addEventListener('submit',e=>{e.preventDefault();void operate('access')})
dialog.addEventListener('cancel',e=>{e.preventDefault();media.stop()})
for(const name of ['online','offline'])window.addEventListener(name,refreshLine)
for(const name of ['pointerdown','keydown'])window.addEventListener(name,resetLock)
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event})
window.addEventListener('pagehide',()=>{media.stop();lock()})
window.addEventListener('storage',ev=>{
  if(ev.key===journal.name&&wallet.address&&!busy&&!dialog.open&&page!=='incoming'&&page!=='field')render()
})
try{boot()}catch(error){message(safeError(error),true)}
