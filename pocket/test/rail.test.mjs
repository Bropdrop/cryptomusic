// Loopback Anvil tests with disposable, independently generated EOAs.
// No test uses a public network or persists live authorizations.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {Wallet, Transaction, keccak256, ZeroHash,version} from 'ethers'
import solc from 'solc'
import {startLab} from '../lab/start.mjs'
import {BASE, LOCAL, balance, quote, prepare, broadcast, observe, expiryEvidence, supportedEnvelope} from '../src/rail.js'
import {authorize, createRequest} from '../src/wire.js'

function save(data) {
  const paths=['../package-lock.json','../src/wire.js','../src/rail.js','../lab/start.mjs',
    '../lab/Receive.sol','../../pay/lab/LabUSD.sol','rail.test.mjs']
  const hashes=Object.fromEntries(paths.map(path=>[path,createHash('sha256')
    .update(readFileSync(new URL(path,import.meta.url))).digest('hex')]))
  const binary=createRequire(import.meta.url).resolve('@foundry-rs/anvil-linux-amd64/bin/anvil')
  const report={
    scope:'Fresh isolated EVM, simulated token and accelerated finality. No live public chain, audio or phones.',
    command:'node pocket/test/rail.test.mjs --record', node:process.version,ethers:version,solc:solc.version(),
    anvil:execFileSync(binary,['--version'],{encoding:'utf8'}).split('\n')[0],sourceSha256RelativeToTest:hashes,
    completedAt:new Date().toISOString(),chainId:LOCAL.chainId,token:LOCAL.token,...data
  }
  writeFileSync(new URL('../results/rail.json',import.meta.url), JSON.stringify(report,null,2)+'\n')
}

test('EIP-3009 merchant-paid authorization on a fresh EVM',async t=>{
  await assert.rejects(startLab(BASE),/accepts no/)
  const lab=await startLab()
  const merchant=Wallet.createRandom(), payer=Wallet.createRandom()
  let onReply=()=>{},sends=0
  const server=createServer(async (req,res)=>{
    let text=''
    for await(const chunk of req)text+=chunk
    const body=JSON.parse(text)
    if(body.method==='eth_sendRawTransaction')sends++
    const response=await lab.rpc(body)
    if(onReply(body,response)===false)return res.destroy()
    res.setHeader('Content-Type','application/json')
    res.end(JSON.stringify(response))
  }).listen(0,'127.0.0.1')
  t.after(async()=>{ server.close(); await lab.close() })
  await once(server,'listening')
  const c={...lab.config,rpc:'http://127.0.0.1:'+server.address().port+'/pocket/rpc'}
  const proof={from:payer.address,to:merchant.address,passed:[]}
  const exercise=(title,run)=>t.test(title,async()=>{
    await run()
    proof.passed.push(title)
  })
  const request=await createRequest(c,merchant)
  const auth=await authorize(c,request,payer)
  proof.requestId=request.id
  proof.authorizationId=auth.id
  const funds=async()=>Object.fromEntries(await Promise.all([['payer',payer],['merchant',merchant]]
    .map(async ([key,owner])=>[key,await balance(c,owner.address)])))
  await exercise('local faucet and network scope stay bounded', async()=>{
    for(const method of ['anvil_mine','eth_accounts','eth_sendTransaction','anvil_setCode']){
      const result=await lab.rpc({id:1,method,jsonrpc:'2.0',params:[]})
      assert.equal(result.error.code,-32601)
    }
    await assert.rejects(quote(c,request,auth),/payer needs/)
    await lab.fund(payer.address)
    await assert.rejects(quote(c,request,auth),/merchant wallet/)
    await lab.fund(merchant.address)
    await assert.rejects(lab.fund(merchant.address),/already/)
    await assert.rejects(balance({...c,chainId:1},payer.address),/Unsupported/)
    await assert.rejects(balance({...c,token:BASE.token},payer.address),/Unsupported/)
    await assert.rejects(quote(c,{...request,to:payer.address},auth),/changed/)
    await assert.rejects(quote(c,request,{...auth,nonce:ZeroHash}),/changed/)
    proof.before=await funds()
    assert.equal(proof.before.payer.units,'5000000')
    assert.equal(proof.before.merchant.units,'5000000')
  })
  let tx
  await exercise('exact fee review, exact account and one preparation before any broadcast',async()=>{
    const q=await quote(c,request,auth)
    assert(BigInt(q.maxFeeWei)>=BigInt(q.estimatedFeeWei))
    await assert.rejects(prepare(c,request,auth,merchant,{...q,maxFeeWei:'0'}),/fresh fee/)
    await assert.rejects(prepare(c,request,auth,payer,q),/fresh fee/)
    tx=await prepare(c,request,auth,merchant,q)
    await assert.rejects(prepare(c,request,auth,merchant,q),/fresh fee/)
    assert.equal(tx.hash,keccak256(tx.raw))
    assert.equal(supportedEnvelope(c,tx.raw),true)
    assert.equal(supportedEnvelope(BASE,tx.raw),false)
    await assert.rejects(broadcast(c,{...tx,hash:ZeroHash}),/hash changed/)
    assert.equal((await observe(c,request,auth,tx.hash)).status,'unresolved')
    assert.equal(sends,0)
    proof.maximumExecutionFeeWei=q.maxFeeWei
  })
  let result
  await exercise('drop after real commit, query saved hash, retry original without a second send', async()=>{
    onReply=body=>body.method!=='eth_sendRawTransaction'
    await assert.rejects(broadcast(c,tx),/No network response/)
    onReply=()=>{}
    assert.equal(sends,1)
    result=await observe(c,request,auth,tx.hash)
    assert.equal(result.status,'finalized')
    assert.equal(await broadcast(c,JSON.parse(JSON.stringify(tx))),tx.hash)
    assert.equal(sends,1)
    await assert.rejects(quote(c,request,auth),/already consumed/)
    const after=await funds()
    assert.equal(after.payer.units,'4000000')
    assert.equal(after.merchant.units,'6000000')
    assert.equal(after.payer.wei,proof.before.payer.wei)
    assert.equal(BigInt(proof.before.merchant.wei)-BigInt(after.merchant.wei),BigInt(result.feeWei))
    assert(BigInt(result.feeWei)<=BigInt(proof.maximumExecutionFeeWei))
    proof.after=after
    proof.submissionsBeforeReplayTest=sends
    proof.recovered={...result,source:'direct loopback Anvil'}
  })
  await exercise('a different invoice for the same parties, token and value fails to match',async()=>{
    const other=await createRequest(c,merchant)
    const next=await authorize(c,other,payer)
    const mismatch=await observe(c,other,next,tx.hash)
    assert.equal(mismatch.status,'unresolved')
    assert.equal(await expiryEvidence(c,other,next),null)
  })
  await exercise('controlled RPC inconsistencies and earlier observation stages cannot imply finality',async()=>{
    // Each case changes only the in-memory observation, never the ledger.
    const testState=async (expected,alter)=>{
      onReply=(body,r)=>{alter(body.method,body.params,r)}
      const state=await observe(c,request,auth,tx.hash)
      onReply=()=>{}
      assert.equal(state.status,expected)
    }
    await testState('submitted',(m,p,r)=>{if(m==='eth_getTransactionReceipt')r.result=null})
    await testState('confirmed',(m,p,r)=>{if(m==='eth_getBlockByNumber'&&p[0]==='finalized')r.result=null})
    await testState('included',(m,p,r)=>{
      if(m==='eth_getBlockByNumber' && p[0]==='latest')r.result.number='0x'+result.blockNumber.toString(16)
      if(m==='eth_getBlockByNumber' && p[0]==='finalized')r.result=null
    })
    for(const change of [
      r=>r.logs.splice(0,1),r=>r.logs.splice(-1,1),r=>r.logs.push(r.logs[1]),
      r=>r.logs[0].removed=true,r=>r.logs[1].data=ZeroHash,r=>r.transactionIndex='0x1',
      r=>r.transactionHash=ZeroHash,r=>r.status='0x2',r=>r.blockHash=ZeroHash]){
      await testState('unresolved',(m,p,out)=>{if(m==='eth_getTransactionReceipt')change(out.result)})
    }
    await testState('unresolved',(m,p,r)=>{if(m==='eth_getBlockByNumber' && p[0]==='finalized')r.result.hash=ZeroHash})
    await testState('unresolved',(m,p,r)=>{if(m==='eth_getTransactionByHash')r.result.nonce='0x42'})
    proof.negativeObservationControls=11
  })
  await exercise('the EVM enforces nonce use even in a separately signed second merchant wrapper',async()=>{
    // Deliberate direct lab control, outside the checkout API. A fresh
    // merchant nonce cannot make one payer authorization debit twice.
    const original=Transaction.from(tx.raw)
    const raw=await merchant.signTransaction({type:2,chainId:31337,nonce:original.nonce+1,
      gasLimit:original.gasLimit,maxFeePerGas:original.maxFeePerGas,
      maxPriorityFeePerGas:original.maxPriorityFeePerGas,to:c.token,value:0n,data:original.data})
    const hash=keccak256(raw)
    await broadcast(c,{hash,raw})
    const rejected=await observe(c,request,auth,hash)
    const after=await funds()
    assert.equal(rejected.status,'failed')
    assert(rejected.reverted && BigInt(rejected.feeWei)>0n)
    assert.equal(after.payer.units,proof.after.payer.units)
    assert.equal(after.merchant.units,proof.after.merchant.units)
    assert.equal(after.payer.wei,proof.after.payer.wei)
    assert.equal(BigInt(proof.after.merchant.wei)-BigInt(after.merchant.wei),BigInt(rejected.feeWei))
    proof.deliberateSecondMerchantWrapper={...rejected,source:'direct loopback Anvil',after}
  })
  await exercise('expiry release requires unused authorization and a canonical finalized timestamp',async()=>{
    const previous=Math.floor(Date.now()/1000)-1000
    const old=await createRequest(c,merchant,previous)
    const unused=await authorize(c,old,payer,previous)
    await assert.rejects(quote(c,old,unused),/outside/)
    const expired=await expiryEvidence(c,old,unused)
    assert.equal(expired.status,'expired')
    assert(expired.blockTimestamp>old.expiresAt && expired.unused)
    onReply=(body,r)=>{if(body.method==='eth_getBlockByNumber'&&body.params[0]==='finalized')r.result.hash=ZeroHash}
    assert.equal(await expiryEvidence(c,old,unused),null)
    onReply=()=>{}
    proof.expiry={...expired,source:'direct loopback Anvil'}
  })
  assert.equal(proof.passed.length,7)
  if(process.argv.includes('--record')) save(proof)
})
