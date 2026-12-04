// Suivi des temps : une « boucle à verrouillage de phase ».
// On prédit le prochain temps à partir de la période, puis on recale légèrement
// la prédiction sur les attaques réellement entendues (peigne sur les 4 derniers temps).

const COMB_WEIGHTS = [1, 0.6, 0.35, 0.2];

export class BeatTracker {
  constructor(frameRate) {
    this.fr = frameRate;
    this.reset();
  }

  reset() {
    this.next = null;
    this.count = 0;
    this.lastFrame = null;
    this.sinceCheck = 0;
    this.disagree = 0;
    this.lock = 0;
  }

  /**
   * envAt(f) : courbe d'attaques lissée à la trame f (fractionnaire), 0 hors données.
   * cur : dernière trame disponible ; oldest : plus ancienne trame disponible ; P : période (trames).
   * Renvoie les temps validés : [{ index, frame }].
   */
  step(envAt, cur, oldest, P) {
    const out = [];
    if (!P || !Number.isFinite(P)) return out;
    const margin = Math.max(0.3 * P, 5);
    if (this.next === null) {
      if (cur - oldest < 4 * this.fr) return out;
      this.next = this._acquire(envAt, cur - margin, oldest, P);
    }
    let guard = 0;
    while (cur >= this.next + margin && guard++ < 16) {
      const delta = this._refine(envAt, this.next, P);
      const frame = this.next + 0.7 * delta;
      out.push({ index: this.count++, frame });
      this.lastFrame = frame;
      this.next = frame + P;
      if (++this.sinceCheck >= 8) {
        this.sinceCheck = 0;
        this._check(envAt, oldest, P);
      }
    }
    return out;
  }

  /** Meilleure position de grille dans ]end − P, end] (peigne sur ~6 s). */
  _acquire(envAt, end, oldest, P) {
    const K = Math.max(2, Math.floor(Math.min(6 * this.fr, end - oldest - 1) / P));
    let best = -Infinity;
    let bestB = end;
    let total = 0;
    let count = 0;
    for (let b = end - P + 0.5; b <= end; b += 0.5) {
      let s = 0;
      for (let k = 0; k <= K; k++) s += envAt(b - k * P);
      total += s;
      count++;
      if (s > best) {
        best = s;
        bestB = b;
      }
    }
    this.lock = count && total > 0 ? best / (total / count) : 0;
    return bestB;
  }

  _refine(envAt, pred, P) {
    const range = 0.2 * P;
    const sigma = 0.1 * P;
    let best = -Infinity;
    let bestD = 0;
    for (let d = -range; d <= range; d += 0.5) {
      let s = 0;
      for (let k = 0; k < COMB_WEIGHTS.length; k++) s += COMB_WEIGHTS[k] * envAt(pred + d - k * P);
      s *= Math.exp(-0.5 * (d / sigma) ** 2);
      if (s > best) {
        best = s;
        bestD = d;
      }
    }
    return bestD;
  }

  /** Vérifie périodiquement que la grille suit toujours la musique ; sinon la recale. */
  _check(envAt, oldest, P) {
    const acq = this._acquire(envAt, this.lastFrame + 0.5 * P, oldest, P);
    let d = acq - this.lastFrame;
    if (d > 0.5 * P) d -= P;
    if (d <= -0.5 * P) d += P;
    if (Math.abs(d) > 0.25 * P) this.disagree++;
    else this.disagree = 0;
    if (this.disagree >= 2) {
      this.next += d;
      this.disagree = 0;
    }
  }
}
