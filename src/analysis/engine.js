// Chef d'orchestre de l'analyse : reçoit l'audio, produit les temps, le « 1 »,
// les phrases et la forme, et répond à « où en est-on à l'instant t ? ».
// Aucun accès au DOM ni à Web Audio : testable tel quel hors navigateur.

import { FeatureExtractor } from './features.js';
import { TempoEstimator } from './tempo.js';
import { BeatTracker } from './beats.js';
import { MeterTracker } from './meter.js';
import { analyzeStructure } from './structure.js';
import { centerNormalize, chordFit, dot } from './music.js';

const mod = (a, n) => ((a % n) + n) % n;
const SMOOTH = [0.06, 0.24, 0.4, 0.24, 0.06];
const MAX_BARS = 160;

export class Engine {
  constructor({ sampleRate, denoise = false }) {
    this.sampleRate = sampleRate;
    this.fx = new FeatureExtractor(sampleRate, { denoise });
    this.spikeCap = Infinity;
    this.fr = this.fx.frameRate;
    this.cap = Math.ceil(this.fr * 24);
    this.env = new Float32Array(this.cap);
    this.envS = new Float32Array(this.cap);
    this.high = new Float32Array(this.cap);
    this.rms = new Float32Array(this.cap);
    this.tempo = new TempoEstimator(this.fr);
    this.tracker = new BeatTracker(this.fr);
    this.meter = new MeterTracker();
    this.cur = -1;
    this.tempoScale = 1;
    this.events = [];
    this.loudest = 0;
    this.quietFrames = 0;
    this.envAt = (f) => this._envAt(f);
    this._resetSong();
  }

  /** since : depuis combien de secondes le nouveau morceau a probablement commencé. */
  _resetSong({ keepTempo = false, since = 0 } = {}) {
    if (!keepTempo) this.tempo.reset();
    this.songId = (this.songId ?? 0) + 1;
    this.songStart = this.cur - Math.round(since * this.fr);
    this.pulse = { recent: [], songAlign: null, songPres: null, n: 0, low: 0, gap: null, back: 0, off: 0, first: null };
    this.tracker.reset();
    this.meter.reset();
    this.beats = [];
    this.chromaFrames = this.chromaFrames ?? [];
    this.period = null;
    this.lockedPeriod = null;
    this.tempoCand = null;
    this.meterState = { phase: null, confidence: 0 };
    this.structure = null;
    this.stable = null;
    this.barsInfo = [];
    this.overrides = { one: null, chorusBar: null };
    this.flags = { tempo: false, one: false, form: null, chorus: null };
  }

  /** Active ou coupe le filtre anti-bruit en cours d'écoute. */
  setDenoise(on) {
    this.fx.denoise = !!on;
    if (!on) this.spikeCap = Infinity;
  }

  get denoise() {
    return this.fx.denoise;
  }

  /** Échantillons mono (Float32Array) à la fréquence d'échantillonnage du moteur. */
  push(samples) {
    this.fx.push(samples, (f) => this._onFrame(f));
  }

  get time() {
    return this.fx.samplesIn / this.sampleRate;
  }

  frameToTime(f) {
    return ((f + 1) * this.fx.hop - this.fx.fluxN / 2) / this.sampleRate;
  }

  timeToFrame(t) {
    return (t * this.sampleRate + this.fx.fluxN / 2) / this.fx.hop - 1;
  }

  _envAt(f) {
    const newest = this.cur - 2;
    const oldest = this.cur - this.cap + 3;
    if (f < oldest || f > newest) return 0;
    const i = Math.floor(f);
    const w = f - i;
    const a = this.envS[mod(i, this.cap)];
    const b = i + 1 <= newest ? this.envS[mod(i + 1, this.cap)] : a;
    return a + (b - a) * w;
  }

  _window(arr, frames) {
    const n = Math.min(frames, this.cur + 1, this.cap);
    const out = new Float32Array(n);
    for (let k = 0; k < n; k++) out[k] = arr[mod(this.cur - n + 1 + k, this.cap)];
    return out;
  }

  _log(text, type = 'info') {
    this.events.push({ time: this.time, text, type });
    if (this.events.length > 40) this.events.shift();
  }

  _onFrame(f) {
    const i = f.index;
    const slot = mod(i, this.cap);
    // Anti-bruit : un claquement isolé ne doit pas peser plus que quatre attaques normales.
    this.env[slot] = this.fx.denoise ? Math.min(f.flux, this.spikeCap) : f.flux;
    this.high[slot] = f.high;
    this.rms[slot] = f.rms;
    this.cur = i;
    if (i >= 4) {
      const c = i - 2;
      let s = 0;
      for (let j = -2; j <= 2; j++) s += SMOOTH[j + 2] * this.env[mod(c + j, this.cap)];
      this.envS[mod(c, this.cap)] = s;
    }
    if (f.chroma) {
      this.chromaFrames.push({ time: f.chromaTime, chroma: f.chroma });
      while (this.chromaFrames.length && this.chromaFrames[0].time < f.time - 8) this.chromaFrames.shift();
    }

    // Silence prolongé puis reprise : nouveau morceau.
    this.loudest = Math.max(this.loudest * 0.99995, f.rms);
    const quiet = f.rms < Math.max(0.002, 0.04 * this.loudest);
    if (quiet) this.quietFrames++;
    else {
      if (this.quietFrames > 1.5 * this.fr && this.beats.length > 0) {
        this._resetSong({ since: 0 });
        this._log('Nouveau morceau', 'song');
      }
      this.quietFrames = 0;
    }
    if (this.quietFrames > 0.5 * this.fr) return;

    const hopTempo = Math.round(this.fr / 2);
    if (this.fx.denoise && i % hopTempo === 0 && i > this.fr) {
      const w = Array.from(this._window(this.env, Math.round(3 * this.fr))).sort((a, b) => a - b);
      const med = w[Math.floor(w.length / 2)];
      const q90 = w[Math.floor(w.length * 0.9)];
      this.spikeCap = Math.max(4 * med, 1.5 * q90, 1e-6);
    }
    if (i % hopTempo === 0 && i > 4 * this.fr) {
      const est = this.tempo.update(this._window(this.env, Math.round(8 * this.fr)));
      if (est) this._onTempo(est);
    }
    if (this.period) {
      const oldest = Math.max(0, this.cur - this.cap + 3, this.songStart);
      const song = this.songId;
      for (const b of this.tracker.step(this.envAt, this.cur - 2, oldest, this.period)) {
        if (this.songId !== song) break;
        this._onBeat(b);
      }
    }
  }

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
      if (this.tempoCand.n < (related ? 16 : 8)) return;
      this._resetSong({ keepTempo: true, since: related ? 8 : 4 });
      this._log(related ? `Tempo corrigé : ${Math.round((60 * this.fr) / period)} BPM` : 'Changement de tempo : nouvelle analyse', 'song');
    } else this.tempoCand = null;
    this.period = this._finePeriod(period) ?? period;
    if (!this.lockedPeriod) this.lockedPeriod = period;
    this.lockedPeriod = 0.9 * this.lockedPeriod + 0.1 * period;
    if (!this.flags.tempo && est.confidence > 0.3) {
      this.flags.tempo = true;
      this._log(`Tempo : ${Math.round(this.bpm)} BPM`, 'tempo');
    }
  }

  /** Période affinée par régression sur les derniers temps suivis, si elle confirme l'estimation. */
  _finePeriod(coarse) {
    const B = this.beats;
    const n = Math.min(32, B.length);
    if (n < 16) return null;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (let k = B.length - n; k < B.length; k++) {
      const x = B[k].index;
      const y = B[k].frame;
      sx += x;
      sy += y;
      sxx += x * x;
      sxy += x * y;
    }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    return Math.abs(slope / coarse - 1) < 0.03 ? slope : null;
  }

  get bpm() {
    return this.period ? (60 * this.fr) / this.period : null;
  }

  get periodSec() {
    return this.period ? this.period / this.fr : null;
  }

  _onBeat({ index, frame }) {
    const beat = { index, frame, time: this.frameToTime(frame), chroma: null, raw: null, hi: 0, rms: 0 };
    this.beats.push(beat);
    const n = this.beats.length;
    if (n < 2) return;
    const prev = this.beats[n - 2];
    this._finalizeBeat(prev, beat);

    // Changement harmonique du temps i = prev.index − 1 (fenêtres de 2 temps).
    const i = prev.index - 1;
    if (i >= 2) {
      const B = this.beats;
      const after = new Float32Array(12);
      const before = new Float32Array(12);
      for (let k = 0; k < 12; k++) {
        after[k] = B[i].chroma[k] + B[i + 1].chroma[k];
        before[k] = B[i - 2].chroma[k] + B[i - 1].chroma[k];
      }
      const hc = 1 - dot(centerNormalize(after), centerNormalize(before));
      // Netteté de l'accord sur la fenêtre de 4 temps qui finit au temps prev.
      const bar = new Float32Array(12);
      for (let k = i - 2; k <= i + 1; k++) for (let q = 0; q < 12; q++) bar[q] += B[k].raw[q];
      this.meter.addBarFit(i - 2, chordFit(bar));
      this.meter.add(i, { hc, hi: B[i].hi });
      this.meterState = this.meter.estimate();
      if (!this.flags.one && this.meterState.confidence > 0.6) {
        this.flags.one = true;
        this._log('Le « 1 » est trouvé', 'one');
      }
    }
    const d = this.downbeatPhase;
    if (d !== null && mod(prev.index - d, 4) === 3) this._updateStructure();
    this._pulseUpdate(prev);
  }

  /**
   * Blanc entre deux morceaux, même sans silence (micro dans une salle qui parle) :
   *  - calage : l'attaque tombe-t-elle sur la grille des temps ? (dépend de la phase)
   *  - présence : la courbe d'attaques est-elle périodique au tempo ? (sans phase)
   * Les deux s'effondrent pendant le blanc. À la reprise : si la musique revient sur
   * la grille d'avant le blanc (le suivi des temps se recale tout seul : on compare à la
   * grille figée au début du blanc) et sur le « 1 », c'était un break du même morceau ;
   * sinon c'est un nouveau morceau et on recommence l'analyse (en gardant le tempo).
   */
  _pulseUpdate(b) {
    const P = this.period;
    if (!P) return;
    const S = this.pulse;
    const f0 = Math.round(b.frame);
    let mean = 0;
    let n = 0;
    for (let f = Math.round(f0 - P / 2); f < Math.round(f0 + P / 2); f++) {
      if (f <= this.cur - this.cap + 3 || f > this.cur - 2) continue;
      mean += this.envS[mod(f, this.cap)];
      n++;
    }
    const align = n && mean > 0 ? this.envS[mod(f0, this.cap)] / (mean / n) : 1;
    S.recent.push(align);
    if (S.recent.length > 4) S.recent.shift();
    const a4 = S.recent.reduce((x, y) => x + y, 0) / S.recent.length;
    const pres = this._presence(P);
    b.align = a4;
    b.presence = pres;

    if (!S.gap) {
      S.n++;
      if (S.songAlign === null) {
        S.songAlign = a4;
        S.songPres = pres;
      }
      // Grille jamais calée sur la musique (souvent un tempo doublé dans le brouhaha) :
      // on réécoute depuis zéro, tempo compris.
      if (S.n >= 32 && S.songAlign < 1.12 && S.songPres < 0.15) {
        this._resetSong({ since: 8 });
        this._log('Temps mal calés : nouvelle écoute', 'relock');
        return;
      }
      const lowAlign = a4 < 1 + 0.35 * (S.songAlign - 1);
      const lowPres = pres < 0.5 * S.songPres;
      S.low = lowAlign && lowPres ? S.low + 1 : 0;
      // Un blanc ne se cherche que si la grille suivait bien la musique.
      if (S.low >= 4 && S.n >= 32 && S.songAlign >= 1.25) {
        S.gap = { start: b.time, frame: b.frame, index: b.index, P: this.lockedPeriod ?? P };
        S.back = 0;
        S.off = 0;
        S.first = null;
      } else if (S.low === 0) {
        S.songAlign += (a4 - S.songAlign) / 24;
        S.songPres += (pres - S.songPres) / 24;
      }
      return;
    }
    const strong = 1 + 0.6 * (S.songAlign - 1);
    // Première attaque franche sur la grille depuis le blanc : là où la musique reprend.
    if (S.first === null && align >= strong) S.first = b.index;
    const onGrid = a4 >= strong;
    const music = pres >= 0.6 * S.songPres;
    S.back = onGrid ? S.back + 1 : 0;
    S.off = music && !onGrid ? S.off + 1 : 0;
    const d = this.downbeatPhase;
    const onOne = d === null || (S.first !== null && mod(S.first - d, 4) === 0);
    // Décalage du temps actuel par rapport à la grille d'avant le blanc, ramené à ±½ temps.
    const G = S.gap;
    let drift = (b.frame - G.frame - (b.index - G.index) * G.P) / G.P;
    drift -= Math.round(drift);
    if (S.back >= 2 && onOne && Math.abs(drift) <= 0.15) {
      S.gap = null;
      S.low = 0;
    } else if (S.off >= 4 || S.back >= 2) {
      this._resetSong({ keepTempo: true, since: 2 });
      this._log('Nouveau morceau', 'song');
    }
  }

  /** Périodicité de la courbe d'attaques au tempo (3 dernières secondes), entre 0 et 1. */
  _presence(P) {
    const w = this._window(this.envS, Math.round(3 * this.fr));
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

  _finalizeBeat(b, next) {
    const raw = new Float32Array(12);
    let c = 0;
    for (const cf of this.chromaFrames) {
      if (cf.time >= b.time && cf.time < next.time) {
        for (let k = 0; k < 12; k++) raw[k] += cf.chroma[k];
        c++;
      }
    }
    if (c === 0 && this.chromaFrames.length) {
      let best = this.chromaFrames[0];
      for (const cf of this.chromaFrames) {
        if (Math.abs(cf.time - b.time) < Math.abs(best.time - b.time)) best = cf;
      }
      raw.set(best.chroma);
      c = 1;
    }
    if (c > 0) for (let k = 0; k < 12; k++) raw[k] /= c;
    b.raw = raw;
    b.chroma = centerNormalize(raw);
    const w = Math.max(2, Math.round(0.06 * this.fr));
    const valid = (f) => f > this.cur - this.cap && f <= this.cur;
    let hi = 0;
    let acc = 0;
    for (let f = Math.round(b.frame) - w; f <= Math.round(b.frame) + w; f++) {
      if (!valid(f)) continue;
      hi = Math.max(hi, this.high[mod(f, this.cap)]);
      acc = Math.max(acc, this.env[mod(f, this.cap)]);
    }
    b.hi = hi;
    b.acc = acc;
    let e = 0;
    let dens = 0;
    let ne = 0;
    for (let f = Math.round(b.frame); f < Math.round(next.frame); f++) {
      if (!valid(f)) continue;
      e += this.rms[mod(f, this.cap)];
      dens += this.env[mod(f, this.cap)];
      ne++;
    }
    b.rms = ne ? e / ne : 0;
    b.dens = ne ? dens / ne : 0;
  }

  /** Index (mod 4) des temps qui portent le 1 de la mesure. */
  get downbeatPhase() {
    if (this.overrides.one !== null) return mod(this.overrides.one, 4);
    if (this.overrides.chorusBar !== null) return mod(this.overrides.chorusBeat, 4);
    return this.meterState.phase;
  }

  _bars(d) {
    const bars = [];
    const B = this.beats;
    const first = mod(d, 4);
    for (let s = first; s + 3 < B.length; s += 4) {
      if (!B[s + 3].chroma) break;
      const raw = new Float32Array(12);
      let energy = 0;
      for (let k = 0; k < 4; k++) {
        for (let q = 0; q < 12; q++) raw[q] += B[s + k].raw[q];
        energy += B[s + k].rms / 4;
      }
      bars.push({
        number: (s - first) / 4,
        startBeat: s,
        time: B[s].time,
        raw,
        chroma: centerNormalize(raw),
        energy,
        accent: B[s].hi,
        fill: (B[s + 2].dens + B[s + 3].dens) / 2,
      });
    }
    return bars;
  }

  _updateStructure() {
    const d = this.downbeatPhase;
    if (d === null) return;
    const all = this._bars(d);
    if (!all.length) return;
    const start = Math.max(0, all.length - MAX_BARS);
    const bars = all.slice(start);
    const res = analyzeStructure(bars);
    // Décalages locaux → numéros de mesure absolus.
    if (res.offset !== null) res.offset = mod(res.offset + start, res.length);
    if (res.phraseOffset !== null) res.phraseOffset = mod(res.phraseOffset + start, res.sectionLength);
    if (res.parity !== null) res.parity = mod(res.parity + start, 2);
    if (res.blockLabels) res.blockLabels.start += start;

    // Une réponse qui ne bouge plus d'une mesure à l'autre gagne en confiance.
    const key = `${res.status}|${res.form}|${res.offset}|${res.phraseOffset}`;
    if (this.stable?.key === key) this.stable.count++;
    else this.stable = { key, count: 0 };
    res.confidence.raw = { phrase: res.confidence.phrase, form: res.confidence.form, parity: res.confidence.parity };
    const settle = Math.min(0.9, this.stable.count / 24);
    // Début des phrases (donc le 1 contre le 5 du 8) : mesuré sur des écoutes bruitées, une
    // phrase « sûre » mais encore instable se trompe une fois sur dix. On exige donc qu'elle
    // tienne dans la durée ; une fois la forme reconnue, sa stabilité suffit.
    // Une forme inhabituelle (AAAA : pont pas entendu ; ABCC, ABCD… : harmonie brouillée,
    // souvent par le bruit) ne garantit rien sur le début des phrases.
    const contrast = res.status === 'form' && !!res.trusted;
    // Tant qu'aucune forme courante n'est reconnue, le compte 1/5 reste affiché sans être
    // doré (plafond sous le seuil de 0,5) : sur des écoutes bruitées, il se trompait encore
    // dans 5 à 10 % des cas.
    if (res.phraseOffset !== null) {
      // Une forme qui vient d'apparaître doit tenir quelques mesures avant de garantir le 8.
      const fresh = Math.min(1, this.stable.count / 3);
      res.confidence.phrase = contrast
        ? Math.max(settle, res.confidence.form * fresh)
        : Math.min(0.45, res.confidence.phrase, settle);
    }
    if (res.status === 'form') {
      res.confidence.form = contrast ? Math.max(res.confidence.form, settle) : Math.min(0.3, res.confidence.form);
    }
    this.structure = res;

    if (res.status === 'form' && res.confidence.form > 0.4) {
      const name = res.form === 'blues' ? 'blues 12 mesures' : `${res.form} (${res.length} mesures)`;
      if (this.flags.form !== name) {
        this.flags.form = name;
        this._log(`Forme : ${name}`, 'form');
      }
    }
    this._annotateBars(all);
  }

  /** Infos par mesure pour l'historique : section, chorus, énergie, breaks. */
  _annotateBars(all) {
    const s = this.structureView;
    const energies = [];
    this.barsInfo = all.map((b) => {
      const info = { number: b.number, time: b.time, energy: b.energy, label: null, section: null, chorus: null, posInChorus: null, isBreak: false };
      const recent = energies.slice(-16).sort((x, y) => x - y);
      const median = recent.length ? recent[Math.floor(recent.length / 2)] : null;
      if (median !== null && recent.length >= 8 && b.energy < 0.35 * median) info.isBreak = true;
      energies.push(b.energy);
      Object.assign(info, this._barPlace(b.number, s));
      return info;
    });
    const last = this.barsInfo[this.barsInfo.length - 1];
    if (last && last.chorus !== null && last.posInChorus === 0 && this.flags.chorus !== last.chorus) {
      this.flags.chorus = last.chorus;
      this._log(`Chorus ${last.chorus}`, 'chorus');
    }
    if (last && last.isBreak) this._log('Break !', 'break');
  }

  /** Vue de la structure tenant compte des corrections manuelles. */
  get structureView() {
    const s = this.structure;
    const o = this.overrides;
    if (o.chorusBar === null) return s;
    const base = s ?? {};
    const L = base.status === 'form' ? base.length : 32;
    const secLen = base.status === 'form' ? base.sectionLength : 8;
    const labels = base.status === 'form' ? base.labels : ['A', 'A', 'B', 'A'];
    const form = base.status === 'form' ? base.form : 'AABA';
    return {
      ...base,
      status: 'form',
      form,
      length: L,
      sectionLength: secLen,
      labels,
      offset: mod(o.chorusBar, L),
      phraseOffset: mod(o.chorusBar, secLen),
      parity: mod(o.chorusBar, 2),
      confidence: { parity: 1, phrase: 1, form: Math.max(0.5, base.confidence?.form ?? 0) },
      manual: true,
    };
  }

  _barPlace(bar, s) {
    const out = { label: null, section: null, chorus: null, posInChorus: null, barInSection: null, sectionCount: null };
    if (!s) return out;
    if (s.status === 'form' && s.offset !== null) {
      const L = s.length;
      const pos = mod(bar - s.offset, L);
      const sec = Math.floor(pos / s.sectionLength);
      out.posInChorus = pos;
      out.section = sec;
      out.barInSection = (pos % s.sectionLength) + 1;
      out.label = s.labels[sec];
      out.sectionCount = s.labels.slice(0, sec + 1).filter((l) => l === out.label).length;
      // Chorus 1 = celui (même entamé) pendant lequel l'écoute a commencé.
      out.chorus = Math.floor((bar - s.offset) / L) - Math.floor(-s.offset / L) + 1;
    } else if (s.phraseOffset !== null) {
      const pos = mod(bar - s.phraseOffset, 8);
      out.barInSection = pos + 1;
      if (s.blockLabels) {
        const k = Math.floor((bar - s.blockLabels.start) / 8);
        out.label = s.blockLabels.labels[k] ?? null;
      }
    }
    return out;
  }

  /** Index de temps (fractionnaire) à l'instant t, extrapolé depuis le dernier temps validé. */
  beatAt(t) {
    const last = this.beats[this.beats.length - 1];
    if (!last || !this.periodSec) return null;
    return last.index + (t - last.time) / this.periodSec;
  }

  /** Index (mod 8) des temps qui portent le 1 du « 8 » des danseurs. */
  get eightPhase() {
    const d = this.downbeatPhase;
    if (d === null) return null;
    if (this.overrides.one !== null) return mod(this.overrides.one, 8);
    const s = this.structureView;
    const parity = s?.phraseOffset ?? s?.parity;
    if (parity === null || parity === undefined) return d;
    return mod(d + 4 * parity, 8);
  }

  /** Où en est-on à l'instant t (secondes depuis le début de l'écoute) ? */
  positionAt(t) {
    const bf = this.beatAt(t);
    if (bf === null) return null;
    const k = Math.floor(bf);
    const frac = bf - k;
    const d = this.downbeatPhase;
    const e = this.eightPhase;
    const s = this.structureView;
    const conf = {
      tempo: this.tempo.confidence,
      one: this.overrides.one !== null || this.overrides.chorusBar !== null ? 1 : this.meterState.confidence,
      // Le 1 contre le 5 : la phrase si on l'a, sinon la parité des mesures, jamais dorée seule.
      eight:
        this.overrides.one !== null
          ? 1
          : Math.min(
              this.meterState.confidence,
              s?.phraseOffset != null ? s.confidence.phrase : Math.min(0.45, s?.confidence?.parity ?? 0),
            ),
      phrase: s?.confidence?.phrase ?? 0,
      form: s?.status === 'form' ? s.confidence.form : 0,
    };
    const pos = { beat: k, frac, bpm: this.bpm, count: null, beatInBar: null, bar: null, conf };
    if (e !== null) pos.count = mod(k - e, 8) + 1;
    if (d !== null) {
      pos.beatInBar = mod(k - d, 4) + 1;
      pos.bar = Math.floor((k - d) / 4);
      Object.assign(pos, this._barPlace(pos.bar, s));
      if (s?.status === 'form') {
        pos.form = s.form;
        pos.length = s.length;
        pos.sectionLength = s.sectionLength;
        pos.labels = s.labels;
      }
    }
    return pos;
  }

  // ——— Corrections manuelles ———

  /** L'utilisateur tape sur un « 1 » (du 8 des danseurs). */
  tapOne(t) {
    const bf = this.beatAt(t);
    if (bf === null) return false;
    this.overrides.one = Math.round(bf);
    this.overrides.chorusBar = null;
    this._log('« 1 » réglé à la main', 'manual');
    this._updateStructure();
    return true;
  }

  /** L'utilisateur tape sur le début d'un chorus. */
  tapChorus(t) {
    const bf = this.beatAt(t);
    if (bf === null) return false;
    const k = Math.round(bf);
    this.overrides.one = k;
    this.overrides.chorusBeat = k;
    this.overrides.chorusBar = Math.floor((k - mod(k, 4)) / 4);
    this._log('Début de chorus réglé à la main', 'manual');
    this._updateStructure();
    return true;
  }

  /**
   * Corrige une erreur d'octave du tempo. `factor` multiplie la période :
   * 0,5 = tempo deux fois plus rapide, 2 = tempo deux fois plus lent.
   */
  scaleTempo(factor) {
    this.tempoScale *= factor;
    this._resetSong({ keepTempo: true });
    this._log(factor < 1 ? 'Tempo × 2' : 'Tempo ÷ 2', 'manual');
  }

  clearOverrides() {
    const rescaled = this.tempoScale !== 1;
    this.tempoScale = 1;
    if (rescaled) this._resetSong({ keepTempo: true });
    this.overrides = { one: null, chorusBar: null };
    this._log('Retour au mode automatique', 'manual');
    this._updateStructure();
  }

  getState() {
    return {
      time: this.time,
      bpm: this.bpm,
      tempoConfidence: this.tempo.confidence,
      meter: this.meterState,
      structure: this.structureView,
      bars: this.barsInfo,
      events: this.events,
      beats: this.beats.length,
      listening: this.quietFrames < 0.5 * this.fr,
    };
  }
}
