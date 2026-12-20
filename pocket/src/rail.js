// Merchant EOA pays gas to receive one exact EIP-3009 authorization.
// Keys stay with the caller. Persist prepare() before invoking broadcast().
import {
  Interface, Signature, Transaction, TypedDataEncoder, ZeroAddress, getAddress, id,
  isHexString, keccak256, randomBytes, hexlify, toQuantity, zeroPadValue
} from 'ethers'
import {parseAuthorization, typed} from './wire.js'

export const BASE = Object.freeze({chainId:84532,name:'USDC',version:'2',
  token:'0x036CbD53842c5426634e7929541eC2318f3dCF7e', rpc:'https://sepolia.base.org'})
export const LOCAL = Object.freeze({chainId:31337,name:'Cryptomusic Lab USD',version:'2',
  token:'0x1000000000000000000000000000000000000001', rpc:'/pocket/rpc'})
const SEQUENCER='https://sepolia-sequencer.base.org'
const ORACLE='0x420000000000000000000000000000000000000F'
const TYPE=id('ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)')
const abi=new Interface([
  'function receiveWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)',
  'function authorizationState(address,bytes32) view returns(bool)',
  'function name() view returns(string)',
  'function version() view returns(string)',
  'function decimals() view returns(uint8)',
  'function DOMAIN_SEPARATOR() view returns(bytes32)',
  'function RECEIVE_WITH_AUTHORIZATION_TYPEHASH() view returns(bytes32)',
  'function balanceOf(address) view returns(uint256)',
  'function getL1FeeUpperBound(uint256) view returns(uint256)',
  'function getOperatorFee(uint256) view returns(uint256)',
  'event Transfer(address indexed from,address indexed to,uint256 value)',
  'event AuthorizationUsed(address indexed authorizer,bytes32 indexed nonce)'
])
const sec=()=>Math.floor(Date.now()/1000)
const check=(ok,text)=>{ if(!ok) throw Error(text) }
function quantity(hex){
  check(typeof hex==='string' && /^0x[0-9a-f]{1,64}$/i.test(hex),'Invalid network quantity.')
  return BigInt(hex)
}
function number(value){
  const n=Number(quantity(value))
  check(Number.isSafeInteger(n),'Network quantity out of range.')
  return n
}
function digest(value){
  check(isHexString(value,32),'A complete transaction or block hash is required.')
  return value.toLowerCase()
}
function canonical(config){
  const expected=config.chainId===LOCAL.chainId ? LOCAL : BASE
  for (const k of ['chainId','token','name','version']) {
    check(config[k]===expected[k], 'Unsupported token or chain.')
  }
  return expected
}
function fees(gas,tip,cap){
  check(gas>=21000n && gas<=250000n && 0n<cap && cap<=5000000000n &&
    tip>=0n && tip<=1500000000n && tip<=cap,'Merchant fee limit exceeded.')
}
function assertRaw(config,raw){
  const chain=canonical(config)
  check(typeof raw==='string' && /^0x02[0-9a-f]{2,1022}$/i.test(raw),'Invalid merchant transaction.')
  const tx=Transaction.from(raw)
  check(tx.isSigned() && tx.type===2 && tx.serialized===raw.toLowerCase() &&
    tx.chainId===BigInt(chain.chainId) && tx.value===0n && tx.accessList?.length===0 &&
    tx.to===chain.token && supportedCall(config,{from:tx.from,to:tx.to,data:tx.data},'eth_estimateGas'),
    'Merchant transaction failed validation.')
  fees(tx.gasLimit,tx.maxPriorityFeePerGas,tx.maxFeePerGas)
  return tx
}
export function supportedEnvelope(config,raw){
  try { assertRaw(config,raw); return true } catch { return false }
}
export function supportedCall(config,tx,method){
  try {
    if(getAddress(tx.to)!==canonical(config).token || quantity(tx.value??'0x0')!==0n) return false
    const data=tx.data??tx.input
    const fn=abi.getFunction(data.slice(0,10))
    const args=abi.decodeFunctionData(fn,data)
    if(abi.encodeFunctionData(fn,args)!==data.toLowerCase())return false
    if(fn.name==='receiveWithAuthorization'){
      const [payer,to,value]=args
      return value===1000000n && to===getAddress(tx.from) && payer!==to &&
        to!==ZeroAddress && payer!==ZeroAddress && payer!==tx.to && to!==tx.to
    }
    return method==='eth_call' && fn.constant && !['getL1FeeUpperBound','getOperatorFee'].includes(fn.name)
  } catch { return false }
}
let sequence=0
async function rpc(config,method,params=[]){
  const url=config.rpc===BASE.rpc && method==='eth_sendRawTransaction' ? SEQUENCER : config.rpc
  const id=++sequence
  let response
  try {
    const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
      cache:'no-store',credentials:config.chainId===31337?'same-origin':'omit',redirect:'error',
      signal:AbortSignal.timeout(12000), body:JSON.stringify({jsonrpc:'2.0',id,method,params})})
    if(!res.ok) throw Error()
    response=await res.json()
  } catch { throw Error('No network response. Reconnect and check the existing payment.') }
  check(response?.id===id && response.jsonrpc==='2.0' && !response.error && 'result' in response,
    method==='eth_sendRawTransaction'?'Submission unresolved. Check this hash before retrying.':
    'Network check unavailable. Verify balances, fees and expiry before retrying.')
  return response.result
}
async function read(config,fn,args=[],tag='latest',to=config.token){
  const data=abi.encodeFunctionData(fn,args)
  const raw=await rpc(config,'eth_call',[{to,data},tag])
  const result=abi.decodeFunctionResult(fn,raw)
  check(abi.encodeFunctionResult(fn,result)===raw.toLowerCase(),'Invalid contract response.')
  return result[0]
}
async function network(config){
  const {chainId,token,name,version}=canonical(config)
  check(number(await rpc(config,'eth_chainId'))===chainId,'Unexpected chain ID.')
  const [code,decimals,domain,type]=await Promise.all([rpc(config,'eth_getCode',[token,'latest']),
    read(config,'decimals'),read(config,'DOMAIN_SEPARATOR'),read(config,'RECEIVE_WITH_AUTHORIZATION_TYPEHASH')])
  check(isHexString(code,true) && !/^0x0*$/i.test(code) && decimals===6n && type===TYPE &&
    domain===TypedDataEncoder.hashDomain({chainId,name,version,verifyingContract:token}),
    'The connected contract does not match this signing domain.')
}
export async function balance(config,address){
  await network(config)
  const owner=getAddress(address)
  const [tokens,wei]=await Promise.all([read(config,'balanceOf',[owner]),rpc(config,'eth_getBalance',[owner,'latest'])])
  return {address:owner,units:String(tokens),wei:String(quantity(wei)),observedAt:sec()}
}
function order(config,request,auth){
  const parsed=parseAuthorization(config,request,auth.hex)
  check(Object.entries(parsed).every(([key,value])=>auth[key]===value),'The authorization changed.')
  const {value}=typed(config,request,auth.from)
  const sig=Signature.from(auth.signature)
  return abi.encodeFunctionData('receiveWithAuthorization',[value.from,value.to,value.value,
    value.validAfter,value.validBefore,value.nonce,sig.v,sig.r,sig.s])
}
function block(config,tag){
  return rpc(config,'eth_getBlockByNumber',[tag,false])
}
async function nonce(config,merchant){
  const [current,pending]=await Promise.all(['latest','pending'].map(tag=>
    rpc(config,'eth_getTransactionCount',[merchant,tag]).then(number)))
  check(current===pending,'A transaction is pending. Check its status before signing another.')
  return current
}
async function extra(config,limit){
  if (config.chainId===31337) return 0n
  const [l1,operator]=await Promise.all([read(config,'getL1FeeUpperBound',[512], 'latest',ORACLE),
    read(config,'getOperatorFee',[limit],'latest',ORACLE)])
  check(l1+operator<=400000000000000n,'Estimated extra fees exceed the test policy.')
  return l1+operator
}
async function ready(config,req,auth){
  await network(config)
  const [head,used,token,funds,n]=await Promise.all([block(config,'latest'),
    read(config,'authorizationState',[auth.from,auth.nonce]),read(config,'balanceOf',[auth.from]),
    rpc(config,'eth_getBalance',[req.to,'latest']),nonce(config,req.to)])
  const now=number(head.timestamp)
  check(now>req.issuedAt-60 && now<req.expiresAt && sec()<req.expiresAt,'Authorization outside the permitted window.')
  check(!used,'The authorization is already consumed. Check the existing transaction.')
  check(token>=1000000n,'The payer needs 1 test token.')
  check(quantity(funds)>0n,'Add test ETH to the merchant wallet for network fees.')
  return {head,funds:quantity(funds),n}
}
const reviews=new Map()
export async function quote(config,request,auth){
  const data=order(config,request,auth)
  const {head,funds,n}=await ready(config,request,auth)
  const call={from:request.to,to:config.token,value:'0x0',data}
  const [simulation,gas,suggestion]=await Promise.all([rpc(config,'eth_call',[call,'latest']),
    rpc(config,'eth_estimateGas',[call]).then(quantity),rpc(config,'eth_maxPriorityFeePerGas').then(quantity)])
  check(simulation==='0x','Unexpected transfer simulation response.')
  const limit=(gas*125n+99n)/100n
  const base=quantity(head.baseFeePerGas)
  const tip=suggestion>1500000000n?1500000000n:suggestion
  const cap=2n*base+tip
  fees(limit,tip,cap)
  const add=await extra(config,limit)
  const maxFeeWei=limit*cap
  check(funds>=maxFeeWei+add,'Insufficient test ETH for the merchant fee.')
  const review=Object.freeze({
    id:hexlify(randomBytes(16)),requestId:request.id,authorizationId:auth.id,merchant:request.to,
    nonce:n,gasLimit:String(limit),maxFeePerGas:String(cap),maxPriorityFeePerGas:String(tip),
    maxFeeWei:String(maxFeeWei),extraWei:String(add),estimatedFeeWei:String(gas*(base+tip)+add),
    expiresAt:Math.min(request.expiresAt,sec()+120)
  })
  for (const [key,q] of reviews) if(q.expiresAt<=sec()||reviews.size>=64) reviews.delete(key)
  reviews.set(review.id,review)
  return review
}
export async function prepare(config,request,auth,signer,review){
  const q=reviews.get(review?.id)
  check(q && Object.entries(q).every(([key,v])=>review[key]===v) && q.requestId===request.id &&
    q.authorizationId===auth.id && q.merchant===getAddress(signer.address) && q.expiresAt>sec(),
    'Review a fresh fee estimate for this exact order and merchant wallet.')
  reviews.delete(q.id)
  const data=order(config,request,auth)
  const {head,funds,n}=await ready(config,request,auth)
  const limit=BigInt(q.gasLimit)
  const add=await extra(config,limit)
  check(sec()<q.expiresAt && q.nonce===n && funds>=BigInt(q.maxFeeWei)+add &&
    quantity(head.baseFeePerGas)<=BigInt(q.maxFeePerGas),'Review updated network fees or merchant balance.')
  const tx={type:2,chainId:config.chainId,nonce:n,gasLimit:limit,maxFeePerGas:BigInt(q.maxFeePerGas),
    maxPriorityFeePerGas:BigInt(q.maxPriorityFeePerGas),to:config.token,value:0n,data,accessList:[]}
  const expected=Transaction.from(tx).unsignedHash
  const raw=await signer.signTransaction(tx)
  const signed=assertRaw(config,raw)
  check(signed.from===request.to && signed.unsignedHash===expected,'Signed transaction differs from the approved order.')
  return {hash:signed.hash,raw,authorizationId:auth.id,requestId:request.id,nonce:n,preparedAt:sec()}
}
export async function broadcast(config,prepared){
  const tx=assertRaw(config,prepared.raw)
  check(tx.hash===prepared.hash,'Transaction hash changed.')
  await network(config)
  const prior=await rpc(config,'eth_getTransactionByHash',[tx.hash])
  if(prior!==null){
    check(digest(prior.hash)===tx.hash,'Transaction lookup mismatch.')
    return tx.hash
  }
  const reply=await rpc(config,'eth_sendRawTransaction',[tx.serialized])
  check(digest(reply)===tx.hash,'Submission hash unresolved. Check the saved transaction.')
  return tx.hash
}

function matchTx(config,request,data,hash,tx){
  // Recover the network envelope independently. Never accept a merchant-supplied
  // transaction hash that merely transferred the same amount to the same account.
  const decoded=Transaction.from({
    chainId:quantity(tx.chainId),type:number(tx.type),nonce:number(tx.nonce),
    gasLimit:quantity(tx.gas),maxFeePerGas:quantity(tx.maxFeePerGas),
    maxPriorityFeePerGas:quantity(tx.maxPriorityFeePerGas),to:getAddress(tx.to),
    value:quantity(tx.value),data:tx.input,accessList:tx.accessList,signature:{
      r:zeroPadValue(toQuantityEven(tx.r),32),s:zeroPadValue(toQuantityEven(tx.s),32),
      yParity:number(tx.yParity??tx.v)
    }
  })
  check(tx.type==='0x2' && decoded.hash===hash && digest(tx.hash)===hash &&
    decoded.from===request.to && getAddress(tx.from)===request.to && decoded.to===config.token &&
    decoded.value===0n && decoded.data===data && decoded.chainId===BigInt(config.chainId) &&
    Array.isArray(tx.accessList) && tx.accessList.length===0,'The transaction does not match this authorization.')
  fees(decoded.gasLimit,decoded.maxPriorityFeePerGas,decoded.maxFeePerGas)
  return decoded
}
function toQuantityEven(value){
  const hex=quantity(value).toString(16)
  return '0x'+(hex.length%2?'0':'')+hex
}
function matchEvents(receipt,request,auth,hash,at,index){
  for(const [event,args] of [
    ['Transfer',[auth.from,request.to,request.amount]],
    ['AuthorizationUsed',[auth.from,auth.nonce]]
  ]){
    const expected=abi.encodeEventLog(event,args)
    const logs=receipt.logs.filter(log=>getAddress(log.address)===request.token &&
      digest(log.topics[0])===expected.topics[0])
    const log=logs[0]
    check(logs.length===1 && log.removed===false && digest(log.transactionHash)===hash &&
      digest(log.blockHash)===at.hash && number(log.blockNumber)===at.height &&
      number(log.transactionIndex)===index && log.data.toLowerCase()===expected.data &&
      log.topics.length===expected.topics.length && log.topics.every((x,i)=>digest(x)===expected.topics[i]),
      'The token receipt does not establish this exact authorization and transfer.')
  }
}
async function canonicalHeight(config,blockNumber,hash){
  const value=await block(config,toQuantity(blockNumber))
  check(number(value.number)===blockNumber && digest(value.hash)===hash,
    'The block is no longer canonical. Check again.')
  return value
}
function report(config,status,hash,fields={}){
  return {status,hash,feeWei:null,observedAt:sec(),source:config.rpc,...fields}
}
export async function observe(config,request,auth,hash){
  hash=digest(hash)
  const data=order(config,request,auth)
  try {
    await network(config)
    const [tx,receipt]=await Promise.all([rpc(config,'eth_getTransactionByHash',[hash]),
      rpc(config,'eth_getTransactionReceipt',[hash])])
    check(tx,'Transaction not visible. Check this hash again.')
    const signed=matchTx(config,request,data,hash,tx)
    if(!receipt) return report(config,'submitted',hash)
    const at={height:number(receipt.blockNumber),hash:digest(receipt.blockHash)}
    const index=number(receipt.transactionIndex)
    check(digest(receipt.transactionHash)===hash && digest(tx.blockHash)===at.hash &&
      number(tx.blockNumber)===at.height && number(tx.transactionIndex)===index &&
      getAddress(receipt.from)===request.to && getAddress(receipt.to)===request.token &&
      number(receipt.type)===2,'The network receipt does not match this payment.')
    const [head,final]=await Promise.all([block(config,'latest'),block(config,'finalized').catch(()=>null)])
    const height=number(head.number)
    check(height>=at.height,'Receipt and network head disagree.')
    const candidate=final && number(final.number)>=at.height && number(final.number)<=height
    if(candidate) await canonicalHeight(config,number(final.number),digest(final.hash))
    const included=await canonicalHeight(config,at.height,at.hash)
    check(digest(included.transactions[index])===hash,'Canonical block and receipt disagree.')
    const ok=number(receipt.status)
    const confirmations=height-at.height+1
    const gas=quantity(receipt.gasUsed), price=quantity(receipt.effectiveGasPrice)
    check((ok===0 || ok===1) && gas>=21000n && gas<=signed.gasLimit && price<=signed.maxFeePerGas,
      'Invalid receipt or gas charges.')
    const details={blockHash:at.hash,blockNumber:at.height,blockTimestamp:number(included.timestamp),
      confirmations,finalizedHeight:candidate?number(final.number):null,feeWei:String(gas*price),
      feeScope:'execution',l1FeeWei:receipt.l1Fee==null?null:String(quantity(receipt.l1Fee))}
    if(!ok) return report(config,candidate?'failed':'unresolved',hash,{
      ...details,reverted:true,reason:candidate?'Finalized revert. Gas spent, no payment.':'Reverted. Waiting for finality.',
      // Only a finalized failure can convey a fee in a status packet.
      feeWei:candidate?details.feeWei:null
    })
    matchEvents(receipt,request,auth,hash,at,index)
    check(details.blockTimestamp>request.issuedAt-60 && details.blockTimestamp<request.expiresAt,
      'The inclusion time falls outside the signed window.')
    return report(config,candidate?'finalized':confirmations>=2?'confirmed':'included',hash,details)
  } catch(err) {
    return report(config,'unresolved',hash,{reason:err.code?'The chain data did not validate. Check again.':err.message})
  }
}

// Definitive release requires both a finalized block past the authorization
// window and authoritative proof of non-use at that same canonical height.
export async function expiryEvidence(config,request,auth){
  order(config,request,auth)
  try {
    await network(config)
    const final=await block(config,'finalized')
    const blockTimestamp=number(final.timestamp)
    if(blockTimestamp<=request.expiresAt) return null
    const blockNumber=number(final.number), blockHash=digest(final.hash)
    const used=await read(config,'authorizationState',[auth.from,auth.nonce],toQuantity(blockNumber))
    if(used!==false) return null
    const canonical=await canonicalHeight(config,blockNumber,blockHash)
    if(number(canonical.timestamp)!==blockTimestamp) return null
    return report(config,'expired',null,{blockNumber,blockHash,blockTimestamp,unused:true})
  } catch { return null }
}
