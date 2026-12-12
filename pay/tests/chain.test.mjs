import assert from 'node:assert/strict'
import test from 'node:test'
import {
  Interface, Transaction, Wallet, ZeroAddress, ZeroHash, getBytes, keccak256, toBeHex
} from 'ethers'
import {startLab} from '../lab.mjs'
import {createChain, networks} from '../src/chain.js'

const abi = new Interface([
  'function transfer(address,uint256)', 'function approve(address,uint256)',
  'function balanceOf(address)', 'function decimals()', 'function getOperatorFee(uint256)',
  'function getL1FeeUpperBound(uint256)'
])
const unit = 1000000n

async function setup(t) {
  const lab = await startLab()
  t.after(() => lab.close())
  const signer = Wallet.createRandom()
  const to = Wallet.createRandom().address
  await lab.fund(signer.address)
  let sends = 0
  // Each alteration applies to a copy of the Anvil result sent to the verification code.
  const chainWith = (edit = (_, value) => value) => createChain('local', async (url, init) => {
    assert.equal(url, '/rpc')
    const rpc = JSON.parse(init.body)
    if (rpc.method === 'eth_sendRawTransaction') sends++
    const value = await lab.rpc(rpc)
    return Response.json(edit(rpc, value))
  })
  const chain = chainWith()
  const quote = await chain.prepare(signer.address, to)
  return {lab, signer, to, quote, chain, chainWith, sends: () => sends}
}

test('Anvil signs only a reviewed transaction, resolves a lost response and never spends twice', async t => {
  const {signer, to, quote, chain, chainWith, sends} = await setup(t)
  assert.equal(quote.from, signer.address)
  assert.equal(quote.to, to)
  assert.equal(quote.amount, '1.000000')
  assert.equal(quote.chainId, 31337)
  assert.ok(quote.estimatedCost <= quote.maxCost)
  assert.equal(quote.l1Fee, 0n)
  assert.throws(() => { quote.tx.data = '0x' })
  assert.throws(() => { quote.to = signer.address })
  await assert.rejects(chain.sign({...quote}, signer), /Review a fresh/)
  const wrong = await chain.prepare(signer.address, to)
  await assert.rejects(chain.sign(wrong, Wallet.createRandom()), /same disconnected/)
  const stale = await chain.prepare(signer.address, to)
  const raw = await chain.sign(quote, signer)
  assert.equal(sends(), 0)
  await assert.rejects(chain.sign(quote, signer), /Review a fresh/)
  const item = chain.inspect(getBytes(raw), to, signer.address)
  assert.equal(item.hash, keccak256(raw))
  assert.equal(item.raw, raw)
  assert.equal((await chain.status(raw)).state, 'unknown')
  await assert.rejects(chain.submit(raw), /receiving wallet/)
  await assert.rejects(chain.submit(raw, Wallet.createRandom().address), /different recipient/)
  assert.equal(sends(), 0)
  assert.equal((await chain.balances(to)).token, 0n)
  const drop = chainWith(({method}, response) => {
    if (method === 'eth_sendRawTransaction') throw new Error('Response dropped after Anvil commit')
    return response
  })
  const first = await drop.submit(raw, to)
  assert.equal(first.state, 'finalized')
  assert.equal(first.confirmations, 3)
  assert.equal(first.hash, item.hash)
  assert.equal((await chain.balances(to)).token, unit)
  assert.equal((await chain.balances(signer.address)).token, 4n * unit)
  assert.deepEqual(await chain.submit(getBytes(raw), to), first)
  assert.equal(sends(), 1)
  await assert.rejects(chain.sign(stale, signer), /nonce changed/)
  assert.equal((await chain.balances(to)).token, unit)
})

test('Malformed, wrong-chain or wrong-purpose envelopes cannot be submitted', async t => {
  const {signer, to, quote, chain, sends} = await setup(t)
  const tx = quote.tx
  const raw = await signer.signTransaction(tx)
  for (const malformed of ['0x02', '0x', '0x0', raw + '00', raw.slice(0, -2),
    Transaction.from(tx).unsignedSerialized, new Uint8Array(211), {}, null]) {
    assert.throws(() => chain.inspect(malformed))
  }
  const wrong = Wallet.createRandom().address
  assert.throws(() => chain.inspect(raw, to, wrong), /Unexpected signer/)
  assert.throws(() => createChain('base').inspect(raw), /Wrong network/)
  assert.throws(() => createChain('mainnet'))
  assert.throws(() => createChain('https://example.invalid'))
  const transfer = (address, amount) => abi.encodeFunctionData('transfer', [address, amount])
  for (const changes of [
    {type:1,gasPrice:1n,maxFeePerGas:null,maxPriorityFeePerGas:null}, {chainId:31338},
    {to:wrong}, {value:1n}, {data:transfer(ZeroAddress, unit)}, {data:transfer(signer.address, unit)},
    {data:transfer(networks.local.token, unit)}, {data:transfer(to, unit+1n)}, {data:tx.data+'00'},
    {data:abi.encodeFunctionData('approve',[to,unit])}, {accessList:[{address:to,storageKeys:[]}]},
    {gasLimit:120001n}, {maxFeePerGas:5000000001n},
    {maxFeePerGas:3000000000n,maxPriorityFeePerGas:1500000001n}
  ]) {
    const changed = await signer.signTransaction({...tx, ...changes})
    await assert.rejects(chain.submit(changed, to))
  }
  assert.equal(sends(), 0)
})

test('Canonical receipt, exact Transfer and finality are separate gates', async t => {
  const {signer, to, quote, chain, chainWith} = await setup(t)
  const raw = await chain.sign(quote, signer)
  const receipt = await chain.submit(raw, to)
  assert.equal(receipt.state, 'finalized')
  async function state(edit) {
    const instrumented = chainWith(({method, params}, reply) => {
      reply.result = edit(method, params, reply.result)
      return reply
    })
    return (await instrumented.status(raw, to)).state
  }
  const onReceipt = fn => (method, _, result) =>
    method === 'eth_getTransactionReceipt' ? fn(result) : result
  assert.equal(await state(onReceipt(() => null)), 'pending')
  for (const finalized of [true, false]) {
    const reverted = chainWith(({method, params}, reply) => {
      if (method === 'eth_getTransactionReceipt') reply.result = {...reply.result, status:'0x0', logs:[]}
      if (!finalized && method === 'eth_getBlockByNumber' && params[0] === 'finalized') reply.result = null
      return reply
    })
    const failure = await reverted.status(raw, to)
    assert.equal(failure.state, 'failed')
    assert.equal(failure.failureFinal, finalized)
  }
  for (const change of [
    r => ({...r, logs:[]}), r => ({...r, logs:[...r.logs, ...r.logs]}),
    r => ({...r, blockHash:ZeroHash}), r => ({...r, transactionHash:ZeroHash}),
    r => ({...r, to:to}), r => ({...r, from:to}),
    r => ({...r, logs:[{...r.logs[0], removed:true}]}),
    r => ({...r, logs:[{...r.logs[0], data:toBeHex(unit+1n, 32)}]}),
    r => ({...r, logs:[{...r.logs[0], address:to}]}),
    r => ({...r, logs:[{...r.logs[0], topics:[r.logs[0].topics[0], ZeroHash, ZeroHash]}]})
  ]) assert.equal(await state(onReceipt(change)), 'unknown')
  assert.equal(await state((method, _, r) =>
    method === 'eth_getTransactionByHash' ? {...r,input:'0x'} : r), 'unknown')
  assert.equal(await state((method, [tag], r) =>
    method === 'eth_getBlockByNumber' && tag !== 'finalized' ? {...r,transactions:[]} : r), 'unknown')
  assert.equal(await state((method, [tag], r) =>
    method === 'eth_getBlockByNumber' && tag === 'finalized' ? null : r), 'confirmed')
  assert.equal(await state((method, [tag], r) => {
    if (method === 'eth_blockNumber') return toBeHex(receipt.blockNumber)
    return method === 'eth_getBlockByNumber' && tag === 'finalized' ? null : r
  }), 'included')
})

test('A relay timeout stays unknown and an explicit refusal is distinct', async t => {
  const {signer, to, quote, chain, lab} = await setup(t)
  const raw = await chain.sign(quote, signer)
  for (const [reply, expected] of [
    [null, 'unknown'], [{result:ZeroHash}, 'unknown'], [{result:keccak256(raw)}, 'pending'],
    [{error:{code:-32000,message:'insufficient funds for gas'}}, 'refused'],
    [{error:{code:-32000,message:'already known'}}, 'unknown']
  ]) {
    const simulated = createChain('local', async (_, init) => {
      const rpc = JSON.parse(init.body)
      if (rpc.method !== 'eth_sendRawTransaction') return Response.json(await lab.rpc(rpc))
      if (!reply) throw new Error('Lost network before submission')
      return Response.json({...reply, id:rpc.id, jsonrpc:'2.0'})
    })
    assert.equal((await simulated.submit(raw, to)).state, expected)
  }
  assert.equal((await chain.balances(to)).token, 0n)
})

test('Base fee calculation and network checks against deterministic read-only replies', async () => {
  const from = Wallet.createRandom().address, to = Wallet.createRandom().address
  function mock(changes = {}) {
    return createChain('base', async (url, request) => {
      assert.equal(url, networks.base.rpc)
      const {method, params, id} = JSON.parse(request.body)
      const outputs = {
        eth_chainId:'0x14a34', eth_getCode:'0x1234', eth_getBalance:'0x1000000000000000',
        eth_getTransactionCount:'0x1', eth_getBlockByNumber:{baseFeePerGas:'0x100'},
        eth_maxPriorityFeePerGas:'0x20', eth_estimateGas:'0xc350',
        decimals:6n, balanceOf:unit, transfer:1n, getL1FeeUpperBound:20n, getOperatorFee:3n, ...changes
      }
      let result = outputs[method]
      if (method === 'eth_call') {
        const call = abi.parseTransaction({data:params[0].data})
        if (call.name === 'transfer') {
          assert.equal(call.args[0], to)
          assert.equal(call.args[1], unit)
        }
        result = toBeHex(outputs[call.name], 32)
      }
      return Response.json({jsonrpc:'2.0', id, result})
    })
  }
  const fee = await mock().prepare(from, to)
  assert.equal(fee.gasLimit, 60000n)
  assert.equal(fee.maxCost, 60000n * (512n + 32n) + 23n)
  assert.equal(fee.estimatedCost, 50000n * (256n + 32n) + 23n)
  for (const invalid of [{eth_chainId:'0x1'}, {eth_getCode:'0x'}, {decimals:18n},
    {balanceOf:unit-1n}, {eth_getBalance:'0x1'}, {eth_estimateGas:'0x20000'}, {transfer:0n},
    {getL1FeeUpperBound:10n**18n}, {eth_getBlockByNumber:{baseFeePerGas:'0xffffffff'}}]) {
    await assert.rejects(mock(invalid).prepare(from, to))
  }
})
