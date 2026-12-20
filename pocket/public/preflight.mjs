// Read-only Base Sepolia interoperability. Creates empty ephemeral accounts.
// No transaction is signed or broadcast. Typed signatures are confined to eth_call.
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {getAddress, id, Interface, keccak256, randomBytes, Signature,
  TypedDataEncoder, Wallet, hexlify, verifyTypedData} from 'ethers'
import {createRequest,authorize} from '../src/wire.js'
import {read,query,endpoint,submission,domain,types,token,units,abi} from './read.mjs'

const config = {...domain,token}
const sources = {
  base:'https://docs.base.org/get-started/connect-to-base',
  circle:'https://developers.circle.com/stablecoins/usdc-contract-addresses',
  funds:'https://docs.base.org/get-started/get-funds',
  faucet:'https://faucet.circle.com/',
  standard:'https://eips.ethereum.org/EIPS/eip-3009'
}
const evidence = {
  command:'node pocket/public/preflight.mjs',
  started:new Date().toISOString(),node:process.version,
  scope:'Read-only interoperability with two empty disposable EOAs. No public payment.',
  publicTransactionsSent:0,
  sourceSha256:Object.fromEntries(['preflight.mjs','read.mjs','../src/wire.js'].map(name=>
    [name,createHash('sha256').update(readFileSync(new URL(name,import.meta.url))).digest('hex')])),
  endpoint,submission,domain,token,amountUnits:String(units),sources
}

async function text(url) {
  const result=await fetch(url,{signal:AbortSignal.timeout(16000)})
  assert(result.ok)
  return (await result.text()).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')
}

async function docs() {
  const [base,circle,funds,faucet,standard]=await Promise.all(Object.values(sources).map(text))
  assert(base.includes(endpoint) && base.includes(submission) && base.includes('84532'))
  assert(circle.toLowerCase().includes('base sepolia '+token.toLowerCase()))
  assert(standard.includes('receiveWithAuthorization'))
  evidence.sourceChecks = {
    chainAndEndpoints:true,circleBaseSepoliaAddress:true,erc3009:true,
    publicFaucetListsBaseSepolia:faucet.includes('Base Sepolia'),
    recaptchaNotice:faucet.includes('reCAPTCHA'),
    baseListsCDPFaucet:funds.includes('Coinbase Developer Platform faucet')
  }
}

async function cors(url) {
  const origin='https://localhost:3443'
  const res=await fetch(url,{method:'OPTIONS',signal:AbortSignal.timeout(10000),redirect:'error',
    headers:{origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}})
  const allowed=res.headers.get('access-control-allow-origin')
  return {http:res.status,allowed,postWithContentType:res.ok&&[origin,'*'].includes(allowed)&&
    /POST/i.test(res.headers.get('access-control-allow-methods'))&&
    /content-type/i.test(res.headers.get('access-control-allow-headers'))}
}

async function identity(block) {
  const slot=id('org.zeppelinos.proxy.implementation')
  const word=await read('eth_getStorageAt',[token,slot,block])
  const implementation=getAddress('0x'+word.slice(-40))
  const code=await read('eth_getCode',[token,block])
  const implementationCode=await read('eth_getCode',[implementation,block])
  assert(code.length>2 && implementationCode.length>2)
  const fields={}
  for(const name of ['symbol','decimals','name','version','DOMAIN_SEPARATOR','RECEIVE_WITH_AUTHORIZATION_TYPEHASH'])
    fields[name]=String(await query(name,[],block))
  assert.equal(fields.symbol,'USDC')
  assert.equal(fields.decimals,'6')
  assert.equal(fields.name,domain.name)
  assert.equal(fields.version,domain.version)
  assert.equal(fields.DOMAIN_SEPARATOR,TypedDataEncoder.hashDomain(domain))
  assert.equal(fields.RECEIVE_WITH_AUTHORIZATION_TYPEHASH,
    id(TypedDataEncoder.from(types).encodeType('ReceiveWithAuthorization')))
  return {slot,implementation,proxyCodeHash:keccak256(code),implementationCodeHash:keccak256(implementationCode),...fields}
}
async function oracle(block) {
  const to='0x420000000000000000000000000000000000000F'
  const gas=new Interface([
    'function getL1FeeUpperBound(uint256) view returns (uint256)',
    'function getOperatorFee(uint256) view returns (uint256)'
  ])
  const result={to,scope:'Example oracle reads only. Excludes execution gas.'}
  for(const [method,input] of [['getL1FeeUpperBound',500],['getOperatorFee',120000]]) {
    const data=gas.encodeFunctionData(method,[input])
    const output=await read('eth_call',[{to,data},block])
    result[method]={input,wei:String(gas.decodeFunctionResult(method,output)[0])}
  }
  return result
}

async function simulation(head) {
  const payer=Wallet.createRandom(), merchant=Wallet.createRandom()
  const from=payer.address, to=merchant.address
  const at=Number(BigInt(head.timestamp))
  const request=await createRequest(config,merchant,at)
  const auth=await authorize(config,request,payer,at)
  const terms={from,to,value:units,validAfter:at-60,validBefore:at+900,nonce:auth.nonce}
  assert.equal(TypedDataEncoder.hash(domain,types,terms),auth.id)
  assert.equal(verifyTypedData(domain,types,terms,auth.signature),from)
  const result={payer:from,merchant:to,requestId:request.id,authorizationId:auth.id,
    signedAmountUnits:String(units),abiSelector:abi.getFunction('receiveWithAuthorization').selector}
  result.payerUnits=String(await query('balanceOf',[from],head.number))
  result.merchantETHWei=String(BigInt(await read('eth_getBalance',[to,head.number])))
  assert.equal(result.payerUnits,'0')
  assert.equal(result.merchantETHWei,'0')
  const call=async (message,signature,caller=to)=>{
    const {v,r,s}=Signature.from(signature)
    const data=abi.encodeFunctionData('receiveWithAuthorization',[
      from,to,message.value,message.validAfter,message.validBefore,message.nonce,v,r,s])
    return read('eth_call',[{from:caller,to:token,data},head.number])
  }
  // Same relay ABI as the checkout. A funded transfer is intentionally impossible.
  await assert.rejects(call(terms,auth.signature),/transfer amount exceeds balance/)
  result.oneUnitSimulation='transfer amount exceeds balance'
  await assert.rejects(call(terms,auth.signature,from),/caller must be the payee/)
  result.wrongSubmitter='caller must be the payee'
  // Only the ABI diagnostic uses zero value. This is not a checkout amount.
  const control={...terms,value:0n,nonce:hexlify(randomBytes(32))}
  const sig=await payer.signTypedData(domain,types,control)
  assert.equal(await call(control,sig),'0x')
  result.zeroValueControl='returndata 0x, success'
  await assert.rejects(call(control,auth.signature),/invalid signature/)
  result.signatureFromDifferentOrder='invalid signature'
  for (const nonce of [auth.nonce,control.nonce])
    assert.equal(await query('authorizationState',[from,nonce],'latest'),false)
  result.noncesRemainUnused=true
  return result
}

let stage='primary sources'
try {
  await docs()
  stage='HTTP options'
  evidence.options={reads:await cors(endpoint),submission:await cors(submission)}
  stage='chain'
  evidence.chain=Number(BigInt(await read('eth_chainId')))
  assert.equal(evidence.chain,domain.chainId)
  const head=await read('eth_getBlockByNumber',['latest',false])
  evidence.block={number:Number(BigInt(head.number)),hash:head.hash,utc:new Date(Number(BigInt(head.timestamp))*1000).toISOString()}
  stage='proxy and domain'
  evidence.contract=await identity(head.number)
  stage='fee oracles'
  evidence.oracle=await oracle(head.number)
  stage='authorization simulation'
  evidence.simulation=await simulation(head)
  stage='block continuity'
  assert.equal((await read('eth_getBlockByNumber',[head.number,false])).hash,head.hash)
  evidence.readOnlyChecks='passed'
} catch(error) {
  evidence.readOnlyChecks='incomplete'
  evidence.stage=stage
  // Redact unexpected errors which may embed raw calldata, signatures or request bodies.
  evidence.error=error.name==='AssertionError'?'Check did not match expectations':error.name
  process.exitCode=1
}
evidence.finished=new Date().toISOString()
console.log(JSON.stringify(evidence,null,2))
