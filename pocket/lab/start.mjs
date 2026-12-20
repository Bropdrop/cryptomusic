// Derived from the isolated launcher in pay/lab.mjs. Server-only. This module has no RPC endpoint parameter, public-network mode or persistent wallet.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { createRequire } from 'node:module'
import { getAddress, Interface, Wallet, ZeroAddress, toQuantity, zeroPadValue } from 'ethers'
import solc from 'solc'
import {LOCAL, supportedCall, supportedEnvelope} from '../src/rail.js'

const CHAIN = BigInt(LOCAL.chainId)
const TOKEN = LOCAL.token
const GAS = 10n ** 16n
const HOST = '127.0.0.1'
const ANVIL = createRequire(import.meta.url).resolve('@foundry-rs/anvil-linux-amd64/bin/anvil')

function compile() {
  const source = path => ({content:readFileSync(new URL(path, import.meta.url),'utf8')})
  const sources = {
    'LabUSD.sol':source('../../pay/lab/LabUSD.sol'),
    'Receive.sol':source('./Receive.sol'),
    'ECDSA.sol':source('../node_modules/@openzeppelin/contracts/utils/cryptography/ECDSA.sol')
  }
  const settings = {
    optimizer: {enabled:true, runs:200}, evmVersion:'cancun',
    outputSelection:{'*':{'*':['abi','storageLayout','evm.deployedBytecode.object']}}
  }
  const build = JSON.parse(solc.compile(JSON.stringify({
    language:'Solidity', sources, settings
  })))
  const token = build.contracts?.['Receive.sol']?.Receive
  const field = token?.storageLayout.storage[0]
  if (field?.label !== 'faucet' || field.slot !== '0' || field.offset !== 0) {
    throw new Error('Lab contract compilation or storage layout failed')
  }
  return {abi:new Interface(token.abi), code:'0x' + token.evm.deployedBytecode.object}
}

let fixture
function launch() {
  // The process receives no remote fork settings, environment credentials or unlocked accounts.
  const child = spawn(ANVIL, [
    '--host',HOST, '--port','0', '--chain-id',String(CHAIN), '--hardfork','cancun',
    '--accounts','0', '--mnemonic-random', '--no-cors', '--no-mining',
    '--slots-in-an-epoch','1', '--threads','1', '--color','never'
  ], {env:{}, stdio:['ignore','pipe','ignore']})
  const stop = () => { if (child.exitCode == null && !child.killed) child.kill() }
  process.once('exit', stop)
  const closed = new Promise(resolve => child.once('close', () => {
    process.off('exit', stop)
    resolve()
  }))
  const ready = new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Could not start the local EVM'))
    const timer = setTimeout(fail, 10000)
    let tail = ''
    function output(chunk) {
      tail = (tail + chunk).slice(-256)
      const hit = tail.match(/Listening on 127\.0\.0\.1:(\d+)\r?\n/)
      if (hit) {
        child.stdout.off('data', output)
        tail = ''
        clearTimeout(timer)
        resolve(Number(hit[1]))
      }
    }
    child.stdout.setEncoding('utf8').on('data', output)
    child.once('error', fail)
    closed.then(() => { clearTimeout(timer); fail() })
  })
  return {
    ready, alive: () => child.exitCode === null && !child.killed && !child.signalCode,
    close: async () => { stop(); await closed }
  }
}

// The sole transport always uses an IPv4 loopback socket to the just-started child.
// Raw responses never change routing. Node's HTTP client does not follow redirects here.
function localPost(port, body) {
  return new Promise((resolve,reject) => {
    const fail = () => reject(new Error('Local EVM unavailable'))
    const req = request({host:HOST, port, method:'POST', agent:false,
                         headers:{'Content-Type':'application/json'}}, res => {
      let buf = ''
      res.setEncoding('utf8').on('error', fail)
      res.on('data', chunk => { buf += chunk })
      res.on('end', () => {
        try {
          if (res.statusCode !== 200) return fail()
          const reply = JSON.parse(buf)
          if (reply.id !== body.id || reply.jsonrpc !== '2.0') return fail()
          resolve(reply)
        } catch { fail() }
      })
    })
    req.on('error', fail)
    req.setTimeout(5000, () => req.destroy())
    req.end(JSON.stringify(body))
  })
}

const reads = new Set([
  'eth_chainId', 'eth_getBalance', 'eth_getCode', 'eth_getTransactionCount', 'eth_call',
  'eth_estimateGas', 'eth_maxPriorityFeePerGas', 'eth_blockNumber', 'eth_getBlockByNumber',
  'eth_getTransactionByHash', 'eth_getTransactionReceipt'
])

export async function startLab() {
  if (arguments.length) throw new Error('Local rehearsal accepts no endpoint or network options')
  fixture ??= compile()
  const node = launch()
  const {abi, code} = fixture
  const faucet = Wallet.createRandom()
  let port, next = 1, queue = Promise.resolve()

  async function post(method, params, id = next++) {
    if (!node.alive()) throw new Error('Local EVM stopped')
    return localPost(port, {jsonrpc:'2.0', method, params, id})
  }
  async function call(method, params = []) {
    const reply = await post(method, params)
    if ('error' in reply) throw new Error('Local EVM operation failed: ' + method)
    return reply.result
  }
  async function local(verifyCode = true) {
    if (await call('eth_chainId') !== toQuantity(CHAIN) ||
        (verifyCode && await call('eth_getCode', [TOKEN,'latest']) !== code)) {
      throw new Error('Wrong rehearsal chain or token')
    }
  }
  function serial(task) {
    const run = queue.then(task)
    queue = run.catch(() => {})
    return run
  }
  try {
    port = await node.ready
    await local(false)
    if (!(await call('web3_clientVersion')).toLowerCase().includes('anvil') ||
        (await call('eth_accounts')).length || await call('eth_getCode', [TOKEN,'latest']) !== '0x') {
      throw new Error('Expected an empty local Anvil instance')
    }
    await call('anvil_setCode', [TOKEN, code])
    await call('anvil_setStorageAt', [TOKEN,'0x0',zeroPadValue(faucet.address,32)])
    await call('anvil_setBalance', [faucet.address,toQuantity(1000n * 10n ** 18n)])
    await local()
  } catch (err) {
    await node.close()
    throw err
  }

  async function submit(raw, id) {
    await local()
    const reply = await post('eth_sendRawTransaction', [raw], id)
    // Mine the transaction plus two confirmation blocks. An epoch is one local block.
    if (reply.result) await call('anvil_mine', ['0x3'])
    return reply
  }
  async function grant(input) {
    await local()
    if (typeof input !== 'string' || !/^0x[0-9A-Fa-f]{40}$/.test(input)) throw new Error('Invalid address')
    const address = getAddress(input)
    if (address === ZeroAddress || address === TOKEN || address === faucet.address ||
        await call('eth_getCode', [address, 'latest']) !== '0x') {
      throw new Error('Choose a local browser wallet')
    }
    const status = abi.encodeFunctionData('funded', [address])
    if (BigInt(await call('eth_call', [{to:TOKEN,data:status},'latest']))) {
      throw new Error('This address has already received local rehearsal funds')
    }
    const nonce = Number(await call('eth_getTransactionCount', [faucet.address, 'pending']))
    const raw = await faucet.signTransaction({
      type:2, chainId:CHAIN, nonce, to:TOKEN, value:GAS, data:abi.encodeFunctionData('grant',[address]),
      gasLimit:175000n, maxFeePerGas:3000000000n, maxPriorityFeePerGas:1000000000n
    })
    const {result:txHash} = await submit(raw)
    const receipt = txHash && await call('eth_getTransactionReceipt', [txHash])
    if (receipt?.status !== '0x1') throw new Error('Could not confirm the local credit')
    return {address, tokenUnits:'5000000', gasWei:String(GAS), txHash}
  }
  async function rpc(body) {
    const {id, method, params = []} = body || {}
    const validId = Number.isSafeInteger(id) || (typeof id === 'string' && id.length <= 128)
    const error = (code,message) => ({id:validId ? id : null, jsonrpc:'2.0', error:{code,message}})
    if (!validId || body.jsonrpc !== '2.0' || !Array.isArray(params)) return error(-32600,'Invalid request')
    if (method === 'eth_sendRawTransaction') {
      if (params.length !== 1 || !supportedEnvelope(LOCAL, params[0])) return error(-32602,'Invalid local transfer')
      return serial(() => submit(params[0], id))
    }
    if (!reads.has(method)) return error(-32601,'Unsupported rehearsal method')
    if (method === 'eth_call' || method === 'eth_estimateGas') {
      if (params.length > 2 || !supportedCall(LOCAL, params[0], method)) {
        return error(-32602,'Only rehearsal token calls are available')
      }
    }
    // Keep a long-lived lab's timestamps current even with no transactions.
    if (method === 'eth_chainId') await serial(async () => {
      await local(false)
      const head = await call('eth_getBlockByNumber', ['latest',false])
      if (Number(head.timestamp) + 10 < Math.floor(Date.now()/1000)) {
        await call('anvil_setNextBlockTimestamp', [Math.floor(Date.now()/1000)])
        await call('anvil_mine', ['0x3'])
      }
    })
    return post(method, params, id)
  }
  return {config:LOCAL, id:randomUUID().replaceAll('-',''), rpc, fund:address => serial(() => grant(address)), close:node.close}
}
