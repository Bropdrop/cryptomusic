// A third-party checkout host using the same public methods as the PWA.
// The only RPC server runs a fresh local Anvil chain. No public endpoints.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {randomBytes, randomUUID, createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {hexlify} from 'ethers'
import {decode} from '../../pay/src/sound.js'
import {startLab} from '../lab/start.mjs'
import {checkout, receipt, stage} from '../src/checkout.js'
import {deviceWallet} from '../src/wallet.js'
import {qrText, parseQR, wav, parseWav} from '../src/transport.js'
import * as rail from '../src/rail.js'

// The checkout engine expects a synchronous snapshot and atomic async mutation.
// This example serializes writers in one process and discards everything on exit.
// A mobile host needs durable storage and cross-tab exclusion.
function memoryJournal() {
  let state={version:1, history:[], attempts:[], field:{}, balance:null}
  let turn=Promise.resolve()
  const read=()=>structuredClone(state)
  function update(change) {
    const result=turn.then(async()=>{
      const draft=read()
      const value=await change(draft)
      state=structuredClone(draft)
      return value
    })
    turn=result.catch(()=>{})
    return result
  }
  return {read,update}
}

async function client(config,scope) {
  const wallet=deviceWallet(config,scope)
  const journal=memoryJournal()
  const pass=randomBytes(32).toString('base64url')
  const vault=await wallet.create(pass)
  await journal.update(state=>{state.vault=vault})
  const open=()=>checkout({config,journal,wallet,rail})
  return {
    address:wallet.address, app:open(), lock:wallet.lock,
    async reopen() {
      wallet.lock()
      await wallet.select(journal.read().vault,pass)
      this.app=open()
    }
  }
}

// Forward only the two local paths to the real rehearsal RPC. This simulates
// payer network loss at the RPC boundary. Browser-offline tests run separately.
async function relay(lab) {
  const prefix='/'+randomUUID()+'/'
  const counts={payerWhileDisconnected:0,merchantSubmissions:0,deliberatelyLostReplies:0}
  let connected=true
  const server=createServer(async(req,res)=>{
    try {
      const payer=req.url===prefix+'payer'
      if(req.method!=='POST'||(!payer && req.url!==prefix+'merchant')) return res.writeHead(403).end()
      if(payer&&!connected){
        counts.payerWhileDisconnected++
        return res.writeHead(503).end()
      }
      let body=''
      for await (const chunk of req) {
        body+=chunk
        if(body.length>16384)return res.writeHead(413).end()
      }
      const message=JSON.parse(body)
      const result=await lab.rpc(message)
      if(message.method==='eth_sendRawTransaction'){
        counts.merchantSubmissions++
        if(result.result && counts.deliberatelyLostReplies===0){
          // The EVM mined the payment. Hide the response from the terminal.
          counts.deliberatelyLostReplies++
          return res.writeHead(504).end()
        }
      }
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(result))
    } catch {res.writeHead(500).end()}
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const root='http://127.0.0.1:'+server.address().port+prefix
  return {
    config:role=>Object.freeze({...rail.LOCAL,rpc:root+role}),
    setConnected:value=>{connected=value}, counts,
    close:()=>server.close()
  }
}

const deliveries=[]
async function deliver(host,kind,message,route,id) {
  let bytes
  if(route==='qr') {
    bytes=parseQR(qrText(message.hex))
  } else {
    const {samples,rate}=parseWav(await wav(message.hex).arrayBuffer())
    bytes=decode(samples,rate)
  }
  assert(bytes && hexlify(bytes)===message.hex,'Transport changed the message')
  // The host accepts only bytes that parse in the intended invoice context.
  const attempt={id:randomUUID(),kind,route,at:Date.now(),outcome:'decoded'}
  const row=await host.app.receive(hexlify(bytes),kind,id,attempt)
  deliveries.push({kind,route,bytes:bytes.length,exact:true,stage:stage(row)})
  return row
}

const lab=await startLab()
let gateway,payer,merchant
try {
  gateway=await relay(lab)
  const payerConfig=gateway.config('payer'), merchantConfig=gateway.config('merchant')
  payer=await client(payerConfig,lab.id+'-payer')
  merchant=await client(merchantConfig,lab.id+'-merchant')
  await lab.fund(payer.address)
  await lab.fund(merchant.address)
  const balances=async()=>({
    payer:await rail.balance(payerConfig,payer.address),
    merchant:await rail.balance(merchantConfig,merchant.address)
  })
  const before=await balances()

  gateway.setConnected(false)
  const {request}=await merchant.app.issue()
  const order=request.id
  const review=await deliver(payer,'request',request,'qr')
  assert.equal(stage(review),'review')
  assert.equal(review.request.to,merchant.address)
  assert.equal(review.request.amount,1_000_000)
  assert.equal(review.request.chainId,rail.LOCAL.chainId)
  assert.equal(review.request.token,rail.LOCAL.token)
  assert.equal(review.request.feePayer,'merchant')
  // Scripted user action. An interactive wallet needs a real approval control.
  const {auth}=await payer.app.approve(order,review.request.hex)
  await payer.reopen()
  const saved=payer.app.row(order).auth
  assert(saved.hex===auth.hex)
  const first=await deliver(merchant,'authorization',saved,'wav',order)
  assert.equal(stage(first),'captured')
  const repeat=await deliver(merchant,'authorization',saved,'qr',order)
  assert(first.auth.id===repeat.auth.id && repeat.auth.hex===auth.hex)

  const quote=await merchant.app.quote(order)
  assert.equal(quote.authorizationId,auth.id)
  assert.equal(quote.merchant,merchant.address)
  // Scripted merchant approval of this quote and authorization.
  const uncertain=await merchant.app.submit(order,quote)
  assert.equal(stage(uncertain),'unresolved')
  await merchant.reopen()
  const committed=await merchant.app.reconcile(order)
  assert.equal(stage(committed),'finalized')
  assert.equal(committed.submission.hash,uncertain.submission.hash)

  const report=await merchant.app.report(order)
  await deliver(payer,'status',report,'wav',order)
  await payer.reopen()
  const offline=receipt(payer.app.row(order))
  assert.equal(offline.stage,'reported')
  assert.equal(offline.provenance,'merchant report only')
  assert.equal(offline.networkObservations.length,0)
  assert.equal(offline.merchantReported[0].hash,committed.submission.hash)
  assert.equal(offline.merchantReported[0].status,'finalized')
  assert.equal(gateway.counts.payerWhileDisconnected,0)

  gateway.setConnected(true)
  const online=receipt(await payer.app.reconcile(order))
  assert.equal(online.stage,'finalized')
  assert.deepEqual(online.merchantReported,offline.merchantReported)
  const observation=online.networkObservations.at(-1)
  assert.equal(observation.hash,committed.submission.hash)
  assert.equal(observation.status,'finalized')
  assert.equal(observation.executionFeeWei,offline.merchantReported[0].executionFeeWei)
  const replay=await deliver(merchant,'authorization',saved,'wav',order)
  assert.equal(stage(replay),'finalized')
  assert.equal(replay.submission.hash,committed.submission.hash)
  const after=await balances()
  assert.equal(BigInt(before.payer.units)-BigInt(after.payer.units),1_000_000n)
  assert.equal(BigInt(after.merchant.units)-BigInt(before.merchant.units),1_000_000n)
  assert.equal(before.payer.wei,after.payer.wei)
  assert.equal(BigInt(before.merchant.wei)-BigInt(after.merchant.wei),BigInt(observation.executionFeeWei))
  assert.deepEqual(gateway.counts,{payerWhileDisconnected:0,merchantSubmissions:1,deliberatelyLostReplies:1})

  // Export an allowlisted report only. Omit all credentials, signed bytes and
  // replayable records. Neither the endpoint paths nor browser storage belong here.
  const files=['example/checkout.mjs','src/checkout.js','src/rail.js','src/wallet.js','src/wire.js',
    'src/transport.js','lab/start.mjs','lab/Receive.sol','../pay/src/sound.js','../pay/lab/LabUSD.sol','package-lock.json']
  const digest=file=>createHash('sha256').update(readFileSync(new URL('../'+file,import.meta.url))).digest('hex')
  console.log(JSON.stringify({
    command:'node pocket/example/checkout.mjs',node:process.version,completedUTC:new Date().toISOString(),
    inputsSHA256:Object.fromEntries(files.map(file=>[file,digest(file)])),
    scope:'Node process with local EVM, in-memory journals, digital WAV and QR text. Payer RPC disabled from before invoice creation through saved report. No physical devices, human review or public transfer.',
    chainId:request.chainId,token:request.token,requestId:order,authorizationId:auth.id,hash:observation.hash,
    before,after,deliveries,merchantBeforeRecovery:stage(uncertain),
    payerOffline:{stage:offline.stage,source:offline.provenance,report:offline.merchantReported[0]},
    payerReconnected:{stage:online.stage,blockHash:observation.blockHash,executionFeeWei:observation.executionFeeWei,
      originalMerchantReportRetained:true},counts:gateway.counts,passed:true
  },null,2))
} finally {
  merchant?.lock()
  payer?.lock()
  gateway?.close()
  await lab.close()
}
