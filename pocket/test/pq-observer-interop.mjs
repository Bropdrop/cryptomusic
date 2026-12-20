// Optional cross-language software check. No broadcast, files or exported private keys.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import {getBytes,Wallet} from 'ethers'
import {createRequest as invoice,authorize} from '../src/wire.js'
import {generateIdentity,enroll,createRequest,reviewRequest,seal} from '../pq/secure.mjs'
import {observe} from '../pq/observer.mjs'

const config={name:'Cryptomusic Lab USD',chainId:31337,version:'2',
  token:'0x1000000000000000000000000000000000000001'}
test('Python and Node exchange new signed CM-PC-PQ-2 handoffs in both directions',async t=>{
  const path=fileURLToPath(new URL('pq-observer-interop.py',import.meta.url))
  const child=spawn(process.env.PYTHON||'python3',['-B',path],{stdio:['pipe','pipe','inherit'],timeout:20000})
  const closed=once(child,'close')
  t.after(()=>child.kill())
  let data=Buffer.alloc(0)
  const iter=child.stdout[Symbol.asyncIterator]()
  async function recv(size) {
    while(data.length<size) {
      const chunk=await iter.next()
      if(chunk.done)throw Error('Python peer failed. Check cryptography==50.0.0 and ML-DSA/ML-KEM support.')
      data=Buffer.concat([data,chunk.value])
    }
    const bytes=data.subarray(0,size)
    data=data.subarray(size)
    return bytes
  }

  const a=Wallet.createRandom(), b=Wallet.createRandom()
  const endpoints={from:a.address,to:b.address}
  const payer=generateIdentity()
  const first=await invoice(config,b)
  child.stdin.write(Buffer.concat([payer.publicKey,getBytes(a.address),getBytes(first.hex)]))
  const pins=enroll({...endpoints,payerKey:payer.publicKey,merchantKey:await recv(1974)})
  const packet=await recv(4781)
  const reviewed=reviewRequest({config,pins,packet})
  assert.equal(reviewed.id,first.id)
  const auth=await authorize(config,reviewed,a)
  child.stdin.write(seal({config,pins,packet,auth,payer}))
  const recovered=await recv(32)
  assert(recovered.equals(createHash('sha3-256').update(getBytes(auth.hex)).digest()))

  const merchant=generateIdentity()
  const reverse=enroll({...endpoints,payerKey:await recv(1974),merchantKey:merchant.publicKey})
  const second=await invoice(config,b)
  const session=createRequest({config,pins:reverse,merchant,request:second})
  t.after(()=>session.close())
  const approval=await authorize(config,second,a)
  child.stdin.end(Buffer.concat([merchant.publicKey,session.packet,getBytes(approval.hex)]))
  const opened=session.open(await recv(4626))
  try {
    assert.equal(opened.auth.id,approval.id)
    const result=observe({...reverse,packet:session.packet,authorization:opened.authorization})
    assert.equal(result.authorizationId,approval.id)
  } finally {opened.authorization.fill(0)}
  assert.equal((await closed)[0],0)
})
