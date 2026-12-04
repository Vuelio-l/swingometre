// Estimation du tempo par autocorrélation de la courbe d'attaques.
// Le score d'une période τ cumule ses multiples (2τ, 4τ : la mesure à 4 temps)
// et un a priori doux centré sur les tempos de danse swing.

export class TempoEstimator {
  constructor(frameRate, opts = {}) {
    this.fr = frameRate;
    this.minBpm = opts.minBpm ?? 70;
    this.maxBpm = opts.maxBpm ?? 320;
    this.priorBpm = opts.priorBpm ?? 150;
    this.priorOctaves = opts.priorOctaves ?? 1.0;
    this.decay = opts.decay ?? 0.75;
    this.lagMin = Math.floor((frameRate * 60) / this.maxBpm);
    this.lagMax = Math.ceil((frameRate * 60) / this.minBpm);
    this.reset();
  }

  reset() {
    this.acc = null;
    this.period = null;
    this.bpm = null;
    this.confidence = 0;
  }

  /** env : courbe d'attaques chronologique (Float32Array). Renvoie {bpm, period, confidence} ou null. */
  update(env) {
    const { fr, lagMin, lagMax } = this;
    const n = env.length;
    if (n < fr * 4) return null;

    // Retire la moyenne locale (~0,5 s) et garde la partie positive.
    const w = Math.max(1, Math.round(0.25 * fr));
    const prefix = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + env[i];
    const x = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - w);
      const b = Math.min(n, i + w + 1);
      x[i] = Math.max(0, env[i] - (prefix[b] - prefix[a]) / (b - a));
    }

    const maxLag = Math.min(4 * lagMax + 2, n - Math.floor(2 * fr));
    const ac = new Float64Array(maxLag + 2);
    for (let l = 0; l <= maxLag; l++) {
      let s = 0;
      for (let i = l; i < n; i++) s += x[i] * x[i - l];
      ac[l] = s / (n - l);
    }
    if (ac[0] <= 1e-12) return null;
    for (let l = maxLag; l >= 0; l--) ac[l] /= ac[0];
    const peakAt = (l) => {
      const r = Math.round(l);
      if (r + 1 > maxLag) return 0;
      return Math.max(ac[r - 1], ac[r], ac[r + 1]);
    };

    const size = lagMax + 2;
    const score = new Float64Array(size);
    let top = 0;
    for (let t = lagMin; t <= lagMax; t++) {
      const s = ac[t] + 0.5 * peakAt(2 * t) + 0.25 * peakAt(4 * t);
      const bpm = (60 * fr) / t;
      const z = Math.log2(bpm / this.priorBpm) / this.priorOctaves;
      score[t] = Math.max(0, s) * Math.exp(-0.5 * z * z);
      if (score[t] > top) top = score[t];
    }
    if (top <= 0) return null;
    for (let t = lagMin; t <= lagMax; t++) score[t] /= top;

    if (!this.acc) {
      this.acc = score;
      this.accAc = new Float64Array(size);
      for (let t = 0; t < size; t++) this.accAc[t] = ac[t] ?? 0;
    } else {
      for (let t = 0; t < size; t++) {
        this.acc[t] = this.decay * this.acc[t] + (1 - this.decay) * score[t];
        this.accAc[t] = this.decay * this.accAc[t] + (1 - this.decay) * (ac[t] ?? 0);
      }
    }

    const acc = this.acc;
    let best = lagMin;
    for (let t = lagMin; t <= lagMax; t++) if (acc[t] > acc[best]) best = t;

    // Piège de l'octave : si la pulsation deux fois plus rapide est presque aussi forte,
    // c'est elle le vrai temps (en swing, les croches « ternaires » ne tombent pas à mi-temps).
    const half = Math.round(best / 2);
    if (half - 1 >= lagMin) {
      const peakNear = (c) => Math.max(this.accAc[c - 1], this.accAc[c], this.accAc[c + 1]);
      this.octaveRatio = peakNear(half) / Math.max(1e-9, peakNear(best));
      // Au-delà de 250 BPM (rare pour danser), il faut une pulsation rapide bien plus nette :
      // dans le bruit, les croches font souvent croire à un tempo double.
      const fastBpm = (60 * fr) / half;
      if (this.octaveRatio > (fastBpm > 250 ? 0.8 : 0.5)) {
        let h = half;
        for (const c of [half - 1, half + 1]) if (c >= lagMin && acc[c] > acc[h]) h = c;
        best = h;
      }
    }
    let period = best;
    if (best > lagMin && best < lagMax) {
      const a = acc[best - 1];
      const b = acc[best];
      const c = acc[best + 1];
      const den = a - 2 * b + c;
      if (den < 0) period = best + (0.5 * (a - c)) / den;
    }

    // Confiance : écart entre le meilleur pic et le meilleur concurrent hors voisinage.
    let rival = 0;
    let sum = 0;
    for (let t = lagMin; t <= lagMax; t++) {
      sum += acc[t];
      if (Math.abs(t - best) > Math.max(2, 0.08 * best) && acc[t] > rival) rival = acc[t];
    }
    const mean = sum / (lagMax - lagMin + 1);
    const peak = acc[best];
    const sharp = peak > 0 ? (peak - mean) / peak : 0;
    const margin = peak > 0 ? 1 - rival / peak : 0;
    this.confidence = Math.max(0, Math.min(1, 0.5 * sharp + 0.8 * margin));
    this.period = period;
    this.bpm = (60 * fr) / period;
    return { bpm: this.bpm, period, confidence: this.confidence };
  }
}
