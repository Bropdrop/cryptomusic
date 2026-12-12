// Transfer an ephemeral mono buffer about every 45 ms. The worklet has
// no playback output, persistent storage, networking or access to the DOM.
class MicInput extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Float32Array(2048);
    this.position = 0;
  }

  process(inputs) {
    const input = inputs[0][0];
    if (input) {
      for (let i = 0; i < input.length; i++) {
        this.frame[this.position++] = input[i];
        if (this.position === this.frame.length) {
          this.port.postMessage(this.frame, [this.frame.buffer]);
          this.frame = new Float32Array(2048);
          this.position = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('mic-input', MicInput);
