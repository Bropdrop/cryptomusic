import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {Wallet,hexlify} from 'ethers'
import {checkout,stage,receipt} from '../src/checkout.js'
import {deviceWallet} from '../src/wallet.js'
import {createStatus,createRequest} from '../src/wire.js'
import {LOCAL} from '../src/rail.js'

async function signedFixture(){
  const time=Math.floor(Date.now()/1000)
  const merchant=Wallet.createRandom()
  const wallet=deviceWallet(LOCAL,'isolated-account')
  const key=randomBytes(24).toString('base64')
  const vault=await wallet.create(key)
  let s={version:1,history:[],vault}
  const journal={
    read:()=>structuredClone(s),
    async update(mutator){
      const draft=structuredClone(s)
      const result=await mutator(draft)
      s=structuredClone(draft)
      return result
    }
  }
  const observations=[]
  const rail={observe:()=>observations.shift(),expiryEvidence:async()=>null}
  const book=checkout({config:LOCAL,journal,wallet,rail})
  const incoming=async()=>{
    const request=await createRequest(LOCAL,merchant,time)
    await book.receive(request.hex,'request')
    return request
  }
  const req=await incoming()
  return {wallet,vault,key,merchant,book,observations,req,incoming,rail,time}
}

test('Lock, exact review, abandoned draft, interrupted approval and pending guard',async()=>{
  const {wallet,vault,key,book,req,incoming}=await signedFixture()
  const other=await incoming()
  wallet.lock()
  await assert.rejects(book.approve(req.id,req.hex),/locked/)
  await assert.rejects(wallet.select(vault,key+'!'),/unlock/)
  await wallet.select(vault,key)
  await assert.rejects(book.approve(req.id,other.hex),/changed/)
  await book.cancel(other.id)
  assert.equal(stage(book.row(other.id)),'cancelled')
  await assert.rejects(book.approve(other.id,other.hex))
  const r=await book.approve(req.id,req.hex)
  await assert.rejects(book.cancel(req.id))
  wallet.lock()
  await wallet.select(vault,key)
  assert.deepEqual((await book.approve(req.id,req.hex)).auth,r.auth)
  const newer=await incoming()
  await assert.rejects(book.approve(newer.id,newer.hex),/still authorized/)
})
test('A merchant signature alone cannot release another debit, even if it says finalized',async()=>{
  const {book,merchant,req,incoming,observations,time}=await signedFixture()
  const {auth}=await book.approve(req.id,req.hex)
  const hash=hexlify(randomBytes(32))
  const status=(state,t,h=hash)=>createStatus(LOCAL,req,auth,
    {status:state,observedAt:t,hash:h},merchant)
  const apply=async p=>book.receive((await p).hex,'status',req.id)
  await apply(status('submitted',time))
  await assert.rejects(apply(status('captured',time,null)),/Outdated/)
  await assert.rejects(apply(status('included',time,hexlify(randomBytes(32)))),/conflicting/)
  const p=await status('finalized',time+1)
  await apply(p)
  const duplicate=await apply(p)
  assert.equal(duplicate.reports.length,2)
  assert.equal(stage(duplicate),'reported')
  assert.equal(receipt(duplicate).provenance,'merchant report only')
  const delayed=await apply(status('submitted',time))
  assert.equal(delayed.reports.at(-1).status,'finalized')
  await assert.rejects(apply(status('included',time)),/older/)
  const next=await incoming()
  await assert.rejects(book.approve(next.id,next.hex),/still authorized/)
  observations.push({hash,status:'unresolved',observedAt:time+2})
  assert.equal(stage(await book.reconcile(req.id)),'unresolved')
  await assert.rejects(book.approve(next.id,next.hex),/still authorized/)
  observations.push({hash,status:'finalized',observedAt:time+3})
  const verified=await book.reconcile(req.id)
  assert.equal(stage(verified),'finalized')
  assert.equal(receipt(verified).merchantReported.length,2)
  assert.equal(stage(await book.approve(next.id,next.hex)),'signed')
})
test('A finalized revert leaves authority unresolved until finalized non-use at expiry',async()=>{
  const {book,merchant,req,incoming,observations,time,rail}=await signedFixture()
  const {auth}=await book.approve(req.id,req.hex)
  const hash=hexlify(randomBytes(32))
  const failed={status:'failed',observedAt:time,hash,feeWei:'105'}
  const msg=await createStatus(LOCAL,req,auth,failed,merchant)
  await book.receive(msg.hex,'status',req.id)
  observations.push(failed,{...failed})
  assert.equal(stage(await book.reconcile(req.id)),'failed')
  const next=await incoming()
  await assert.rejects(book.approve(next.id,next.hex),/still authorized/)
  rail.expiryEvidence=async()=>({status:'expired',unused:true,blockTimestamp:req.expiresAt+5})
  assert.equal(stage(await book.reconcile(req.id)),'failed')
  assert.equal(stage(await book.approve(next.id,next.hex)),'signed')
})
