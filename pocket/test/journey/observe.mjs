// Deliberately independent of the wallet, wire parser, application and settlement adapters.
// Uses the same local EVM RPC as the demo. This does not establish provider independence.
import assert from 'node:assert/strict'
import {Interface, Signature, TypedDataEncoder, concat, getAddress,
  keccak256, verifyMessage, verifyTypedData} from 'ethers'

const token='0x1000000000000000000000000000000000000001'
const domain={name:'Cryptomusic Lab USD',version:'2',verifyingContract:token,chainId:31337}
const types={ReceiveWithAuthorization:[
  {name:'from',type:'address'},{name:'to',type:'address'},{name:'value',type:'uint256'},
  {name:'validAfter',type:'uint256'},{name:'validBefore',type:'uint256'},{name:'nonce',type:'bytes32'}
]}
const abi=new Interface([
  'function balanceOf(address) view returns (uint256)',
  'function authorizationState(address,bytes32) view returns (bool)',
  'function receiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce,uint8 v,bytes32 r,bytes32 s)',
  'event Transfer(address indexed from,address indexed to,uint256 value)',
  'event AuthorizationUsed(address indexed authorizer,bytes32 indexed nonce)'
])
const part=(bytes,start,end)=>'0x'+bytes.subarray(start,end).toString('hex')
function signed(packet,prefix,bodyBytes,address){
  assert.equal(packet.length,bodyBytes+65)
  assert.equal(part(packet,0,4),prefix)
  const body=packet.subarray(0,bodyBytes)
  assert.equal(verifyMessage(body,part(packet,bodyBytes)),address)
  return keccak256(body)
}

export function invoice(packet,to){
  const request=signed(packet,'0x50430101',77,to)
  const issuedAt=packet.readUInt32BE(68),expiresAt=packet.readUInt32BE(72)
  assert.equal(packet.readUInt32BE(4),31337)
  assert.equal(part(packet,8,28),token)
  assert.equal(packet.readUInt32BE(28),1_000_000)
  assert.equal(getAddress(part(packet,32,52)),to)
  assert.equal(packet[76],1)
  assert.equal(expiresAt-issuedAt,900)
  return {request,invoice:part(packet,52,68),to,issuedAt,expiresAt,units:1_000_000}
}

export function approval(packet,order,from) {
  const {to,issuedAt,expiresAt,request}=order
  assert.equal(packet.length,121)
  assert.equal(part(packet,0,4),'0x50430102')
  assert.equal(part(packet,4,36),request)
  assert.equal(getAddress(part(packet,36,56)),from)
  const nonce=keccak256(concat(['0x50430102',request,from]))
  const authorized={from,to,value:1_000_000n,validAfter:issuedAt-60,validBefore:expiresAt,nonce}
  const signature=Signature.from(part(packet,56))
  assert.equal(verifyTypedData(domain,types,authorized,signature),from)
  const id=TypedDataEncoder.hash(domain,types,authorized)
  const input=abi.encodeFunctionData('receiveWithAuthorization',
    [...Object.values(authorized),signature.v,signature.r,signature.s])
  return {id,input,nonce}
}

export function status(packet,order,authorization,hash){
  const id=signed(packet,'0x50430103',117,order.to)
  assert.equal(part(packet,4,36),order.request)
  assert.equal(part(packet,36,68),authorization.id)
  assert.equal(part(packet,68,100),hash)
  assert.equal(packet[104],5,'Expected a finalized merchant report')
  return {id,request:order.request,authorization:authorization.id,hash,
    feeWei:BigInt(part(packet,105,117)).toString(),status:'finalized',observedAt:packet.readUInt32BE(100)}
}

export function observer(origin,payer,merchant){
  assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
  let seq=0
  async function read(method,...params){
    const response=await fetch(origin+'/pocket/rpc',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:++seq,method,params}),signal:AbortSignal.timeout(5000)})
    const result=await response.json()
    assert(response.ok&&!result.error,'Observer could not read '+method)
    return result.result
  }
  const call=(name,args,block='latest')=>read('eth_call',{to:token,data:abi.encodeFunctionData(name,args)},block)
  async function one(address){
    const units=BigInt(await call('balanceOf',[address])).toString()
    const wei=BigInt(await read('eth_getBalance',address,'latest')).toString()
    const nonce=Number(await read('eth_getTransactionCount',address,'latest'))
    return {address,units,wei,nonce}
  }
  async function snapshot(){
    assert.equal(Number(await read('eth_chainId')),31337)
    return {payer:await one(payer),merchant:await one(merchant)}
  }
  async function inspect(hash,expected,before,after){
    const tx=await read('eth_getTransactionByHash',hash)
    const receipt=await read('eth_getTransactionReceipt',hash)
    assert.equal(tx.hash,hash)
    assert.equal(receipt.transactionHash,hash)
    assert.equal(Number(receipt.status),1)
    assert.equal(Number(tx.chainId),31337)
    assert.equal(getAddress(tx.from),merchant)
    assert.equal(getAddress(tx.to),token)
    assert.equal(BigInt(tx.value),0n)
    assert.equal(Number(tx.nonce),before.merchant.nonce)
    assert.equal(keccak256(tx.input),keccak256(expected.input))
    const block=await read('eth_getBlockByNumber',receipt.blockNumber,false)
    assert.equal(block.hash,receipt.blockHash)
    assert.equal(tx.blockHash,receipt.blockHash)
    assert.equal(block.transactions[Number(receipt.transactionIndex)],hash)
    const finalized=await read('eth_getBlockByNumber','finalized',false)
    assert(Number(finalized.number)>=Number(block.number))
    assert.equal((await read('eth_getBlockByNumber',finalized.number,false)).hash,finalized.hash)
    const events=receipt.logs.filter(l=>getAddress(l.address)===token).map(l=>abi.parseLog(l))
    const transfers=events.filter(l=>l?.name==='Transfer')
    assert.equal(transfers.length,1)
    assert.deepEqual([...transfers[0].args],[payer,merchant,1_000_000n])
    const uses=events.filter(l=>l?.name==='AuthorizationUsed')
    assert.equal(uses.length,1)
    assert.deepEqual([...uses[0].args],[payer,expected.nonce])
    assert.equal(BigInt(await call('authorizationState',[payer,expected.nonce])),1n)
    assert.equal(before.payer.nonce,after.payer.nonce)
    assert.equal(before.payer.wei,after.payer.wei)
    assert.equal(after.merchant.nonce,before.merchant.nonce+1)
    assert.equal(BigInt(before.payer.units)-BigInt(after.payer.units),1_000_000n)
    assert.equal(BigInt(after.merchant.units)-BigInt(before.merchant.units),1_000_000n)
    const fee=BigInt(receipt.gasUsed)*BigInt(receipt.effectiveGasPrice)
    assert.equal(BigInt(before.merchant.wei)-BigInt(after.merchant.wei),fee)
    assert(fee>0n && fee<=BigInt(tx.gas)*BigInt(tx.maxFeePerGas))
    return {chainId:31337,token,hash,target:tx.to,submitter:merchant,payer,merchant,
      amount:'1000000',receiptStatus:1,block:Number(block.number),blockHash:block.hash,
      finalizedBlock:Number(finalized.number),finalizedHash:finalized.hash,gasUnits:Number(receipt.gasUsed),
      feeWei:fee.toString(),authorizationUsed:true,transferEvents:1,calldataMatches:true,
      canonical:true,domain:TypedDataEncoder.hashDomain(domain),observedAt:new Date().toISOString()}
  }
  return {snapshot,inspect}
}
