// Read-only observer. Verify the transaction and balances independently from the wallet UI.
import assert from 'node:assert/strict'
import {Interface, getAddress} from 'ethers'

const token = '0x1000000000000000000000000000000000000001'
const abi = new Interface([
  'function balanceOf(address) view returns (uint256)',
  'function transfer(address,uint256) returns (bool)',
  'event Transfer(address indexed from, address indexed to, uint256 value)'
])

export function observer(origin,sender,receiver) {
  assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
  const read = async (method,...params) => {
    const response = await fetch(origin+'/rpc',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(5000)})
    const result = await response.json()
    if (!response.ok || result.error) throw new Error('Observer could not read '+method)
    return result.result
  }
  async function balance(address) {
    const data = abi.encodeFunctionData('balanceOf',[address])
    const units = await read('eth_call',{to:token,data},'latest')
    const gas = await read('eth_getBalance',address,'latest')
    const nonce = await read('eth_getTransactionCount',address,'latest')
    return {units:BigInt(units).toString(),wei:BigInt(gas).toString(),nonce:Number(nonce)}
  }
  async function snapshot() {
    assert.equal(Number(await read('eth_chainId')),31337)
    return {sender:await balance(sender), receiver:await balance(receiver)}
  }
  async function inspect(hash,before,after) {
    const transaction = await read('eth_getTransactionByHash',hash)
    const receipt = await read('eth_getTransactionReceipt',hash)
    assert.equal(transaction.hash,hash)
    assert.equal(receipt.transactionHash,hash)
    assert.equal(Number(receipt.status),1)
    const [included, finalized, head] = await Promise.all([
      read('eth_getBlockByNumber',receipt.blockNumber,false),
      read('eth_getBlockByNumber','finalized',false),read('eth_blockNumber')
    ])
    assert.equal(included.hash, receipt.blockHash)
    assert.equal(included.transactions[Number(receipt.transactionIndex)],hash)
    assert(Number(finalized.number) >= Number(receipt.blockNumber))
    assert(Number(head) >= Number(finalized.number))
    const canonical = await read('eth_getBlockByNumber',finalized.number,false)
    assert.equal(canonical.hash,finalized.hash)
    assert.equal(Number(transaction.chainId),31337)
    assert.equal(Number(transaction.type),2)
    assert.equal(BigInt(transaction.value),0n)
    assert.equal(getAddress(transaction.from),sender)
    assert.equal(getAddress(transaction.to),token)
    assert.equal(Number(transaction.nonce),before.sender.nonce)
    assert.equal(transaction.input,abi.encodeFunctionData('transfer',[receiver,1000000n]))
    const transfers = receipt.logs.filter(l=>getAddress(l.address) === token)
      .map(l=>abi.parseLog(l)).filter(l=>l?.name==='Transfer')
    assert.equal(transfers.length,1)
    assert.deepEqual([...transfers[0].args],[sender,receiver,1000000n])
    assert.equal(after.sender.nonce, before.sender.nonce+1)
    assert.equal(after.receiver.nonce,before.receiver.nonce)
    assert.equal(BigInt(before.sender.units)-BigInt(after.sender.units),1000000n)
    assert.equal(BigInt(after.receiver.units)-BigInt(before.receiver.units),1000000n)
    assert.equal(after.receiver.wei,before.receiver.wei)
    const fee = BigInt(receipt.gasUsed)*BigInt(receipt.effectiveGasPrice)
    const cap = BigInt(transaction.gas)*BigInt(transaction.maxFeePerGas)
    assert.equal(BigInt(before.sender.wei)-BigInt(after.sender.wei),fee)
    assert(fee > 0n && fee <= cap)
    return {hash,chain_id:31337,token,units:'1000000',sender,receiver,transfer_logs:1,
      tx_type:2,receipt_block:Number(receipt.blockNumber),receipt_block_hash:receipt.blockHash,
      finalized_block:Number(finalized.number),head:Number(head),confirmations:Number(head)-Number(receipt.blockNumber)+1,
      receipt_status:1,gas_used:Number(receipt.gasUsed),effective_gas_price_wei:BigInt(receipt.effectiveGasPrice).toString(),
      fee_wei:fee.toString(),max_fee_wei:cap.toString(),nonce:Number(transaction.nonce)}
  }
  return {snapshot,inspect,receipt:hash=>read('eth_getTransactionReceipt',hash)}
}
