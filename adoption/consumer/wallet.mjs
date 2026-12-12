// This file runs inside the fresh consumer project. No reference wallet imports.
import assert from 'node:assert/strict'
import {Worker} from 'node:worker_threads'
import {createHandoff} from '@cryptomusic/handoff'
import {
  Wallet, Interface, Transaction, getBytes, getAddress, keccak256, hexlify, version
} from 'ethers'

const token = '0x1000000000000000000000000000000000000001'
const units = 1_000_000n
const abi = new Interface([
  'function balanceOf(address owner) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function transfer(address recipient, uint256 amount) returns (bool)',
  'event Transfer(address indexed from, address indexed to, uint256 amount)'
])

// Send a structured clone of the PCM into a new receiver. No JS object or
// transaction is shared between sender and decoder, even on replay.
function capture(terms, samples, rate, history) {
  return new Promise((resolve, reject) => {
    const receiver = new Worker(new URL('./receive.mjs', import.meta.url), {
      workerData: {terms, samples, rate}
    })
    receiver.on('message', message => {
      if (message.state === 'lookup') receiver.postMessage(history.get(message.key) ?? null)
      else resolve(message)
    })
    receiver.once('error', reject)
    receiver.once('exit', () => reject(new Error('No receiver result')))
  })
}

async function exercise(lab) {
  assert.equal(version, '6.17.0')
  const history = new Map()
  let requestId = 0
  const attempts = {wallet: 0, harness: 0}
  async function request(caller, method, params) {
    if (method === 'eth_sendRawTransaction') attempts[caller]++
    const id = ++requestId
    const response = await lab.rpc({jsonrpc: '2.0', id, method, params})
    assert.equal(response.id, id)
    return response
  }
  async function rpc(method, ...params) {
    const response = await request('wallet', method, params)
    assert.ok(!response.error)
    return response.result
  }
  const view = async (name, args) => {
    const data = abi.encodeFunctionData(name, args)
    return BigInt(await rpc('eth_call', {to: token, data}, 'latest'))
  }
  async function state(address) {
    return {
      units: String(await view('balanceOf', [address])),
      nonce: Number(await rpc('eth_getTransactionCount', address, 'latest')),
      wei: String(BigInt(await rpc('eth_getBalance', address, 'latest')))
    }
  }

  // The consumer's signer owns this key and the decision to sign. No provider
  // is attached. Only the local EVM can receive the signed transfer below.
  const signer = Wallet.createRandom()
  const sender = signer.address
  const recipient = Wallet.createRandom().address
  const terms = {network: 'local', sender, recipient}
  const snapshot = async () => ({sender: await state(sender), recipient: await state(recipient)})
  assert.equal(Number(await rpc('eth_chainId')), 31337)
  assert.equal(await view('decimals', []), 6n)
  await lab.fund(sender)
  const before = await snapshot()
  assert.equal(before.sender.units, '5000000')
  assert.equal(before.recipient.units, '0')
  assert.equal(before.sender.nonce, 0)
  assert.equal(before.recipient.nonce, 0)
  const data = abi.encodeFunctionData('transfer', [recipient, units])
  const signed = getBytes(await signer.signTransaction({
    type: 2, chainId: 31337, nonce: before.sender.nonce, to: token, data,
    value: 0n, gasLimit: 100000n, maxFeePerGas: 3000000000n, maxPriorityFeePerGas: 1000000000n
  }))
  const hash = keccak256(signed)
  const {payment, samples, rate} = createHandoff(terms).render(signed)
  assert.equal(payment.hash, hash)
  assert.ok(samples instanceof Float32Array)
  assert.equal(rate, 44100)
  assert.equal(samples.length, 785862)
  const audio = {sample_rate_hz: rate, mono_samples: samples.length, seconds: samples.length / rate}
  const reviews = []
  function verify(item) {
    assert.equal(item.state, 'captured')
    assert.equal(item.from, sender)
    assert.equal(item.to, recipient)
    assert.equal(item.amount, '1.000000')
    assert.equal(item.token, token)
    assert.equal(item.chainId, 31337)
    assert.equal(item.nonce, before.sender.nonce)
    assert.ok(item.bytes instanceof Uint8Array)
    assert.equal(keccak256(item.bytes), item.hash)
    const tx = Transaction.from(hexlify(item.bytes))
    assert.equal(tx.chainId, 31337n)
    assert.equal(tx.from, sender)
    assert.equal(tx.to, token)
    assert.equal(tx.value, 0n)
    assert.equal(tx.nonce, item.nonce)
    assert.equal(tx.data, data)
    assert.equal(tx.gasLimit, 100000n)
    assert.equal(tx.maxFeePerGas, 3000000000n)
    assert.equal(tx.maxPriorityFeePerGas, 1000000000n)
    // Test oracle only, following recovery and the receiver's own checks.
    assert.equal(item.hash, hash)
    assert.ok(Buffer.from(item.bytes).equals(signed))
  }
  async function listen(expectedStatus) {
    const item = await capture(terms, samples, rate, history)
    verify(item)
    const {key, repeated, status} = item.review
    assert.equal(key, item.chainId + ':' + item.hash.toLowerCase())
    assert.equal(repeated, history.has(key))
    assert.equal(status, expectedStatus)
    if (repeated) assert.equal(status, history.get(key).status)
    else history.set(key, {chainId: item.chainId, hash: item.hash, status})
    assert.equal(history.size, 1)
    reviews.push({repeated, status, wallet_broadcasts_so_far: attempts.wallet})
    return item
  }
  const captured = await listen('captured')
  const stranger = Wallet.createRandom().address
  const rejections = {}
  for (const [test, change] of Object.entries({
    recipient: {recipient: stranger}, signer: {sender: stranger}, network: {network: 'base'}
  })) {
    const disagree = {...terms, ...change}
    const other = createHandoff(disagree)
    assert.throws(() => other.render(signed))
    const received = await capture(disagree, samples, rate, history)
    assert.equal(received.state, 'rejected')
    rejections[test] = {render: 'rejected', receive: received.state}
  }
  const silence = await capture(terms, new Float32Array(samples.length), rate, history)
  assert.equal(silence.state, 'no_signal')
  assert.deepEqual(await snapshot(), before)
  assert.equal(await rpc('eth_getTransactionReceipt', hash), null)
  assert.equal(attempts.wallet, 0)

  // Only an explicit approval of the saved payment can authorize its first
  // submission. Recapture itself always reopens the existing wallet record.
  async function submit(item, approved) {
    const record = history.get(item.review.key)
    if (item.review.repeated || record.status !== 'captured') return 'reopen'
    if (!approved) return 'awaiting_approval'
    assert.equal(await rpc('eth_getTransactionReceipt', item.hash), null)
    record.status = 'unknown'
    const accepted = await rpc('eth_sendRawTransaction', hexlify(item.bytes))
    assert.equal(accepted, item.hash)
    record.status = 'submitted'
    return record.status
  }

  // Recheck canonical execution independently from any remembered status.
  async function checkReceipt(item) {
    const receipt = await rpc('eth_getTransactionReceipt', item.hash)
    assert.equal(receipt?.transactionHash, item.hash)
    assert.equal(receipt.status, '0x1')
    assert.equal(receipt.logs.length, 1)
    const [log] = receipt.logs
    assert.equal(getAddress(log.address), token)
    const event = abi.parseLog(log)
    assert.equal(event.name, 'Transfer')
    assert.deepEqual([...event.args], [sender, recipient, units])
    const block = await rpc('eth_getBlockByNumber', receipt.blockNumber, false)
    assert.equal(block.hash, receipt.blockHash)
    assert.deepEqual(block.transactions, [item.hash])
    const final = await rpc('eth_getBlockByNumber', 'finalized', false)
    assert.ok(Number(final.number) >= Number(block.number))
    assert.equal((await rpc('eth_getBlockByNumber', final.number, false)).hash, final.hash)
    return {receipt, finalized: Number(final.number)}
  }

  assert.equal(await submit(captured, false), 'awaiting_approval')
  assert.equal(await submit(await listen('captured'), true), 'reopen')
  assert.equal(attempts.wallet, 0)
  assert.equal(await submit(captured, true), 'submitted')
  // The lab mines immediately. The wallet has the accepted hash here and
  // deliberately waits to read its receipt until after another capture.
  assert.equal(await submit(await listen('submitted'), true), 'reopen')
  assert.equal(attempts.wallet, 1)
  const first = await checkReceipt(captured)
  history.get(captured.review.key).status = 'finalized'
  const after = await snapshot()
  assert.equal(after.sender.units, '4000000')
  assert.equal(after.recipient.units, '1000000')
  assert.equal(after.sender.nonce, before.sender.nonce + 1)
  assert.equal(after.recipient.nonce, before.recipient.nonce)
  const fee = BigInt(first.receipt.gasUsed) * BigInt(first.receipt.effectiveGasPrice)
  assert.equal(BigInt(before.sender.wei) - BigInt(after.sender.wei), fee)
  assert.equal(before.recipient.wei, after.recipient.wei)
  const replay = await listen('finalized')
  assert.equal(await submit(replay, true), 'reopen')
  assert.deepEqual((await checkReceipt(replay)).receipt, first.receipt)
  const afterReplay = await snapshot()
  assert.deepEqual(afterReplay, after)
  assert.equal(attempts.wallet, 1)

  // Separate test harness only. Intentionally bypass the wallet's history
  // and relay the exact same envelope to this local chain. Its sender nonce
  // has already been consumed, which prevents a second canonical execution.
  const duplicate = await request('harness', 'eth_sendRawTransaction', [hexlify(signed)])
  if (duplicate.error) {
    // Invalid arguments at the fixture boundary would not test the chain.
    assert.notEqual(duplicate.error.code, -32602)
    assert.match(duplicate.error.message, /nonce|already known|already imported/i)
  } else assert.equal(duplicate.result, hash)
  assert.deepEqual((await checkReceipt(captured)).receipt, first.receipt)
  const afterProbe = await snapshot()
  assert.deepEqual(afterProbe, after)
  assert.equal(attempts.wallet, 1)
  assert.equal(attempts.harness, 1)
  return {
    ethers: version, chain_id: 31337, audio, silence: silence.state, rejections,
    payment: {amount_units: String(units), signed_length: signed.length, exact_captures: reviews.length},
    reviews, wallet_history_rows: history.size, wallet_broadcasts: attempts.wallet,
    harness_resubmissions: attempts.harness, total_raw_submissions: attempts.wallet + attempts.harness,
    harness_outcome: duplicate.error ? 'rejected_by_local_chain' : 'same_hash',
    execution_rule: 'A sender nonce can be consumed once on the canonical chain.',
    canonical_receipt_unchanged: true, receipt_block: Number(first.receipt.blockNumber),
    simulated_finalized_block: first.finalized, transfer_events: first.receipt.logs.length,
    sender_fee_wei: String(fee), before, after, after_replay: afterReplay,
    after_harness_resubmission: afterProbe
  }
}

// The caller supplies the in-process local fixture by module URL. It has no
// wallet API, provider selection, remote fork setting or public RPC endpoint.
const {startLab} = await import(process.argv[2])
const lab = await startLab()
try {
  console.log(JSON.stringify(await exercise(lab)))
} finally {
  await lab.close()
}
