// Keep the audio thread free of decoding, network access and persistent state.
// One transferable block every 43–46 ms. The output is intentionally silent.
class PaymentInput extends AudioWorkletProcessor {
  constructor() {
    super()
    this.block = new Float32Array(2048)
    this.used = 0
  }

  process(inputs) {
    const mono = inputs[0][0]
    if (mono) {
      for (let i = 0; i < mono.length; i++) {
        this.block[this.used++] = mono[i]
        if (this.used === this.block.length) {
          this.port.postMessage(this.block, [this.block.buffer])
          this.block = new Float32Array(2048)
          this.used = 0
        }
      }
    }
    return true
  }
}

registerProcessor('payment-input', PaymentInput)
