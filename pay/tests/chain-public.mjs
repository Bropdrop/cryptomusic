// Optional, read-only Base Sepolia diagnostics. No wallets or private keys.
// The transport allowlist deliberately excludes transaction submission.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { getAddress, hexlify } from 'ethers'
import { createChain, networks } from '../src/chain.js'

const methods = new Set(['eth_chainId','eth_getCode','eth_call','eth_getBalance',
  'eth_getTransactionCount','eth_getBlockByNumber','eth_maxPriorityFeePerGas'])
const origin = 'https://localhost:3443'
const requests = {}
const cors = {}
for (const endpoint of [networks.base.rpc, networks.base.submitRpc]) {
  const check = await fetch(endpoint, {
    method:'OPTIONS', redirect:'error', signal:AbortSignal.timeout(12000),
    headers:{origin, 'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}
  })
  assert.ok(check.ok)
  const allowed = check.headers.get('access-control-allow-origin')
  assert.ok([origin,'*'].includes(allowed))
  assert.match(check.headers.get('access-control-allow-methods'), /POST/i)
  assert.match(check.headers.get('access-control-allow-headers'), /content-type/i)
  cors[endpoint] = {http:check.status, origin:allowed, postContentType:true}
}
const readOnly = async (url, options) => {
  const {method} = JSON.parse(options.body)
  assert.equal(url, networks.base.rpc)
  assert.ok(methods.has(method))
  requests[method] = (requests[method] || 0) + 1
  const res = await fetch(url,{...options,headers:{...options.headers,origin}})
  assert.ok([origin,'*'].includes(res.headers.get('access-control-allow-origin')))
  return res
}
const chain = createChain('base', readOnly)
const started = new Date().toISOString()
const fees = await chain.feeCeiling()
const empty = getAddress(hexlify(randomBytes(20)))
const recipient = getAddress(hexlify(randomBytes(20)))
await assert.rejects(chain.prepare(empty, recipient), /Add at least 1\.000000 test token/)
console.log(JSON.stringify({
  started, node:process.version, network:networks.base, requests, cors,
  contractCodePresent:true, decimals:6, unfundedPreparationRefused:true, hypotheticalGasPricingWei:fees,
  limits:'Read-only. Fee scenario at the 120000 gas policy limit. No funded wallet, signing or payment. HTTP preflight is not a phone trial.'
}, (_,value) => typeof value === 'bigint' ? value.toString() : value, 2))
