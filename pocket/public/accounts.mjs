// Isolated CLI demonstration profiles only. Never accept an imported account.
// Passphrases arrive on stdin from the operator's password manager, never argv.
import {readFileSync,mkdirSync,writeFileSync,existsSync,renameSync,openSync,fsyncSync,closeSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {resolve,join} from 'node:path'
import {deviceWallet} from '../src/wallet.js'
import {BASE,balance} from '../src/rail.js'
import {pathToFileURL} from 'node:url'
import http from 'node:http'

http.setGlobalProxyFromEnv?.()
process.umask(0o077)
export function profiles(dir,config=BASE){
  const file=role=>join(dir,role+'.json')
  const scope=role=>'pc1:series:'+config.chainId+':'+role
  const roles=['payer','merchant']
  function journal(role){
    const path=file(role)
    const read=()=>JSON.parse(readFileSync(path))
    async function update(change){
      const draft=read(),value=await change(draft)
      const tmp=path+'.'+randomUUID()
      const fd=openSync(tmp,'wx',0o600)
      try{writeFileSync(fd,JSON.stringify(draft));fsyncSync(fd)}finally{closeSync(fd)}
      renameSync(tmp,path)
      return value
    }
    return {read,update}
  }
  async function init(password){
    if(roles.some(role=>existsSync(file(role))))throw Error('A profile already exists. Never overwrite an unresolved order.')
    mkdirSync(dir,{recursive:true,mode:0o700})
    for(const role of roles) {
      const wallet=deviceWallet(config,scope(role))
      const vault=await wallet.create(password)
      wallet.lock()
      writeFileSync(file(role),JSON.stringify({vault,version:1,history:[],attempts:[],field:{},balance:null}),
        {flag:'wx',mode:0o600})
    }
  }
  async function snapshot(){
    const out={network:config.chainId===84532?'Base Sepolia':'Anvil',chainId:config.chainId,asset:config.chainId===84532?'native test USDC':'LAB-USDC',token:config.token,checkedUTC:new Date().toISOString()}
    for(const role of roles)out[role]=await balance(config,journal(role).read().vault.address)
    const complete=journal('payer').read().history.filter(r=>r.observations.at(-1)?.status==='finalized').length
    const remaining=Math.max(0,3-complete)
    return {...out,confirmedPayments:complete,remaining,payerHasTestTokens:BigInt(out.payer.units)>=BigInt(remaining)*1000000n,
      merchantHasTestGas:BigInt(out.merchant.wei)>0n}
  }
  async function select(role,password){
    const storage=journal(role)
    const wallet=deviceWallet(config,scope(role))
    await wallet.select(storage.read().vault,password)
    return {wallet,journal:storage}
  }
  return {init,select,snapshot}
}
export const secret=()=>{
  if(process.stdin.isTTY)throw Error('Pipe a unique disposable passphrase via stdin. See the setup guide.')
  const input=readFileSync(0)
  try{return input.toString().trim()}finally{input.fill(0)}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const [op,dir]=process.argv.slice(2)
  if(!dir||!['init','balance'].includes(op))throw Error('Use init or balance and a private directory path.')
  const pair=profiles(resolve(dir))
  if(op==='init')await pair.init(secret())
  console.log(JSON.stringify(await pair.snapshot(),null,2))
}
