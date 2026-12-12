#!/usr/bin/env node
// Independent observer. No wallet, signing, submission or app state. Public inputs only.
import http from 'node:http'
import {pathToFileURL} from 'node:url'
import {getAddress, id, Interface, toBeHex, toQuantity, Transaction, ZeroAddress, zeroPadValue} from 'ethers'

const endpoint = 'https://sepolia.base.org'
const chain = 84532n
const token = getAddress('0x036CbD53842c5426634e7929541eC2318f3dCF7e')
const units = 1_000_000n
const transfer = id('Transfer(address,address,uint256)')
const erc20 = new Interface([
  'function transfer(address recipient,uint256 value)',
  'function balanceOf(address account) view returns (uint256)'
])

class Mismatch extends Error {}
function check(condition, reason) {
  if (!condition) throw new Mismatch(reason)
}
const equal = (a,b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()
const methods = new Set(['eth_chainId','eth_getTransactionByHash','eth_getTransactionReceipt',
  'eth_getBlockByNumber','eth_call','eth_getTransactionCount'])
let seq = Date.now()
async function read(method,params) {
  if (!methods.has(method)) throw Error('Unsupported query')
  const requestId = ++seq
  const response = await fetch(endpoint,{
    method:'POST',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000),
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:requestId,method,params})
  })
  if (!response.ok) throw Error('Read unavailable')
  const body = await response.json()
  if (body.id !== requestId || body.error || !Object.hasOwn(body,'result')) throw Error('Read unavailable')
  return body.result
}

function signatureMatches(tx,hash,sender) {
  try {
    const signed = Transaction.from({
      type:2,chainId:chain,nonce:Number(BigInt(tx.nonce)),to:token,
      gasLimit:tx.gas,maxFeePerGas:tx.maxFeePerGas,maxPriorityFeePerGas:tx.maxPriorityFeePerGas,
      data:tx.input,value:tx.value,accessList:tx.accessList,
      signature:{r:tx.r,s:tx.s,v:Number(tx.yParity ?? tx.v)}
    })
    return equal(signed.hash,hash) && signed.from === sender
  } catch {
    return false
  }
}

// Snapshot balances at the end of a specific block. Totals include unrelated activity.
async function state(rpc,sender,recipient,block) {
  const tag = toQuantity(block)
  const balance = async account => {
    const data = erc20.encodeFunctionData('balanceOf',[account])
    const result = await rpc('eth_call',[{to:token,data},tag])
    if (!/^0x[0-9a-f]{64}$/i.test(result)) throw Error('Invalid balance')
    return BigInt(result)
  }
  try {
    const [from,to,nonce] = await Promise.all([
      balance(sender),balance(recipient),rpc('eth_getTransactionCount',[sender,tag])
    ])
    return {block:Number(block),sender_units:String(from),recipient_units:String(to),
            next_sender_nonce:String(BigInt(nonce))}
  } catch {
    return null
  }
}

export async function verify(hash,from,to,rpc=read) {
  const result = {observed_at:new Date().toISOString(),network:'Base Sepolia',chain_id:Number(chain),
    rpc:endpoint,token,amount_units:String(units),decimals:6,
    scope:'Public ledger only. Cannot attest a device, sound path, consent or replay.'}
  try {
    check(/^0x[0-9a-f]{64}$/i.test(hash),'Use the 32-byte transaction hash.')
    let sender,recipient
    try {
      sender = getAddress(from)
      recipient = getAddress(to)
    } catch {
      throw new Mismatch('Supply two full public wallet addresses with valid spelling.')
    }
    check(![ZeroAddress,token].includes(sender) && ![ZeroAddress,token,sender].includes(recipient),
      'Use distinct test wallets.')
    check(BigInt(await rpc('eth_chainId',[]))===chain,'Wrong network.')
    Object.assign(result,{transaction_hash:hash,sender,recipient})
    const tx = await rpc('eth_getTransactionByHash',[hash])
    if (!tx) return {...result,status:'unknown',reason:'Hash unseen. Keep the original payment pending.'}
    check(equal(tx.hash,hash) && BigInt(tx.chainId)===chain && BigInt(tx.type)===2n,
      'Expected this exact Base Sepolia type-2 transaction.')
    check(equal(tx.to,token) && equal(tx.from,sender) && BigInt(tx.value)===0n &&
      Array.isArray(tx.accessList) && tx.accessList.length===0,'Unexpected signer, token or payment fields.')
    check(equal(tx.input,erc20.encodeFunctionData('transfer',[recipient,units])),
      'Expected exactly one test USDC to the specified wallet.')
    check(signatureMatches(tx,hash,sender),'Transaction hash or recovered signer differs.')
    result.nonce = String(BigInt(tx.nonce))
    const receipt = await rpc('eth_getTransactionReceipt',[hash])
    if (!receipt) return {...result,status:'pending',reason:'No inclusion receipt yet.'}
    check(equal(receipt.transactionHash,hash) && equal(receipt.from,sender) && equal(receipt.to,token) &&
      equal(receipt.blockHash,tx.blockHash) && equal(receipt.blockNumber,tx.blockNumber) &&
      equal(receipt.transactionIndex,tx.transactionIndex),'Receipt and transaction disagree. Recheck by hash.')
    check(receipt.status==='0x1','No successful receipt.')
    const logs = receipt.logs.filter(l => equal(l.address,token) && equal(l.topics[0],transfer))
    const log = logs[0]
    check(logs.length===1 && log.removed===false && equal(log.transactionHash,hash) &&
      equal(log.transactionIndex,receipt.transactionIndex) &&
      equal(log.blockHash,receipt.blockHash) && equal(log.blockNumber,receipt.blockNumber) &&
      log.topics.length===3 && equal(log.topics[1],zeroPadValue(sender,32)) &&
      equal(log.topics[2],zeroPadValue(recipient,32)) && equal(log.data,toBeHex(units,32)),
      'Missing, removed, mismatched or additional USDC Transfer event.')
    const block = BigInt(receipt.blockNumber)
    const blockAt = tag => rpc('eth_getBlockByNumber',[tag,false])
    const latest = await blockAt('latest')
    const height = BigInt(latest.number)
    if (height < block) return {...result,status:'pending',reason:'Read node behind receipt.'}
    result.receipt = {status:receipt.status,block:Number(block),block_hash:receipt.blockHash,
      transfer_log_index:Number(BigInt(log.logIndex)),matching_token_transfers:1}
    const before = await state(rpc,sender,recipient,block-1n)
    const after = await state(rpc,sender,recipient,block)
    const current = height === block ? after : await state(rpc,sender,recipient,height)
    result.balances = {before,after,observed_head:current,head_hash:latest.hash,
      head_utc:new Date(Number(BigInt(latest.timestamp))*1000).toISOString(),
      scope:'Block-end observations, including other activity. Null means unavailable.'}
    if (before && after) {
      result.balances.sender_delta_units = String(BigInt(after.sender_units)-BigInt(before.sender_units))
      result.balances.recipient_delta_units = String(BigInt(after.recipient_units)-BigInt(before.recipient_units))
    }
    let finalized
    try { finalized = await blockAt('finalized') } catch { /* Inclusion alone cannot prove finality. */ }
    const canonical = await blockAt(receipt.blockNumber)
    check(equal(canonical?.hash,receipt.blockHash) && equal(canonical?.number,receipt.blockNumber) &&
      equal(canonical?.transactions?.[Number(BigInt(receipt.transactionIndex))],hash),
      'Receipt is outside the canonical block. Recheck by hash.')
    result.finalized_height = finalized?.number ? Number(BigInt(finalized.number)) : null
    let final = false
    if (result.finalized_height !== null && result.finalized_height >= Number(block)) {
      check(result.finalized_height <= Number(height),'Finalized block above observed head. Recheck by hash.')
      const checkpoint = await blockAt(finalized.number)
      check(equal(checkpoint?.number,finalized.number) && equal(checkpoint?.hash,finalized.hash),
        'Finalized block differs from canonical chain. Recheck by hash.')
      result.finalized_hash = finalized.hash
      result.finalized_utc = new Date(Number(BigInt(finalized.timestamp))*1000).toISOString()
      result.balances.finalized = await state(rpc,sender,recipient,BigInt(finalized.number))
      final = true
    }
    return {...result,status:final ? 'finalized' : 'included'}
  } catch (error) {
    if (error instanceof Mismatch) return {...result,status:'mismatch',reason:error.message}
    return {...result,status:'unavailable',reason:'Could not establish chain state. Retry this same query.'}
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 5) {
    console.error('Usage: node pay/verify.mjs TX_HASH SENDER_ADDRESS RECIPIENT_ADDRESS')
    process.exitCode = 1
  } else {
    http.setGlobalProxyFromEnv?.()
    const result = await verify(...process.argv.slice(2))
    console.log(JSON.stringify(result,null,2))
    process.exitCode = result.status==='finalized' ? 0 : result.status==='mismatch' ? 2 : 3
  }
}
