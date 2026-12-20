// CM-PAY-PQ-EXP-1. Node evaluation only. No providers or signer.
// The public API deliberately accepts only the isolated rehearsal chain.
import {
  createCipheriv, createDecipheriv, createHash, createPublicKey, decapsulate,
  encapsulate, generateKeyPairSync, hkdfSync, randomBytes
} from 'node:crypto'
import {createHandoff} from '@cryptomusic/handoff'
import {encode,decode} from '../../pay/src/sound.js'

const domain = Buffer.from('CM-PAY-PQ-EXP-1/ML-KEM-768/HKDF-SHA256/AES-256-GCM\0')
const prefix = 0xa1
const hash = (...parts) => {
  const h = createHash('sha256')
  for (const part of parts) h.update(part)
  return h.digest()
}
function bytes(value, length) {
  if (!(value instanceof Uint8Array) || value.length!==length) throw Error('Invalid pairing data.')
  return Buffer.from(value)
}
function parties({sender,recipient}) {
  const adapter = createHandoff({network:'local',sender,recipient})
  return {adapter,context:Buffer.from([31337,sender.toLowerCase(),recipient.toLowerCase()].join('/'))}
}
function useKey(secret, pub, kem, context, operation) {
  let key
  try {
    const transcript = hash(domain, pub, kem, context)
    key = Buffer.from(hkdfSync('sha256',secret,transcript,domain,32))
    return operation(key, Buffer.concat([domain, transcript, Buffer.of(prefix)]))
  } finally {
    key?.fill(0)
    secret.fill(0)
  }
}

// The fingerprint must come from a trusted, independently verified channel.
// Anyone can encrypt to a public key. The signed transfer is checked as well.
export function seal(terms, signed, publicKey, trustedFingerprint) {
  const {adapter,context} = parties(terms)
  const pub = bytes(publicKey,1206)
  if (hash(pub).toString('hex')!==trustedFingerprint) throw Error('Pairing fingerprint mismatch.')
  const key = createPublicKey({key:pub,type:'spki',format:'der'})
  if (key.asymmetricKeyType!=='ml-kem-768' ||
      !key.export({type:'spki',format:'der'}).equals(pub)) throw Error('Unexpected key encoding.')
  if (!(signed instanceof Uint8Array) || signed.length>181) throw Error('Protected capacity is 181 bytes.')
  const payment = adapter.inspect(signed)
  const {ciphertext:setup,sharedKey} = encapsulate(key)
  return useKey(sharedKey,pub,setup,context,(key,aad)=>{
    const iv=randomBytes(12)
    const cipher=createCipheriv('aes-256-gcm',key,iv,{authTagLength:16})
    cipher.setAAD(aad)
    const data=payment.signedBytes()
    try {
      const packet=Buffer.concat([Buffer.of(prefix),iv,cipher.update(data),cipher.final(),cipher.getAuthTag()])
      return {setup:new Uint8Array(setup),...encode(packet)}
    } finally { data.fill(0) }
  })
}

// One ephemeral receiving key per exchange. After acceptance, discard the
// key reference and match only an identical authenticated envelope on replay.
export function prepareReceiver(terms) {
  const {adapter,context} = parties(terms)
  let {privateKey,publicKey} = generateKeyPairSync('ml-kem-768')
  const pub = publicKey.export({type:'spki',format:'der'})
  let accepted = null
  let closed = false
  function receive(pairing, samples, rate) {
    if (closed) throw Error('Pairing closed.')
    const setup=bytes(pairing,1088)
    if (!(samples instanceof Float32Array) || !Number.isInteger(rate) ||
        rate<11000 || rate>96000 || samples.length>25*rate) throw Error('Unsupported PCM input.')
    const packet=decode(samples,rate)
    if (!packet) return null
    const id=hash(setup,packet)
    if (accepted && accepted.id.equals(id)) return accepted.payment
    if (accepted || packet[0]!==prefix || packet.length<=29) throw Error('Protected handoff rejected.')
    try {
      const secret=decapsulate(privateKey,setup)
      const payment=useKey(secret,pub,setup,context,(key,aad)=>{
        const decipher=createDecipheriv('aes-256-gcm',key,packet.subarray(1,13),{authTagLength:16})
        decipher.setAAD(aad)
        decipher.setAuthTag(packet.subarray(-16))
        const plain=decipher.update(packet.subarray(13,-16))
        try {
          // GCM releases tentative bytes in update. Never parse them until final succeeds.
          if (decipher.final().length) throw Error()
          return adapter.inspect(plain)
        } finally { plain.fill(0) }
      })
      accepted={id,payment}
      privateKey=null
      return payment
    } catch { throw Error('Protected handoff rejected.') }
  }
  return Object.freeze({
    fingerprint:hash(pub).toString('hex'), publicKey:()=>new Uint8Array(pub), receive,
    close(){ closed=true; privateKey=null; accepted=null }
  })
}
