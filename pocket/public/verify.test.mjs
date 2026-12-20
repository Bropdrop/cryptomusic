// Real signatures over expired generated test terms. RPC responses in this file are synthetic.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Wallet,Signature,Transaction,toQuantity,id} from 'ethers'
import {abi,token,units,domain,read} from './read.mjs'
import {receiptInputs,verify} from './verify.mjs'
import {createRequest,authorize} from '../src/wire.js'
import {receipt} from '../src/checkout.js'

async function fixture() {
  const config={...domain,token}
  const payer=Wallet.createRandom(),merchant=Wallet.createRandom()
  const at=1700000000
  const request=await createRequest(config,merchant,at)
  const auth=await authorize(config,request,payer,at)
  const {v,r,s}=Signature.from(auth.signature)
  const data=abi.encodeFunctionData('receiveWithAuthorization',[
    auth.from,request.to,units,request.issuedAt-60,request.expiresAt,auth.nonce,v,r,s])
  const tx=Transaction.from(await merchant.signTransaction({type:2,chainId:84532,to:token,
    nonce:0,gasLimit:90000,maxPriorityFeePerGas:1,maxFeePerGas:1000,value:0n,data}))
  const doc=receipt({request,auth,submission:{hash:tx.hash,attempts:1},observations:[],reports:[],
    direction:'in',deliveries:1,attempts:[]})
  const origin={from:merchant.address,to:token,blockHash:id('fixture'),blockNumber:'0x8',transactionIndex:'0x0'}
  const transaction={...origin,chainId:'0x14a34',type:'0x2',nonce:'0x0',gas:toQuantity(tx.gasLimit),
    value:'0x0',maxPriorityFeePerGas:'0x1',maxFeePerGas:toQuantity(tx.maxFeePerGas),input:data,
    accessList:[],hash:tx.hash,r:tx.signature.r,s:tx.signature.s,yParity:toQuantity(tx.signature.yParity)}
  const event=(name,values,index)=>({...origin,address:token,transactionHash:tx.hash,removed:false,
    logIndex:toQuantity(index),...abi.encodeEventLog(abi.getEvent(name),values)})
  const inclusion={...origin,transactionHash:tx.hash,status:'0x1',gasUsed:'0x9000',
    effectiveGasPrice:'0x40',l1Fee:'0x50',logs:[
      event('AuthorizationUsed',[auth.from,auth.nonce],1),
      event('Transfer',[auth.from,merchant.address,units],2)
    ]}
  const block={hash:origin.blockHash,number:'0x8',timestamp:toQuantity(at+1),transactions:[tx.hash]}
  const fake={inclusion,transaction,block,finalized:{hash:id('finalized'),number:'0x9'},latest:{number:'0xa'}}
  const rpc=async (method,params)=>{
    switch(method) {
      case 'eth_chainId': return '0x14a34'
      case 'eth_getTransactionByHash':return fake.transaction
      case 'eth_getTransactionReceipt':return fake.inclusion
      case 'eth_getBlockByNumber':
        if(params[0]==='0x8')return block
        if(params[0]==='0x9')return {hash:id('finalized'),number:'0x9'}
        return fake[params[0]]
      case 'eth_call':{
        const query=abi.parseTransaction({data:params[0].data})
        const used=params[1]==='0x8'
        const amount=query.args[0]===auth.from ? (used?4n:5n)*units : (used?units:0n)
        return abi.encodeFunctionResult(query.name,[query.name==='authorizationState'?used:amount])
      }
      default:throw Error('Unexpected query')
    }
  }
  return {doc,fake,rpc}
}

test('Rebuild the invoice and authorization from a Pocket Change receipt, independently of UI status',async()=>{
  const {doc,rpc}=await fixture()
  const result=await verify(...receiptInputs(doc),rpc)
  assert.equal(result.status,'finalized')
  assert.deepEqual(result.events,{authorizationUsed:1,transfer:2})
  assert.equal(result.balances.payerDelta,'-1000000')
  assert.equal(result.balances.merchantDelta,'1000000')
  assert.equal(result.signatures.payer,true)
  assert.equal(result.signatures.merchant,true)
  assert.equal(result.finalized.coversReceipt,true)
  const original=receiptInputs(doc)
  doc.stage='reported'
  assert.deepEqual(receiptInputs(doc),original)
  for(const fields of [{chainId:31337},{amountUnits:1},{invoice:'0x'+'23'.repeat(16)},
    {feePayer:'payer'},{token:doc.request.recipient}])
    assert.throws(()=>receiptInputs({...doc,request:{...doc.request,...fields}}))
  await assert.rejects(read('eth_sendRawTransaction',[]),/Read-only RPC/)
})

test('Finality needs canonical membership, exact indexed events and both signature identities',async()=>{
  const {doc,fake,rpc}=await fixture()
  const args=receiptInputs(doc)
  const status=async (...inputs)=>(await verify(...(inputs.length?inputs:args),rpc)).status
  for(const index of [0,3,4]) {
    const changed=[...args]
    changed[index]=id('another order')
    assert.equal(await status(...changed),'mismatch')
  }
  for(const mutation of [
    {removed:true},{blockHash:id('other block')},{address:doc.request.recipient},{data:'0x00'}
  ]) {
    const copy=fake.inclusion.logs[1]
    fake.inclusion.logs[1]={...copy,...mutation}
    assert.equal(await status(),'mismatch')
    fake.inclusion.logs[1]=copy
  }
  fake.inclusion.logs.push(fake.inclusion.logs[0])
  assert.equal(await status(),'mismatch')
  fake.inclusion.logs.pop()
  fake.block.transactions[0]=id('wrong tx')
  assert.equal(await status(),'mismatch')
  fake.block.transactions[0]=args[0]
  fake.finalized.hash=id('noncanonical')
  assert.equal(await status(),'mismatch')
  fake.finalized=null
  assert.equal(await status(),'confirmed')
  fake.latest.number='0x8'
  assert.equal(await status(),'included')
  fake.inclusion.status='0x0'
  fake.inclusion.logs=[]
  assert.equal(await status(),'reverted')
  fake.inclusion=null
  assert.equal(await status(),'pending')
  fake.transaction=null
  assert.equal(await status(),'unknown')
  assert.equal((await verify(...args,async()=>{throw Error('offline')})).status,'unavailable')
})
