// Independent historical check. No imports of the wallet, wire or envelope implementation.
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {concat,getAddress,hexlify,keccak256,Signature,TypedDataEncoder,verifyMessage,verifyTypedData} from 'ethers'

const path=fileURLToPath(new URL('observer.py',import.meta.url))
const domain={chainId:31337,name:'Cryptomusic Lab USD',version:'2',
  verifyingContract:'0x1000000000000000000000000000000000000001'}
const types={ReceiveWithAuthorization:[
  {name:'from',type:'address'},{name:'to',type:'address'},{name:'value',type:'uint256'},
  {name:'validAfter',type:'uint256'},{name:'validBefore',type:'uint256'},{name:'nonce',type:'bytes32'}
]}
const fields={payerKey:1974,merchantKey:1974,from:20,to:20,packet:4781,authorization:3470}
const hash=bytes=>createHash('sha3-256').update(bytes).digest('hex')
function check(ok) { if(!ok)throw Error('Invalid proof') }
function canonical(bytes) {
  const sig=Signature.from(hexlify(bytes))
  check(sig.isValid() && sig.serialized===hexlify(bytes))
  return sig
}

export function observe(input) {
  let body,record={}
  try {
    for(const [name,length] of Object.entries(fields)) {
      let value=input[name]
      if(typeof value==='string') {
        check(/^0x[a-fA-F0-9]+$/.test(value) && value.length===length*2+2)
        value=Buffer.from(value.slice(2),'hex')
      }
      check(value instanceof Uint8Array && value.length===length)
      record[name]=Buffer.from(value)
    }
    body=Buffer.from(JSON.stringify(Object.fromEntries(
      Object.entries(record).map(([name,bytes])=>[name,bytes.toString('hex')]))))
    const child=spawnSync('python3',['-B',path],{input:body,encoding:'utf8',maxBuffer:2048,timeout:15000})
    check(child.status===0)
    const report=JSON.parse(child.stdout)
    const {packet,authorization}=record
    check(report.verified===true && report.units===1_000_000 && report.chainId===31337 &&
      report.profile==='CM-PC-PQ-2' && report.packetSha3===hash(packet) &&
      report.authorizationSha3===hash(authorization))
    const from=getAddress(hexlify(record.from)), to=getAddress(hexlify(record.to))
    const order=packet.subarray(8,85)
    check(verifyMessage(order,canonical(packet.subarray(85,150)))===to)
    const requestId=keccak256(order)
    check(hexlify(authorization.subarray(44,76))===requestId)
    const nonce=keccak256(concat(['0x50430102',requestId,from]))
    const terms={from,to,value:1_000_000n,validAfter:order.readUInt32BE(68)-60,
      validBefore:order.readUInt32BE(72),nonce}
    check(verifyTypedData(domain,types,terms,canonical(authorization.subarray(96,161)))===from)
    return Object.freeze({verified:true,profile:'CM-PC-PQ-2',chainId:31337,units:1_000_000,
      packetSha3:hash(packet),authorizationSha3:hash(authorization),requestId,
      authorizationId:TypedDataEncoder.hash(domain,types,terms),
      scope:'Two ML-DSA-65 signatures, pinned identities, EIP-191 invoice and EIP-3009 payer signature'})
  } catch {
    throw Error('Independent CM-PC-PQ-2 verification unavailable or rejected')
  } finally {
    record.authorization?.fill(0)
    body?.fill(0)
  }
}
