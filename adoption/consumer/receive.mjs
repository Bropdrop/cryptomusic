// Only identities, network and mono samples enter this fresh worker. The host
// cannot supply history until the decoder has verified a payment and derived its key.
import {parentPort, workerData} from 'node:worker_threads'
import {createHandoff, reviewCapture} from '@cryptomusic/handoff'

function listen({terms, samples, rate}) {
  const sdk = createHandoff(terms)
  let payment
  try {
    payment = sdk.receive(samples, rate)
  } catch {
    return parentPort.postMessage({state: 'rejected'})
  }
  if (payment === null) return parentPort.postMessage({state: 'no_signal'})

  const initial = reviewCapture(payment)
  parentPort.once('message', previous => {
    // The verified object stays in this SDK instance. Only a status record crosses back.
    const review = previous === null ? initial : reviewCapture(payment, previous)
    const {hash, from, to, chainId, amount, nonce, token} = payment
    parentPort.postMessage({
      state: 'captured', review, hash, from, to, chainId, amount, nonce, token, bytes: payment.signedBytes()
    })
  })
  parentPort.postMessage({state: 'lookup', key: initial.key})
}

listen(workerData)
