// Built against the frozen PAY-001 implementation. See ../pack.mjs.
import { getBytes, getAddress, isHexString, ZeroAddress } from 'ethers'
import { networks, inspectTransfer } from '../../pay/src/chain.js'
import { encode, decode, MAX_BYTES, MAX_SECONDS } from '../../pay/src/sound.js'

export const profile = Object.freeze({
  name: 'CM-PAY-1', sampleRate: 44100, durationMs: 17820,
  maxSeconds: MAX_SECONDS, maxBytes: MAX_BYTES
})

// Track object provenance only. Weak references do not retain signed payments
// or remember captures. A host crossing a worker boundary must inspect again.
const verified = new WeakSet()
const statuses = new Set([
  'captured', 'submitted', 'included', 'confirmed', 'finalized', 'reverted', 'unknown'
])

// The wallet supplies a trusted record from its own history. Capture alone
// never establishes a submission or a change in the chain's execution state.
export function reviewCapture(payment, previous = null) {
  if (!verified.has(payment)) {
    throw new TypeError('Use a payment verified by this SDK instance.')
  }
  const key = payment.chainId + ':' + payment.hash.toLowerCase()
  if (previous === null) {
    return Object.freeze({key, repeated:false, status:'captured'})
  }
  if (typeof previous !== 'object' || Array.isArray(previous) ||
      !['chainId', 'hash', 'status'].every(field => Object.hasOwn(previous, field))) {
    throw new TypeError('Provide a trusted wallet record with chainId, hash and status.')
  }
  const {chainId, hash, status} = previous
  if (chainId !== payment.chainId || typeof hash !== 'string' ||
      hash.toLowerCase() !== payment.hash.toLowerCase() ||
      (Object.hasOwn(previous, 'key') && previous.key !== key)) {
    throw new RangeError('The wallet record belongs to a different transfer.')
  }
  if (!statuses.has(status)) throw new RangeError('Invalid wallet status.')
  return Object.freeze({key, repeated:true, status})
}

function participant(value, token) {
  if (!isHexString(value, 20)) throw new TypeError('Provide the full expected wallet address.')
  const address = getAddress(value)
  if (address === ZeroAddress || address === token) throw new RangeError('Invalid wallet address.')
  return address
}

export function createHandoff({network, sender, recipient}) {
  if (network !== 'local' && network !== 'base') {
    throw new RangeError('Select local rehearsal or Base Sepolia.')
  }
  const chain = networks[network]
  const from = participant(sender, chain.token)
  const to = participant(recipient, chain.token)
  if (from === to) throw new RangeError('The wallets must be different.')

  // Only a host wallet can choose to submit. Keep relayable bytes out of
  // ordinary object serialization. Each explicit read makes a fresh copy.
  function inspect(bytes) {
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > MAX_BYTES) {
      throw new RangeError('Provide up to 210 bytes of a signed test transfer.')
    }
    const {raw, gasLimit, maxFeePerGas, maxPriorityFeePerGas, ...summary} =
      inspectTransfer(chain, new Uint8Array(bytes), to, from)
    const payment = Object.freeze({
      ...summary, gasLimit: String(gasLimit), maxFeePerGas: String(maxFeePerGas),
      maxPriorityFeePerGas: String(maxPriorityFeePerGas),
      signedBytes: () => getBytes(raw)
    })
    verified.add(payment)
    return payment
  }

  function render(bytes) {
    const payment = inspect(bytes)
    return {payment, ...encode(payment.signedBytes())}
  }

  function receive(samples, rate) {
    if (!(samples instanceof Float32Array) || !Number.isInteger(rate) ||
        rate < 11000 || rate > 96000 || samples.length > rate * MAX_SECONDS) {
      throw new RangeError('Supply up to 25 seconds of mono Float32 PCM at 11000–96000 Hz.')
    }
    const bytes = decode(samples, rate)
    return bytes ? inspect(bytes) : null
  }

  return Object.freeze({inspect, render, receive})
}
