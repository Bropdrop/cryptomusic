// Receives only this test operator's private stdin and two bounded handoffs.
// No signer HTTP API. Launched through disconnect.py before a new invoice.
import {createInterface} from 'node:readline'
import {connect} from 'node:net'
import assert from 'node:assert/strict'
import {checkout,receipt} from '../src/checkout.js'
import {BASE,LOCAL} from '../src/rail.js'
import {profiles} from './accounts.mjs'
import {receive,wrap} from './paths.mjs'
const lines=createInterface({input:process.stdin})[Symbol.asyncIterator]()
const read=async()=>JSON.parse((await lines.next()).value)
const respond=value=>process.stdout.write(JSON.stringify(value)+'\n')
async function probe(){
  const socket=connect(9,'127.0.0.1')
  const result=await new Promise(resolve=>{
    socket.on('error',e=>resolve(e.code))
    socket.on('connect',()=>{socket.destroy();resolve('CONNECTED')})
  })
  assert(result==='EPERM')
  return {result,at:Date.now()}
}
const {dir,pass,local,merchant,route}=await read()
const config=local?LOCAL:BASE
const {wallet,journal}=await profiles(dir,config).select('payer',pass)
const payer=checkout({config,journal,wallet,rail:{}})
respond({payer:wallet.address,offline:await probe()})
const {request}=await receive(payer,await read(),'request')
assert(request.to===merchant && request.amount===1000000)
const {hex,...terms}=request
respond(terms)
const decision=await read()
assert(decision.confirm===request.id)
const {auth}=await payer.approve(request.id,hex)
respond(await wrap(auth,route.authorization))
const saved=await receive(payer,await read(),'status',request.id)
const proof=receipt(saved)
assert(proof.merchantReported.length>0)
wallet.lock()
respond({saved:proof,offline:await probe()})
process.exitCode=0
