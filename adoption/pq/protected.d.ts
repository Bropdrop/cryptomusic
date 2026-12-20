import type {Payment} from '@cryptomusic/handoff'
/** Strictly local chain 31337. Use a fresh authenticated pairing each time. */
export type Parties = Readonly<{sender: string, recipient: string}>
export declare function prepareReceiver(terms: Parties): Readonly<{
  fingerprint: string
  publicKey(): Uint8Array
  receive(setup: Uint8Array, samples: Float32Array, rate: number): Payment | null
  close(): void
}>
export declare function seal(terms: Parties, signed: Uint8Array, publicKey: Uint8Array,
  trustedFingerprint: string): {setup: Uint8Array, samples: Float32Array, rate: number}
