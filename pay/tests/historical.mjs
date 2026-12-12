// Optional read-only compatibility check. Never sign or transmit a payment.
// Use the public hash of a previously finalized direct 1 test USDC transfer.
import http from 'node:http'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {Transaction, getBytes, hexlify, getAddress} from 'ethers'
import {createChain} from '../src/chain.js'
import {encode, decode} from '../src/sound.js'

const endpoint = 'https://sepolia.base.org'
const methods = new Set(['eth_chainId','eth_getCode','eth_call','eth_getTransactionByHash',
  'eth_getTransactionReceipt','eth_blockNumber','eth_getBlockByNumber'])
const requests = {}
async function readOnlyFetch(url,options) {
  const {method} = JSON.parse(options.body)
  if (url !== endpoint || options.method !== 'POST' || !methods.has(method)) throw Error()
  requests[method] = (requests[method] || 0) + 1
  return fetch(url,{...options,redirect:'error',credentials:'omit',cache:'no-store'})
}

let stage = 'input'
async function checkHistorical(hash) {
  http.setGlobalProxyFromEnv?.()
  const observed_at = new Date().toISOString()
  stage = 'read finalized transaction candidate'
  const response = await readOnlyFetch(endpoint,{
    method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(12000),
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_getTransactionByHash',params:[hash]})
  })
  const {result:tx} = await response.json()
  if (!response.ok || !tx?.blockHash || tx.hash?.toLowerCase() !== hash) throw Error()

  stage = 'reconstruct exact signed type-2 transaction'
  const signed = Transaction.from({
    type:Number(tx.type),chainId:tx.chainId,nonce:Number(tx.nonce),to:tx.to,value:tx.value,
    data:tx.input,accessList:tx.accessList,gasLimit:tx.gas,maxFeePerGas:tx.maxFeePerGas,
    maxPriorityFeePerGas:tx.maxPriorityFeePerGas,signature:{r:tx.r,s:tx.s,v:Number(tx.yParity ?? tx.v)}
  })
  if (signed.hash !== hash || signed.from !== getAddress(tx.from)) throw Error()
  stage = 'check app chain, type, token, transfer, signature and fee policy'
  const chain = createChain('base',readOnlyFetch)
  const expected = chain.inspect(signed.serialized)
  const bytes = getBytes(signed.serialized)
  stage = 'encode and decode in memory'
  const {samples,rate} = encode(bytes)
  const recovered = decode(samples,rate)
  if (!recovered || hexlify(recovered) !== signed.serialized) throw Error()

  stage = 'check app receipt, token event, canonical block and finality from recovered bytes'
  const result = await chain.status(recovered,expected.to,expected.from)
  if (result.hash !== hash || result.state !== 'finalized') throw Error()

  const sources_sha256 = {}
  for (const filename of ['../src/chain.js','../src/sound.js','./historical.mjs']) {
    const content = await readFile(new URL(filename,import.meta.url))
    sources_sha256[filename] = createHash('sha256').update(content).digest('hex')
  }
  return {
    scope:'Historical public transfer compatibility only. One pre-existing transaction, no new payment, microphone or replay test.',
    observed_at,node:process.version,sources_sha256,command:'node pay/tests/historical.mjs TX_HASH',
    network:'Base Sepolia',chain_id:result.chainId,token:result.token,amount_test_usdc:result.amount,
    signed_bytes:bytes.length,transport:'CM-PAY-1 digital in-memory PCM',sample_rate_hz:rate,
    duration_seconds:samples.length/rate,byte_exact:true,recovered_hash_matches:true,
    app_chain_status:result.state,endpoint,requests,
    privacy:'Public hash, participant addresses, signature, transaction details and recording omitted.'
  }
}

if (process.argv.length !== 3 || !/^0x[0-9a-f]{64}$/i.test(process.argv[2])) {
  console.error('Usage: node pay/tests/historical.mjs TX_HASH')
  process.exitCode = 1
} else {
  try {
    console.log(JSON.stringify(await checkHistorical(process.argv[2].toLowerCase()),null,2))
  } catch {
    console.error('Compatibility check incomplete at step "' + stage + '". Use an eligible finalized transfer and verify RPC availability.')
    process.exitCode = 2
  }
}
