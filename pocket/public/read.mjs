// Independent Base Sepolia observer. The RPC allowlist has no submission method.
import http from 'node:http'
import {Interface} from 'ethers'

http.setGlobalProxyFromEnv?.()
export const endpoint = 'https://sepolia.base.org'
export const submission = 'https://sepolia-sequencer.base.org'
export const token = '0x036CbD53842c5426634e7929541eC2318f3dCF7e'
export const domain = {chainId:84532, name:'USDC', version:'2', verifyingContract:token}
export const units = 1_000_000n
export const types = {ReceiveWithAuthorization:[
  {name:'from',type:'address'}, {name:'to',type:'address'}, {name:'value',type:'uint256'},
  {name:'validAfter',type:'uint256'}, {name:'validBefore',type:'uint256'}, {name:'nonce',type:'bytes32'}
]}
export const abi = new Interface([
  'function receiveWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)',
  'function authorizationState(address,bytes32) view returns(bool)',
  'function balanceOf(address) view returns(uint256)',
  'function name() view returns(string)',
  'function symbol() view returns(string)',
  'function decimals() view returns(uint8)',
  'function version() view returns(string)',
  'function DOMAIN_SEPARATOR() view returns(bytes32)',
  'function RECEIVE_WITH_AUTHORIZATION_TYPEHASH() view returns(bytes32)',
  'event AuthorizationUsed(address indexed authorizer,bytes32 indexed nonce)',
  'event Transfer(address indexed from,address indexed to,uint256 value)'
])

const methods = new Set(['eth_chainId','eth_getStorageAt','eth_getCode','eth_call',
  'eth_getTransactionReceipt','eth_getBlockByNumber','eth_getTransactionByHash','eth_getBalance'])
let seq = 0
export async function read(method,params=[]) {
  if(!methods.has(method)) throw Error('Read-only RPC.')
  const id=++seq
  const response=await fetch(endpoint,{
    method:'POST',signal:AbortSignal.timeout(14000),redirect:'error',cache:'no-store',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id,method,params})
  })
  if(!response.ok) throw Error('Public RPC unavailable.')
  const message=await response.json()
  if(message.id!==id || message.jsonrpc!=='2.0') throw Error('Invalid RPC response.')
  if(message.error) {
    // Keep only a known revert category. Never print RPC inputs or signatures.
    for (const reason of ['transfer amount exceeds balance','caller must be the payee',
      'invalid signature','authorization is expired']) {
      if(message.error.message?.toLowerCase().includes(reason)) throw Error(reason)
    }
    throw Error('RPC returned an error.')
  }
  if(!Object.hasOwn(message,'result')) throw Error('Missing RPC result.')
  return message.result
}

export async function query(method,args,block,rpc=read) {
  const data=abi.encodeFunctionData(method,args)
  const bytes=await rpc('eth_call',[{to:token,data},block])
  return abi.decodeFunctionResult(method,bytes)[0]
}
