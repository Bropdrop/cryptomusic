// Transport-independent transaction engine. All persistent changes go through
// a single durable commit under the wallet's cross-tab lock.
import {parseRequest,parseAuthorization,parseStatus,kind} from './wire.js'
const now=()=>Math.floor(Date.now()/1000)
const check=(ok,message)=>{if(!ok)throw Error(message)}
const fresh=()=>({version:1,history:[],attempts:[],field:{},balance:null})
export function browserJournal(scope){
  const name='pc1:'+scope
  function read(){
    const text=localStorage.getItem(name)
    const state=text?JSON.parse(text):fresh()
    check(state.version===1 && Array.isArray(state.history),'Unknown record version. Keep browser data intact.')
    return state
  }
  function update(change) {
    return navigator.locks.request(name,async()=>{
      const state=read()
      const value=await change(state)
      localStorage.setItem(name,JSON.stringify(state))
      return value
    })
  }
  return {name,read,update}
}
const record=(request,direction)=>({request,direction,created:Date.now(),auth:null,submission:null,
  attempts:[],reports:[],observations:[],deliveries:0})
export const latest=row=>row.observations.at(-1)
export const reported=row=>row.reports.at(-1)
export const txHash=row=>row.submission?.hash||reported(row)?.hash||row.reports.find(r=>r.hash)?.hash||null
const terminal=r=>['finalized','expired'].includes(latest(r)?.status)||!!latest(r)?.authorityUnusedAtExpiry
export function stage(r){
  if(r.cancelled)return 'cancelled'
  if(!r.auth) return now()>=r.request.expiresAt?'invoice expired':r.direction==='out'?'review':'requested'
  if(latest(r))return latest(r).status
  if(r.submission)return 'unresolved'
  if(reported(r))return 'reported'
  return r.direction==='out'?'signed':'captured'
}
const publicStatus=entry=>{
  if(!entry)return null
  const {id,status,hash,feeWei,observedAt,source,blockNumber,blockHash,l1FeeWei,confirmations,blockTimestamp}=entry
  return {id,status,hash,executionFeeWei:feeWei,observedAt,source:source?.split('?')[0],blockNumber,blockHash,l1FeeWei,confirmations,blockTimestamp}
}
export function receipt(row) {
  const {request:r,auth:a,submission:s}=row
  return {format:'CM-PC-1 receipt',testOnly:true,stage:stage(row),direction:row.direction,
    request:{id:r.id,invoice:r.invoice,chainId:r.chainId,token:r.token,recipient:r.to,
      amountUnits:r.amount,decimals:6,issuedAt:r.issuedAt,expiresAt:r.expiresAt,feePayer:r.feePayer},
    authorization:a?{id:a.id,from:a.from,nonce:a.nonce,validAfter:r.issuedAt-60,validBefore:r.expiresAt}:null,
    transactionHash:txHash(row),submission:s?{hash:s.hash,attempts:s.attempts,
      estimatedFeeWei:s.estimatedFeeWei,maxExecutionFeeWei:s.maxFeeWei}:null,
    merchantReported:row.reports.map(publicStatus),networkObservations:row.observations.map(publicStatus),
    provenance:latest(row)?.source==='broadcast response'?'submission attempt':latest(row)?'local network check':reported(row)?'merchant report only':'no settlement evidence',
    deliveryCount:row.deliveries,transportAttempts:row.attempts}
}
export function checkout({config,journal,wallet,rail}){
  const read=journal.read
  function find(s,id){
    const row=s.history.find(r=>r.request.id===id)
    check(row,'Open the original invoice in Activity.')
    return row
  }
  const row=id=>find(read(),id)
  const transact=fn=>journal.update(async s=>{
    check(wallet.address && s.vault.address===wallet.address,'Wallet locked or account changed.')
    const result=await fn(s)
    check(wallet.address===s.vault.address,'Wallet locked. Check Activity before continuing.')
    return result
  })
  const mutate=(id,fn)=>transact((s)=>fn(find(s,id),s))
  const attach=(r,channel)=>{
    if(channel)r.attempts.push(channel)
    r.deliveries++
    return r
  }
  async function issue(){
    return transact(async s=>{
      const r=record(await wallet.request(),'in')
      check(r.request.to===s.vault.address,'Wallet mismatch.')
      s.history.unshift(r)
      return r
    })
  }
  async function receive(hex,expected,id,channel){
    check(kind(hex)===expected,'Wrong message for this step. Check the other screen.')
    return transact(s=>{
      if(expected==='request'){
        const request=parseRequest(config,hex,undefined,true)
        check(request.to!==wallet.address,'Use a different wallet for payment.')
        let r=s.history.find(x=>x.request.id===request.id)
        if(!r){
          parseRequest(config,hex)
          r=record(request,'out')
          s.history.unshift(r)
        }
        return attach(r,channel)
      }
      const r=find(s,id)
      if(expected==='authorization'){
        check(r.direction==='in' && r.request.to===wallet.address,'Open the recipient wallet.')
        const a=parseAuthorization(config,r.request,hex)
        check(!r.auth || a.id===r.auth.id,'This invoice already has a different authorization.')
        r.auth??=a
      } else {
        check(r.auth && r.direction==='out' && r.auth.from===wallet.address,'Open the approved payment first.')
        const p=parseStatus(config,r.request,r.auth,hex)
        const prior=reported(r)
        check(p.observedAt<=now()+60,'Report is from the future. Check both clocks.')
        check(!txHash(r)||!p.hash||txHash(r)===p.hash,'The merchant sent a conflicting transaction reference.')
        if(!r.reports.some(h=>h.id===p.id)){
          check(!prior || p.observedAt>=prior.observedAt,'This report is older than the stored one.')
          check(!prior || !['finalized','failed'].includes(prior.status) || prior.status===p.status,
            'Conflicting merchant report. Check the network directly.')
          if(prior && p.observedAt===prior.observedAt){
            const order=['captured','submitted','included','confirmed','finalized']
            check(p.status==='unresolved'||prior.status==='unresolved'||p.status==='failed'||
              order.indexOf(p.status)>=order.indexOf(prior.status),'Outdated merchant report.')
          }
          r.reports.push(p)
        }
      }
      return attach(r,channel)
    })
  }
  function approve(id,reviewedHex){
    return mutate(id,async (r,s)=>{
      check(r.direction==='out' && !r.cancelled && r.request.hex===reviewedHex,
        'Request changed. Review the original invoice.')
      if(r.auth)return r
      check(!s.history.some(x=>x.direction==='out' && x.auth && !terminal(x)),
        'Another payment is still authorized. Check its status in Activity first.')
      const signed=await wallet.approve(r.request,id)
      const a=parseAuthorization(config,r.request,signed.hex)
      check(a.from===wallet.address,'Signer did not match the selected payer.')
      r.auth=a
      r.approvedAt=Date.now()
      return r
    })
  }
  function cancel(id){
    return mutate(id,r=>{
      check(!r.auth && r.direction==='out','A signed payment cannot be cancelled here.')
      r.cancelled=true
    })
  }
  async function quote(id){
    const r=row(id)
    check(r.direction==='in'&&r.auth&&!r.submission&&!terminal(r),'Check this authorization in Activity.')
    return rail.quote(config,r.request,r.auth)
  }
  // Persist exact signed transaction before ANY network send. Unknown delivery
  // can be retried only with those same bytes, including after process exit.
  async function submit(id,offer){
    const prepared=await mutate(id,async(r,s)=>{
      check(r.direction==='in' && r.auth && !terminal(r),'No active merchant authorization.')
      check(r.request.to===wallet.address,'Wrong merchant account.')
      if(r.submission) return null
      check(!s.history.some(x=>x.submission && !['finalized','failed'].includes(stage(x))),
        'Another submission may still use this account nonce. Reconcile it first.')
      check(offer,'Check the network fee again.')
      const tx=await wallet.prepare(r.request,r.auth,offer)
      r.submission={hash:tx.hash,raw:tx.raw,created:Date.now(),attempts:[],
        estimatedFeeWei:offer.estimatedFeeWei,maxFeeWei:offer.maxFeeWei}
      return tx
    })
    return prepared?send(id,false):reconcile(id)
  }
  async function send(id,retry){
    const job=await mutate(id,r=>{
      const s=r.submission
      check(s && !terminal(r) && !['included','confirmed','failed'].includes(stage(r)),
        'Check the existing transaction before retrying.')
      check(!retry || latest(r)?.status==='unresolved','Retry only an unresolved transaction.')
      check(now()<r.request.expiresAt,'This authorization window closed. Check settlement.')
      const attempt={id:crypto.randomUUID(),at:Date.now(),outcome:'unresolved'}
      s.attempts.push(attempt)
      return {attempt,raw:s.raw,hash:s.hash}
    })
    let accepted=false
    try {accepted=await rail.broadcast(config,{raw:job.raw,hash:job.hash})===job.hash} catch {}
    return journal.update(s=>{
      const r=find(s,id),sub=r.submission
      const at=sub.attempts.find(a=>a.id===job.attempt.id)
      at.outcome=accepted?'submitted':'unresolved'
      at.completed=Date.now()
      if(!latest(r)||latest(r).status==='unresolved') r.observations.push({
        status:at.outcome,hash:sub.hash,source:'broadcast response',observedAt:now(),feeWei:null})
      return r
    })
  }
  async function reconcile(id){
    const r=row(id), hash=txHash(r)
    check(r.auth,'No authorization to check yet.')
    if(terminal(r)&&!(r.submission&&latest(r)?.status==='expired'))return r
    let obs
    if(hash)obs=await rail.observe(config,r.request,r.auth,hash)
    if(!obs || ['unresolved','failed'].includes(obs.status)){
      const expired=await rail.expiryEvidence(config,r.request,r.auth).catch(()=>null)
      if(expired && obs?.status!=='failed')obs=expired
      if(expired && obs?.status==='failed')obs={...obs,authorityUnusedAtExpiry:expired}
    }
    check(obs,'No transaction reference yet. Ask for the latest report or check after expiry.')
    check(obs.status==='expired'||obs.hash===hash,'Wrong transaction reference.')
    return journal.update(s=>{
      const current=find(s,id)
      if((terminal(current)&&!(current.submission&&latest(current)?.status==='expired'&&obs.status==='failed')) || current.auth.id!==r.auth.id || txHash(current)!==hash)return current
      if(latest(current)?.observedAt>obs.observedAt)return current
      if(latest(current)?.status==='failed' && obs.status==='unresolved')return current
      current.observations.push(obs)
      return current
    })
  }
  function report(id){
    return mutate(id,async r=>{
      check(r.auth && r.direction==='in','The recipient must sign the report.')
      const evidence=latest(r)??{status:r.submission?'unresolved':'captured',hash:txHash(r)}
      check(evidence.status!=='expired','No debit confirmed. The payer can check expiry on reconnect.')
      const p=await wallet.report(r.request,r.auth,evidence)
      if(!r.reports.some(x=>x.id===p.id))r.reports.push(p)
      return p
    })
  }
  async function refreshBalance(){
    const address=wallet.address
    const b=await rail.balance(config,address)
    return transact(s=>{check(address===wallet.address,'Wallet changed.');s.balance={...b,at:Date.now()}})
  }
  return {read,row,issue,receive,approve,cancel,quote,submit,retry:id=>send(id,true),
    reconcile,report,refreshBalance}
}
