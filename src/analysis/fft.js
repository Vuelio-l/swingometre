// FFT radix-2 itérative, fenêtre de Hann, renvoie le spectre d'amplitude.
// Normalisation : une sinusoïde d'amplitude A centrée sur un bin donne un pic ≈ A.

export class SpectrumAnalyzer {
  constructor(size) {
    if (size < 2 || (size & (size - 1)) !== 0) {
      throw new Error(`La taille de FFT doit être une puissance de 2 (reçu ${size})`);
    }
    this.size = size;
    this.re = new Float64Array(size);
    this.im = new Float64Array(size);
    this.window = new Float64Array(size);
    for (let i = 0; i < size; i++) {
      this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
    }
    const bits = Math.log2(size);
    this.rev = new Uint32Array(size);
    for (let i = 0; i < size; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.cos = new Float64Array(size / 2);
    this.sin = new Float64Array(size / 2);
    for (let i = 0; i < size / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / size);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / size);
    }
    this.mag = new Float32Array(size / 2 + 1);
    this.norm = 4 / size;
  }

  /** Spectre d'amplitude des `size` échantillons de `buf` à partir de `start`. */
  magnitudes(buf, start = 0) {
    const { size, re, im, rev, window, cos, sin } = this;
    for (let i = 0; i < size; i++) {
      const j = rev[i];
      re[j] = buf[start + i] * window[i];
      im[j] = 0;
    }
    for (let len = 2; len <= size; len <<= 1) {
      const half = len >> 1;
      const step = size / len;
      for (let i = 0; i < size; i += len) {
        for (let k = 0; k < half; k++) {
          const wr = cos[k * step];
          const wi = sin[k * step];
          const a = i + k;
          const b = a + half;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
      }
    }
    const n = size / 2;
    for (let k = 0; k <= n; k++) this.mag[k] = Math.hypot(re[k], im[k]) * this.norm;
    return this.mag;
  }
}
