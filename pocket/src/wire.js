// CM-PC-1. Three binary, versioned messages. No I/O or remote wallet discovery.
import {
  Signature, TypedDataEncoder, ZeroAddress, ZeroHash, concat, dataSlice, getAddress, getBytes,
  hexlify, isHexString, keccak256, randomBytes, toBeHex, verifyMessage, verifyTypedData
} from 'ethers'

const PREFIX = Object.freeze({request:'0x50430101', authorization:'0x50430102', status:'0x50430103'})
const LENGTH = Object.freeze({request:142, authorization:121, status:182})
const STATES = Object.freeze(['captured','unresolved','submitted','included','confirmed','finalized','failed'])
const AMOUNT = 1_000_000
const LIFETIME = 900
const SKEW = 60
const UNKNOWN_FEE = (1n << 96n) - 1n
const PROFILES = {
  31337: {token:'0x1000000000000000000000000000000000000001', name:'Cryptomusic Lab USD'},
  84532: {token:'0x036CbD53842c5426634e7929541eC2318f3dCF7e', name:'USDC'}
}
const TYPES = Object.freeze({
  ReceiveWithAuthorization: Object.freeze([
    {name:'from',type:'address'}, {name:'to',type:'address'}, {name:'value',type:'uint256'},
    {name:'validAfter',type:'uint256'}, {name:'validBefore',type:'uint256'}, {name:'nonce',type:'bytes32'}
  ].map(Object.freeze))
})
const seconds = () => Math.floor(Date.now()/1000)
const part = (packet,start,size) => dataSlice(packet, start, start+size)
const read = (packet,start,size) => Number(part(packet,start,size))
function check(ok, reason) {
  if (!ok) throw new Error(reason)
}
function timestamp(n) {
  check(Number.isSafeInteger(n) && n>SKEW && n<=0xffffffff,'Invalid timestamp. Check the device clock.')
  return n
}
function address(value) {
  check(isHexString(value,20), 'Expected a complete wallet address.')
  return getAddress(value)
}
function profile(config) {
  const {chainId,token,name,version} = config
  const pinned = PROFILES[chainId]
  check((chainId===84532 || chainId===31337) && address(token)===pinned.token &&
    name===pinned.name && version==='2', 'Unsupported network, token or signing domain.')
  return {chainId,verifyingContract:pinned.token,name,version}
}
function wallet(value,token,exclude) {
  const account = address(value)
  check(account!==ZeroAddress && account!==token && account!==exclude, 'Use two different test wallets.')
  return account
}
function unchanged(record,verified) {
  for (const key of Object.keys(verified)) {
    check(verified[key]===record[key], 'This record changed. Review the original signed details.')
  }
  return verified
}
export function kind(hex) {
  check(typeof hex==='string' && hex.length<=2+2*210 && isHexString(hex,true),'Invalid Pocket Change packet.')
  const type = Object.keys(PREFIX).find(k=>hex.slice(0,10).toLowerCase()===PREFIX[k])
  check(type && isHexString(hex,LENGTH[type]), 'Unknown Pocket Change version, message or length.')
  return type
}
function packet(hex,expected) {
  check(kind(hex)===expected, 'Expected a Pocket Change '+expected+' message.')
  const body = part(hex,0,LENGTH[expected]-65)
  const signature = part(hex,LENGTH[expected]-65,65)
  try {
    const parsed = Signature.from(signature)
    check(parsed.serialized===signature && parsed.isValid(), 'Invalid signature.')
  } catch { throw new Error('Invalid signature encoding.') }
  return {body,signature}
}
function verifyMerchant(body,signature,to) {
  let recovered
  try { recovered = verifyMessage(getBytes(body),signature) } catch {}
  check(recovered===to, 'Merchant signature does not match this request.')
}

// The merchant signs raw EIP-191 bytes. The address proves key control only.
export async function createRequest(config,signer,nowSec=seconds()) {
  const {chainId,verifyingContract:token} = profile(config)
  const to = wallet(signer.address,token)
  const issuedAt = timestamp(nowSec)
  const expiresAt = timestamp(issuedAt+LIFETIME)
  const body = concat([PREFIX.request, toBeHex(chainId,4), token, toBeHex(AMOUNT,4), to,
    randomBytes(16), toBeHex(issuedAt,4), toBeHex(expiresAt,4), '0x01'])
  const signature = await signer.signMessage(getBytes(body))
  return parseRequest(config,concat([body,signature]),nowSec)
}
export function parseRequest(config,hex,nowSec=seconds(),allowExpired=false) {
  const {chainId,verifyingContract:token} = profile(config)
  const {body,signature} = packet(hex,'request')
  check(read(body,4,4)===chainId && address(part(body,8,20))===token, 'This request uses a different network or token.')
  check(read(body,28,4)===AMOUNT && read(body,76,1)===1,'Only one test token with merchant-paid fees is supported.')
  const to = wallet(part(body,32,20),token)
  const invoice = part(body,52,16)
  const issuedAt = timestamp(read(body,68,4))
  const expiresAt = timestamp(read(body,72,4))
  check(BigInt(invoice)!==0n && expiresAt===issuedAt+LIFETIME,'Unsupported invoice or validity window.')
  verifyMerchant(body,signature,to)
  if (allowExpired!==true) {
    check(timestamp(nowSec)>issuedAt-SKEW,'This request starts in the future. Compare device clocks.')
    check(nowSec<expiresAt,'Request expired. Ask for a new request before signing.')
  }
  return Object.freeze({hex:hex.toLowerCase(),id:keccak256(body),to,chainId,token,
    amount:AMOUNT,invoice,issuedAt,expiresAt,feePayer:'merchant'})
}

// EIP-3009 identifies spends by authorizer and bytes32 nonce. Commit the complete
// request body and payer address in that nonce. The sender pays no gas.
function buildTyped(config,request,account) {
  const domain = Object.freeze(profile(config))
  const from = wallet(account,request.token,request.to)
  const nonce = keccak256(concat([PREFIX.authorization,request.id,from]))
  const value = Object.freeze({from,to:request.to,value:request.amount,
    validAfter:request.issuedAt-SKEW, validBefore:request.expiresAt, nonce})
  return Object.freeze({domain,types:TYPES,value})
}
export function typed(config,request,from) {
  return buildTyped(config,unchanged(request,parseRequest(config,request.hex,undefined,true)),from)
}
export async function authorize(config,request,signer,nowSec=seconds()) {
  const original = unchanged(request,parseRequest(config,request.hex,nowSec))
  const {domain,types,value} = buildTyped(config,original,signer.address)
  const signature = await signer.signTypedData(domain,types,value)
  const hex = concat([PREFIX.authorization,original.id,value.from,signature])
  return parseAuthorization(config,original,hex)
}
// A previously signed authorization can still require reconciliation after expiry.
export function parseAuthorization(config,request,hex) {
  const {body,signature} = packet(hex,'authorization')
  const {domain,types,value} = typed(config,request,part(body,36,20))
  check(part(body,4,32)===request.id,'This authorization belongs to another invoice.')
  let recovered
  try { recovered = verifyTypedData(domain,types,value,signature) } catch {}
  check(recovered===value.from,'The payer signature does not approve this request.')
  return Object.freeze({hex:hex.toLowerCase(),id:TypedDataEncoder.hash(domain,types,value),
    requestId:request.id, from:value.from,nonce:value.nonce,signature})
}

function fee(wei) {
  if (wei==null) return UNKNOWN_FEE
  check(typeof wei==='string' && /^(0|[1-9][0-9]{0,28})$/.test(wei) && BigInt(wei)<UNKNOWN_FEE,
    'Invalid merchant fee in wei.')
  return BigInt(wei)
}
export async function createStatus(config,request,auth,observation,signer,nowSec=seconds()) {
  const approved = unchanged(auth,parseAuthorization(config,request,auth.hex))
  check(address(signer.address)===request.to,'Only the recipient can issue this report.')
  const index = STATES.indexOf(observation.status)
  check(index!==-1,'Unknown merchant status.')
  const hash = observation.hash??ZeroHash
  check(isHexString(hash,32) && (observation.hash==null || BigInt(hash)!==0n), 'Invalid transaction hash.')
  const body = concat([PREFIX.status,request.id,approved.id,hash,toBeHex(timestamp(observation.observedAt??nowSec),4),
    toBeHex(index,1),toBeHex(fee(observation.feeWei),12)])
  reportFields(request,approved,body,nowSec)
  const signature = await signer.signMessage(getBytes(body))
  return parseStatus(config,request,approved,concat([body,signature]),nowSec)
}
function reportFields(request,auth,body,nowSec) {
  check(part(body,4,32)===request.id && part(body,36,32)===auth.id, 'This report belongs to another payment.')
  const tx = part(body,68,32)
  const hash = tx===ZeroHash?null:tx
  const observedAt = timestamp(read(body,100,4))
  const status = STATES[read(body,104,1)]
  const feeValue = BigInt(part(body,105,12))
  const feeWei = feeValue===UNKNOWN_FEE?null:feeValue.toString()
  check(status && observedAt>=request.issuedAt-SKEW && observedAt<=timestamp(nowSec)+SKEW, 'Invalid merchant observation.')
  check(status==='unresolved' || (status==='captured'?hash===null:hash!==null),
    'Transaction reference does not match the status.')
  check(feeWei==null || ['included','confirmed','finalized','failed'].includes(status),
    'Only mined transactions can report a fee.')
  return {status,hash,observedAt,feeWei}
}
export function parseStatus(config,request,auth,hex,nowSec=seconds()) {
  unchanged(auth,parseAuthorization(config,request,auth.hex))
  const {body,signature} = packet(hex,'status')
  const fields=reportFields(request,auth,body,nowSec)
  verifyMerchant(body,signature,request.to)
  return Object.freeze({hex:hex.toLowerCase(),id:keccak256(body),requestId:request.id,authorizationId:auth.id,
    ...fields})
}
