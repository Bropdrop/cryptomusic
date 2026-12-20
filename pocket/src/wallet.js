// Adapted from PAY-001. No key import, backup, or provider-wide approval.
import {Wallet, getBytes, hexlify} from 'ethers'
import {prepare} from './rail.js'
import * as wire from './wire.js'

const encoder=new TextEncoder()
const random=n=>crypto.getRandomValues(new Uint8Array(n))
const context=(scope,address)=>encoder.encode('Pocket Change/v1/'+scope+'/'+address)
async function key(passphrase,salt){
  const base=await crypto.subtle.importKey('raw',encoder.encode(passphrase),'PBKDF2',false,['deriveKey'])
  return crypto.subtle.deriveKey({name:'PBKDF2',iterations:600000,hash:'SHA-256',salt},base,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt'])
}

export function deviceWallet(config,scope) {
  let account
  const cryptoParams=(address,iv)=>({name:'AES-GCM',iv,additionalData:context(scope,address)})
  function unlocked() {
    if (!account) throw Error('Unlock this wallet to continue.')
    return account
  }
  return Object.freeze({
    capabilities:Object.freeze({type:'internal disposable EOA',network:config.chainId,
      offlineReceiveWithAuthorization:true,externalWallet:false,recovery:false}),
    get address(){return account?.address},
    lock(){account=null},
    async create(passphrase){
      if(passphrase.trim().length<12)throw Error('Use a test passphrase of at least 12 characters.')
      const salt=random(16),iv=random(12)
      const wallet=new Wallet(hexlify(random(32)))
      const {address}=wallet
      const packed=await crypto.subtle.encrypt(cryptoParams(address,iv),
        await key(passphrase,salt),getBytes(wallet.privateKey))
      account=wallet
      return {version:1,address,salt:hexlify(salt),iv:hexlify(iv),ciphertext:hexlify(new Uint8Array(packed))}
    },
    async select(vault,passphrase){
      account=null
      try {
        if(vault.version!==1) throw Error()
        const raw=await crypto.subtle.decrypt(cryptoParams(vault.address,getBytes(vault.iv)),
          await key(passphrase,getBytes(vault.salt)),getBytes(vault.ciphertext))
        try {
          const candidate=new Wallet(hexlify(new Uint8Array(raw)))
          if(candidate.address!==vault.address)throw Error()
          account=candidate
        } finally {new Uint8Array(raw).fill(0)}
        return account.address
      } catch {throw Error('Could not unlock this wallet. Check your passphrase.')}
    },
    request(){return wire.createRequest(config,unlocked())},
    approve(request,reviewId) {
      if(request.id!==reviewId) throw Error('Review the current invoice first.')
      return wire.authorize(config,request,unlocked())
    },
    prepare(request,auth,quote){return prepare(config,request,auth,unlocked(),quote)},
    report(request,auth,observation){return wire.createStatus(config,request,auth,observation,unlocked())}
  })
}
