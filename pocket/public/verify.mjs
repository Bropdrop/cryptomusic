// Reconstruct the two signatures and inspect the public chain using five public fields.
// No Pocket Change application modules, signing keys or submission methods.
import {readFileSync,statSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {concat, getAddress, isHexString, keccak256, Signature, toBeHex, toQuantity, Transaction,
  TypedDataEncoder, verifyTypedData, ZeroAddress, ZeroHash} from 'ethers'
import {abi,domain,endpoint,query,read,token,types,units} from './read.mjs'

class Mismatch extends Error {}
function check(ok,reason) {
  if(!ok) throw new Mismatch(reason)
}
function same(x,y) {
  return typeof x==='string' && typeof y==='string' && x.toLowerCase()===y.toLowerCase()
}
function party(input) {
  try {
    const a=getAddress(input)
    if(isHexString(input,20) && a!==ZeroAddress && a!==token) return a
  } catch { /* public input validation */ }
  throw new Mismatch('Check both public wallet addresses.')
}
function digest(value) {
  check(isHexString(value,32) && value!==ZeroHash,'Use a complete 32-byte transaction hash and both payment IDs.')
  return value.toLowerCase()
}

function recover(tx,expected) {
  const {hash,payer,merchant,requestId,authorizationId}=expected
  check(same(tx.hash,hash) && BigInt(tx.chainId)===84532n && BigInt(tx.type)===2n &&
    same(tx.from,merchant) && same(tx.to,token) && BigInt(tx.value)===0n &&
    Array.isArray(tx.accessList) && tx.accessList.length===0,'Unexpected chain, account or transaction details.')
  try {
    const signed=Transaction.from({
      type:2,chainId:domain.chainId,nonce:Number(BigInt(tx.nonce)),to:token,
      gasLimit:tx.gas,maxPriorityFeePerGas:tx.maxPriorityFeePerGas,maxFeePerGas:tx.maxFeePerGas,
      data:tx.input,value:0n,accessList:[],signature:{r:tx.r,s:tx.s,v:Number(tx.yParity??tx.v)}
    })
    check(signed.hash===hash && signed.from===merchant,'Merchant transaction mismatch.')
    const args=abi.decodeFunctionData('receiveWithAuthorization',tx.input)
    const [from,to,value,validAfter,validBefore,nonce,v,r,s]=args
    check(same(abi.encodeFunctionData('receiveWithAuthorization',args),tx.input) &&
      from===payer && to===merchant && value===units && [27n,28n].includes(v) &&
      validAfter>0n && validBefore<=0xffffffffn && validBefore-validAfter===960n,
      'Unexpected authorization fields.')
    check(nonce===keccak256(concat(['0x50430102',requestId,payer])),'Wrong invoice commitment.')
    const terms={from,to,value,validAfter,validBefore,nonce}
    const sig=Signature.from({v:Number(v),r,s})
    check(TypedDataEncoder.hash(domain,types,terms)===authorizationId &&
      verifyTypedData(domain,types,terms,sig)===payer,'Payer signature or authorization ID mismatch.')
    return {nonce,validAfter:Number(validAfter),validBefore:Number(validBefore)}
  } catch(error) {
    if(error instanceof Mismatch) throw error
    throw new Mismatch('Could not reconstruct both signatures and exact USDC calldata.')
  }
}

function eventIndex(receipt,name,values) {
  const expected=abi.encodeEventLog(abi.getEvent(name),values)
  const matches=receipt.logs.filter(log=>same(log.address,token)&&same(log.topics[0],expected.topics[0]))
  const [log]=matches
  check(matches.length===1 && log.removed===false &&
    same(log.transactionHash,receipt.transactionHash) && same(log.blockHash,receipt.blockHash) &&
    same(log.transactionIndex,receipt.transactionIndex) && same(log.blockNumber,receipt.blockNumber) &&
    same(log.data,expected.data) && expected.topics.length===log.topics.length &&
    log.topics.every((topic,i)=>same(topic,expected.topics[i])),
    'Missing, removed, additional or mismatched USDC '+name+' event.')
  return Number(BigInt(log.logIndex))
}

async function snapshot(rpc,payer,merchant,nonce,height) {
  try {
    const block=toQuantity(height)
    const [from,to,used]=await Promise.all([
      query('balanceOf',[payer],block,rpc),query('balanceOf',[merchant],block,rpc),
      query('authorizationState',[payer,nonce],block,rpc)
    ])
    return {height:Number(height),payerUnits:String(from),merchantUnits:String(to),used}
  } catch { return null } // Historical calls are optional on a pruned read node.
}

// Rebuild both IDs from exported public receipt terms. Ignore all UI status labels.
export function receiptInputs(doc) {
  const r=doc.request, a=doc.authorization
  check(doc.format==='CM-PC-1 receipt' && doc.testOnly===true && r?.chainId===84532 &&
    same(r.token,token) && r.amountUnits===1_000_000 && r.decimals===6 && r.feePayer==='merchant' &&
    isHexString(r.invoice,16) && BigInt(r.invoice)>0n &&
    Number.isSafeInteger(r.issuedAt) && r.issuedAt>60 && r.expiresAt===r.issuedAt+900 &&
    a?.validAfter===r.issuedAt-60 && a.validBefore===r.expiresAt,'Unsupported or incomplete receipt.')
  const payer=party(a.from), merchant=party(r.recipient)
  const hash=digest(doc.transactionHash)
  const requestId=keccak256(concat([
    '0x50430101',toBeHex(84532,4),token,toBeHex(units,4),merchant,r.invoice,
    toBeHex(r.issuedAt,4),toBeHex(r.expiresAt,4),'0x01'
  ]))
  const nonce=keccak256(concat(['0x50430102',requestId,payer]))
  const authorizationId=TypedDataEncoder.hash(domain,types,{
    from:payer,to:merchant,value:units,validAfter:a.validAfter,validBefore:a.validBefore,nonce
  })
  check(same(requestId,r.id) && same(nonce,a.nonce) && same(authorizationId,a.id) &&
    (!doc.submission || same(hash,doc.submission.hash)),'Receipt fields do not match the supplied identities.')
  return [hash,payer,merchant,requestId,authorizationId]
}

export async function verify(hash,payer,merchant,requestId,authorizationId,rpc=read) {
  const result={started:new Date().toISOString(),network:'Base Sepolia',chainId:domain.chainId,
    token,units:String(units),decimals:6,source:endpoint,
    scope:'RPC observation only. Cannot attest the transport, user approval or device connectivity.'}
  try {
    hash=digest(hash)
    payer=party(payer)
    merchant=party(merchant)
    check(payer!==merchant,'Use two distinct test accounts.')
    requestId=digest(requestId)
    authorizationId=digest(authorizationId)
    const expected={hash,payer,merchant,requestId,authorizationId}
    Object.assign(result,expected)
    check(BigInt(await rpc('eth_chainId',[]))===84532n,'Wrong read network.')
    const tx=await rpc('eth_getTransactionByHash',[hash])
    if(!tx) return {...result,status:'unknown',reason:'Transaction unseen. Keep the existing order pending.'}
    const terms=recover(tx,expected)
    result.signatures={payer:true,merchant:true,...terms}
    const receipt=await rpc('eth_getTransactionReceipt',[hash])
    if(!receipt) return {...result,status:'pending',reason:'No receipt yet.'}
    check(['0x0','0x1'].includes(receipt.status) && same(receipt.transactionHash,hash) &&
      same(receipt.from,merchant) && same(receipt.to,token) && same(receipt.blockHash,tx.blockHash) &&
      same(receipt.blockNumber,tx.blockNumber) && same(receipt.transactionIndex,tx.transactionIndex),
      'Receipt does not match this transaction.')
    const at=block=>rpc('eth_getBlockByNumber',[block,false])
    const height=BigInt(receipt.blockNumber)
    const canonical=async()=>{
      const block=await at(receipt.blockNumber)
      check(same(block?.hash,receipt.blockHash) && same(block.number,receipt.blockNumber) &&
        same(block.transactions[Number(BigInt(receipt.transactionIndex))],hash),
        'Receipt is outside the canonical block. Recheck this hash.')
      return block
    }
    const block=await canonical()
    const includedAt=Number(BigInt(block.timestamp))
    const payment=receipt.status==='0x1'
    result.inclusion={block:Number(height),blockHash:block.hash,timestamp:includedAt,
      receiptStatus:receipt.status,
      executionFeeWei:String(BigInt(receipt.gasUsed)*BigInt(receipt.effectiveGasPrice)),
      l1FeeWei:receipt.l1Fee!=null?String(BigInt(receipt.l1Fee)):null,
      feeScope:'Merchant execution fee plus L1 fee where reported. Other components can apply.'}
    if(payment) {
      check(includedAt>terms.validAfter && includedAt<terms.validBefore,
        'Outside the signed authorization interval.')
      const authorizationUsed=eventIndex(receipt,'AuthorizationUsed',[payer,terms.nonce])
      const transfer=eventIndex(receipt,'Transfer',[payer,merchant,units])
      check(authorizationUsed<transfer,'Unexpected USDC event order.')
      result.events={authorizationUsed,transfer}
      const before=await snapshot(rpc,payer,merchant,terms.nonce,height-1n)
      const after=await snapshot(rpc,payer,merchant,terms.nonce,height)
      check((before===null||before.used===false) && (after===null||after.used===true),
        'Authorization state conflicts with the receipt.')
      result.balances={before,after,scope:'Block-end balances include unrelated activity. Null means archive reads unavailable.'}
      if(before&&after) {
        result.balances.payerDelta=String(BigInt(after.payerUnits)-BigInt(before.payerUnits))
        result.balances.merchantDelta=String(BigInt(after.merchantUnits)-BigInt(before.merchantUnits))
      }
    }
    const latest=await at('latest')
    const latestHeight=BigInt(latest.number)
    check(latestHeight>=height,'Read node behind the receipt.')
    result.confirmations=Number(latestHeight-height+1n)
    let finalized
    try { finalized=await at('finalized') } catch { /* Leave finality unobserved. */ }
    if(finalized?.number) {
      const checkpoint=await at(finalized.number)
      check(isHexString(finalized.hash,32) && same(checkpoint?.hash,finalized.hash) &&
        same(checkpoint.number,finalized.number),'Finalized checkpoint differs from canonical history.')
      result.finalized={number:Number(BigInt(finalized.number)),hash:finalized.hash,
        coversReceipt:BigInt(finalized.number)>=height}
    } else result.finalized=null
    await canonical()
    if(!payment) return {...result,status:'reverted',reason:'Merchant transaction reverted. The payer authorization may still be usable.'}
    return {...result,status:result.finalized?.coversReceipt?'finalized':result.confirmations>=2?'confirmed':'included'}
  } catch(error) {
    if(error instanceof Mismatch) return {...result,status:'mismatch',reason:error.message}
    return {...result,status:'unavailable',reason:'Network evidence incomplete. Retry the original hash.'}
  }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    let args=process.argv.slice(2)
    if(args.length===1) {
      const file=statSync(args[0])
      check(file.isFile() && file.size<=1048576,'Invalid input.')
      args=receiptInputs(JSON.parse(readFileSync(args[0],'utf8')))
    }
    if(args.length!==5) throw Error('Invalid inputs.')
    const result=await verify(...args)
    console.log(JSON.stringify({...result,finished:new Date().toISOString()},null,2))
    process.exitCode=result.status==='finalized'?0:result.status==='mismatch'?2:3
  } catch {
    console.error('Use a complete Base Sepolia receipt or five full public values.')
    console.error('node pocket/public/verify.mjs RECEIPT.json')
    console.error('node pocket/public/verify.mjs TX_HASH PAYER_ADDRESS MERCHANT_ADDRESS REQUEST_ID AUTHORIZATION_ID')
    process.exitCode=1
  }
}
