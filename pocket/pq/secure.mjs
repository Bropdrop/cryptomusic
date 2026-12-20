// CM-PC-PQ-2. Optional Node integration, explicitly selected. The test token
// still requires its exact EIP-3009 signature. No private material goes on wire.
import {
  createCipheriv,createDecipheriv,createHash,createPublicKey,decapsulate,
  encapsulate,generateKeyPairSync,hkdfSync,randomBytes,sign,verify
} from 'node:crypto'
import {getAddress,getBytes,hexlify,isHexString,ZeroAddress} from 'ethers'
import {parseRequest,parseAuthorization} from '../src/wire.js'

export const sizes=Object.freeze({identity:1974,signature:3309,kemKey:1206,
  kemCiphertext:1088,packet:4781,authorization:3470,envelope:4626})
const REQUEST=Buffer.from('PCPQ2REQ')
const PAYMENT=Buffer.from('PCPQ2PAY')
const HANDOFF=Buffer.from('PCPQ2ENC')
const LABEL=Buffer.from('Cryptomusic/CM-PC-PQ-2/ML-KEM-768/HKDF-SHA384/AES-256-GCM\0','ascii')
const H=data=>createHash('sha3-256').update(data).digest()
const der=key=>key.export({format:'der',type:'spki'})
function check(ok,reason) { if(!ok) throw Error(reason) }
function fixed(input,length) {
  check(input instanceof Uint8Array && input.length===length,'Incorrect CM-PC-PQ-2 field length.')
  return Buffer.from(input)
}
function publicKey(encoded,type='ml-dsa-65') {
  const key=createPublicKey({key:encoded,format:'der',type:'spki'})
  check(key.asymmetricKeyType===type && der(key).equals(encoded),'Unexpected key type or encoding.')
  return key
}
function match(identity,expected) {
  check(identity?.privateKey?.asymmetricKeyType==='ml-dsa-65' &&
    fixed(identity.publicKey,sizes.identity).equals(expected) &&
    der(createPublicKey(identity.privateKey)).equals(expected),'Wrong enrolled ML-DSA signer.')
}
export function generateIdentity() {
  const {publicKey,privateKey}=generateKeyPairSync('ml-dsa-65')
  return Object.freeze({publicKey:der(publicKey),privateKey})
}

// The caller authenticates these pairings before checkout, outside either
// musical channel. Pin copies are never supplied by a packet parser.
export function enroll({from,to,payerKey,merchantKey}) {
  check(isHexString(from,20) && isHexString(to,20),'Full addresses required for enrollment.')
  from=getAddress(from)
  to=getAddress(to)
  check(from!==to && from!==ZeroAddress && to!==ZeroAddress,'Two distinct accounts required.')
  const a=fixed(payerKey,sizes.identity), b=fixed(merchantKey,sizes.identity)
  publicKey(a)
  publicKey(b)
  check(!a.equals(b),'Two distinct ML-DSA identities required.')
  return Object.freeze({from,to,get payerKey(){return Buffer.from(a)},get merchantKey(){return Buffer.from(b)}})
}

function same(record,parsed) {
  check(Object.entries(parsed).every(([key,v])=>record[key]===v),'Changed signed record.')
  return parsed
}
function inspect(config,pins,packet) {
  const p=fixed(packet,sizes.packet)
  check(p.subarray(0,8).equals(REQUEST) &&
    p.subarray(150,170).equals(getBytes(pins.from)) &&
    p.subarray(170,202).equals(H(pins.payerKey)) &&
    p.subarray(202,234).equals(H(pins.merchantKey)), 'Enrollment or profile mismatch.')
  check(verify(null,p.subarray(0,1472),publicKey(pins.merchantKey),p.subarray(1472)),
    'Merchant ML-DSA signature rejected.')
  const request=parseRequest(config,hexlify(p.subarray(8,150)))
  check(request.to===pins.to && request.token!==pins.from,'Request does not match enrollment.')
  const kem=publicKey(p.subarray(266,1472),'ml-kem-768')
  return {request,kem,digest:H(p)}
}

export function reviewRequest({config,pins,packet}) {
  return inspect(config,enroll(pins),packet).request
}

function withKey(secret,header,work) {
  let key
  try {
    key=Buffer.from(hkdfSync('sha384',secret,H(header),LABEL,32))
    return work(key)
  } finally {
    key?.fill(0)
    secret.fill(0)
  }
}

// Call only after exact approval in the wallet. The independent authorization
// digest commits to the complete signed request, challenge, KEM key and pins.
export function seal({config,pins,payer,packet,auth}) {
  const trusted=enroll(pins)
  match(payer,trusted.payerKey)
  const {request,kem,digest}=inspect(config,trusted,packet)
  const approved=same(auth,parseAuthorization(config,request,auth.hex))
  check(approved.from===trusted.from,'Payer address does not match enrollment.')
  const message=Buffer.concat([PAYMENT,digest,getBytes(approved.hex)])
  let plaintext
  try {
    plaintext=Buffer.concat([message,sign(null,message,payer.privateKey)])
    check(plaintext.length===sizes.authorization,'Invalid provider output.')
    const iv=randomBytes(12)
    const {ciphertext,sharedKey}=encapsulate(kem)
    const header=Buffer.concat([HANDOFF,digest,ciphertext,iv])
    return withKey(sharedKey,header,key=>{
      const cipher=createCipheriv('aes-256-gcm',key,iv,{authTagLength:16})
      cipher.setAAD(header)
      const out=Buffer.concat([header,cipher.update(plaintext),cipher.final(),cipher.getAuthTag()])
      check(out.length===sizes.envelope,'Invalid provider output.')
      return out
    })
  } finally {
    message.fill(0)
    plaintext?.fill(0)
  }
}

// The merchant adapter calls this gate before passing CM-PC-1 to checkout.
// It never accepts a bare EIP-3009 signature in this selected mode.
export function release({config,pins,packet,authorization}) {
  const trusted=enroll(pins)
  const {request,digest}=inspect(config,trusted,packet)
  const a=fixed(authorization,sizes.authorization)
  try {
    check(a.subarray(0,8).equals(PAYMENT) && a.subarray(8,40).equals(digest),
      'Payment belongs to a different request.')
    check(verify(null,a.subarray(0,161),publicKey(trusted.payerKey),a.subarray(161)),
      'Payer ML-DSA signature rejected.')
    const auth=parseAuthorization(config,request,hexlify(a.subarray(40,161)))
    check(auth.from===trusted.from,'Wrong payer.')
    return Object.freeze({request,auth})
  } finally {a.fill(0)}
}

// Holds only one fresh KEM private key in this closure. Valid duplicates return
// a copy of the same verified result. A new encapsulation needs a new session.
export function createRequest({config,pins,merchant,request}) {
  const trusted=enroll(pins)
  const network=Object.freeze({...config})
  match(merchant,trusted.merchantKey)
  const invoice=same(request,parseRequest(network,request.hex))
  check(invoice.to===trusted.to && invoice.token!==trusted.from,'Unexpected recipient or payer.')
  let {privateKey,publicKey}=generateKeyPairSync('ml-kem-768')
  const body=Buffer.concat([REQUEST,getBytes(invoice.hex),getBytes(trusted.from),
    H(trusted.payerKey),H(trusted.merchantKey),randomBytes(32),der(publicKey)])
  const signed=Buffer.concat([body,sign(null,body,merchant.privateKey)])
  check(signed.length===sizes.packet,'Invalid provider output.')
  const digest=H(signed)
  let closed=false, accepted
  function checked(plaintext) {
    const verified=release({config:network,pins:trusted,packet:signed,authorization:plaintext})
    return Object.freeze({...verified,authorization:Buffer.from(plaintext)})
  }
  function open(envelope) {
    check(!closed,'Handoff closed.')
    const e=fixed(envelope,sizes.envelope)
    if(accepted){
      check(accepted.digest.equals(H(e)),'A different envelope already completed this handoff.')
      return checked(accepted.plain)
    }
    let plain
    try {
      const header=e.subarray(0,1140)
      check(header.subarray(0,8).equals(HANDOFF) && header.subarray(8,40).equals(digest),'Wrong context.')
      const secret=decapsulate(privateKey,header.subarray(40,1128))
      withKey(secret,header,key=>{
        const decipher=createDecipheriv('aes-256-gcm',key,header.subarray(1128),{authTagLength:16})
        decipher.setAAD(header)
        decipher.setAuthTag(e.subarray(-16))
        plain=decipher.update(e.subarray(1140,-16))
        // Never expose or parse speculative plaintext before full tag verification.
        check(decipher.final().length===0,'Authentication failed.')
      })
      const result=checked(plain)
      accepted={digest:H(e),plain:Buffer.from(plain)}
      privateKey=null
      return result
    } catch {
      throw Error('CM-PC-PQ-2 handoff rejected.')
    } finally {plain?.fill(0)}
  }
  function close() {
    closed=true
    accepted?.plain.fill(0)
    accepted=null
    privateKey=null
  }
  return Object.freeze({get packet(){return Buffer.from(signed)},open,close})
}
