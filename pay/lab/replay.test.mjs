// Rehearse the ledger in isolation. No customer keys, RPC configuration or remote services.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { getAddress, Interface, keccak256, Wallet, ZeroAddress, version } from 'ethers'
import solc from 'solc'
import { startLab } from '../lab.mjs'

const TOKEN = '0x1000000000000000000000000000000000000001'
const erc20 = new Interface([
  'function balanceOf(address) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
  'function transfer(address,uint256) returns (bool)',
  'event Transfer(address indexed from,address indexed to,uint256 amount)'
])
const call = (method, params = []) => ({jsonrpc:'2.0', id:1, method, params})
const root = new URL('../../', import.meta.url)

function record(fields) {
  const tracked = ['pay/package-lock.json','pay/lab.mjs','pay/lab/LabUSD.sol','pay/lab/replay.test.mjs']
  const sha256 = Object.fromEntries(tracked.map(path => [
    path, createHash('sha256').update(readFileSync(new URL(path, root))).digest('hex')
  ]))
  const binary = createRequire(import.meta.url).resolve('@foundry-rs/anvil-linux-amd64/bin/anvil')
  let commit = null
  try { commit = execFileSync('git', ['rev-parse','HEAD'], {cwd:root,encoding:'utf8'}).trim() } catch {}
  const report = {
    timestamp:new Date().toISOString(), commit, sha256,
    command:'cd pay && node lab/replay.test.mjs --record',
    environment:{
      node:process.version, platform:process.platform, arch:process.arch, ethers:version, solc:solc.version(),
      anvil:execFileSync(binary,['--version'],{encoding:'utf8'}).split('\n').slice(0,2)
    },
    scope:'Loopback EVM and synthetic wallets only. No audio, phone, public chain, real USDC or real value.',
    chainId:31337, token:TOKEN, ...fields
  }
  writeFileSync(new URL('replay.json', import.meta.url), JSON.stringify(report,null,2)+'\n')
}

test('one signed transfer, one receipt, isolated local balances and clean restart', async t => {
  await assert.rejects(startLab({chainId:31338}), /no endpoint/)
  let lab = await startLab()
  t.after(() => lab.close())
  const firstRun = lab.id
  const read = async (method, ...params) => {
    const reply = await lab.rpc(call(method,params))
    assert.equal(reply.id,1)
    assert.equal(reply.jsonrpc,'2.0')
    assert.equal(reply.error,undefined)
    return reply.result
  }
  const erc = (method,...args) => read('eth_call',{to:TOKEN,data:erc20.encodeFunctionData(method,args)},'latest')
  const balance = async address => BigInt(await erc('balanceOf',address))
  const native = async address => BigInt(await read('eth_getBalance',address,'latest'))
  const nonce = async address => Number(await read('eth_getTransactionCount',address,'latest'))
  const payer = Wallet.createRandom()
  const recipient = Wallet.createRandom().address
  const from = payer.address
  const data = erc20.encodeFunctionData('transfer',[recipient,1000000n])
  const fields = {
    type:2, chainId:31337, nonce:0, to:TOKEN, data, value:0n, gasLimit:100000n,
    maxPriorityFeePerGas:1000000000n, maxFeePerGas:3000000000n
  }
  assert.equal(await read('eth_chainId'),'0x7a69')
  assert.equal(BigInt(await erc('decimals')),6n)
  const codeHash = keccak256(await read('eth_getCode',TOKEN,'latest'))
  for (const method of ['eth_accounts','anvil_mine','eth_sendTransaction','anvil_setBalance']) {
    assert.equal((await lab.rpc(call(method))).error.code,-32601)
  }
  assert.equal((await lab.rpc([call('eth_chainId')])).error.code,-32600)
  assert.equal((await lab.rpc(call('eth_call',[{to:recipient,data}]))).error.code,-32602)
  await assert.rejects(lab.fund(ZeroAddress))
  const grants = await Promise.allSettled([lab.fund(from),lab.fund(from.toLowerCase())])
  assert.deepEqual(grants.map(g => g.status), ['fulfilled','rejected'])
  const funded = grants[0].value
  assert.equal(funded.address,from)
  const gasBefore = await native(from)
  assert.equal(gasBefore,10000000000000000n)
  assert.equal(await balance(from),5000000n)
  assert.equal(await balance(recipient),0n)
  assert.equal(await nonce(from),0)
  assert.equal(BigInt(await read('eth_call',{from,to:TOKEN,data},'latest')),1n)
  const estimated = BigInt(await read('eth_estimateGas',{from,to:TOKEN,data}))
  assert.ok(estimated > 0n && estimated <= fields.gasLimit)
  // All negative cases use throwaway keys and test-only network IDs.
  for (const changes of [
    {chainId:31338}, {value:1n}, {to:recipient}, {gasLimit:120001n}, {maxFeePerGas:5000000001n},
    {data:erc20.encodeFunctionData('transfer',[recipient,2000000n])}
  ]) {
    const rejected = await payer.signTransaction({...fields,...changes})
    assert.equal((await lab.rpc(call('eth_sendRawTransaction',[rejected]))).error.code,-32602)
  }
  assert.equal(await nonce(from),0)
  const signed = await payer.signTransaction(fields)
  const hash = keccak256(signed)
  const responses = await Promise.all([1,2].map(() => lab.rpc(call('eth_sendRawTransaction',[signed]))))
  assert.equal(responses[0].result,hash)
  assert.ok(responses[1].error || responses[1].result === hash)
  const tx = await read('eth_getTransactionByHash',hash)
  const receipt = await read('eth_getTransactionReceipt',hash)
  assert.equal(getAddress(tx.from),from)
  assert.equal(tx.to,TOKEN)
  assert.equal(tx.input,data)
  assert.equal(tx.hash,hash)
  assert.equal(tx.blockHash,receipt.blockHash)
  assert.equal(receipt.status,'0x1')
  assert.equal(receipt.transactionHash,hash)
  assert.equal(receipt.logs.length,1)
  const [log] = receipt.logs
  assert.equal(log.address,TOKEN)
  const event = erc20.parseLog(log)
  assert.equal(event.name,'Transfer')
  assert.deepEqual([...event.args],[from,recipient,1000000n])
  const block = await read('eth_getBlockByNumber',receipt.blockNumber,false)
  assert.equal(receipt.blockHash,block.hash)
  assert.deepEqual(block.transactions,[hash])
  const latest = await read('eth_blockNumber')
  const finalized = await read('eth_getBlockByNumber','finalized',false)
  assert.ok(BigInt(latest) - BigInt(block.number) >= 2n)
  assert.ok(BigInt(finalized.number) >= BigInt(block.number))
  const gasAfter = await native(from)
  assert.equal(gasBefore-gasAfter,BigInt(receipt.gasUsed)*BigInt(receipt.effectiveGasPrice))
  assert.equal(await native(recipient),0n)
  const after = [String(await balance(from)),String(await balance(recipient))]
  assert.deepEqual(after,['4000000','1000000'])
  assert.equal(BigInt(await erc('totalSupply')),5000000n)
  assert.equal(await nonce(from),1)
  assert.equal(await nonce(recipient),0)
  await lab.close()
  await assert.rejects(lab.rpc(call('eth_chainId')))
  lab = await startLab()
  assert.notEqual(lab.id,firstRun)
  assert.equal(await balance(from),0n)
  assert.equal(await balance(recipient),0n)
  assert.equal(await native(from),0n)
  assert.equal(await nonce(from),0)
  assert.equal(await read('eth_getTransactionReceipt',hash),null)
  if (process.argv.includes('--record')) record({
    tokenCodeKeccak256:codeHash, decimals:6, grantAttempts:2, grants:1,
    invalidTransfersRefused:6, submissions:2, duplicateResponse:responses[1].error ? 'rejected' : 'same hash',
    transferHash:hash, receiptStatus:receipt.status, transferEvents:receipt.logs.length,
    balancesBaseUnits:{before:['5000000','0'],after}, senderNonce:{before:0,after:1},
    gas:{used:Number(receipt.gasUsed),estimated:Number(estimated),chargedWei:String(gasBefore-gasAfter)},
    heights:{receipt:Number(block.number), latest:Number(latest), anvilFinalized:Number(finalized.number)},
    isolatedRestart:true
  })
})
