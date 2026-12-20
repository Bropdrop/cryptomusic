// Only disposable test accounts. No RPC, published fixtures or captured audio.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createCipheriv,createHash,createPublicKey,encapsulate,hkdfSync,randomBytes,sign,verify
} from 'node:crypto'
import {Wallet,getBytes,hexlify} from 'ethers'
import * as wire from '../src/wire.js'
import {BASE,LOCAL} from '../src/rail.js'
import * as pq from '../pq/secure.mjs'

const H=bytes=>createHash('sha3-256').update(bytes).digest()
const pub=key=>createPublicKey({key,format:'der',type:'spki'})
const eoa=()=>new Wallet(hexlify(randomBytes(32)))
function alter(bytes,index) {
  const b=Buffer.from(bytes)
  b[index]^=1
  return b
}
async function fixture(t,config=LOCAL) {
  const m=eoa(), p=eoa(), merchant=pq.generateIdentity(), payer=pq.generateIdentity()
  const pins=pq.enroll({from:p.address,to:m.address,payerKey:payer.publicKey,merchantKey:merchant.publicKey})
  const request=await wire.createRequest(config,m)
  const session=pq.createRequest({config,pins,merchant,request})
  t.after(()=>session.close())
  const packet=session.packet
  const reviewed=pq.reviewRequest({config,pins,packet})
  const auth=await wire.authorize(config,reviewed,p)
  const envelope=pq.seal({config,pins,payer,packet,auth})
  return {config,pins,merchant,payer,m,p,request,auth,packet,session,envelope}
}

// A second sender using only the authenticated receiver public key can produce
// a valid GCM tag. The merchant must also require both authorization signatures.
function wrap(packet,plaintext) {
  const key=pub(packet.subarray(266,1472))
  const {ciphertext,sharedKey}=encapsulate(key)
  const iv=randomBytes(12)
  const aad=Buffer.concat([Buffer.from('PCPQ2ENC'),H(packet),ciphertext,iv])
  const info=Buffer.from('Cryptomusic/CM-PC-PQ-2/ML-KEM-768/HKDF-SHA384/AES-256-GCM\0')
  const secret=Buffer.from(hkdfSync('sha384',sharedKey,H(aad),info,32))
  try {
    const aes=createCipheriv('aes-256-gcm',secret,iv,{authTagLength:16})
    aes.setAAD(aad)
    return Buffer.concat([aad,aes.update(plaintext),aes.final(),aes.getAuthTag()])
  } finally {
    sharedKey.fill(0)
    secret.fill(0)
  }
}
function attest(packet,bytes,key) {
  const body=Buffer.concat([Buffer.from('PCPQ2PAY'),H(packet),bytes])
  return Buffer.concat([body,sign(null,body,key)])
}

test('CM-PC-PQ-2 binds the complete merchant and payer messages to both pinned identities',async t=>{
  for(const config of [LOCAL,BASE]){
    const f=await fixture(t,config)
    assert.equal(f.packet.length,4781)
    assert.equal(f.envelope.length,4626)
    assert(f.packet.subarray(8,150).equals(getBytes(f.request.hex)))
    assert(f.packet.subarray(150,170).equals(getBytes(f.p.address)))
    assert(f.packet.subarray(170,202).equals(H(f.payer.publicKey)))
    assert(f.packet.subarray(202,234).equals(H(f.merchant.publicKey)))
    assert(verify(null,f.packet.subarray(0,1472),pub(f.pins.merchantKey),f.packet.subarray(1472)))
    assert(f.envelope.subarray(8,40).equals(H(f.packet)))
    const result=f.session.open(f.envelope)
    const a=result.authorization
    assert.equal(a.length,3470)
    assert(a.subarray(8,40).equals(H(f.packet)))
    assert(a.subarray(40,161).equals(getBytes(f.auth.hex)))
    assert(verify(null,a.subarray(0,161),pub(f.pins.payerKey),a.subarray(161)))
    const outgoing=pq.release({...f,authorization:a})
    assert(outgoing.auth.hex===f.auth.hex && outgoing.request.hex===f.request.hex)
    a.fill(0)
  }
})

test('Enrollment rejects swapped identities, malformed public material and unauthorized signers',async t=>{
  const f=await fixture(t)
  const {pins}=f
  assert.throws(()=>pq.enroll({...pins,to:pins.from}))
  assert.throws(()=>pq.enroll({...pins,payerKey:pins.merchantKey}))
  assert.throws(()=>pq.enroll({...pins,merchantKey:pins.merchantKey.subarray(1)}))
  assert.throws(()=>pq.enroll({...pins,merchantKey:alter(pins.merchantKey,0)}))
  for(const change of [
    {from:eoa().address},{to:eoa().address},{payerKey:pq.generateIdentity().publicKey},
    {merchantKey:pins.payerKey,payerKey:pins.merchantKey}
  ])assert.throws(()=>pq.reviewRequest({...f,pins:{...pins,...change}}))
  assert.throws(()=>pq.createRequest({...f,merchant:f.payer}))
  assert.throws(()=>pq.seal({...f,payer:f.merchant}))
  assert.throws(()=>pq.seal({...f,payer:{publicKey:f.payer.publicKey,privateKey:f.merchant.privateKey}}))
  assert.throws(()=>pq.seal({...f,auth:{...f.auth,nonce:hexlify(randomBytes(32))}}))
  assert.throws(()=>pq.reviewRequest({...f,config:BASE}))
  assert.throws(()=>pq.reviewRequest({...f,packet:Buffer.from(getBytes(f.request.hex))}))
  assert.throws(()=>pq.release({...f,authorization:getBytes(f.auth.hex)}))
})

test('Changed request fields, invalid merchant EIP-191 and incomplete packets fail closed',async t=>{
  const f=await fixture(t)
  for(const offset of [0,8,12,16,36,40,60,76,80,84,85,149,150,170,202,234,266,1471,1472,4780]){
    assert.throws(()=>pq.reviewRequest({...f,packet:alter(f.packet,offset)}))
  }
  const body=alter(f.packet.subarray(0,1472),86)
  const packet=Buffer.concat([body,sign(null,body,f.merchant.privateKey)])
  assert.throws(()=>pq.reviewRequest({...f,packet}))
  for(const value of [f.packet.subarray(1),Buffer.concat([f.packet,Buffer.alloc(1)]),null,{},'PCPQ2REQ']){
    assert.throws(()=>pq.reviewRequest({...f,packet:value}))
  }
  assert.throws(()=>pq.createRequest({...f,request:{...f.request,amount:2_000_000}}))
})

test('Fresh challenge and KEM key prevent cross-session delivery for the same invoice',async t=>{
  const f=await fixture(t)
  const next=pq.createRequest(f)
  t.after(()=>next.close())
  assert(!next.packet.subarray(234,266).equals(f.packet.subarray(234,266)))
  assert(!next.packet.subarray(266,1472).equals(f.packet.subarray(266,1472)))
  assert.throws(()=>next.open(f.envelope))
  const a=f.session.open(f.envelope).authorization
  assert.throws(()=>pq.release({...f,packet:next.packet,authorization:a}))
  assert.throws(()=>next.open(wrap(next.packet,a)))
  const second=pq.seal({...f,packet:next.packet})
  assert.equal(next.open(second).auth.id,f.auth.id)
  a.fill(0)
})

test('Every envelope field is authenticated before the pending session can be consumed',async t=>{
  const f=await fixture(t)
  for(const n of [0,7,8,39,40,43,1127,1128,1139,1140,1852,4609,4610,4625]){
    assert.throws(()=>f.session.open(alter(f.envelope,n)),/handoff rejected/)
  }
  assert.throws(()=>f.session.open(f.envelope.subarray(0,-1)))
  assert.throws(()=>f.session.open(Buffer.concat([f.envelope,Buffer.alloc(1)])))
  assert.throws(()=>f.session.open(getBytes(f.auth.hex)))
  assert.equal(f.session.open(f.envelope).auth.id,f.auth.id)
})

test('A valid GCM tag requires both an enrolled ML-DSA signer and an exact EIP-3009 approval',async t=>{
  const f=await fixture(t)
  const valid=attest(f.packet,getBytes(f.auth.hex),f.payer.privateKey)
  const other=await wire.authorize(f.config,f.request,eoa())
  const bad=[
    alter(valid,200),
    attest(f.packet,getBytes(f.auth.hex),pq.generateIdentity().privateKey),
    attest(f.packet,alter(getBytes(f.auth.hex),74),f.payer.privateKey),
    attest(f.packet,getBytes(other.hex),f.payer.privateKey)
  ]
  for(const authorization of bad){
    assert.throws(()=>pq.release({...f,authorization}))
    assert.throws(()=>f.session.open(wrap(f.packet,authorization)),/handoff rejected/)
    authorization.fill(0)
  }
  assert.equal(f.session.open(wrap(f.packet,valid)).auth.id,f.auth.id)
  valid.fill(0)
})

test('Duplicate delivery returns the same identity, with copies isolated and closure enforced',async t=>{
  const f=await fixture(t)
  f.session.packet.fill(0)
  f.pins.payerKey.fill(0)
  const first=f.session.open(f.envelope)
  first.authorization.fill(0)
  const replay=f.session.open(f.envelope)
  assert.equal(replay.auth.id,first.auth.id)
  assert(replay.auth.hex===first.auth.hex)
  assert.throws(()=>f.session.open(pq.seal(f)))
  assert.throws(()=>f.session.open(alter(f.envelope,200)))
  f.session.close()
  assert.throws(()=>f.session.open(f.envelope))
  f.session.close()
  replay.authorization.fill(0)
})

test('Expired authority cannot pass review, creation, sealing, first open or release',async t=>{
  const f=await fixture(t)
  const authorization=attest(f.packet,getBytes(f.auth.hex),f.payer.privateKey)
  t.mock.timers.enable({apis:['Date'],now:f.request.expiresAt*1000})
  assert.throws(()=>pq.reviewRequest(f))
  assert.throws(()=>pq.createRequest(f))
  assert.throws(()=>pq.seal(f))
  assert.throws(()=>f.session.open(f.envelope))
  assert.throws(()=>pq.release({...f,authorization}))
  authorization.fill(0)
})
