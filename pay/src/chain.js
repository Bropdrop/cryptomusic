// The browser owns the disconnected signer. Only a transaction approved in this
// chain instance can be signed. Only submit() can send a signed envelope.
import {
  Interface, Transaction, ZeroAddress, getAddress, hexlify, isHexString,
  keccak256, zeroPadValue
} from 'ethers'

export const networks = Object.freeze({
  base: Object.freeze({
    chainId: 84532, name: 'Base Sepolia', rpc: 'https://sepolia.base.org',
    submitRpc: 'https://sepolia-sequencer.base.org',
    token: '0x036CbD53842c5426634e7929541eC2318f3dCF7e'
  }),
  local: Object.freeze({
    chainId: 31337, name: 'Local rehearsal', rpc: '/rpc', submitRpc: '/rpc',
    token: '0x1000000000000000000000000000000000000001'
  })
})

const AMOUNT = 1_000_000n
const MAX_GAS = 120_000n
const MAX_FEE = 5_000_000_000n
const MAX_TIP = 1_500_000_000n
const MAX_BYTES = 210 // CM-PAY-1 transport capacity
const ORACLE_BYTES = 256 // Conservative pre-signing allowance
const ORACLE = '0x420000000000000000000000000000000000000F'
const abi = new Interface([
  'function transfer(address,uint256) returns (bool)',
  'function balanceOf(address) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function getL1FeeUpperBound(uint256) view returns (uint256)',
  'function getOperatorFee(uint256) view returns (uint256)',
  'event Transfer(address indexed from,address indexed to,uint256 value)'
])
const transferTopic = abi.getEvent('Transfer').topicHash

function check(ok, reason) {
  if (!ok) throw new Error(reason)
}

function address(value) {
  check(isHexString(value, 20), 'Enter a 20-byte address starting with 0x.')
  try { return getAddress(value) }
  catch { throw new Error('Address checksum mismatch.') }
}

function quantity(value) {
  check(typeof value === 'string' && /^0x[0-9a-f]{1,64}$/i.test(value), 'Invalid network quantity.')
  return BigInt(value)
}

function number(value) {
  const n = Number(quantity(value))
  check(Number.isSafeInteger(n), 'Network number exceeds the safe range.')
  return n
}

function hash(value) {
  check(isHexString(value, 32), 'Missing or invalid transaction or block hash.')
  return value.toLowerCase()
}

function checkFees(gas, fee, tip) {
  check(gas >= 21_000n && gas <= MAX_GAS, 'Transfer exceeds the allowed gas range.')
  check(fee > 0n && fee <= MAX_FEE && tip >= 0n && tip <= MAX_TIP && tip <= fee,
    'Fee outside the approved range. Wait for network fees to fall.')
}

function transferData(to) {
  return abi.encodeFunctionData('transfer', [to, AMOUNT])
}

function participants(from, to, network) {
  check(from !== ZeroAddress && from !== network.token, 'Invalid sender.')
  check(to !== ZeroAddress && to !== from && to !== network.token,
    'Use a different recipient wallet. Check the address again.')
}

function decode(network, bytes, expectedTo, expectedFrom) {
  check(typeof bytes === 'string' || bytes instanceof Uint8Array, 'Expected signed transaction bytes.')
  check(bytes.length <= (typeof bytes === 'string' ? 2 + MAX_BYTES * 2 : MAX_BYTES),
    'Transaction exceeds the allowed size.')
  let raw, tx, from
  try {
    raw = hexlify(bytes)
    tx = Transaction.from(raw)
    from = tx.from
    check(from && tx.isSigned() && tx.serialized === raw && tx.hash === keccak256(raw), 'Signature')
  } catch {
    throw new Error('Invalid or unsigned transaction. No transfer was accepted.')
  }
  check(tx.type === 2 && tx.chainId === BigInt(network.chainId), 'Wrong network or transaction type.')
  check(tx.to === network.token && tx.value === 0n && tx.accessList?.length === 0,
    'Only a direct test-token transfer is allowed.')
  check(isHexString(tx.data, 68), 'Invalid transfer length.')
  const to = address('0x' + tx.data.slice(34, 74))
  participants(from, to, network)
  check(tx.data === transferData(to), 'Only an exact 1.000000 token transfer is allowed.')
  if (expectedTo !== undefined) check(to === address(expectedTo), 'This transfer is for a different recipient.')
  if (expectedFrom !== undefined) check(from === address(expectedFrom), 'Unexpected signer.')
  checkFees(tx.gasLimit, tx.maxFeePerGas, tx.maxPriorityFeePerGas)
  return Object.freeze({raw, hash: tx.hash, from, to, token: network.token, chainId: network.chainId,
    amount: '1.000000', nonce: tx.nonce, gasLimit: tx.gasLimit, maxFeePerGas: tx.maxFeePerGas,
    maxPriorityFeePerGas: tx.maxPriorityFeePerGas})
}

function verifyTransaction(item, tx) {
  const sig = Transaction.from(item.raw).signature
  check(hash(tx.hash) === item.hash && number(tx.chainId) === item.chainId && number(tx.type) === 2 &&
    address(tx.from) === item.from && address(tx.to) === item.token && quantity(tx.value) === 0n &&
    number(tx.nonce) === item.nonce && tx.input?.toLowerCase() === transferData(item.to) &&
    quantity(tx.gas) === item.gasLimit && quantity(tx.maxFeePerGas) === item.maxFeePerGas &&
    quantity(tx.maxPriorityFeePerGas) === item.maxPriorityFeePerGas && tx.accessList?.length === 0 &&
    quantity(tx.r) === BigInt(sig.r) && quantity(tx.s) === BigInt(sig.s) &&
    number(tx.yParity ?? tx.v) === sig.yParity, 'The network transaction does not match the signed bytes.')
}

function verifyReceipt(item, tx, receipt, block) {
  const height = number(receipt.blockNumber)
  const blockHash = hash(receipt.blockHash)
  const index = number(receipt.transactionIndex)
  check(hash(receipt.transactionHash) === item.hash && address(receipt.from) === item.from &&
    address(receipt.to) === item.token && number(receipt.type) === 2 &&
    number(tx.blockNumber) === height && hash(tx.blockHash) === blockHash &&
    number(tx.transactionIndex) === index && number(block.number) === height &&
    hash(block.hash) === blockHash && hash(block.transactions[index]) === item.hash,
    'Receipt and canonical block do not match. Check again.')
  const status = number(receipt.status)
  if (status === 0) return false
  check(status === 1, 'Unrecognized receipt outcome.')
  const transfers = receipt.logs.filter(log => address(log.address) === item.token &&
    log.topics[0]?.toLowerCase() === transferTopic)
  const log = transfers[0]
  check(transfers.length === 1 && log.removed === false &&
    hash(log.transactionHash) === item.hash && hash(log.blockHash) === blockHash &&
    number(log.blockNumber) === height && number(log.transactionIndex) === index &&
    log.topics.length === 3 && hash(log.topics[1]) === zeroPadValue(item.from, 32) &&
    hash(log.topics[2]) === zeroPadValue(item.to, 32) &&
    isHexString(log.data, 32) && quantity(log.data) === AMOUNT,
    'The receipt does not establish this token transfer.')
  return true
}

export function createChain(name, request = globalThis.fetch) {
  check(Object.hasOwn(networks, name), 'Select Base Sepolia or the isolated local rehearsal.')
  const network = networks[name]
  const quotes = new WeakSet()
  let requestId = 0

  async function rpc(method, params = []) {
    const id = ++requestId
    const endpoint = method === 'eth_sendRawTransaction' ? network.submitRpc : network.rpc
    let response, body
    try {
      response = await request(endpoint, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({jsonrpc: '2.0', id, method, params}),
        credentials: name === 'local' ? 'same-origin' : 'omit', cache: 'no-store', redirect: 'error',
        signal: AbortSignal.timeout(12_000)
      })
      check(response.ok, 'Network unavailable.')
      body = await response.json()
    } catch {
      throw new Error('Could not reach the selected network. Reconnect and check again.')
    }
    check(body?.id === id && body.jsonrpc === '2.0', 'Unmatched network response.')
    if (body.error) {
      const err = new Error('The network declined ' + method + '. Check balances, nonce and fees.')
      // Ambiguous transport and duplicate responses must stay recoverable.
      err.refused = /insufficient funds|intrinsic gas too low|invalid sender|exceeds block gas limit|wrong chain|fee cap less than|invalid chain id/i
        .test(body.error.message)
      throw err
    }
    check(Object.hasOwn(body, 'result'), 'Incomplete network response.')
    return body.result
  }

  async function read(contract, method, args = []) {
    const data = abi.encodeFunctionData(method, args)
    const value = await rpc('eth_call', [{to: contract, data}, 'latest'])
    check(isHexString(value, 32), 'The contract did not return a valid result.')
    return quantity(value)
  }

  async function validateNetwork() {
    check(number(await rpc('eth_chainId')) === network.chainId, 'Network ID mismatch. Stop and reconnect.')
    const [code, decimals] = await Promise.all([
      rpc('eth_getCode', [network.token, 'latest']), read(network.token, 'decimals')
    ])
    check(isHexString(code, true) && !/^0x0*$/i.test(code) && decimals === 6n,
      'The selected test token is unavailable or does not have six decimals.')
  }

  async function funds(owner) {
    const [token, eth] = await Promise.all([
      read(network.token, 'balanceOf', [owner]), rpc('eth_getBalance', [owner, 'latest'])
    ])
    return {token, eth: quantity(eth)}
  }

  async function balances(owner) {
    owner = address(owner)
    await validateNetwork()
    return funds(owner)
  }

  async function overhead(gasLimit) {
    if (name === 'local') return {l1Fee: 0n, operatorFee: 0n}
    const [l1Fee, operatorFee] = await Promise.all([
      read(ORACLE, 'getL1FeeUpperBound', [ORACLE_BYTES]), read(ORACLE, 'getOperatorFee', [gasLimit])
    ])
    check(l1Fee + operatorFee <= 400_000_000_000_000n, 'Network overhead estimate is too high.')
    return {l1Fee, operatorFee}
  }

  async function availableNonce(from) {
    const [latest, pending] = await Promise.all(['latest', 'pending'].map(tag =>
      rpc('eth_getTransactionCount', [from, tag]).then(number)))
    check(latest === pending, 'A transfer is pending. Wait and check its status before signing again.')
    return latest
  }

  async function pricing(gasLimit, estimatedGas) {
    const [block, suggestion, {l1Fee, operatorFee}] = await Promise.all([
      rpc('eth_getBlockByNumber', ['latest', false]), rpc('eth_maxPriorityFeePerGas'), overhead(gasLimit)
    ])
    const base = quantity(block.baseFeePerGas)
    const maxPriorityFeePerGas = quantity(suggestion) > MAX_TIP ? MAX_TIP : quantity(suggestion)
    const maxFeePerGas = base * 2n + maxPriorityFeePerGas
    checkFees(gasLimit, maxFeePerGas, maxPriorityFeePerGas)
    const maxCost = gasLimit * maxFeePerGas + l1Fee + operatorFee
    const estimatedCost = estimatedGas * (base + maxPriorityFeePerGas) + l1Fee + operatorFee
    return {gasLimit, maxFeePerGas, maxPriorityFeePerGas, l1Fee, operatorFee, estimatedCost, maxCost}
  }

  // A read-only diagnostic using the same upper gas allowance and fee sources as preparation.
  async function feeCeiling() {
    await validateNetwork()
    return pricing(MAX_GAS, MAX_GAS)
  }

  async function prepare(sender, recipient) {
    const from = address(sender), to = address(recipient)
    participants(from, to, network)
    await validateNetwork()
    const [balance, nonce] = await Promise.all([funds(from), availableNonce(from)])
    check(balance.token >= AMOUNT, 'Add at least 1.000000 test token to this wallet.')
    const data = transferData(to)
    const call = {from, to: network.token, data, value: '0x0'}
    const [simulation, estimate] = await Promise.all([
      rpc('eth_call', [call, 'latest']), rpc('eth_estimateGas', [call])
    ])
    check(isHexString(simulation, 32) && quantity(simulation) === 1n, 'The token transfer simulation failed.')
    const estimatedGas = quantity(estimate)
    const gasLimit = (estimatedGas * 120n + 99n) / 100n
    const fees = await pricing(gasLimit, estimatedGas)
    const {maxFeePerGas, maxPriorityFeePerGas} = fees
    check(balance.eth >= fees.maxCost, 'Add test ETH for the network fee.')
    const tx = Object.freeze({type: 2, chainId: network.chainId, nonce, to: network.token,
      value: 0n, data, gasLimit, maxFeePerGas, maxPriorityFeePerGas, accessList: Object.freeze([])})
    const quote = Object.freeze({from, to, token: network.token, chainId: network.chainId, amount: '1.000000',
      nonce, ...fees, tx, expiresAt: Date.now() + 120_000})
    quotes.add(quote)
    return quote
  }

  const inspect = (raw, expectedTo, expectedFrom) => decode(network, raw, expectedTo, expectedFrom)

  async function sign(approved, wallet) {
    check(quotes.delete(approved), 'Review a fresh fee estimate and transaction first.')
    check(!wallet.provider && address(await wallet.getAddress()) === approved.from,
      'Use the same disconnected wallet that prepared this transfer.')
    await validateNetwork()
    const [nonce, balance, fees] = await Promise.all([
      availableNonce(approved.from), funds(approved.from), overhead(approved.gasLimit)
    ])
    check(Date.now() < approved.expiresAt && nonce === approved.nonce,
      'The quote expired or nonce changed. Review a fresh transfer.')
    check(balance.token >= AMOUNT && balance.eth >= approved.maxCost, 'Balance changed. Review the transfer again.')
    check(fees.l1Fee + fees.operatorFee <= approved.l1Fee + approved.operatorFee,
      'Network overhead increased. Review the transfer again.')
    const raw = await wallet.signTransaction(approved.tx)
    const item = inspect(raw, approved.to, approved.from)
    check(Transaction.from(raw).unsignedHash === Transaction.from(approved.tx).unsignedHash,
      'The signed transfer differs from the approved transaction.')
    return item.raw
  }

  function result(item, state, reason, extra = {}) {
    return {...item, state, confirmations: 0, reason, ...extra}
  }

  async function lookup(item) {
    const [tx, receipt] = await Promise.all([
      rpc('eth_getTransactionByHash', [item.hash]), rpc('eth_getTransactionReceipt', [item.hash])
    ])
    if (tx === null && receipt === null) return result(item, 'unknown', 'This hash is not visible on the network.')
    check(tx, 'Waiting for the network transaction. Check again.')
    verifyTransaction(item, tx)
    if (!receipt) return result(item, 'pending', 'Transaction found. Awaiting a receipt.')
    const [head, final] = await Promise.all([
      rpc('eth_blockNumber').then(number),
      rpc('eth_getBlockByNumber', ['finalized', false]).catch(() => null)
    ])
    // Obtain the inclusion block by canonical height after querying finality.
    const block = await rpc('eth_getBlockByNumber', [receipt.blockNumber, false])
    const success = verifyReceipt(item, tx, receipt, block)
    const blockNumber = number(block.number)
    check(head >= blockNumber, 'Network views do not agree yet. Check again.')
    const confirmations = head - blockNumber + 1
    const details = {blockNumber, blockHash: block.hash, confirmations}
    let state = confirmations >= 2 ? 'confirmed' : 'included'
    if (final && number(final.number) >= blockNumber && number(final.number) <= head) {
      const canonical = number(final.number) === blockNumber ? block :
        await rpc('eth_getBlockByNumber', [final.number, false])
      check(hash(canonical.hash) === hash(final.hash) && number(canonical.number) === number(final.number),
        'Finalized block is no longer canonical. Check again.')
      state = 'finalized'
    }
    if (!success) {
      const failureFinal = state === 'finalized'
      return result(item, 'failed', failureFinal ? 'Finalized revert. No transfer.' :
        'The transaction reverted. Awaiting finality.', {...details, failureFinal})
    }
    return result(item, state, undefined, details)
  }

  async function status(raw, expectedTo, expectedFrom) {
    const item = inspect(raw, expectedTo, expectedFrom)
    try {
      await validateNetwork()
      return await lookup(item)
    } catch (err) {
      return result(item, 'unknown', err.message)
    }
  }

  async function submit(raw, expectedTo, expectedFrom) {
    check(expectedTo, 'Confirm the receiving wallet first.')
    const item = inspect(raw, expectedTo, expectedFrom)
    let acknowledged = false
    try {
      await validateNetwork()
      const prior = await lookup(item)
      if (prior.state !== 'unknown') return prior
    } catch (err) {
      return result(item, 'unknown', err.message)
    }

    let error
    try {
      const response = await rpc('eth_sendRawTransaction', [item.raw])
      check(hash(response) === item.hash, 'The submitted hash differs from the local hash.')
      acknowledged = true
    } catch (err) {
      error = err
    }
    // A timeout may hide a successful submission. Never rebuild, re-sign or increment the nonce.
    try {
      const after = await lookup(item)
      if (after.state !== 'unknown') return after
      if (error?.refused) return result(item, 'refused', error.message)
    } catch (err) {
      return result(item, 'unknown', err.message)
    }
    return acknowledged ? result(item, 'pending', 'Hash acknowledged. Waiting for the network.') :
      result(item, 'unknown', error?.message || 'No evidence of submission yet. Check again.')
  }

  return Object.freeze({network, balances, prepare, inspect, sign, status, submit, feeCeiling})
}
