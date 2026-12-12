// Only PCM and its sample rate enter this worker. The caller checks the
// recovered bytes and separately decides whether to submit a transaction.
import {decode} from './sound.js'

self.onmessage = ({data: {samples, rate}}) => {
  try {
    self.postMessage({bytes: decode(samples, rate)})
  } catch {
    self.postMessage({error: true})
  }
}
