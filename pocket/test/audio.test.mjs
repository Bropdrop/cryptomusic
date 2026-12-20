import test from 'node:test'
import assert from 'node:assert/strict'
import {getBytes,hexlify} from 'ethers'
import {decode} from '../../pay/src/sound.js'
import {parseQR,qrSvg,qrText,parseWav,wav} from '../src/transport.js'
import {parseAuthorization,parseRequest,parseStatus} from '../src/wire.js'
import {fixture,config} from './audio-fixture.mjs'

test('CM-PC-1 messages recover from PCM16 and self-contained QR on the same order',async()=>{
  const {request,authorization,status}=await fixture()
  const recovered=[]
  for (const msg of [request,authorization,status]) {
    const {samples,rate}=parseWav(await wav(msg.hex).arrayBuffer())
    assert.equal(samples.length,785862)
    assert.equal(rate,44100)
    const read=decode(samples,rate)
    assert(hexlify(read)===msg.hex)
    assert.deepEqual(read,parseQR(qrText(msg.hex)))
    assert.deepEqual(read,parseQR(qrText(getBytes(msg.hex))))
    recovered.push(hexlify(read))
  }
  const req=parseRequest(config,recovered[0])
  const approved=parseAuthorization(config,req,recovered[1])
  const reported=parseStatus(config,req,approved,recovered[2])
  assert.equal(reported.authorizationId,authorization.id)
  assert.equal(reported.requestId,request.id)
  assert.equal(reported.status,'captured')
  const second=await fixture()
  assert.throws(()=>parseAuthorization(config,second.request,recovered[1]))
  assert.throws(()=>parseStatus(config,second.request,second.authorization,recovered[2]))
})

test('Strict frame size and QR syntax. No URL, trailing bytes, padding or noncanonical Base64url',()=>{
  const max=Uint8Array.from({length:210},(_,i)=>255-i)
  assert.deepEqual(parseQR(qrText(max)),max)
  assert.match(qrSvg(max),/^<svg /)
  for(const bad of ['','PC1.','PC1.====','PC1.A','PC1.AB','PC1.AA=','PC1.+/','PC1.AA\n',
    'PC1.'+'A'.repeat(281),'http://example.test','PC0.AA',null]) assert.throws(()=>parseQR(bad),{code:'qr_error'})
  for(const bad of ['0xabc',null,new Uint8Array(0),new Uint8Array(211),'0x'+'ff'.repeat(211)]){
    assert.throws(()=>qrText(bad),{code:'packet_error'})
    assert.throws(()=>wav(bad),{code:'packet_error'})
  }
})
test('Malformed, compressed, long, padded and truncated audio cannot create a partial payment',async()=>{
  const valid=await wav(new Uint8Array(210).fill(1)).arrayBuffer()
  const mut=(offset,n)=>{const x=valid.slice();new DataView(x).setUint8(offset,n);return x}
  for(const bad of [valid.slice(0,-1),new ArrayBuffer(0),new ArrayBuffer(13*1024*1024),mut(0,0),
    mut(8,0),mut(16,255),mut(20,6),mut(22,8),mut(24,1),mut(32,7),mut(34,12),mut(40,1)]) {
    assert.throws(()=>parseWav(bad),{code:'file_error'})
  }
  const {samples,rate}=parseWav(valid)
  assert.equal(decode(samples.subarray(0,rate*14),rate),null)
  const other=parseWav(await wav(new Uint8Array(210).fill(2)).arrayBuffer())
  samples.set(other.samples.subarray(samples.length/2),samples.length/2)
  assert.equal(decode(samples,rate),null)
})
