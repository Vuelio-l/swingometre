// Processeur audio : mélange en mono et envoie des blocs d'échantillons au fil principal.
// `frame` = numéro (horloge du contexte audio) du premier échantillon du bloc.

class TapProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 2048;
    this.buf = new Float32Array(this.size);
    this.n = 0;
    this.startFrame = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0) {
      const a = input[0];
      const b = input[1];
      for (let i = 0; i < a.length; i++) {
        if (this.n === 0) this.startFrame = currentFrame + i;
        this.buf[this.n++] = b ? 0.5 * (a[i] + b[i]) : a[i];
        if (this.n === this.size) {
          this.port.postMessage({ samples: this.buf, frame: this.startFrame }, [this.buf.buffer]);
          this.buf = new Float32Array(this.size);
          this.n = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('tap-processor', TapProcessor);
