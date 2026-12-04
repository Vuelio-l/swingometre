// Extraction de descripteurs audio, trame par trame (~86 trames/s).
//  - flux spectral (attaques) global, graves, médiums, aigus ;
//  - chroma (12 classes de hauteur) pour l'harmonie, une trame sur quatre ;
//  - énergie RMS.

import { SpectrumAnalyzer } from './fft.js';

/** Taille de saut : 512 échantillons à 44,1/48 kHz, 256 à 22,05 kHz. */
export function hopSizeFor(sampleRate) {
  return 2 ** Math.round(Math.log2(sampleRate * 0.0116));
}

const GAMMA = 1000; // compression log : log1p(GAMMA * amplitude)

export class FeatureExtractor {
  constructor(sampleRate) {
    this.sr = sampleRate;
    this.hop = hopSizeFor(sampleRate);
    this.fluxN = this.hop * 4;
    this.chromaN = this.hop * 16;
    this.chromaEvery = 4;
    this.frameRate = sampleRate / this.hop;
    this.hist = new Float32Array(this.chromaN);
    this.pending = new Float32Array(this.hop);
    this.pendingN = 0;
    this.samplesIn = 0;
    this.frameIndex = 0;
    this.fluxFFT = new SpectrumAnalyzer(this.fluxN);
    this.chromaFFT = new SpectrumAnalyzer(this.chromaN);
    this.prevBands = null;
    this.lastChroma = new Float32Array(12);
    this._buildBands();
    this._buildChromaMap();
  }

  _buildBands() {
    const binHz = this.sr / this.fluxN;
    const fMax = Math.min(16000, (this.sr / 2) * 0.95);
    const nb = 36;
    const edges = [];
    for (let i = 0; i <= nb; i++) edges.push(30 * (fMax / 30) ** (i / nb));
    const bands = [];
    let lastHi = -1;
    for (let i = 0; i < nb; i++) {
      let lo = Math.max(Math.floor(edges[i] / binHz), lastHi + 1);
      let hi = Math.max(Math.floor(edges[i + 1] / binHz), lo);
      if (lo > this.fluxN / 2) break;
      hi = Math.min(hi, this.fluxN / 2);
      const centre = ((lo + hi) / 2) * binHz;
      bands.push({ lo, hi, centre });
      lastHi = hi;
    }
    this.bands = bands;
    this.bandLog = new Float32Array(bands.length);
    this.lowIdx = [];
    this.midIdx = [];
    this.highIdx = [];
    bands.forEach((b, i) => {
      if (b.centre < 200) this.lowIdx.push(i);
      else if (b.centre < 4000) this.midIdx.push(i);
      else this.highIdx.push(i);
    });
  }

  _buildChromaMap() {
    const binHz = this.sr / this.chromaN;
    const bins = [];
    const pcs = [];
    const weights = [];
    for (let k = 1; k <= this.chromaN / 2; k++) {
      const f = k * binHz;
      if (f < 65 || f > 2100) continue;
      const midi = 69 + 12 * Math.log2(f / 440);
      const nearest = Math.round(midi);
      const d = Math.abs(midi - nearest);
      const w = Math.cos(Math.PI * d) ** 2;
      if (w < 0.05) continue;
      bins.push(k);
      pcs.push(((nearest % 12) + 12) % 12);
      weights.push(w);
    }
    this.chromaBins = Int32Array.from(bins);
    this.chromaPcs = Int32Array.from(pcs);
    this.chromaW = Float32Array.from(weights);
  }

  /** Ajoute des échantillons mono ; appelle onFrame(frame) pour chaque trame complète. */
  push(samples, onFrame) {
    let i = 0;
    while (i < samples.length) {
      const take = Math.min(this.hop - this.pendingN, samples.length - i);
      this.pending.set(samples.subarray(i, i + take), this.pendingN);
      this.pendingN += take;
      i += take;
      if (this.pendingN === this.hop) {
        this.hist.copyWithin(0, this.hop);
        this.hist.set(this.pending, this.chromaN - this.hop);
        this.pendingN = 0;
        this.samplesIn += this.hop;
        onFrame(this._frame());
      }
    }
  }

  _frame() {
    const { hist, chromaN, fluxN, bands } = this;
    const mag = this.fluxFFT.magnitudes(hist, chromaN - fluxN);
    const bandLog = this.bandLog;
    for (let b = 0; b < bands.length; b++) {
      const { lo, hi } = bands[b];
      let e = 0;
      for (let k = lo; k <= hi; k++) e += mag[k] * mag[k];
      bandLog[b] = Math.log1p(GAMMA * Math.sqrt(e / (hi - lo + 1)));
    }
    let flux = 0;
    let low = 0;
    let mid = 0;
    let high = 0;
    if (this.prevBands) {
      const prev = this.prevBands;
      const diff = (b) => Math.max(0, bandLog[b] - prev[b]);
      for (let b = 0; b < bands.length; b++) flux += diff(b);
      flux /= bands.length;
      for (const b of this.lowIdx) low += diff(b);
      for (const b of this.midIdx) mid += diff(b);
      for (const b of this.highIdx) high += diff(b);
      low /= Math.max(1, this.lowIdx.length);
      mid /= Math.max(1, this.midIdx.length);
      high /= Math.max(1, this.highIdx.length);
    } else {
      this.prevBands = new Float32Array(bands.length);
    }
    this.prevBands.set(bandLog);

    let rms = 0;
    for (let k = chromaN - this.hop; k < chromaN; k++) rms += hist[k] * hist[k];
    rms = Math.sqrt(rms / this.hop);

    let chroma = null;
    if (this.frameIndex % this.chromaEvery === 0) {
      const cm = this.chromaFFT.magnitudes(hist, 0);
      chroma = new Float32Array(12);
      const { chromaBins, chromaPcs, chromaW } = this;
      for (let j = 0; j < chromaBins.length; j++) {
        chroma[chromaPcs[j]] += chromaW[j] * Math.log1p(GAMMA * cm[chromaBins[j]]);
      }
      this.lastChroma = chroma;
    }

    const index = this.frameIndex++;
    return {
      index,
      // Instant associé au flux : milieu de la fenêtre d'analyse.
      time: (this.samplesIn - fluxN / 2) / this.sr,
      chromaTime: (this.samplesIn - chromaN / 2) / this.sr,
      flux,
      low,
      mid,
      high,
      rms,
      chroma,
    };
  }
}
