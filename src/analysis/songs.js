// Changement de morceau sans silence (micro dans une salle qui parle, playlist enchaînée).
//
// Après chaque temps, deux mesures de « la musique suit-elle la grille ? » :
//  - calage (align) : l'attaque tombe-t-elle sur le temps ? 1 = pas plus qu'à côté ;
//  - présence (pres) : la courbe d'attaques est-elle périodique au tempo ? (0 à 1)
// Les deux s'effondrent pendant un blanc. Au retour de la musique :
//  - sur la grille d'avant le blanc, l'attaque la plus forte sur le « 1 » : un break ;
//  - pulsation nette au tempo mais hors de la grille : un nouveau morceau, qu'on réanalyse
//    en gardant le tempo. Sauf si la musique n'a pas cessé pendant le blanc (même volume,
//    accords tenus : point d'orgue, cadence libre de fin) : c'est le même morceau qui repart
//    ailleurs, on recale les temps sans annoncer de nouveau morceau ;
//  - sinon, c'est ambigu (au micro, un passage sans attaques franches ressemble à un blanc).
//    Pendant 8 mesures, une analyse neuve cherche le « 1 ». Au même endroit, le morceau
//    continue ; ailleurs, on réécoute en gardant le tempo (nouveau morceau, ou grille qui a
//    glissé d'un temps dans le passage confus : on ne peut pas savoir lequel).
// Tant que le doute dure, rien n'est affiché comme sûr.

import { MeterTracker } from './meter.js';
import { dot, mod } from './music.js';

const CLEAR = 0.3; // présence d'une pulsation nette au tempo
const CHECK_BEATS = 32; // durée de la vérification du « 1 »

export class SongWatch {
  constructor() {
    this.reset();
  }

  reset() {
    this.recent = []; // calage des 4 derniers temps
    this.songAlign = null; // calage, présence et volume habituels dans ce morceau
    this.songPres = null;
    this.songRms = null;
    this.lastChroma = null; // harmonie du temps précédent
    this.beats = 0;
    this.aligned = false; // la grille a-t-elle déjà bien suivi la musique ?
    this.low = 0; // temps de suite où la musique ne suit plus
    this.gap = null; // grille figée au début du blanc
    this.check = null; // { meter, n } : « 1 » cherché à neuf depuis un retour ambigu
  }

  /** Vrai pendant un blanc ou une vérification : rien n'est sûr. */
  get doubt() {
    return this.gap !== null || this.check !== null;
  }

  /**
   * b : le temps qui vient d'être validé ({ index, frame }) ; P : période (trames) ;
   * downbeat : phase du « 1 » (mod 4) ou null.
   * Renvoie null, ou ce qu'il faut faire : 'relock' (la grille n'a jamais suivi la musique :
   * tout réécouter), 'new-song' (nouveau morceau) ou 'resync' (le « 1 » a bougé : grille qui
   * a glissé d'un temps, reprise après un point d'orgue, ou peut-être nouveau morceau). Les
   * deux derniers gardent le tempo.
   */
  update(b, align, pres, P, downbeat) {
    this.recent.push(align);
    if (this.recent.length > 4) this.recent.shift();
    const a4 = this.recent.reduce((x, y) => x + y, 0) / this.recent.length;
    const action = this.gap ? this._inGap(b, align, a4, pres, downbeat) : this._following(b, a4, pres, P, downbeat);
    this.lastChroma = b.chroma;
    return action;
  }

  _following(b, a4, pres, P, downbeat) {
    this.beats++;
    if (this.songAlign === null) {
      this.songAlign = a4;
      this.songPres = pres;
      this.songRms = b.rms;
    }
    // Grille jamais calée sur la musique (souvent un tempo doublé dans le brouhaha). Une
    // grille qui a bien suivi la musique ne se remet pas en cause dans un passage confus.
    if (this.beats >= 16 && this.songAlign >= 1.25) this.aligned = true;
    if (this.beats >= 32 && !this.aligned && this.songAlign < 1.12 && this.songPres < 0.15) return 'relock';
    const lost = a4 < 1 + 0.35 * (this.songAlign - 1) && pres < 0.5 * this.songPres;
    this.low = lost ? this.low + 1 : 0;
    // Un blanc ne se cherche que si la grille suivait bien la musique.
    if (this.low >= 4 && this.beats >= 32 && this.songAlign >= 1.25) {
      this.gap = { frame: b.frame, index: b.index, P, back: 0, off: 0, recent: [], quiet: 0, held: 0 };
      this.check = null;
      return null;
    }
    if (this.low === 0) {
      this.songAlign += (a4 - this.songAlign) / 24;
      this.songPres += (pres - this.songPres) / 24;
      this.songRms += (b.rms - this.songRms) / 24;
    }
    if (this.check && ++this.check.n >= CHECK_BEATS) {
      const { phase, confidence } = this.check.meter.estimate();
      this.check = null;
      // Décalé d'un temps : la charleston ne trompe guère. Le 1 contre le 3 se joue sur des
      // détails : seule une analyse neuve bien sûre d'elle l'emporte sur la longue écoute.
      const shift = phase === null || downbeat === null ? 0 : mod(phase - downbeat, 4);
      if (shift % 2 === 1 || (shift === 2 && confidence >= 0.6)) return 'resync';
    }
    return null;
  }

  _inGap(b, align, a4, pres, downbeat) {
    const G = this.gap;
    G.recent.push({ index: b.index, align });
    if (G.recent.length > 8) G.recent.shift();
    const strong = 1 + 0.6 * (this.songAlign - 1);
    const onGrid = a4 >= strong;
    G.back = onGrid ? G.back + 1 : 0;
    G.off = pres >= Math.max(CLEAR, 0.6 * this.songPres) && !onGrid ? G.off + 1 : 0;
    // Sans pulsation nette, la musique a-t-elle continué ? Même volume et accord qui tient
    // d'un temps à l'autre : point d'orgue. Entre deux morceaux, c'est le silence, ou le
    // brouhaha de la salle dont l'« harmonie » change à chaque temps.
    if (pres < CLEAR) {
      G.quiet++;
      if (b.rms >= 0.4 * this.songRms && b.chroma && this.lastChroma && dot(b.chroma, this.lastChroma) >= 0.5) G.held++;
    }
    if (G.off >= 4) return G.quiet >= 3 && G.held >= 0.75 * G.quiet ? 'resync' : 'new-song';
    if (G.back < 2) return null;
    // La musique suit de nouveau la grille. Là où elle reprend : l'attaque la plus forte
    // du retour (après un break, l'orchestre revient sur le 1).
    const first = G.recent.slice(-Math.min(G.back + 3, 8)).reduce((x, y) => (y.align > x.align ? y : x));
    const onOne = downbeat === null || mod(first.index - downbeat, 4) === 0;
    // Décalage par rapport à la grille d'avant le blanc, ramené à ±½ temps.
    let drift = (b.frame - G.frame - (b.index - G.index) * G.P) / G.P;
    drift -= Math.round(drift);
    this.gap = null;
    this.low = 0;
    if (!(onOne && Math.abs(drift) <= 0.08)) this.check = { meter: new MeterTracker(), n: 0 };
    return null;
  }
}
