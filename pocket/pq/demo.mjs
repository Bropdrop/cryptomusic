// CM-PC-PQ-2 research integration. Fixed, unforked Anvil only.
// Run with an optional new output directory to save ciphertext audio + JSON.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createHash, randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {connect} from 'node:net'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import {getBytes,hexlify} from 'ethers'
import qrcode from 'qrcode-generator'
import jsQR from 'jsqr'
import {checkout,receipt,stage} from '../src/checkout.js'
import {deviceWallet} from '../src/wallet.js'
import {parseQR,qrText} from '../src/transport.js'
import * as rail from '../src/rail.js'
import {createRequest,enroll,generateIdentity,release,reviewRequest,seal,sizes} from './secure.mjs'
import {encode,decode,profile} from './music.mjs'

const sha=b=>createHash('sha256').update(b).digest('hex')
const now=()=>new Date().toISOString()
const unpack=s=>Buffer.from(s,'base64')
const pack=b=>Buffer.from(b).toString('base64')
const tick=()=>performance.now()
const elapsed=t=>Math.round(10*(tick()-t))/10

// This deliberately temporary journal retains no keys or authorizations on disk.
// The ordinary PWA uses a durable journal and a separate transport profile.
async function client(config){
  const wallet=deviceWallet(config,'CM-PC-PQ-2 local demo')
  const vault=await wallet.create(randomBytes(24).toString('base64url'))
  let state={version:1,history:[],vault}
  const journal={
    read:()=>structuredClone(state),
    async update(change){
      const next=structuredClone(state)
      const result=await change(next)
      state=structuredClone(next)
      return result
    }
  }
  return {address:wallet.address,open:()=>checkout({config,wallet,journal,rail})}
}

function header(count){
  const b=Buffer.alloc(44)
  b.write('RIFF',0)
  b.writeUInt32LE(36+count*2,4)
  b.write('WAVEfmt ',8)
  b.writeUInt32LE(16,16)
  b.writeUInt16LE(1,20)
  b.writeUInt16LE(1,22)
  b.writeUInt32LE(48000,24)
  b.writeUInt32LE(96000,28)
  b.writeUInt16LE(2,32)
  b.writeUInt16LE(16,34)
  b.write('data',36)
  b.writeUInt32LE(count*2,40)
  return b
}
function recording(envelope){
  const {rate,samples}=encode(envelope)
  assert.equal(rate,48000)
  const pcm=Buffer.alloc(2*samples.length)
  for(let i=0;i<samples.length;i++)pcm.writeInt16LE(Math.round(32767*Math.min(1,Math.max(-1,samples[i]))),2*i)
  return Buffer.concat([header(samples.length),pcm])
}
function recover(wav){
  const count=(wav.length-44)/2
  assert(Number.isInteger(count)&&count>0&&count<=48000*60&&wav.subarray(0,44).equals(header(count)))
  const samples=new Float32Array(count)
  for(let i=0;i<count;i++)samples[i]=wav.readInt16LE(i*2+44)/32768
  const result=decode(samples,48000)
  assert(result?.length===sizes.envelope,'The WAV did not yield a complete envelope.')
  return Buffer.from(result)
}
function statusImage(hex){
  const qr=qrcode(0,'M')
  qr.addData(qrText(hex),'Byte')
  qr.make()
  const n=qr.getModuleCount(),side=(n+8)*5
  const rgba=Buffer.alloc(side*side*4,255)
  for(let row=0;row<n;row++)for(let col=0;col<n;col++)if(qr.isDark(row,col)){
    for(let y=0;y<5;y++)for(let x=0;x<5;x++){
      const pos=(((row+4)*5+y)*side+(col+4)*5+x)*4
      rgba.fill(0,pos,pos+3)
    }
  }
  return {side,rgba:pack(rgba)}
}

// Start a dedicated payer with Linux networking disabled before it generates
// any identity. Standard pipes carry the enrollment and explicit handoffs.
// The kernel restriction remains in place until this process exits.
const filter=String.raw`
import ctypes as c, os, sys
lib=c.CDLL("libseccomp.so.2")
lib.seccomp_init.restype=c.c_void_p
ctx=c.c_void_p(lib.seccomp_init(c.c_uint(0x7fff0000))) # allow by default
if not ctx: raise RuntimeError("seccomp init failed")
for call in (b"socket", b"connect"):
    nr=lib.seccomp_syscall_resolve_name(call)
    if nr<0 or lib.seccomp_rule_add(ctx,0x00050001,nr,0)!=0: raise RuntimeError("seccomp rule failed")
if lib.seccomp_load(ctx)!=0: raise RuntimeError("seccomp install failed")
os.execv(sys.argv[1],sys.argv[1:])
`
async function blocked(port){
  const socket=connect({host:'127.0.0.1',port})
  const code=await new Promise(resolve=>{
    socket.once('error',e=>resolve(e.code))
    socket.once('connect',()=>{socket.destroy(); resolve('CONNECTED')})
  })
  assert.equal(code,'EPERM','Payer must be unable to contact the live merchant RPC.')
  return {result:code,at:now()}
}
async function payerProcess(){
  const config=rail.LOCAL
  const payer=generateIdentity()
  const actor=await client(config)
  const app=actor.open()
  const lines=createInterface({input:process.stdin})[Symbol.asyncIterator]()
  const read=async()=>JSON.parse((await lines.next()).value)
  const send=obj=>process.stdout.write(JSON.stringify(obj)+'\n')
  const {port,to,key}=await read()
  const pins=enroll({from:actor.address,to,payerKey:payer.publicKey,merchantKey:unpack(key)})
  send({from:actor.address,key:pack(payer.publicKey),probe:await blocked(port)})
  const packet=unpack((await read()).packet)
  const request=reviewRequest({config,pins,packet})
  const row=await app.receive(request.hex,'request')
  assert.equal(stage(row),'review')
  send({id:request.id,to:request.to,amount:request.amount,at:now()})
  const decision=await read()
  assert(decision.approve===request.id)
  const signed=await app.approve(request.id,request.hex)
  const response=seal({config,pins,packet,payer,auth:signed.auth})
  // No order, ciphertext digest or expected symbols accompany the file.
  send({wav:pack(recording(response))})
  const {side,rgba}=await read()
  assert(Number.isInteger(side)&&side>0&&side<1024)
  const code=jsQR(new Uint8ClampedArray(unpack(rgba)),side,side)
  assert(code,'Status QR decode failed')
  const message=hexlify(parseQR(code.data))
  await app.receive(message,'status',request.id)
  const saved=receipt(actor.open().row(request.id))
  assert.equal(saved.stage,'reported')
  assert.equal(saved.networkObservations.length,0)
  send({saved,probe:await blocked(port),envelopeSha256:sha(response),statusBytes:getBytes(message).length})
}

function isolatedPayer(){
  const proc=spawn('python3',['-B','-c',filter,process.execPath,fileURLToPath(import.meta.url),'--payer'],{
    stdio:['pipe','pipe','pipe'],env:{PATH:process.env.PATH}})
  // Never forward child errors containing raw buffers, packets or keys.
  proc.stderr.resume()
  proc.stdin.on('error',()=>{})
  const exit=once(proc,'exit')
  const lines=createInterface({input:proc.stdout})[Symbol.asyncIterator]()
  async function exchange(message){
    proc.stdin.write(JSON.stringify(message)+'\n')
    const {value,done}=await lines.next()
    assert(!done,'Offline payer unavailable. Check libseccomp2, Node 24.22.3, Python 3 and CM-PC-PQ-2 prerequisites.')
    return JSON.parse(value)
  }
  return {exchange,close:()=>proc.kill(),finish:async()=>{
    proc.stdin.end()
    assert.equal((await exit)[0],0)
  }}
}

async function demo(dir){
  const {startLab}=await import('../lab/start.mjs')
  const {observe}=await import('./observer.mjs')
  const independent=await import('../test/journey/observe.mjs')
  const proof={
    profile:'CM-PC-PQ-2',newWork:true,started:now(),node:process.version,openssl:process.versions.openssl,
    scope:'Scripted local Anvil, ephemeral journals, isolated payer, signed request via pipe, digital PCM16 WAV and QR pixel return. No phones or public transactions.',
    authorization:'Dual signatures required by this merchant adapter. EIP-3009 and ECDSA only at the simulated token.',
    command:'node pocket/pq/demo.mjs [NEW_OUTPUT_DIRECTORY]',
    sourceSha256RelativeToDemo:{},ms:{}
  }
  for(const f of ['demo.mjs','secure.mjs','observer.mjs','observer.py','music.mjs',
    '../src/checkout.js','../src/rail.js','../src/wire.js','../src/wallet.js','../src/transport.js',
    '../test/journey/observe.mjs','../lab/start.mjs','../lab/Receive.sol','../../pay/lab/LabUSD.sol',
    '../../pay/src/sound.js','../package-lock.json']){
    proof.sourceSha256RelativeToDemo[f]=sha(readFileSync(new URL(f,import.meta.url)))
  }
  if(dir)mkdirSync(dir,{mode:0o700})
  const lab=await startLab()
  let broadcasts=0,session,child
  const server=createServer(async(req,res)=>{
    try {
      if(req.method!=='POST'||req.url!=='/pocket/rpc')return res.writeHead(404).end()
      let body=''
      for await(const part of req){
        body+=part
        if(body.length>16384)return res.writeHead(413).end()
      }
      const message=JSON.parse(body)
      if(message.method==='eth_sendRawTransaction')broadcasts++
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(await lab.rpc(message)))
    } catch {res.end()}
  }).listen(0,'127.0.0.1')
  try {
    await once(server,'listening')
    const port=server.address().port
    const origin='http://127.0.0.1:'+port
    const config={...lab.config,rpc:origin+'/pocket/rpc'}
    const actor=await client(config)
    const merchant=generateIdentity()
    let app=actor.open()
    const to=actor.address
    const begin=tick()
    child=isolatedPayer()
    const ready=await child.exchange({to,key:pack(merchant.publicKey),port})
    const from=ready.from
    const pins=enroll({from,to,payerKey:unpack(ready.key),merchantKey:merchant.publicKey})
    proof.ms.isolateAndEnroll=elapsed(begin)
    proof.enrollment={from,to,payerKeySha256:sha(pins.payerKey),merchantKeySha256:sha(pins.merchantKey)}
    await lab.fund(from)
    await lab.fund(to)
    const observer=independent.observer(origin,from,to)
    proof.before=await observer.snapshot()

    const issued=tick()
    const {request}=await app.issue()
    const id=request.id
    session=createRequest({config,pins,merchant,request})
    const packet=session.packet
    const reviewed=await child.exchange({packet:pack(packet)})
    assert(reviewed.id===id && reviewed.amount===1000000 && reviewed.to===to)
    proof.ms.issueAndReview=elapsed(issued)
    proof.request={id,issuedAt:request.issuedAt,reviewedAt:reviewed.at,bytes:packet.length,sha256:sha(packet)}
    const signing=tick()
    const wav=unpack((await child.exchange({approve:id})).wav)
    proof.ms.approveSignSealAndEncode=elapsed(signing)
    const filename=dir&&join(dir,'Pocket-PQ-2.wav')
    if(filename)writeFileSync(filename,wav,{flag:'wx',mode:0o600})
    const input=()=>filename?readFileSync(filename):Buffer.from(wav)
    const capture=tick()
    const encrypted=recover(input())
    proof.ms.decode=elapsed(capture)
    proof.music={profile:profile.id,format:'48 kHz mono PCM16',wavSha256:sha(wav),fileBytes:wav.length,
      seconds:(wav.length-44)/96000,envelopeBytes:encrypted.length,envelopeSha256:sha(encrypted)}
    // Negative controls must fail before any token authority reaches checkout.
    const damaged=Buffer.from(encrypted)
    damaged[damaged.length-1]^=1
    assert.throws(()=>session.open(damaged))
    const verification=tick()
    const opened=session.open(encrypted)
    const {authorization}=opened
    let accepted
    try {
      const invalid=Buffer.from(authorization)
      invalid[invalid.length-1]^=1
      assert.throws(()=>release({config,pins,packet,authorization:invalid}))
      invalid.fill(0)
      assert.throws(()=>release({config,pins,packet,authorization:getBytes(opened.auth.hex)}))
      assert(!app.row(id).auth && broadcasts===0)
      proof.negativeControls={badTagRejected:true,alteredMlDsaSignatureRejected:true,bareAuthorizationRejected:true}
      const verificationResult=await observe({payerKey:pins.payerKey,merchantKey:pins.merchantKey,
        from:Buffer.from(getBytes(from)),to:Buffer.from(getBytes(to)),packet,authorization})
      assert(verificationResult.verified && verificationResult.units===1000000 && verificationResult.chainId===31337)
      assert.equal(verificationResult.requestId,id)
      assert.equal(verificationResult.authorizationId,opened.auth.id)
      proof.independentSignatures={...verificationResult,authorizationBytes:authorization.length}
      accepted=release({config,pins,packet,authorization})
    } finally {authorization.fill(0)}
    await app.receive(accepted.auth.hex,'authorization',id)
    proof.ms.checkSignaturesAndRelease=elapsed(verification)
    assert.deepEqual(await observer.snapshot(),proof.before)
    assert.equal(stage(app.row(id)),'captured')
    const settlement=tick()
    const q=await app.quote(id)
    assert(q.merchant===to && q.authorizationId===accepted.auth.id)
    const submitted=await app.submit(id,q)
    assert.equal(stage(submitted),'submitted')
    const hash=submitted.submission.hash
    const final=await app.reconcile(id)
    assert.equal(stage(final),'finalized')
    proof.ms.merchantQuoteSubmitAndObserve=elapsed(settlement)
    const returning=tick()
    const status=await app.report(id)
    const image=statusImage(status.hex)
    const returned=await child.exchange(image)
    await child.finish()
    proof.ms.returnStatusQrAndStore=elapsed(returning)
    assert.equal(returned.envelopeSha256,proof.music.envelopeSha256)
    assert.equal(returned.saved.authorization.id,accepted.auth.id)
    assert.equal(returned.saved.transactionHash,hash)
    assert.equal(returned.saved.merchantReported[0].status,'finalized')
    proof.offline={kernel:'Linux seccomp denied socket and connect',beforeRequest:ready.probe,
      afterStatus:returned.probe,merchantReported:returned.saved,qrBytes:returned.statusBytes,
      qrSidePixels:image.side,exactEnvelope:true}

    // The signer's kernel restriction is irreversible. Re-open the redacted
    // receipt in this connected verifier with an independently parsed invoice.
    const order=independent.invoice(Buffer.from(getBytes(request.hex)),to)
    const expected=independent.approval(Buffer.from(getBytes(accepted.auth.hex)),order,from)
    assert.equal(expected.id,returned.saved.authorization.id)
    assert.equal(independent.status(Buffer.from(getBytes(status.hex)),order,expected,hash).id,status.id)
    proof.after=await observer.snapshot()
    proof.readback=await observer.inspect(returned.saved.transactionHash,expected,proof.before,proof.after)
    assert.equal(proof.readback.feeWei,returned.saved.merchantReported[0].executionFeeWei)

    app=actor.open()
    const duplicate=session.open(recover(input()))
    duplicate.authorization.fill(0)
    const repeated=await app.receive(duplicate.auth.hex,'authorization',id)
    assert(repeated.deliveries===2 && repeated.submission.hash===hash && stage(repeated)==='finalized')
    await assert.rejects(app.submit(id,q))
    assert.equal((await app.reconcile(id)).submission.hash,hash)
    assert.equal(broadcasts,1)
    assert.deepEqual(await observer.snapshot(),proof.after)
    proof.replay={sameWavDecoded:true,sameReceipt:true,sameBalancesAndNonces:true,deliveries:2,
      newSubmissionRejected:true,merchantBroadcasts:broadcasts}
    proof.completed=now()
    proof.passed=true
    if(dir)writeFileSync(join(dir,'demo.json'),JSON.stringify(proof,null,2)+'\n',{flag:'wx',mode:0o600})
    return proof
  } finally {
    session?.close()
    child?.close()
    server.close()
    server.closeAllConnections()
    await lab.close()
  }
}

if(process.argv[2]==='--payer') await payerProcess()
else if(process.argv[2]==='--inspect'){
  assert.equal(process.argv.length,5,'Usage: node pocket/pq/demo.mjs --inspect TRACK.wav demo.json')
  const wav=readFileSync(process.argv[3])
  const bytes=recover(wav)
  const evidence=JSON.parse(readFileSync(process.argv[4],'utf8'))
  assert.equal(evidence.profile,'CM-PC-PQ-2')
  assert.equal(evidence.music.profile,profile.id)
  assert.equal(evidence.music.wavSha256,sha(wav))
  assert.equal(evidence.music.envelopeSha256,sha(bytes))
  console.log(JSON.stringify({scope:'Transport digest only',profile:profile.id,
    wavBytes:wav.length,recoveredBytes:bytes.length,envelopeSha256:sha(bytes)}))
} else {
  assert(process.argv.length<=3,'Usage: node pocket/pq/demo.mjs [NEW_OUTPUT_DIRECTORY]')
  console.log(JSON.stringify(await demo(process.argv[2]),null,2))
}
