// Chef d'orchestre de l'analyse. Il reçoit le son et répond à « où en est-on à l'instant t ? » :
// temps, « 1 » de la mesure, compte du 8 des danseurs, place dans la forme.
//
//   son → descripteurs (features) → tempo (tempo) → temps (beats) → « 1 » (meter)
//                                                               → forme (form, structure)
//                                                               → changement de morceau (songs)
//
// Aucun accès au navigateur : testable tel quel (bun test).

import { FeatureExtractor } from './features.js';
import { TempoEstimator } from './tempo.js';
import { BeatTracker } from './beats.js';
import { MeterTracker } from './meter.js';
import { FormTracker, placeOfBar } from './form.js';
import { SongWatch } from './songs.js';
import { centerNormalize, chordFit, dot, mod } from './music.js';

const SMOOTH = [0.06, 0.24, 0.4, 0.24, 0.06]; // lissage de la courbe d'attaques
const MEMORY_SEC = 24; // durée gardée en mémoire
// Au micro, un claquement de mains ou de verres vaut dix coups de cymbale. Tombé sur un temps,
// il passerait pour un accent et ferait basculer le « 1 » ou le début des phrases pendant de
// longues secondes : un accent ne compte pas plus de 1,5 fois l'accent habituel.
const ACCENT_CAP = 1.5;

export class Engine {
  constructor({ sampleRate, denoise = false }) {
    this.sampleRate = sampleRate;
    this.fx = new FeatureExtractor(sampleRate, { denoise });
    this.fr = this.fx.frameRate; // trames par seconde
    // Mémoires circulaires des dernières secondes, indexées par numéro de trame.
    this.cap = Math.ceil(this.fr * MEMORY_SEC);
    this.env = new Float32Array(this.cap); // attaques
    this.envS = new Float32Array(this.cap); // attaques lissées (prêtes 2 trames plus tard)
    this.high = new Float32Array(this.cap); // attaques dans les aigus (charleston, crash)
    this.rms = new Float32Array(this.cap); // énergie
    this.chromaFrames = []; // harmonie des 8 dernières secondes
    this.cur = -1; // dernière trame reçue
    this.spikeCap = Infinity; // plafond des claquements (filtre anti-bruit)
    this.loudest = 0;
    this.quietFrames = 0;
    this.recentHi = []; // accents aigus des derniers temps (plafond des claquements)
    this.tempoScale = 1; // correction ×2 / ÷2 de l'utilisateur
    this.events = [];
    this.tempo = new TempoEstimator(this.fr);
    this.tracker = new BeatTracker(this.fr);
    this.meter = new MeterTracker();
    this.form = new FormTracker((text, type) => this._log(text, type));
    this.songWatch = new SongWatch();
    this.envAt = (f) => this._envAt(f);
    this._resetSong();
  }

  /** Repart de zéro pour un nouveau morceau. since : depuis combien de secondes il a commencé. */
  _resetSong({ keepTempo = false, since = 0 } = {}) {
    if (!keepTempo) this.tempo.reset();
    this.songId = (this.songId ?? 0) + 1;
    this.songStart = this.cur - Math.round(since * this.fr);
    this.tracker.reset();
    this.meter.reset();
    this.form.reset();
    this.songWatch.reset();
    this.beats = [];
    this.period = null; // période suivie, en trames
    this.lockedPeriod = null; // période verrouillée (moyenne lente)
    this.tempoCand = null; // autre tempo qui s'impose peut-être
    this.meterState = { phase: null, confidence: 0 };
    this.overrides = { one: null, chorusBar: null, chorusBeat: null };
    this.flags = { tempo: false, one: false };
  }

  /** Échantillons mono (Float32Array) à la fréquence d'échantillonnage du moteur. */
  push(samples) {
    this.fx.push(samples, (f) => this._onFrame(f));
  }

  /** Secondes de son reçues. */
  get time() {
    return this.fx.samplesIn / this.sampleRate;
  }

  frameToTime(f) {
    return ((f + 1) * this.fx.hop - this.fx.fluxN / 2) / this.sampleRate;
  }

  get bpm() {
    return this.period ? (60 * this.fr) / this.period : null;
  }

  get periodSec() {
    return this.period ? this.period / this.fr : null;
  }

  _log(text, type = 'info') {
    this.events.push({ time: this.time, text, type });
    if (this.events.length > 40) this.events.shift();
  }

  // ——— Mémoires circulaires ———

  /** Les `frames` dernières valeurs d'une mémoire jusqu'à la trame `newest`, dans l'ordre. */
  _window(ring, frames, newest = this.cur) {
    const n = Math.min(frames, newest + 1, this.cap);
    const out = new Float32Array(n);
    for (let k = 0; k < n; k++) out[k] = ring[mod(newest - n + 1 + k, this.cap)];
    return out;
  }

  /** La trame f est-elle encore en mémoire ? */
  _kept(f) {
    return f > this.cur - this.cap && f <= this.cur;
  }

  /** Courbe d'attaques lissée à la trame f (fractionnaire), 0 hors de la mémoire. */
  _envAt(f) {
    const newest = this.cur - 2;
    if (f < this.cur - this.cap + 3 || f > newest) return 0;
    const i = Math.floor(f);
    const a = this.envS[mod(i, this.cap)];
    const b = i + 1 <= newest ? this.envS[mod(i + 1, this.cap)] : a;
    return a + (b - a) * (f - i);
  }

  // ——— Trame par trame ———

  _onFrame(f) {
    const i = f.index;
    const slot = mod(i, this.cap);
    // Anti-bruit : un claquement isolé ne pèse pas plus que quatre attaques normales.
    this.env[slot] = this.fx.denoise ? Math.min(f.flux, this.spikeCap) : f.flux;
    this.high[slot] = f.high;
    this.rms[slot] = f.rms;
    this.cur = i;
    if (i >= 4) {
      let s = 0;
      for (let j = -2; j <= 2; j++) s += SMOOTH[j + 2] * this.env[mod(i - 2 + j, this.cap)];
      this.envS[mod(i - 2, this.cap)] = s;
    }
    if (f.chroma) {
      this.chromaFrames.push({ time: f.chromaTime, chroma: f.chroma });
      while (this.chromaFrames[0].time < f.time - 8) this.chromaFrames.shift();
    }
    if (this._silence(f.rms)) return;

    const every = Math.round(this.fr / 2); // deux fois par seconde
    if (i % every === 0) {
      if (this.fx.denoise && i > this.fr) this._updateSpikeCap();
      if (i > 4 * this.fr) {
        const est = this.tempo.update(this._window(this.env, Math.round(8 * this.fr)));
        if (est) this._onTempo(est);
      }
    }
    if (this.period) {
      const oldest = Math.max(0, this.cur - this.cap + 3, this.songStart);
      const song = this.songId;
      for (const b of this.tracker.step(this.envAt, this.cur - 2, oldest, this.period)) {
        if (this.songId !== song) break; // le morceau a changé pendant ce temps
        this._onBeat(b);
      }
    }
  }

  /** Silence prolongé puis reprise : nouveau morceau. Renvoie vrai pendant un silence. */
  _silence(rms) {
    this.loudest = Math.max(this.loudest * 0.99995, rms);
    if (rms < Math.max(0.002, 0.04 * this.loudest)) {
      this.quietFrames++;
    } else {
      if (this.quietFrames > 1.5 * this.fr && this.beats.length > 0) {
        this._resetSong();
        this._log('Nouveau morceau', 'song');
      }
      this.quietFrames = 0;
    }
    return this.quietFrames > 0.5 * this.fr;
  }

  /** Plafond des attaques : 4 × la médiane ou 1,5 × le 90e centile des 3 dernières secondes. */
  _updateSpikeCap() {
    const w = Array.from(this._window(this.env, Math.round(3 * this.fr))).sort((a, b) => a - b);
    this.spikeCap = Math.max(4 * w[Math.floor(w.length / 2)], 1.5 * w[Math.floor(w.length * 0.9)], 1e-6);
  }

  // ——— Tempo ———

  _onTempo(est) {
    const period = est.period * this.tempoScale;
    // Pas encore de tempo : on n'accepte qu'une estimation un minimum sûre (dans le bruit,
    // l'estimateur propose n'importe quoi avec une confiance nulle).
    if (!this.lockedPeriod && est.confidence < 0.15) return;
    if (this.lockedPeriod && Math.abs(period / this.lockedPeriod - 1) > 0.06) {
      // L'estimation ne suit plus le tempo verrouillé. Une estimation isolée ou incertaine
      // ne compte pas (brouhaha, break) ; on ne change que si un autre tempo s'impose,
      // les estimations concordant entre elles pendant plusieurs secondes :
      //  - un tempo sans rapport (morceau enchaîné sans blanc) : 4 s ;
      //  - double, moitié, ×3/2 ou ×2/3 : 8 s, car c'est le plus souvent une erreur
      //    passagère de l'estimation ; mais si elle dure, c'est le tempo verrouillé qui
      //    était faux (le piège des triolets du swing : 137 au lieu de 200).
      const ratio = period / this.lockedPeriod;
      const related = [2, 0.5, 1.5, 2 / 3].some((k) => Math.abs(ratio / k - 1) < 0.08);
      if (est.confidence < (related ? 0.3 : 0.2)) return;
      const c = this.tempoCand;
      if (c && Math.abs(period / c.period - 1) < 0.04) {
        c.n++;
        c.period = 0.8 * c.period + 0.2 * period;
      } else this.tempoCand = { period, n: 1 };
      // Les attaques départagent les deux tempos : sur les 8 dernières secondes, lequel a la
      // pulsation la plus nette ? Au micro, un passage confus fait proposer un tempo voisin
      // moins net : on le refuse. En début de morceau, un tempo bien plus net s'impose en
      // 1,5 s (le premier verrouillé était souvent faux). Double et moitié ne se comparent
      // pas ainsi : la grille deux fois plus lente ne garde que les temps les plus forts.
      const octave = Math.abs(ratio / 2 - 1) < 0.08 || Math.abs(ratio / 0.5 - 1) < 0.08;
      const gNew = octave ? 0 : this._gridStrength(this.tempoCand.period);
      const gOld = octave ? 0 : this._gridStrength(this.lockedPeriod);
      const young = this.cur - this.songStart < 20 * this.fr;
      const fast = !octave && young && gNew > 1.1 * gOld;
      if (this.tempoCand.n < (fast ? 3 : related ? 16 : 8) || gNew < gOld) return;
      // On réécoute depuis le moment où le nouveau tempo s'est imposé.
      this._resetSong({ keepTempo: true, since: related && !fast ? 8 : 4 });
      this._log(related ? `Tempo corrigé : ${Math.round((60 * this.fr) / period)} BPM` : 'Changement de tempo : nouvelle analyse', 'song');
    } else this.tempoCand = null;
    // Période suivie : celle mesurée sur les temps eux-mêmes quand l'estimation la confirme.
    // Sinon, seule une estimation sûre la remplace : dans un passage sans attaques nettes (au
    // micro, la voix seule dans le brouhaha), l'estimateur propose n'importe quoi et la grille
    // dériverait jusqu'à perdre les temps.
    const fine = this._finePeriod(period);
    if (fine !== null) this.period = fine;
    else if (!this.period || this.beats.length < 16 || est.confidence >= 0.3) this.period = period;
    this.lockedPeriod = this.lockedPeriod ? 0.9 * this.lockedPeriod + 0.1 * period : period;
    if (!this.flags.tempo && est.confidence > 0.3) {
      this.flags.tempo = true;
      this._log(`Tempo : ${Math.round(this.bpm)} BPM`, 'tempo');
    }
  }

  /**
   * Netteté de la pulsation de période P (trames) : force moyenne des attaques sur la meilleure
   * grille de cette période pendant les 8 dernières secondes (1 = pas mieux qu'ailleurs).
   */
  _gridStrength(P) {
    const env = this._window(this.envS, Math.round(8 * this.fr), this.cur - 2);
    let mean = 0;
    for (const v of env) mean += v;
    mean /= env.length;
    if (!(mean > 0) || env.length < 2 * P) return 0;
    let best = 0;
    for (let ph = 0; ph < P; ph++) {
      let s = 0;
      let n = 0;
      for (let f = ph; f < env.length - 1; f += P) {
        const i = Math.floor(f);
        s += env[i] + (env[i + 1] - env[i]) * (f - i);
        n++;
      }
      best = Math.max(best, s / n);
    }
    return best / mean;
  }

  /** Période affinée par régression sur les 32 derniers temps, si elle confirme l'estimation. */
  _finePeriod(coarse) {
    const B = this.beats;
    const n = Math.min(32, B.length);
    if (n < 16) return null;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (let k = B.length - n; k < B.length; k++) {
      sx += B[k].index;
      sy += B[k].frame;
      sxx += B[k].index * B[k].index;
      sxy += B[k].index * B[k].frame;
    }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    return Math.abs(slope / coarse - 1) < 0.03 ? slope : null;
  }

  // ——— Temps par temps ———

  _onBeat({ index, frame }) {
    const beat = { index, frame, time: this.frameToTime(frame), chroma: null, raw: null, hi: 0, rms: 0, dens: 0 };
    this.beats.push(beat);
    const B = this.beats;
    if (B.length < 2) return;
    const prev = B[B.length - 2];
    this._describeBeat(prev, beat);

    // Indices du « 1 » pour le temps i = prev.index − 1 (il faut ses deux voisins).
    const i = prev.index - 1;
    if (i >= 2) {
      // Changement d'harmonie entre les deux temps d'avant et les deux d'après.
      const after = new Float32Array(12);
      const before = new Float32Array(12);
      for (let k = 0; k < 12; k++) {
        after[k] = B[i].chroma[k] + B[i + 1].chroma[k];
        before[k] = B[i - 2].chroma[k] + B[i - 1].chroma[k];
      }
      const hc = 1 - dot(centerNormalize(after), centerNormalize(before));
      // Netteté de l'accord sur les 4 temps qui finissent au temps prev.
      const bar = new Float32Array(12);
      for (let k = i - 2; k <= i + 1; k++) for (let q = 0; q < 12; q++) bar[q] += B[k].raw[q];
      const fit = chordFit(bar);
      // Le « 1 » cherché à neuf après un retour douteux (songs.js) reçoit les mêmes indices.
      for (const m of [this.meter, this.songWatch.check?.meter]) {
        m?.addBarFit(i - 2, fit);
        m?.add(i, { hc, hi: B[i].hi });
      }
      this.meterState = this.meter.estimate();
      if (!this.flags.one && this.meterState.confidence > 0.6) {
        this.flags.one = true;
        this._log('Le « 1 » est trouvé', 'one');
      }
    }
    // Fin de mesure : on met la forme à jour.
    const d = this.downbeatPhase;
    if (d !== null && mod(prev.index - d, 4) === 3) this.form.update(this.beats, d, this.overrides);
    this._watchSong(prev);
  }

  /** Harmonie, accent aigu, énergie et densité d'attaques du temps b (jusqu'au temps suivant). */
  _describeBeat(b, next) {
    const raw = new Float32Array(12);
    let c = 0;
    for (const cf of this.chromaFrames) {
      if (cf.time >= b.time && cf.time < next.time) {
        for (let k = 0; k < 12; k++) raw[k] += cf.chroma[k];
        c++;
      }
    }
    if (c === 0 && this.chromaFrames.length) {
      // Temps très court : la trame d'harmonie la plus proche.
      let best = this.chromaFrames[0];
      for (const cf of this.chromaFrames) if (Math.abs(cf.time - b.time) < Math.abs(best.time - b.time)) best = cf;
      raw.set(best.chroma);
      c = 1;
    }
    if (c > 0) for (let k = 0; k < 12; k++) raw[k] /= c;
    b.raw = raw;
    b.chroma = centerNormalize(raw);
    // Accent aigu au plus près du temps (±60 ms).
    const w = Math.max(2, Math.round(0.06 * this.fr));
    const f0 = Math.round(b.frame);
    for (let f = f0 - w; f <= f0 + w; f++) if (this._kept(f)) b.hi = Math.max(b.hi, this.high[mod(f, this.cap)]);
    if (this.fx.denoise) b.hi = this._capAccent(b.hi);
    let e = 0;
    let dens = 0;
    let n = 0;
    for (let f = f0; f < Math.round(next.frame); f++) {
      if (!this._kept(f)) continue;
      e += this.rms[mod(f, this.cap)];
      dens += this.env[mod(f, this.cap)];
      n++;
    }
    b.rms = n ? e / n : 0;
    b.dens = n ? dens / n : 0;
  }

  /** Accent plafonné à ACCENT_CAP × la médiane des 32 derniers temps (filtre anti-bruit). */
  _capAccent(hi) {
    const r = this.recentHi;
    const cap = r.length >= 8 ? ACCENT_CAP * [...r].sort((x, y) => x - y)[r.length >> 1] : Infinity;
    r.push(hi);
    if (r.length > 32) r.shift();
    return Math.min(hi, cap);
  }

  /** Après chaque temps : la musique suit-elle toujours la grille ? (voir songs.js) */
  _watchSong(b) {
    const P = this.period;
    if (!P) return;
    // Calage : attaque sur le temps, rapportée à la moyenne sur ±½ temps.
    const f0 = Math.round(b.frame);
    let mean = 0;
    let n = 0;
    for (let f = Math.round(f0 - P / 2); f < Math.round(f0 + P / 2); f++) {
      if (f <= this.cur - this.cap + 3 || f > this.cur - 2) continue;
      mean += this.envS[mod(f, this.cap)];
      n++;
    }
    const align = n && mean > 0 ? this.envS[mod(f0, this.cap)] / (mean / n) : 1;
    const action = this.songWatch.update(b, align, this._presence(P), P, this.downbeatPhase);
    if (action === 'relock') {
      this._resetSong({ since: 8 });
      this._log('Temps mal calés : nouvelle écoute', 'relock');
    } else if (action) {
      this._resetSong({ keepTempo: true, since: 2 });
      this._log(action === 'new-song' ? 'Nouveau morceau' : 'Temps décalés : nouvelle écoute', 'song');
    }
  }

  /** Périodicité de la courbe d'attaques au tempo (3 dernières secondes), entre 0 et 1. */
  _presence(P) {
    const w = this._window(this.envS, Math.round(3 * this.fr), this.cur - 2); // lissée jusqu'à cur − 2
    if (w.length < 2 * P + 4) return 0;
    let m = 0;
    for (const v of w) m += v;
    m /= w.length;
    let r0 = 0;
    for (const v of w) r0 += (v - m) ** 2;
    if (!(r0 > 0)) return 0;
    let best = 0;
    for (let lag = Math.round(0.92 * P); lag <= Math.round(1.08 * P); lag++) {
      let s = 0;
      for (let k = lag; k < w.length; k++) s += (w[k] - m) * (w[k - lag] - m);
      best = Math.max(best, (s / r0) * (w.length / (w.length - lag)));
    }
    return best;
  }

  // ——— Où en est-on ? ———

  /** Index (mod 4) des temps qui portent le 1 de la mesure. */
  get downbeatPhase() {
    const o = this.overrides;
    if (o.one !== null) return mod(o.one, 4);
    if (o.chorusBar !== null) return mod(o.chorusBeat, 4);
    return this.meterState.phase;
  }

  /** Index (mod 8) des temps qui portent le 1 du « 8 » des danseurs. */
  get eightPhase() {
    const d = this.downbeatPhase;
    if (d === null) return null;
    if (this.overrides.one !== null) return mod(this.overrides.one, 8);
    const s = this.structureView;
    const parity = s?.phraseOffset ?? s?.parity;
    return parity === null || parity === undefined ? d : mod(d + 4 * parity, 8);
  }

  /** La forme affichée, corrections manuelles comprises. */
  get structureView() {
    return this.form.view(this.overrides);
  }

  get manual() {
    return this.overrides.one !== null || this.overrides.chorusBar !== null;
  }

  /** Index de temps (fractionnaire) à l'instant t, extrapolé depuis le dernier temps validé. */
  beatAt(t) {
    const last = this.beats[this.beats.length - 1];
    if (!last || !this.periodSec) return null;
    return last.index + (t - last.time) / this.periodSec;
  }

  /** Où en est-on à l'instant t (secondes depuis le début de l'écoute) ? */
  positionAt(t) {
    const bf = this.beatAt(t);
    if (bf === null) return null;
    const k = Math.floor(bf);
    const d = this.downbeatPhase;
    const e = this.eightPhase;
    const s = this.structureView;
    const conf = {
      tempo: this.tempo.confidence,
      one: this.manual ? 1 : this.meterState.confidence,
      // Le 1 contre le 5 : la phrase si on l'a, sinon la parité des mesures, jamais dorée seule.
      eight:
        this.overrides.one !== null
          ? 1
          : Math.min(this.meterState.confidence, s?.phraseOffset != null ? s.confidence.phrase : Math.min(0.45, s?.confidence?.parity ?? 0)),
      phrase: s?.confidence?.phrase ?? 0,
      form: s?.status === 'form' ? s.confidence.form : 0,
    };
    // Doute en cours (songs.js : blanc, ou « 1 » en vérification) : rien n'est sûr.
    if (this.songWatch.doubt && !this.manual) for (const k of ['one', 'eight', 'phrase', 'form']) conf[k] = Math.min(conf[k], 0.45);
    const pos = { beat: k, frac: bf - k, bpm: this.bpm, count: null, beatInBar: null, bar: null, conf };
    if (e !== null) pos.count = mod(k - e, 8) + 1;
    if (d !== null) {
      pos.beatInBar = mod(k - d, 4) + 1;
      pos.bar = Math.floor((k - d) / 4);
      Object.assign(pos, placeOfBar(pos.bar, s));
      if (s?.status === 'form') Object.assign(pos, { form: s.form, length: s.length, sectionLength: s.sectionLength, labels: s.labels });
    }
    return pos;
  }

  // ——— Corrections manuelles ———

  _updateForm() {
    const d = this.downbeatPhase;
    if (d !== null) this.form.update(this.beats, d, this.overrides);
  }

  /** L'utilisateur tape sur un « 1 » (du 8 des danseurs). */
  tapOne(t) {
    const bf = this.beatAt(t);
    if (bf === null) return false;
    Object.assign(this.overrides, { one: Math.round(bf), chorusBar: null });
    this._log('« 1 » réglé à la main', 'manual');
    this._updateForm();
    return true;
  }

  /** L'utilisateur tape sur le début d'un chorus. */
  tapChorus(t) {
    const bf = this.beatAt(t);
    if (bf === null) return false;
    const k = Math.round(bf);
    Object.assign(this.overrides, { one: k, chorusBeat: k, chorusBar: Math.floor((k - mod(k, 4)) / 4) });
    this._log('Début de chorus réglé à la main', 'manual');
    this._updateForm();
    return true;
  }

  /** Erreur d'octave du tempo : factor multiplie la période (0,5 = tempo × 2, 2 = tempo ÷ 2). */
  scaleTempo(factor) {
    this.tempoScale *= factor;
    this._resetSong({ keepTempo: true });
    this._log(factor < 1 ? 'Tempo × 2' : 'Tempo ÷ 2', 'manual');
  }

  clearOverrides() {
    if (this.tempoScale !== 1) {
      this.tempoScale = 1;
      this._resetSong({ keepTempo: true });
    }
    this.overrides = { one: null, chorusBar: null, chorusBeat: null };
    this._log('Retour au mode automatique', 'manual');
    this._updateForm();
  }

  /** Résumé pour l'interface. */
  getState() {
    return {
      time: this.time,
      bpm: this.bpm,
      tempoConfidence: this.tempo.confidence,
      meter: this.meterState,
      structure: this.structureView,
      bars: this.form.bars,
      events: this.events,
      listening: this.quietFrames < 0.5 * this.fr,
    };
  }
}
