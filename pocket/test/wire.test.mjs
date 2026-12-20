import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AbiCoder, TypedDataEncoder, Wallet, ZeroAddress, ZeroHash, concat, dataLength, dataSlice,
  getBytes, hexlify, keccak256, randomBytes, recoverAddress, toBeHex, verifyMessage
} from 'ethers'
import {
  createRequest, parseRequest, authorize, parseAuthorization, typed, createStatus, parseStatus, kind
} from '../src/wire.js'

// These are public domain/type constants returned by the Base Sepolia token.
const BASE = {chainId:84532, token:'0x036CbD53842c5426634e7929541eC2318f3dCF7e', name:'USDC', version:'2'}
const DOMAIN = '0x71f17a3b2ff373b803d70a5a07c046c1a2bc8e89c09ef722fcb047abe94c9818'
const RECEIVE = '0xd099cc98ef71107a616c4f0f941f04c322d8e254fe26b3c6668db87aae413de8'
const LAB = {chainId:31337, token:'0x1000000000000000000000000000000000000001', name:'Cryptomusic Lab USD', version:'2'}
const NOW = Math.floor(Date.now()/1000)-10_000
const wallet = () => new Wallet(hexlify(randomBytes(32)))
const payer = wallet(), merchant = wallet(), other = wallet()
const request = await createRequest(BASE, merchant, NOW)
const authorization = await authorize(BASE, request, payer, NOW)
const txHash = hexlify(randomBytes(32))
const report = await createStatus(BASE, request, authorization, {
  status:'included', hash:txHash, feeWei:'123456789123456789', observedAt:NOW+90
}, merchant, NOW+100)

function edit(hex, offset, bytes) {
  return concat([dataSlice(hex,0,offset),bytes,dataSlice(hex,offset+dataLength(bytes))])
}
async function merchantSigned(body, signer=merchant) {
  return concat([body,await signer.signMessage(getBytes(body))])
}

test('Base domain and ReceiveWithAuthorization struct agree with independent ABI encoding and token constants',()=>{
  const terms = typed(BASE,request,payer.address)
  assert.equal(TypedDataEncoder.hashDomain(terms.domain),DOMAIN)
  const nonce = keccak256(concat(['0x50430102',request.id,payer.address]))
  const hash = keccak256(AbiCoder.defaultAbiCoder().encode(
    ['bytes32','address','address','uint256','uint256','uint256','bytes32'],
    [RECEIVE,payer.address,merchant.address,1000000,NOW-60,NOW+900,nonce]
  ))
  const digest = keccak256(concat(['0x1901',DOMAIN,hash]))
  assert.equal(authorization.nonce,nonce)
  assert.equal(authorization.id,digest)
  assert.equal(recoverAddress(digest,authorization.signature),payer.address)
  for (const [record,size] of [[request,77],[report,117]]) {
    const encoded = getBytes(record.hex)
    assert.equal(record.id,keccak256(encoded.slice(0,size)))
    assert.equal(verifyMessage(encoded.slice(0,size),hexlify(encoded.slice(size))),merchant.address)
  }
})

test('Each message fits one legacy frame and preserves exact JSON fields through storage',()=>{
  for (const [name,record,count] of [['request',request,142],['authorization',authorization,121],['status',report,182]]) {
    assert.equal(kind(record.hex),name)
    assert.equal(dataLength(record.hex),count)
    assert.deepEqual(JSON.parse(JSON.stringify(record)),record)
    for (const bad of [record.hex+'00', record.hex.slice(0,-2), edit(record.hex,2,'0x02')]) {
      assert.throws(()=>kind(bad))
    }
  }
  for(const bad of [null,1234, new Uint8Array(142), 'https://example.com', '0x'+('00'.repeat(10000))]) {
    assert.throws(()=>kind(bad))
  }
  assert.deepEqual(parseRequest(BASE,request.hex,NOW),request)
  assert.deepEqual(parseAuthorization(BASE,request,authorization.hex),authorization)
  assert.deepEqual(parseStatus(BASE,request,authorization,report.hex),report)
  assert.throws(()=>parseAuthorization(BASE,request,report.hex))
})

test('Test domain and participants are pinned, including refusals before wallet interaction',async()=>{
  for (const bad of [
    {chainId:8453}, {token:ZeroAddress}, {name:'USD Coin'}, {version:'1'}, {chainId:31337},
    {chainId:'84532'}
  ]) {
    await assert.rejects(createRequest({...BASE,...bad},merchant,NOW))
  }
  const local = await createRequest(LAB,merchant,NOW)
  assert.throws(()=>parseRequest(BASE,local.hex,NOW))
  assert.throws(()=>parseRequest(LAB,request.hex,NOW))
  await assert.rejects(authorize(BASE,request,merchant,NOW))
  assert.throws(()=>typed(BASE,request,BASE.token))
  assert.throws(()=>typed(BASE,request,ZeroAddress))
  assert.throws(()=>typed(LAB,request,payer.address))
  const localAuth = await authorize(LAB,local,payer,NOW)
  assert.deepEqual(parseAuthorization(LAB,local,localAuth.hex),localAuth)
})

test('Even merchant-signed edits must meet amount, chain, token, expiration and fee limits',async()=>{
  const body=dataSlice(request.hex,0,77)
  for(const [offset,value] of [
    [4,toBeHex(8453,4)], [8,LAB.token], [28,toBeHex(999999,4)], [28,toBeHex(1000001,4)],
    [32,ZeroAddress], [32,BASE.token], [52,toBeHex(0,16)], [72,toBeHex(NOW+901,4)], [76,'0x00']
  ]) {
    const bad=await merchantSigned(edit(body,offset,value))
    assert.throws(()=>parseRequest(BASE,bad,NOW))
  }
  const wrong=await merchantSigned(body,other)
  assert.throws(()=>parseRequest(BASE,wrong,NOW))
  let calls=0
  const signer={address:payer.address,signTypedData(){calls++}}
  for(const changed of [
    {to:other.address}, {amount:1.0000001}, {amount:'1.0000000'}, {chainId:31337}, {token:LAB.token},
    {issuedAt:NOW+1}, {expiresAt:NOW+1}, {feePayer:'sender'}, {invoice:'changed'}, {id:ZeroHash}
  ]) await assert.rejects(authorize(BASE,{...request,...changed},signer,NOW))
  assert.equal(calls,0)
})

test('Signing obeys both open EIP-3009 boundaries while historical records stay verifiable',async()=>{
  await assert.rejects(authorize(BASE,request,payer,NOW-60))
  await authorize(BASE,request,payer,NOW-59)
  await authorize(BASE,request,payer,NOW+899)
  await assert.rejects(authorize(BASE,request,payer,NOW+900))
  assert.throws(()=>parseRequest(BASE,request.hex,NOW+900))
  assert.deepEqual(parseRequest(BASE,request.hex,NOW+900,true),request)
  assert.deepEqual(parseAuthorization(BASE,request,authorization.hex),authorization)
  const late=await createStatus(BASE,request,authorization,{status:'finalized',hash:txHash},merchant,NOW+1200)
  assert.equal(late.observedAt,NOW+1200)
  assert.equal(late.hash,txHash)
})

test('One approval survives retries and cannot be mixed with another account or invoice',async()=>{
  const second = await createRequest(BASE,merchant,NOW)
  const otherAuth = await authorize(BASE,request,other,NOW)
  const repeat = await authorize(BASE,request,payer,NOW+60)
  assert.deepEqual(repeat,authorization)
  assert.notEqual(second.id,request.id)
  assert.notEqual(otherAuth.nonce,authorization.nonce)
  assert.throws(()=>parseAuthorization(BASE,second,authorization.hex))
  assert.throws(()=>parseAuthorization(BASE,second,edit(authorization.hex,4,second.id)))
  assert.throws(()=>parseAuthorization(BASE,request,edit(authorization.hex,36,other.address)))
  assert.throws(()=>parseAuthorization(BASE,request,edit(authorization.hex,120,'0x01')))
  assert.throws(()=>parseStatus(BASE,request,otherAuth,report.hex))
  assert.throws(()=>parseStatus(BASE,request,{...authorization,id:otherAuth.id},report.hex))
  await assert.rejects(createStatus(BASE,request,authorization,{status:'captured'},other,NOW))
})

test('Signed status reports preserve integer fees and distinguish transport from submission',async()=>{
  const statusFor = input => createStatus(BASE,request,authorization,input,merchant,NOW+10)
  for(const status of ['captured','unresolved','submitted','included','confirmed','finalized','failed']) {
    const hash = ['captured','unresolved'].includes(status)?null:txHash
    const result=await statusFor({status,hash})
    assert.equal(result.status,status)
    assert.equal(result.feeWei,null)
    assert.equal(result.hash,hash)
    assert.deepEqual(parseStatus(BASE,request,authorization,result.hex),result)
  }
  assert.equal((await statusFor({status:'unresolved',hash:txHash})).hash,txHash)
  assert.equal((await statusFor({status:'included',hash:txHash,feeWei:'0'})).feeWei,'0')
  assert.equal(report.feeWei,'123456789123456789')
  assert.throws(()=>parseStatus(BASE,request,authorization,report.hex,NOW))
  let signed=0
  await assert.rejects(createStatus(BASE,request,authorization,{status:'finalized'},
    {address:merchant.address,signMessage(){signed++}},NOW+12))
  assert.equal(signed,0)
  for(const bad of [
    {status:'submitted'}, {status:'finalized'}, {status:'captured',hash:txHash}, {status:'paid'},
    {status:'submitted',hash:txHash,feeWei:'100'}, {status:'failed',hash:ZeroHash},
    {status:'included',hash:txHash,observedAt:NOW-120}, {status:'included',hash:txHash,feeWei:'-1'},
    {status:'included',hash:txHash,feeWei:'1.25'}, {status:'included',hash:txHash,feeWei:2},
    {status:'included',hash:txHash,feeWei:(2n**96n-1n).toString()}
  ]) await assert.rejects(statusFor(bad))
  assert.throws(()=>parseStatus(BASE,request,authorization,edit(report.hex,104,'0x05')))
  assert.throws(()=>parseStatus(BASE,request,authorization,edit(report.hex,68,hexlify(randomBytes(32)))))
})
