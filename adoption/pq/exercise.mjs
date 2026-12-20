import assert from 'node:assert/strict'
import {getBytes,keccak256,Wallet,Interface} from 'ethers'
import {createHandoff,reviewCapture} from '@cryptomusic/handoff'
import {prepareReceiver,seal} from '@cryptomusic/handoff/experimental-pq'

export async function exercise(codec) {
  const {encode,decode}=await import(codec)
  const signer=Wallet.createRandom()
  const terms={sender:signer.address,recipient:Wallet.createRandom().address}
  const sdk=createHandoff({network:'local',...terms})
  const abi=new Interface(['function transfer(address,uint256)'])
  const transfer=nonce=>signer.signTransaction({chainId:31337,type:2,nonce,
    to:'0x1000000000000000000000000000000000000001',gasLimit:100000n,
    maxFeePerGas:3000000000n,maxPriorityFeePerGas:1000000000n,
    data:abi.encodeFunctionData('transfer',[terms.recipient,1000000n])})
  const signed=getBytes(await transfer(0))
  const receiver=prepareReceiver(terms)
  // The harness acts as the trusted test operator for the pairing data.
  const pub=receiver.publicKey(), fp=receiver.fingerprint
  const sealOnce=()=>seal(terms,signed,pub,fp)
  const {setup,samples,rate}=sealOnce()
  const packet=decode(samples,rate)
  assert.equal(packet.length,signed.length+29)
  assert.equal(packet[0],0xa1)
  assert.equal(setup.length,1088)
  assert.equal(pub.length,1206)
  const checks=[]
  function rejects(label,fn) {
    assert.throws(fn)
    checks.push(label)
  }
  const flip=(b,i)=>{const copy=b.slice();copy[i]^=1;return copy}
  rejects('different trusted fingerprint',()=>seal(terms,signed,pub,'0'.repeat(64)))
  rejects('wrong recipient before encryption',()=>seal({...terms,recipient:Wallet.createRandom().address},signed,pub,fp))
  const over=getBytes(await transfer(2**40))
  assert(over.length>181)
  sdk.inspect(over)
  rejects('valid signed input above protected capacity',()=>seal(terms,over,pub,fp))
  rejects('clear receiver rejects protected envelope',()=>sdk.receive(samples,rate))
  rejects('protected receiver rejects clear sample',()=>receiver.receive(setup,encode(signed).samples,rate))
  rejects('different encapsulation',()=>receiver.receive(flip(setup,22),samples,rate))
  rejects('truncated setup',()=>receiver.receive(setup.slice(1),samples,rate))
  const other=prepareReceiver(terms)
  rejects('different private key',()=>other.receive(setup,samples,rate))
  other.close()
  for (const [label,index] of [['version',0],['IV',1],['ciphertext',17],['tag',packet.length-1]]) {
    // Re-encode, so the changed packet has a *valid* transport CRC and FEC.
    const altered=encode(flip(packet,index))
    rejects('changed '+label,()=>receiver.receive(setup,altered.samples,rate))
  }
  const again=sealOnce()
  assert(!Buffer.from(again.setup).equals(setup))
  assert(!Buffer.from(decode(again.samples,rate)).equals(packet))
  const a=receiver.receive(setup,samples,rate)
  assert.equal(a.hash,keccak256(signed))
  assert(Buffer.from(a.signedBytes()).equals(signed))
  const b=receiver.receive(setup,samples,rate)
  const review=reviewCapture(b,{chainId:a.chainId,hash:a.hash,status:'captured'})
  assert.equal(review.repeated,true)
  assert.equal(review.status,'captured')
  rejects('different envelope on used receiver',()=>receiver.receive(again.setup,again.samples,rate))
  receiver.close()
  rejects('closed session',()=>receiver.receive(setup,samples,rate))
  return {signed_bytes:signed.length, public_key_der_bytes:pub.length, setup_bytes:setup.length,
    audio_payload_bytes:packet.length, audio_ms:1000*samples.length/rate, exact_recovery:true,
    independent_seals_differ:true, identical_capture_reopens_status:true,
    rejection_cases:checks, submitted:0}
}
