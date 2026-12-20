// Only public chain reads. This process never opens a wallet or runs the operator.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {abi, domain, read, token, units} from './read.mjs'
import {verify} from './verify.mjs'

const series = JSON.parse(readFileSync(new URL('../results/base-funded.json', import.meta.url)))
assert.equal(series.token, token)
assert.equal(series.chainId, domain.chainId)
assert.equal(Number(await read('eth_chainId')), domain.chainId)
assert.equal(series.amountUnits, String(units))
assert.equal(series.payments.length, 3)
const nonces = new Set()
let parties
let fees = 0n

for (const p of series.payments) {
  const tx = await read('eth_getTransactionByHash', [p.hash])
  assert.ok(tx, 'Transaction not returned by Base Sepolia: ' + p.hash)
  // The signed transaction hash and the two original order IDs are pinned in the
  // results. Recover the public counterparties without copying the wallet journals.
  const [payer, merchant] = abi.decodeFunctionData('receiveWithAuthorization', tx.input)
  parties ??= [payer, merchant]
  assert.deepEqual([payer, merchant], parties)
  const obs = await verify(p.hash, payer, merchant, p.requestId, p.authorizationId)
  console.log(p.hash, obs.status, obs.finalized?.number ?? obs.reason)
  assert.equal(obs.status, 'finalized', obs.reason ?? 'Finality not observed')
  assert.equal(obs.inclusion.receiptStatus, '0x1')
  assert.equal(obs.inclusion.block, p.block)
  assert.equal(obs.inclusion.blockHash, p.blockHash)
  assert.equal(obs.inclusion.timestamp * 1000, Date.parse(p.includedUTC))
  assert.equal(obs.inclusion.executionFeeWei, p.executionWei)
  assert.equal(obs.inclusion.l1FeeWei, p.l1Wei)
  assert.equal(BigInt(p.executionWei) + BigInt(p.l1Wei), BigInt(p.totalFeeWei))
  fees += BigInt(p.totalFeeWei)
  nonces.add(obs.signatures.nonce)
  if (obs.balances.before && obs.balances.after) {
    assert.equal(obs.balances.payerDelta, '-' + units)
    assert.equal(obs.balances.merchantDelta, String(units))
  } else {
    console.warn('Historical balance reads unavailable. Verified transfer events only.')
  }
  for (const proof of p.observations) {
    const block = await read('eth_getBlockByNumber', ['0x' + proof.finalizedThrough.toString(16), false])
    assert.equal(block?.hash, proof.checkpointHash)
    assert.ok(proof.finalizedThrough >= p.block && proof.finalizedThrough <= obs.finalized.number)
  }
}
assert.equal(nonces.size, 3)
assert.equal(fees, BigInt(series.totalFeeWei))
console.log('Verified three distinct finalized transfers. Total merchant fees in wei:', String(fees))
