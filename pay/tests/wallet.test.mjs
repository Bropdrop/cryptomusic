import assert from 'node:assert/strict'
import test from 'node:test'
import {Wallet, ZeroAddress, getBytes} from 'ethers'
import {createChain, networks} from '../src/chain.js'
import {destination, generate, keepCapture, pendingOutgoing, requestText, signOnce, unlock} from '../src/wallet.js'

test('fresh encrypted wallet binds device record to mode, passphrase, and account',async()=>{
  const pass=Wallet.createRandom().address
  await assert.rejects(generate('lab','short'),/passphrase/)
  const {wallet,vault}=await generate('lab',pass)
  assert.equal(vault.address,wallet.address)
  const json=JSON.stringify(vault)
  assert(!json.includes(wallet.privateKey.slice(2))&&!json.includes(pass))
  assert.equal((await unlock('lab',JSON.parse(json),pass)).address,wallet.address)
  await assert.rejects(unlock('base',vault,pass))
  await assert.rejects(unlock('lab',vault,pass+'x'))
  await assert.rejects(unlock('lab',{...vault,address:Wallet.createRandom().address},pass))
  await assert.rejects(unlock('lab',{...vault,ciphertext:vault.ciphertext+'00'},pass))
})
test('manual address and strict transfer requests reject wrong networks, values and instructions',()=>{
  const owner=Wallet.createRandom().address, to=Wallet.createRandom().address
  for(const n of Object.values(networks)){
    const qr=requestText(n,to)
    assert.equal(destination(qr,n,owner),to)
    assert.equal(destination(to.toLowerCase(),n,owner),to)
    const other=n.chainId===31337?networks.base:networks.local
    for(const v of [owner,n.token,ZeroAddress,'eth:'+to,'https://example.org/',qr+'#notes',
      qr.replace('1000000','5000000'),qr+'&address='+to,requestText(other,to),qr.replace('/transfer','/approve'),
      qr.replace(n.token,owner),qr.replace('@'+n.chainId,'@1'),qr.replace('uint256=','value=')]){
      assert.throws(()=>destination(v,n,owner))
    }
  }
})
test('single pending outgoing, stored same-hash capture and wrong-recipient refusal',async()=>{
  const wallet=Wallet.createRandom()
  const chain=createChain('local')
  const receiver=Wallet.createRandom().address
  const raw=await wallet.signTransaction({type:2,chainId:31337,nonce:0,gasLimit:80000n,
    maxFeePerGas:1000000000n,maxPriorityFeePerGas:1000000n,to:networks.local.token,
    data:'0xa9059cbb'+receiver.slice(2).padStart(64,'0')+'f4240'.padStart(64,'0')})
  const memory=address=>({s:{vault:{address},history:[]},update(fn){return fn(this.s)}})
  const snd=memory(wallet.address),rx=memory(receiver)
  let signatures=0
  const issue=()=>signOnce(snd,{...chain,sign:async()=>{signatures++;return raw}},{to:receiver},wallet)
  const original=await issue()
  assert.equal(pendingOutgoing(snd.s).hash,original.hash)
  await assert.rejects(issue(),/already saved/)
  assert.equal(signatures,1)
  const first=await keepCapture(rx,chain,getBytes(raw),receiver,{source:'microphone'})
  const second=await keepCapture(rx,chain,getBytes(raw),receiver,{source:'file'})
  assert(!first.repeat&&second.repeat)
  assert.equal(rx.s.history.length,1)
  assert.equal(rx.s.history[0].replays,1)
  await assert.rejects(keepCapture(snd,chain,getBytes(raw),wallet.address,{}),/recipient/)
  assert.equal(snd.s.history.length,1)
  original.final=true
  assert.equal(pendingOutgoing(snd.s),undefined)
})
