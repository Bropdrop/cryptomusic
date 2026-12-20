// Explicit operator decisions for each of three Base Sepolia tests. Only the
// local mode scripts approvals. Reopening uses the original journals.
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline/promises'
import {mkdtempSync,rmSync,writeFileSync,readFileSync,existsSync,createReadStream} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {checkout,receipt,stage} from '../src/checkout.js'
import * as rail from '../src/rail.js'
import {profiles,secret} from './accounts.mjs'
import {verify,receiptInputs} from './verify.mjs'
import {routes,receive,wrap} from './paths.mjs'
import {observer,invoice,approval} from '../test/journey/observe.mjs'

const mode=process.argv[2]
if(!['--lab','--base'].includes(mode) || (mode==='--base'&&!process.argv[3]))throw Error('Use --lab or --base PROFILE_DIRECTORY')
const local=mode==='--lab'
const dir=local?mkdtempSync(join(tmpdir(),'three-checkouts-')):resolve(process.argv[3])
const pass=local?randomBytes(32).toString('base64url'):secret()
const config={...(local?rail.LOCAL:rail.BASE)}
let lab,server,offline,terminal
const path=name=>fileURLToPath(new URL(name,import.meta.url))
const send=message=>offline.stdin.write(JSON.stringify(message)+'\n')
const out={mode,chainId:config.chainId,token:config.token,started:new Date().toISOString(),
  scope:'Three separate test payments, simulated digital WAV and complete QR text handoffs. No physical microphone.',
  approvals:local?'scripted test decisions':'explicit terminal decisions',transactions:[]}
const lock=join(dir,'running.lock')
writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600})
async function confirm(operation,id,details){
  if(local)return
  terminal??=createInterface({input:createReadStream('/dev/tty'),output:process.stderr,terminal:true})
  console.error('Base Sepolia only. One test USDC. No monetary value.',JSON.stringify(details,null,2))
  const entered=await terminal.question(operation+' '+id+' by typing the full ID, or press Enter to stop.\n> ')
  if(entered!==id)throw Error('No approval. Return to the same order.')
}
async function main(){
  if(local){
    lab=await (await import('../lab/start.mjs')).startLab()
    server=createServer(async(req,res)=>{
      let text=''
      for await(const chunk of req)text+=chunk
      try {res.end(JSON.stringify(await lab.rpc(JSON.parse(text))))}catch {res.writeHead(400).end()}
    }).listen(0,'127.0.0.1')
    await once(server,'listening')
    config.rpc='http://127.0.0.1:'+server.address().port+'/pocket/rpc'
  }
  const pair=profiles(dir,config)
  if(local)await pair.init(pass)
  const connected=async role=>checkout({config,...await pair.select(role,pass),rail})
  const merchant=await connected('merchant')
  const buyer=await connected('payer')
  const payer=buyer.read().vault.address, to=merchant.read().vault.address
  if(local){await lab.fund(payer);await lab.fund(to)}
  const ledger=local?observer(new URL(config.rpc).origin,payer,to):null
  out.initial=await pair.snapshot()
  for(const [i,route] of routes.entries()){
    const slot=i+1
    const checkpoint=join(dir,'observed-'+slot+'.json')
    if(existsSync(checkpoint)){
      const prior=JSON.parse(readFileSync(checkpoint))
      assert(prior.networkVerified && prior.slot===slot)
      out.transactions.push(prior)
      continue
    }
    const test={slot,route,started:new Date().toISOString()}
    const before=local?await ledger.snapshot():null
    const existing=[...merchant.read().history].reverse()[i]
    if(!existing){
      const s=await pair.snapshot()
      if(!s.payerHasTestTokens||!s.merchantHasTestGas){
        out.blocked='Awaiting test USDC and merchant gas. No request issued in this slot.'
        break
      }
    }
    const stored=existing&&buyer.read().history.find(r=>r.request.id===existing.request.id)
    let id=existing?.request.id
    if(!stored?.reports?.length){
      offline=spawn('python3',['-B',path('./disconnect.py'),process.execPath,path('./payer.mjs')],{
        env:{PATH:process.env.PATH},stdio:['pipe','pipe','ignore']})
      const lines=createInterface({input:offline.stdout})[Symbol.asyncIterator]()
      const read=async()=>{
        const next=await lines.next()
        if(next.done)throw Error('Offline signer stopped. Keep the existing invoice.')
        return JSON.parse(next.value)
      }
      send({dir,pass,local,merchant:to,route})
      const ready=await read()
      assert(ready.payer===payer&&ready.offline.result==='EPERM')
      test.beforeRequest=ready.offline
      const order=existing||await merchant.issue()
      id=order.request.id
      send(await wrap(order.request,route.request))
      const review=await read()
      assert(review.id===id && review.to===to && review.token===config.token && review.amount===1000000)
      if(!stored?.auth)await confirm('Approve payment request',id,{payer,...review})
      send({confirm:id})
      const data=await read()
      const captured=await receive(merchant,data,'authorization',id)
      const auth=captured.auth
      if(!captured.submission){
        const fee=await merchant.quote(id)
        await confirm('Sign and submit authorization',auth.id,{payer,to,fee,amountUnits:1000000})
        await merchant.submit(id,fee)
      }
      await merchant.reconcile(id)
      const report=await merchant.report(id)
      send(await wrap(report,route.status))
      const end=await read()
      assert.equal(end.saved.transactionHash,merchant.row(id).submission.hash)
      assert.equal(end.offline.result,'EPERM')
      test.afterReport=end.offline
      test.report=end.saved.merchantReported.at(-1)
      offline.stdin.end()
      offline=null
      // Repeated receipt of precisely the same message cannot sign or submit.
      const replay=await receive(merchant,data,'authorization',id)
      assert.equal(replay.auth.id,auth.id)
      assert.equal(replay.submission.attempts.length,1)
      test.repeatedDeliverySameId=true
    }else test.resumed=true
    const m=await merchant.reconcile(id)
    const p=await buyer.reconcile(id)
    const rec=receipt(p)
    test.receipt=rec
    const tx=rec.transactionHash
    if(local){
      const expected=approval(Buffer.from(m.auth.hex.slice(2),'hex'),invoice(Buffer.from(m.request.hex.slice(2),'hex'),to),payer)
      test.observer=await ledger.inspect(tx,expected,before,await ledger.snapshot())
    }else{
      test.observer=await verify(...receiptInputs(rec))
      console.error('Network check',slot,tx,test.observer.status)
    }
    test.networkVerified=stage(m)==='finalized'&&stage(p)==='finalized'&&
      (local?test.observer.canonical:test.observer.status==='finalized')
    out.transactions.push(test)
    if(!test.networkVerified){
      out.blocked='The existing transaction needs reconciliation. Recheck the same slot before continuing.'
      break
    }
    writeFileSync(checkpoint,JSON.stringify(test,null,2),{flag:'wx',mode:0o600})
    if(!local)await delay(1500)
  }
  out.after=await pair.snapshot()
  out.passed=out.transactions.length===3&&out.transactions.every(x=>x.networkVerified)
  if(local){
    assert(out.passed)
    assert.equal(out.after.payer.units,'2000000')
    assert.equal(out.after.merchant.units,'8000000')
    assert.equal(new Set(out.transactions.map(x=>x.receipt.transactionHash)).size,3)
  }
}
try{
  await main()
  console.log(JSON.stringify(out,null,2))
  if(!out.passed)process.exitCode=3
} catch(error){
  console.error(local?error.stack:'Check the original journal and funding. No new invoice should be created while unresolved.')
  process.exitCode=1
} finally {
  terminal?.close()
  offline?.kill()
  server?.close()
  await lab?.close()
  rmSync(lock,{force:true})
  if(local)rmSync(dir,{recursive:true,force:true})
}
