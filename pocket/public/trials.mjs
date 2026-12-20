// Three digital controls using Base Sepolia's live, read-only RPC. Empty
// disposable accounts. No merchant transaction is prepared or submitted.
import {spawn} from 'node:child_process'
import {createHash,randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {connect} from 'node:net'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import jsQR from 'jsqr'
import qrcode from 'qrcode-generator'
import {Signature,getBytes,hexlify} from 'ethers'
import {decode} from '../../pay/src/sound.js'
import {deviceWallet} from '../src/wallet.js'
import {checkout,receipt} from '../src/checkout.js'
import {BASE,quote} from '../src/rail.js'
import {parseQR,qrText,parseWav,wav} from '../src/transport.js'
import {abi,token,endpoint,query,read,units} from './read.mjs'

const now=()=>new Date().toISOString()
const ms=t=>Math.round(100*(performance.now()-t))/100
const sha=x=>createHash('sha256').update(x).digest('hex')
const b64=x=>Buffer.from(x).toString('base64')
const check=(ok,code)=>{if(!ok)throw Error(code)}
const methods=new Set(['eth_chainId','eth_getBalance','eth_getBlockByNumber','eth_getCode',
  'eth_getTransactionCount','eth_call'])
const fetchRead=globalThis.fetch
const counts={}
globalThis.fetch=async(url,opts)=>{
  const {method}=JSON.parse(opts.body)
  check(url===endpoint && opts.method==='POST' && opts.redirect==='error' &&
    methods.has(method),'blocked_rpc')
  counts[method]=(counts[method]||0)+1
  return fetchRead(url,opts)
}

// Ephemeral journals for generated software fixtures. The PWA uses its own durable journal.
async function actor() {
  const wallet=deviceWallet(BASE,'Pocket Change empty Base Sepolia control')
  const vault=await wallet.create(randomBytes(24).toString('base64url'))
  let history={version:1,history:[],vault}
  const journal={
    read:()=>structuredClone(history),
    async update(fn) {
      const next=structuredClone(history)
      const result=await fn(next)
      history=structuredClone(next)
      return result
    }
  }
  return {address:wallet.address,open:()=>checkout({config:BASE,journal,wallet,rail:{quote}})}
}

async function encode(hex,channel) {
  if(channel==='QR') {
    const symbol=qrcode(0,'M')
    symbol.addData(qrText(hex),'Byte')
    symbol.make()
    const n=symbol.getModuleCount(),side=(n+8)*5
    const image=Buffer.alloc(side*side*4,255)
    for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(symbol.isDark(y,x)) {
      for(let j=0;j<5;j++)for(let i=0;i<5;i++){
        const pos=4*((20+5*y+j)*side+20+5*x+i)
        image.fill(0,pos,pos+3)
      }
    }
    return {channel,side,data:b64(image)}
  }
  const file=Buffer.from(await wav(hex).arrayBuffer())
  if(channel==='cut') {
    // Real PCM samples from the first 12 seconds in a well-formed WAV.
    const part=file.subarray(0,44+12*file.readUInt32LE(24)*2)
    part.writeUInt32LE(part.length-8,4)
    part.writeUInt32LE(part.length-44,40)
    return {channel,data:b64(part)}
  }
  return {channel,data:b64(file)}
}
function recover({channel,side,data}) {
  const start=performance.now()
  const raw=Buffer.from(data,'base64')
  const info={channel,mediaSha256:sha(raw),mediaBytes:raw.length}
  let bytes
  if(channel==='QR') {
    check(Number.isInteger(side)&&side>0&&side<1024&&raw.length===side*side*4,'image')
    info.pixels=side
    const symbol=jsQR(new Uint8ClampedArray(raw),side,side,{inversionAttempts:'dontInvert'})
    bytes=symbol&&parseQR(symbol.data)
  } else {
    const {samples,rate}=parseWav(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength))
    info.rate=rate
    info.seconds=samples.length/rate
    bytes=decode(samples,rate)
  }
  info.decodeMs=ms(start)
  info.decodedBytes=bytes?.length||0
  info.messageSha256=bytes?sha(bytes):null
  return {info,hex:bytes?hexlify(bytes):null}
}

// The shared launcher denies socket and connect before Node starts.
const filter=fileURLToPath(new URL('disconnect.py',import.meta.url))
async function probe(){
  const socket=connect({host:'127.0.0.1',port:443})
  const result=await new Promise(resolve=>{
    socket.once('error',e=>resolve(e.code))
    socket.once('connect',()=>{socket.destroy();resolve('connected')})
  })
  check(result==='EPERM','isolation')
  return {result,at:now()}
}
function lines(stream) {
  const iter=createInterface({input:stream})[Symbol.asyncIterator]()
  return async()=>{
    const {done,value}=await iter.next()
    check(!done && value.length<=3500000,'pipe')
    return JSON.parse(value)
  }
}
const send=(stream,value)=>stream.write(JSON.stringify(value)+'\n')
async function isolated() {
  const receive=lines(process.stdin)
  const reply=value=>send(process.stdout,value)
  const first=await probe()
  const payer=await actor(), app=payer.open()
  reply({from:payer.address,first})
  const input=recover(await receive())
  const {request}=await app.receive(input.hex,'request')
  check(request.chainId===84532 && request.amount===1_000_000 && request.token===token &&
    request.feePayer==='merchant','terms')
  reply({id:request.id,to:request.to,request:input.info,reviewedAt:now()})
  const {approve,route}=await receive()
  check(approve===request.id,'review')
  const start=performance.now()
  const {auth}=await app.approve(request.id,request.hex)
  const signingMs=ms(start)
  const payment=await encode(auth.hex,route)
  reply({payment})
  if(route==='cut') {
    check((await receive()).fallback==='QR','fallback')
    const saved=payer.open().row(request.id)
    check(saved.auth.id===auth.id && saved.auth.hex===auth.hex,'stored_authorization')
    reply({payment:await encode(saved.auth.hex,'QR')})
  }
  const status=recover(await receive())
  await app.receive(status.hex,'status',request.id)
  await app.receive(status.hex,'status',request.id)
  const stored=receipt(payer.open().row(request.id))
  check(stored.authorization.id===auth.id && stored.stage==='reported' &&
    stored.merchantReported.length===1 && stored.merchantReported[0].status==='captured' &&
    stored.transactionHash===null && stored.networkObservations.length===0,'status')
  reply({signingMs,authorizationSha256:sha(getBytes(auth.hex)),authorizationId:auth.id,
    status:status.info,statusId:stored.merchantReported[0].id,provenance:stored.provenance,
    reportCountAfterRepeat:stored.merchantReported.length,last:await probe()})
}
function offlinePayer() {
  const child=spawn('python3',['-B',filter,process.execPath,fileURLToPath(import.meta.url),'--payer'],
    {env:{PATH:process.env.PATH},stdio:['pipe','pipe','ignore'],timeout:120000})
  const exit=once(child,'exit')
  child.stdin.on('error',()=>{})
  const next=lines(child.stdout)
  return {next,exchange:message=>{send(child.stdin,message);return next()},
    close:()=>child.kill(),async finish(){child.stdin.end();check((await exit)[0]===0,'child')}}
}
async function refusal(fn,reason) {
  try {await fn()} catch(error) {
    if(error.message===reason)return reason
    throw Error('unexpected_rpc_response')
  }
  throw Error('unexpected_success')
}
async function snapshot(payer,merchant,nonce) {
  const head=await read('eth_getBlockByNumber',['latest',false])
  const [payerUnits,merchantUnits,merchantBalance,used]=await Promise.all([
    query('balanceOf',[payer],head.number),query('balanceOf',[merchant],head.number),
    read('eth_getBalance',[merchant,head.number]),query('authorizationState',[payer,nonce],head.number)])
  check(payerUnits===0n&&merchantUnits===0n&&BigInt(merchantBalance)===0n&&used===false,'balances')
  return {height:parseInt(head.number,16),blockHash:head.hash,payerUnits:String(payerUnits),
    merchantUnits:String(merchantUnits),merchantWei:String(BigInt(merchantBalance)),used}
}
async function trial(plan,trialNumber) {
  const start=performance.now(),payer=offlinePayer()
  const row={trialNumber,plan,started:now()}
  try {
    const merchant=await actor(), app=merchant.open()
    const {from,first}=await payer.next()
    row.payer=from
    row.merchant=merchant.address
    row.networkDisabledBeforeInvoice=first
    row.createdAt=now()
    const {request}=await app.issue()
    row.requestId=request.id
    row.expiresAt=request.expiresAt
    const reviewed=await payer.exchange(await encode(request.hex,plan[0]))
    check(reviewed.to===merchant.address && reviewed.id===request.id &&
      reviewed.request.messageSha256===sha(getBytes(request.hex)),'request')
    row.request=reviewed.request
    row.reviewedAt=reviewed.reviewedAt
    let {payment}=await payer.exchange({approve:request.id,route:plan[1]})
    if(plan[1]==='cut') {
      const interrupted=recover(payment)
      check(interrupted.hex===null && app.row(request.id).auth===null,'interruption')
      row.interrupted=interrupted.info
      payment=(await payer.exchange({fallback:'QR'})).payment
    }
    const decoded=recover(payment)
    const {auth}=await app.receive(decoded.hex,'authorization',request.id)
    if(row.interrupted) {
      // Regenerate the original prefix from the recovered QR payload only
      // after delivery. Verify byte-for-byte continuity across channels.
      const regenerated=await encode(decoded.hex,'cut')
      check(sha(Buffer.from(regenerated.data,'base64'))===row.interrupted.mediaSha256,'cut_continuity')
      row.interrupted.matchesQrAuthorizationPrefix=true
    }
    row.payment=decoded.info
    check(auth.from===from,'payer')
    row.authorizationId=auth.id
    row.nonce=auth.nonce
    const repeated=recover(payment)
    const replay=await merchant.open().receive(repeated.hex,'authorization',request.id)
    check(repeated.hex===decoded.hex && replay.auth.id===auth.id && replay.auth.nonce===auth.nonce &&
      app.read().history.length===1 && replay.deliveries===2 && !replay.submission,'replay')
    row.replay={sameAuthorization:true,deliveries:replay.deliveries,orders:1}
    const network=performance.now()
    row.before=await snapshot(from,merchant.address,auth.nonce)
    row.quoteRefusal=await refusal(()=>app.quote(request.id),'The payer needs 1 test token.')
    const {v,r,s}=Signature.from(auth.signature)
    const data=abi.encodeFunctionData('receiveWithAuthorization',[from,merchant.address,units,
      request.issuedAt-60,request.expiresAt,auth.nonce,v,r,s])
    row.simulationRevert=await refusal(()=>read('eth_call',[{from:merchant.address,to:token,data},'latest']),
      'transfer amount exceeds balance')
    row.networkMs=ms(network)
    const status=await app.report(request.id)
    check(status.status==='captured' && status.hash===null && status.feeWei===null,'report')
    const stored=await payer.exchange(await encode(status.hex,plan[2]))
    check(stored.authorizationId===auth.id && stored.authorizationSha256===decoded.info.messageSha256 &&
      stored.statusId===status.id && stored.status.messageSha256===sha(getBytes(status.hex)),'receipt')
    await payer.finish()
    row.status=stored.status
    row.authorizeMs=stored.signingMs
    row.reported={id:stored.statusId,status:status.status,hash:status.hash,
      provenance:stored.provenance,reportCountAfterRepeat:stored.reportCountAfterRepeat}
    row.networkDisabledAfterStored=stored.last
    row.after=await snapshot(from,merchant.address,auth.nonce)
    row.elapsedMs=ms(start)
    row.outcome='Captured only. No submission or settlement.'
    return row
  } catch {
    row.outcome='incomplete'
    process.exitCode=1
    return row
  } finally {payer.close()}
}
async function run(){
  const sources=['trials.mjs','disconnect.py','read.mjs','../package-lock.json','../src/checkout.js','../src/rail.js',
    '../src/wallet.js','../src/wire.js','../src/transport.js','../../pay/src/sound.js']
  const report={command:'node pocket/public/trials.mjs',node:process.version,started:now(),chainId:84532,
    endpoint,token,amountUnits:String(units),profile:'CM-PC-1',audio:'CM-PAY-1',
    scope:'Digital file and QR pixel controls, in-memory journals, scripted approval in isolated Linux payers. Empty addresses must never be funded. Read-only calls. No phone or public payment.',
    sourceSha256:Object.fromEntries(sources.map(name=>[name,sha(readFileSync(new URL(name,import.meta.url)))])),
    trials:[],rpcMethods:counts,transactionsBroadcast:0,settled:0}
  check(BigInt(await read('eth_chainId'))===84532n,'network')
  for(const plan of [['QR','WAV','QR'],['WAV','WAV','WAV'],['QR','cut','QR']]){
    const trialNumber=report.trials.length+1
    try { report.trials.push(await trial(plan,trialNumber)) }
    catch {report.trials.push({trialNumber,plan,outcome:'incomplete'});process.exitCode=1}
  }
  const complete=report.trials.filter(x=>x.after&&x.outcome!=='incomplete')
  for(const name of ['nonce','requestId','authorizationId','payer','merchant']){
    const unique=new Set(complete.map(x=>x[name]))
    check(unique.size===complete.length,'freshness')
  }
  report.totals={completeControls:complete.length,distinctNonces:complete.length,
    exactFullMessages:complete.length*3,deliberateInterruptions:complete.filter(x=>x.interrupted).length,
    revertedSimulations:complete.filter(x=>x.simulationRevert).length}
  report.finished=now()
  console.log(JSON.stringify(report,null,2))
}

try {
  if(process.argv[2]==='--payer')await isolated()
  else if(process.argv.length===2)await run()
  else throw Error('arguments')
} catch {
  console.error('Digital control unavailable. Check Linux libseccomp2, Python 3, Node 24 and the read RPC.')
  process.exitCode=1
}
