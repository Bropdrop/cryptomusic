export type HandoffOptions = {
  /** "base" means Base Sepolia only. */
  network: 'base' | 'local'
  sender: string
  recipient: string
}
export type Payment = Readonly<{
  hash: string
  from: string
  to: string
  token: string
  chainId: 31337 | 84532
  amount: '1.000000'
  nonce: number
  gasLimit: string
  /** Integer wei per gas. */
  maxFeePerGas: string
  maxPriorityFeePerGas: string
  /** A new copy of a relayable signed transaction. Keep private. */
  signedBytes(): Uint8Array
}>
export type Handoff = Readonly<{
  inspect(signed: Uint8Array): Payment
  render(signed: Uint8Array): {payment: Payment, samples: Float32Array, rate: number}
  /** No valid frame gives null. A decoded but disallowed payment throws. */
  receive(samples: Float32Array, rate: number): Payment | null
}>
export declare const profile: Readonly<{
  name: 'CM-PAY-1', sampleRate: 44100, durationMs: 17820, maxSeconds: 25, maxBytes: 210
}>
export declare function createHandoff(options: HandoffOptions): Handoff
