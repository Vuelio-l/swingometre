// Extraction de descripteurs audio, trame par trame (~86 trames/s).
//  - flux spectral (attaques) global, graves, médiums, aigus ;
//  - chroma (12 classes de hauteur) pour l'harmonie, une trame sur quatre ;
//  - énergie RMS.
//
// Filtre anti-bruit (option `denoise`, pour le micro). Il agit sur l'analyse, pas sur
// un son réécouté, et n'ajoute aucun retard à l'affichage :
//  - plancher de bruit suivi bande par bande (minimum qui remonte lentement) puis
//    soustrait : souffle, ventilation, rumeur de fond ;
//  - attaques calculées sans les bandes sous 60 Hz : pas des danseurs, chocs sur le micro ;
//  - harmonie : on ne garde dans chaque case de fréquence que ce qui y reste quatre trames
//    de chroma de suite (~140 ms). Les notes tenues de l'orchestre restent ; les voix qui
//    glissent et les claquements disparaissent. La compression se fait par rapport au
//    niveau moyen récent : le résultat ne dépend pas du volume du micro.

import { SpectrumAnalyzer } from './fft.js';

/** Taille de saut : 512 échantillons à 44,1/48 kHz, 256 à 22,05 kHz. */
export function hopSizeFor(sampleRate) {
  return 2 ** Math.round(Math.log2(sampleRate * 0.0116));
}

const GAMMA = 1000; // compression log : log1p(GAMMA * amplitude)

/** Réglages du filtre anti-bruit (mesurés avec tools/noise-bench.js). */
export const DENOISE = {
  bandFloor: true, // soustraire le plancher de bruit des bandes d'attaque
  bandRiseDb: 4, // remontée du plancher des bandes d'attaque, dB/s
  bandKeep: 0.1, // part du signal toujours gardée après soustraction
  lowCutHz: 60, // bandes ignorées pour les attaques
  chromaRiseDb: 1.5, // remontée du plancher harmonique, dB/s
  chromaKeep: 0.15,
  chromaHold: 4, // durée minimale d'une note, en trames de chroma (~46 ms chacune)
  chromaGamma: GAMMA, // compression absolue, utilisée si chromaRel = 0
  chromaRel: 1, // compression relative au niveau moyen des 4 dernières secondes : indépendante du volume du micro
  chromaRefSec: 4,
};

export class FeatureExtractor {
  constructor(sampleRate, { denoise = false } = {}) {
    this.sr = sampleRate;
    this.denoise = denoise;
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
    const D = DENOISE;
    this.bandRise = 10 ** (D.bandRiseDb / 20 / this.frameRate);
    this.chromaRise = 10 ** (D.chromaRiseDb / 20 / (this.frameRate / this.chromaEvery));
    this.bandFloor = new Float32Array(this.bands.length);
    this.chromaFloor = new Float32Array(this.chromaBins.length);
    // Dernières trames de chroma nettoyées, pour le minimum glissant.
    this.chromaHold = Math.max(1, D.chromaHold | 0);
    this.chromaPast = Array.from({ length: this.chromaHold - 1 }, () => new Float32Array(this.chromaBins.length));
    this.chromaPastAt = 0;
    this.chromaRef = 0;
    this.chromaRefA = 1 / (D.chromaRefSec * (this.frameRate / this.chromaEvery));
    this.chromaClean = new Float32Array(this.chromaBins.length);
  }

  /** Soustrait un plancher de bruit suivi par « minimum qui remonte lentement ». */
  static clean(floor, i, x, rise, keep) {
    let f = floor[i];
    if (!(f > 0) || x < f) f = x;
    else f *= rise;
    floor[i] = f;
    return Math.max(x - f, keep * x);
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
    this.cleanIdx = [];
    bands.forEach((b, i) => {
      if (b.centre >= DENOISE.lowCutHz) this.cleanIdx.push(i);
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
      let amp = Math.sqrt(e / (hi - lo + 1));
      if (this.denoise && DENOISE.bandFloor) amp = FeatureExtractor.clean(this.bandFloor, b, amp, this.bandRise, DENOISE.bandKeep);
      bandLog[b] = Math.log1p(GAMMA * amp);
    }
    let flux = 0;
    let low = 0;
    let mid = 0;
    let high = 0;
    if (this.prevBands) {
      const prev = this.prevBands;
      const diff = (b) => Math.max(0, bandLog[b] - prev[b]);
      if (this.denoise) {
        for (const b of this.cleanIdx) flux += diff(b);
        flux /= Math.max(1, this.cleanIdx.length);
      } else {
        for (let b = 0; b < bands.length; b++) flux += diff(b);
        flux /= bands.length;
      }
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
      if (this.denoise) {
        const { chromaFloor, chromaRise, chromaPast, chromaClean: out } = this;
        const slot = chromaPast.length ? this.chromaPastAt++ % chromaPast.length : 0;
        let mean = 0;
        for (let j = 0; j < chromaBins.length; j++) {
          const c = FeatureExtractor.clean(chromaFloor, j, cm[chromaBins[j]], chromaRise, DENOISE.chromaKeep);
          let m = c;
          for (const past of chromaPast) if (past[j] < m) m = past[j];
          if (chromaPast.length) chromaPast[slot][j] = c;
          out[j] = m;
          mean += m;
        }
        mean /= chromaBins.length;
        this.chromaRef = this.chromaRef > 0 ? this.chromaRef + this.chromaRefA * (mean - this.chromaRef) : mean;
        const g = DENOISE.chromaRel > 0 ? DENOISE.chromaRel / Math.max(this.chromaRef, 1e-7) : DENOISE.chromaGamma;
        for (let j = 0; j < chromaBins.length; j++) chroma[chromaPcs[j]] += chromaW[j] * Math.log1p(g * out[j]);
      } else {
        for (let j = 0; j < chromaBins.length; j++) {
          chroma[chromaPcs[j]] += chromaW[j] * Math.log1p(GAMMA * cm[chromaBins[j]]);
        }
      }
      this.lastChroma = chroma;
    }

    const index = this.frameIndex++;
    return {
      index,
      // Instant associé au flux : milieu de la fenêtre d'analyse.
      time: (this.samplesIn - fluxN / 2) / this.sr,
      // Le minimum glissant du filtre retarde l'harmonie d'une demi-fenêtre : on le compense.
      chromaTime: (this.samplesIn - chromaN / 2 - (this.denoise ? ((this.chromaHold - 1) / 2) * this.chromaEvery * this.hop : 0)) / this.sr,
      flux,
      low,
      mid,
      high,
      rms,
      chroma,
    };
  }
}
