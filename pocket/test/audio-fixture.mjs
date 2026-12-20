// Fresh isolated messages for digital transport measurements only. No tokens,
// public RPC, production accounts or saved signing material.
import { Wallet } from 'ethers'
import {createRequest,authorize,createStatus} from '../src/wire.js'
export const config={chainId:31337,token:'0x1000000000000000000000000000000000000001',name:'Cryptomusic Lab USD',version:'2'}
export async function fixture(timings={}) {
  let start=performance.now()
  function mark(step) {
    const now=performance.now()
    timings[step]=Math.round((now-start)*100)/100
    start=now
  }
  const merchant=Wallet.createRandom(), payer=Wallet.createRandom()
  mark('setup')
  const request=await createRequest(config,merchant)
  mark('request')
  const authorization=await authorize(config,request,payer)
  mark('authorization')
  const status=await createStatus(config,request,authorization,{status:'captured'},merchant)
  mark('status')
  return {request,authorization,status}
}
