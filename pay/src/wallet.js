import {Wallet, getAddress, getBytes, hexlify, ZeroAddress} from 'ethers'

const encoder=new TextEncoder()
const iterations=600000
const random=n=>crypto.getRandomValues(new Uint8Array(n))
const context=(scope,address)=>encoder.encode('Cryptomusic Pay v1/'+scope+'/'+address)

async function key(passphrase,salt){
  const base=await crypto.subtle.importKey('raw',encoder.encode(passphrase),'PBKDF2',false,['deriveKey'])
  return crypto.subtle.deriveKey({name:'PBKDF2',iterations,hash:'SHA-256',salt},base,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt'])
}

// Generate fresh, test-only keys. Never ingest an existing account, seed or mnemonic.
export async function generate(scope,passphrase){
  if(passphrase.trim().length<12)throw Error('Use a passphrase of at least 12 characters.')
  const salt=random(16),iv=random(12)
  const wallet=new Wallet(hexlify(random(32)))
  const {address}=wallet
  const packed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:context(scope,address)},
    await key(passphrase,salt),getBytes(wallet.privateKey))
  return {wallet,vault:{version:1,address,salt:hexlify(salt),iv:hexlify(iv),ciphertext:hexlify(new Uint8Array(packed))}}
}
export async function unlock(scope,vault,passphrase){
  try {
    if(vault.version!==1)throw Error()
    const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:getBytes(vault.iv),
      additionalData:context(scope,vault.address)},await key(passphrase,getBytes(vault.salt)),getBytes(vault.ciphertext))
    try{
      const wallet=new Wallet(hexlify(new Uint8Array(raw)))
      if(wallet.address!==vault.address)throw Error()
      return wallet
    } finally { new Uint8Array(raw).fill(0) }
  }catch{throw Error('Could not open this wallet. Check the passphrase and browser profile.')}
}
export function requestText(network,address){
  return 'ethereum:'+getAddress(network.token)+'@'+network.chainId+'/transfer?address='+getAddress(address)+'&uint256=1000000'
}
export function destination(text,network,owner){
  const input=text.trim()
  const m=/^ethereum:(0x[a-fA-F0-9]{40})@([0-9]+)\/transfer\?address=(0x[a-fA-F0-9]{40})&uint256=1000000$/.exec(input)
  try{
    if(m&&(getAddress(m[1])!==getAddress(network.token)||m[2]!==String(network.chainId)))throw Error()
    const raw=m?m[3]:input
    if(!/^0x[0-9a-fA-F]{40}$/.test(raw))throw Error()
    const address=getAddress(raw)
    if([getAddress(network.token),getAddress(owner),ZeroAddress].includes(address))throw Error()
    return address
  }catch{
    throw Error('Use a different wallet. Scan a matching 1-token request or paste the full recipient address.')
  }
}

// Updated as a single record under a same-origin Web Lock. No network or browser background sends.
export function storage(scope){
  const name='cm.pay.v1.'+scope
  function read(){
    const s=JSON.parse(localStorage.getItem(name)||'{"history":[]}')
    if(!Array.isArray(s.history))throw Error('Check this wallet’s local storage before continuing.')
    return s
  }
  async function update(change){
    return navigator.locks.request(name,async()=>{
      const s=read()
      const output=await change(s)
      localStorage.setItem(name,JSON.stringify(s))
      return output
    })
  }
  return {read,update}
}
export function pendingOutgoing(s){
  return s.history.find(row=>row.direction==='out'&&!row.final)
}
export async function signOnce(store,chain,quote,wallet){
  return store.update(async s=>{
    if(s.vault.address!==wallet.address)throw Error('Wallet changed. Unlock again.')
    if(pendingOutgoing(s)) throw Error('A signed payment is already saved. Return home and reopen it.')
    const raw=await chain.sign(quote,wallet)
    const tx=chain.inspect(raw,quote.to,wallet.address)
    const record={raw:tx.raw,hash:tx.hash,direction:'out',at:Date.now(),source:'wallet'}
    s.history.unshift(record)
    return record
  })
}
export async function keepCapture(store,chain,bytes,address,observation){
  const tx=chain.inspect(bytes,address)
  return store.update(s=>{
    if(s.vault.address!==address)throw Error('Wrong wallet.')
    const prev=s.history.find(row=>row.hash===tx.hash)
    if(prev){
      prev.replays=(prev.replays||0)+1
      prev.lastObservation=observation
      return {record:prev,repeat:true}
    }
    const record={raw:tx.raw,hash:tx.hash,direction:'in',at:Date.now(),...observation}
    s.history.unshift(record)
    return {record,repeat:false}
  })
}
