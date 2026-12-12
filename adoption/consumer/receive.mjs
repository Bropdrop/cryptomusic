// Run each listening window in a separate JS isolate. Its only inputs are the
// negotiated identities, network and mono samples. No expected payload or hash.
import {parentPort, workerData} from 'node:worker_threads'
import {createHandoff} from '@cryptomusic/handoff'

function listen({terms, samples, rate}) {
  const sdk = createHandoff(terms)
  let payment
  try {
    payment = sdk.receive(samples, rate)
  } catch {
    return {state: 'rejected'}
  }
  if (payment === null) return {state: 'no_signal'}
  const {hash, from, to, chainId, amount, nonce, token} = payment
  return {state: 'captured', hash, from, to, chainId, amount, nonce, token, bytes: payment.signedBytes()}
}

parentPort.postMessage(listen(workerData))
