// Où est le « 1 » ? On accumule, pour chacune des 4 positions possibles dans la mesure :
//  - les accents aigus : en swing, la charleston ferme sur 2 et 4 ;
//  - la netteté de l'accord quand on découpe la musique en mesures commençant à cette
//    position : bien calées, les mesures contiennent un accord franc ; décalées, elles
//    mélangent deux accords voisins ;
//  - les changements d'harmonie, plus fréquents sur le 1 que sur le 3.

const mod = (a, n) => ((a % n) + n) % n;

export class MeterTracker {
  constructor({ decay = 0.993 } = {}) {
    this.decay = decay;
    this.reset();
  }

  reset() {
    this.hc = new Float64Array(4);
    this.hi = new Float64Array(4);
    this.w = new Float64Array(4);
    this.fit = new Float64Array(4);
    this.fw = new Float64Array(4);
    this.total = 0;
    this.current = null;
  }

  _decay(...arrays) {
    for (const a of arrays) for (let r = 0; r < 4; r++) a[r] *= this.decay;
  }

  /** i : index du temps ; hc : changement harmonique ; hi : accent aigu. */
  add(i, { hc, hi }) {
    this._decay(this.hc, this.hi, this.w);
    const r = mod(i, 4);
    this.hc[r] += hc;
    this.hi[r] += hi;
    this.w[r] += 1;
    this.total++;
  }

  /** start : index du premier temps d'une fenêtre de 4 temps ; fit : netteté de l'accord. */
  addBarFit(start, fit) {
    this._decay(this.fit, this.fw);
    const r = mod(start, 4);
    this.fit[r] += fit;
    this.fw[r] += 1;
  }

  /** Renvoie { phase, confidence, scores } : phase = index de temps (mod 4) qui porte le 1. */
  estimate() {
    if (this.total < 8) return { phase: null, confidence: 0, scores: null };
    const mean = (s, w) => Array.from(s, (x, r) => (w[r] > 0 ? x / w[r] : 0));
    const H = mean(this.hc, this.w);
    const Hi = mean(this.hi, this.w);
    const F = mean(this.fit, this.fw);
    const nh = (H[0] + H[1] + H[2] + H[3]) / 4 || 1e-9;
    const nhi = (Hi[0] + Hi[1] + Hi[2] + Hi[3]) / 4 || 1e-9;
    const at = (a, m, k) => a[mod(m + k, 4)];
    const scores = [];
    for (let m = 0; m < 4; m++) {
      const back = (at(Hi, m, 1) + at(Hi, m, 3) - at(Hi, m, 0) - at(Hi, m, 2)) / 2 / nhi;
      const fitPair = (at(F, m, 0) + at(F, m, 2) - at(F, m, 1) - at(F, m, 3)) / 2;
      const fitOne = at(F, m, 0) - at(F, m, 2);
      const hcOne = (at(H, m, 0) - at(H, m, 2)) / nh;
      scores.push(back + 10 * fitPair + 10 * fitOne + 0.6 * hcOne);
    }
    let best = 0;
    for (let m = 1; m < 4; m++) if (scores[m] > scores[best]) best = m;
    // Hystérésis : on ne change d'avis que si le nouveau candidat l'emporte nettement.
    if (this.current !== null && best !== this.current && scores[best] - scores[this.current] < 0.08) {
      best = this.current;
    }
    this.current = best;
    const temp = 0.15;
    let z = 0;
    for (let m = 0; m < 4; m++) z += Math.exp((scores[m] - scores[best]) / temp);
    const evidence = Math.min(1, this.total / 32);
    return { phase: best, confidence: evidence / z, scores };
  }
}
