import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {createHash,sign} from 'node:crypto'
import {Wallet} from 'ethers'
import {createRequest as invoice,authorize} from '../src/wire.js'
import {createRequest,enroll,generateIdentity,seal} from '../pq/secure.mjs'
import {observe} from '../pq/observer.mjs'

const config={name:'Cryptomusic Lab USD',chainId:31337,version:'2',
  token:'0x1000000000000000000000000000000000000001'}
const path=fileURLToPath(new URL('../pq/observer.py',import.meta.url))
const hash=bytes=>createHash('sha3-256').update(bytes).digest()
function flip(bytes,offset) {
  const copy=Buffer.from(bytes)
  copy[offset]^=1
  return copy
}
async function fixture(t) {
  const payer=generateIdentity(),merchant=generateIdentity()
  const a=Wallet.createRandom(),b=Wallet.createRandom()
  const pins=enroll({from:a.address,to:b.address,payerKey:payer.publicKey,merchantKey:merchant.publicKey})
  const request=await invoice(config,b),auth=await authorize(config,request,a)
  const session=createRequest({config,pins,merchant,request})
  const packet=session.packet
  const {authorization}=session.open(seal({config,pins,packet,auth,payer}))
  t.after(()=>{session.close();authorization.fill(0)})
  const doc={...pins,packet,authorization}
  return {doc,request,auth,payer,merchant}
}

test('Independent Python/OpenSSL and EVM parsers agree on real recovery and reject substitutions',async t=>{
  const {doc,request,auth,payer}=await fixture(t)
  const accepted=observe(doc)
  assert(accepted.verified)
  assert.equal(accepted.authorizationId,auth.id)
  assert.equal(accepted.requestId,request.id)
  for(const override of [
    {from:doc.to},{to:Wallet.createRandom().address},{merchantKey:doc.payerKey},
    {payerKey:generateIdentity().publicKey},{packet:flip(doc.packet,37)},
    {authorization:flip(doc.authorization,8)},{authorization:flip(doc.authorization,3469)},
    {authorization:doc.authorization.subarray(1)}
  ])assert.throws(()=>observe({...doc,...override}),/unavailable or rejected/)
  // The hash binding is valid here. The merchant signature is deliberately invalid.
  const packet=flip(doc.packet,4780)
  const order=Buffer.from(doc.authorization.subarray(0,161))
  hash(packet).copy(order,8)
  const authorization=Buffer.concat([order,sign(null,order,payer.privateKey)])
  assert.throws(()=>observe({...doc,packet,authorization}),/unavailable or rejected/)
})

test('A valid post-quantum signature never substitutes for the EIP-3009 payer signature',async t=>{
  const {doc,payer}=await fixture(t)
  const message=flip(doc.authorization.subarray(0,161),114)
  const authorization=Buffer.concat([message,sign(null,message,payer.privateKey)])
  assert.throws(()=>observe({...doc,authorization}),/unavailable or rejected/)
})

test('Malformed streams, duplicate fields and missing OpenSSL fail closed without plaintext output',async t=>{
  const {doc}=await fixture(t)
  const fields=Object.fromEntries(Object.entries(doc).map(([key,bytes])=>
    [key,typeof bytes==='string'?bytes.slice(2).toLowerCase():bytes.toString('hex')]))
  const valid=JSON.stringify(fields)
  const python=spawnSync('python3',['-c','import sys; print(sys.executable)'],{encoding:'utf8'}).stdout.trim()
  for(const [input,code] of [
    ['{','input'],['[]','fields'],['{"to":"","to":""}','duplicate_field'],
    [' '.repeat(26001),'size'],[JSON.stringify({...fields,to:'G'.repeat(40)}),'encoding'],
    [valid,'provider_unavailable']
  ]) {
    const env=code==='provider_unavailable'?{...process.env,PATH:'/no-such-directory'}:process.env
    const child=spawnSync(python,['-B',path],{encoding:'utf8',input,env,timeout:10000})
    assert.equal(child.status,1)
    assert.deepEqual(JSON.parse(child.stdout),{verified:false,error:code})
    assert.equal(child.stderr,'')
  }
})
