// Descripteurs audio, trame par trame (une trame toutes les ~11,6 ms) :
//  - flux spectral : la force des attaques (toutes bandes, et dans les aigus seuls) ;
//  - chroma : l'énergie des 12 notes, pour l'harmonie (une trame sur quatre) ;
//  - énergie (RMS).
//
// Filtre anti-bruit (option `denoise`, pour le micro). Il agit sur l'analyse, pas sur le
// son, et n'ajoute aucun retard à l'affichage :
//  - un plancher de bruit est suivi dans chaque bande (minimum qui remonte lentement) puis
//    retiré : souffle, ventilation, rumeur de fond ;
//  - les attaques ignorent les bandes sous 60 Hz : pas des danseurs, chocs sur le micro ;
//  - harmonie : on ne garde d'une note que ce qui dure quatre trames de chroma (~140 ms).
//    Les accords tenus restent ; les voix qui glissent et les claquements disparaissent.
//    La compression est relative au niveau moyen récent : peu importe le volume du micro.

import { SpectrumAnalyzer } from './fft.js';

/** Taille de saut : 512 échantillons à 44,1/48 kHz, 256 à 22,05 kHz (~11,6 ms). */
export function hopSizeFor(sampleRate) {
  return 2 ** Math.round(Math.log2(sampleRate * 0.0116));
}

const GAMMA = 1000; // compression : log1p(GAMMA × amplitude)
const CHROMA_EVERY = 4; // une trame de chroma toutes les 4 trames

/** Réglages du filtre anti-bruit (mesurés sur des salles simulées). */
export const DENOISE = {
  bandRiseDb: 4, // vitesse de remontée du plancher des bandes d'attaque, dB/s
  bandKeep: 0.1, // part du signal toujours gardée après soustraction du plancher
  lowCutHz: 60, // bandes ignorées pour les attaques
  chromaRiseDb: 1.5, // remontée du plancher harmonique, dB/s
  chromaKeep: 0.15,
  chromaHold: 4, // durée minimale d'une note, en trames de chroma (~46 ms chacune)
  chromaRefSec: 4, // niveau de référence : moyenne des 4 dernières secondes
};

/** Retire un plancher de bruit suivi en « minimum qui remonte lentement ». */
function belowFloor(floor, i, x, rise, keep) {
  const f = floor[i] > 0 && x >= floor[i] ? floor[i] * rise : x;
  floor[i] = f;
  return Math.max(x - f, keep * x);
}

export class FeatureExtractor {
  constructor(sampleRate, { denoise = false } = {}) {
    this.sr = sampleRate;
    this.denoise = denoise;
    this.hop = hopSizeFor(sampleRate);
    this.fluxN = this.hop * 4; // fenêtre des attaques (~46 ms)
    this.chromaN = this.hop * 16; // fenêtre de l'harmonie (~186 ms)
    this.frameRate = sampleRate / this.hop;
    this.hist = new Float32Array(this.chromaN);
    this.pending = new Float32Array(this.hop);
    this.pendingN = 0;
    this.samplesIn = 0;
    this.frameIndex = 0;
    this.fluxFFT = new SpectrumAnalyzer(this.fluxN);
    this.chromaFFT = new SpectrumAnalyzer(this.chromaN);
    this._buildBands();
    this._buildChromaMap();

    // État du filtre anti-bruit.
    const chromaRate = this.frameRate / CHROMA_EVERY;
    this.bandRise = 10 ** (DENOISE.bandRiseDb / 20 / this.frameRate);
    this.chromaRise = 10 ** (DENOISE.chromaRiseDb / 20 / chromaRate);
    this.bandFloor = new Float32Array(this.bands.length);
    this.chromaFloor = new Float32Array(this.chromaBins.length);
    this.chromaPast = Array.from({ length: DENOISE.chromaHold - 1 }, () => new Float32Array(this.chromaBins.length));
    this.chromaPastAt = 0;
    this.chromaHeld = new Float32Array(this.chromaBins.length);
    this.chromaRef = 0;
    this.chromaRefA = 1 / (DENOISE.chromaRefSec * chromaRate);
  }

  /** 36 bandes de fréquence espacées en échelle log, de 30 Hz à 16 kHz. */
  _buildBands() {
    const binHz = this.sr / this.fluxN;
    const fMax = Math.min(16000, (this.sr / 2) * 0.95);
    const nb = 36;
    this.bands = [];
    let lastHi = -1;
    for (let i = 0; i < nb; i++) {
      const lo = Math.max(Math.floor((30 * (fMax / 30) ** (i / nb)) / binHz), lastHi + 1);
      if (lo > this.fluxN / 2) break;
      const hi = Math.min(Math.max(Math.floor((30 * (fMax / 30) ** ((i + 1) / nb)) / binHz), lo), this.fluxN / 2);
      this.bands.push({ lo, hi, centre: ((lo + hi) / 2) * binHz });
      lastHi = hi;
    }
    this.bandLog = new Float32Array(this.bands.length);
    this.prevBands = null;
    this.allBands = this.bands.map((_, i) => i);
    this.aboveLowCut = [];
    this.highBands = [];
    this.bands.forEach((b, i) => {
      if (b.centre >= DENOISE.lowCutHz) this.aboveLowCut.push(i);
      if (b.centre >= 4000) this.highBands.push(i);
    });
  }

  /** Cases de la FFT entre 65 Hz et 2,1 kHz, chacune rattachée à sa note la plus proche. */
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
      const w = Math.cos(Math.PI * Math.abs(midi - nearest)) ** 2;
      if (w < 0.05) continue;
      bins.push(k);
      pcs.push(((nearest % 12) + 12) % 12);
      weights.push(w);
    }
    this.chromaBins = Int32Array.from(bins);
    this.chromaPcs = Int32Array.from(pcs);
    this.chromaW = Float32Array.from(weights);
  }

  /** Ajoute des échantillons mono ; appelle onFrame(trame) pour chaque trame complète. */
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
    const { hist, chromaN, fluxN, hop } = this;
    const { flux, high } = this._attacks(this.fluxFFT.magnitudes(hist, chromaN - fluxN));
    let rms = 0;
    for (let k = chromaN - hop; k < chromaN; k++) rms += hist[k] * hist[k];
    const chroma = this.frameIndex % CHROMA_EVERY === 0 ? this._chroma(this.chromaFFT.magnitudes(hist, 0)) : null;
    // Le minimum glissant du filtre retarde l'harmonie d'une demi-durée de tenue : on le compense.
    const holdDelay = this.denoise ? ((DENOISE.chromaHold - 1) / 2) * CHROMA_EVERY * hop : 0;
    return {
      index: this.frameIndex++,
      time: (this.samplesIn - fluxN / 2) / this.sr, // milieu de la fenêtre des attaques
      chromaTime: (this.samplesIn - chromaN / 2 - holdDelay) / this.sr,
      flux,
      high,
      rms: Math.sqrt(rms / hop),
      chroma,
    };
  }

  /** Flux spectral : hausse moyenne du niveau (log) des bandes depuis la trame précédente. */
  _attacks(mag) {
    const { bands, bandLog } = this;
    for (let b = 0; b < bands.length; b++) {
      const { lo, hi } = bands[b];
      let e = 0;
      for (let k = lo; k <= hi; k++) e += mag[k] * mag[k];
      let amp = Math.sqrt(e / (hi - lo + 1));
      if (this.denoise) amp = belowFloor(this.bandFloor, b, amp, this.bandRise, DENOISE.bandKeep);
      bandLog[b] = Math.log1p(GAMMA * amp);
    }
    const prev = this.prevBands;
    if (!prev) {
      this.prevBands = Float32Array.from(bandLog);
      return { flux: 0, high: 0 };
    }
    const rise = (list) => {
      let s = 0;
      for (const b of list) s += Math.max(0, bandLog[b] - prev[b]);
      return s / Math.max(1, list.length);
    };
    const out = { flux: rise(this.denoise ? this.aboveLowCut : this.allBands), high: rise(this.highBands) };
    prev.set(bandLog);
    return out;
  }

  /** Énergie des 12 notes (compressée en log). */
  _chroma(cm) {
    const { chromaBins, chromaPcs, chromaW } = this;
    const chroma = new Float32Array(12);
    if (!this.denoise) {
      for (let j = 0; j < chromaBins.length; j++) chroma[chromaPcs[j]] += chromaW[j] * Math.log1p(GAMMA * cm[chromaBins[j]]);
      return chroma;
    }
    // Plancher retiré, puis minimum sur les dernières trames : seules les notes tenues restent.
    const { chromaPast, chromaHeld } = this;
    const slot = this.chromaPastAt++ % chromaPast.length;
    let mean = 0;
    for (let j = 0; j < chromaBins.length; j++) {
      const c = belowFloor(this.chromaFloor, j, cm[chromaBins[j]], this.chromaRise, DENOISE.chromaKeep);
      let m = c;
      for (const past of chromaPast) if (past[j] < m) m = past[j];
      chromaPast[slot][j] = c;
      chromaHeld[j] = m;
      mean += m;
    }
    mean /= chromaBins.length;
    this.chromaRef = this.chromaRef > 0 ? this.chromaRef + this.chromaRefA * (mean - this.chromaRef) : mean;
    const g = 1 / Math.max(this.chromaRef, 1e-7);
    for (let j = 0; j < chromaBins.length; j++) chroma[chromaPcs[j]] += chromaW[j] * Math.log1p(g * chromaHeld[j]);
    return chroma;
  }
}
