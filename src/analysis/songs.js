// Changement de morceau sans silence (micro dans une salle qui parle, playlist enchaînée).
//
// Après chaque temps, deux mesures de « la musique suit-elle la grille ? » :
//  - calage (align) : l'attaque tombe-t-elle sur le temps ? 1 = pas plus qu'à côté ;
//  - présence (pres) : la courbe d'attaques est-elle périodique au tempo ? (0 à 1)
// Les deux s'effondrent pendant un blanc. À la reprise : si la musique revient sur la grille
// d'avant le blanc et sur le « 1 », c'était un break du même morceau ; sinon c'est un nouveau
// morceau, qu'on réanalyse en gardant le tempo.

import { mod } from './music.js';

export class SongWatch {
  constructor() {
    this.reset();
  }

  reset() {
    this.recent = []; // calage des 4 derniers temps
    this.songAlign = null; // calage et présence habituels dans ce morceau
    this.songPres = null;
    this.beats = 0;
    this.low = 0; // temps de suite où la musique ne suit plus
    this.gap = null; // grille figée au début du blanc
  }

  /**
   * b : le temps qui vient d'être validé ({ index, frame }) ; P : période verrouillée (trames) ;
   * downbeat : phase du « 1 » (mod 4) ou null.
   * Renvoie 'relock' (la grille n'a jamais suivi la musique), 'new-song' ou null.
   */
  update(b, align, pres, P, downbeat) {
    this.recent.push(align);
    if (this.recent.length > 4) this.recent.shift();
    const a4 = this.recent.reduce((x, y) => x + y, 0) / this.recent.length;

    if (!this.gap) {
      this.beats++;
      if (this.songAlign === null) {
        this.songAlign = a4;
        this.songPres = pres;
      }
      // Grille jamais calée sur la musique (souvent un tempo doublé dans le brouhaha).
      if (this.beats >= 32 && this.songAlign < 1.12 && this.songPres < 0.15) return 'relock';
      const lost = a4 < 1 + 0.35 * (this.songAlign - 1) && pres < 0.5 * this.songPres;
      this.low = lost ? this.low + 1 : 0;
      // Un blanc ne se cherche que si la grille suivait bien la musique.
      if (this.low >= 4 && this.beats >= 32 && this.songAlign >= 1.25) {
        this.gap = { frame: b.frame, index: b.index, P, back: 0, off: 0, first: null };
      } else if (this.low === 0) {
        this.songAlign += (a4 - this.songAlign) / 24;
        this.songPres += (pres - this.songPres) / 24;
      }
      return null;
    }

    const G = this.gap;
    const strong = 1 + 0.6 * (this.songAlign - 1);
    // Première attaque franche sur la grille depuis le blanc : là où la musique reprend.
    if (G.first === null && align >= strong) G.first = b.index;
    const onGrid = a4 >= strong;
    G.back = onGrid ? G.back + 1 : 0;
    G.off = pres >= 0.6 * this.songPres && !onGrid ? G.off + 1 : 0;
    const onOne = downbeat === null || (G.first !== null && mod(G.first - downbeat, 4) === 0);
    // Décalage par rapport à la grille d'avant le blanc, ramené à ±½ temps.
    let drift = (b.frame - G.frame - (b.index - G.index) * G.P) / G.P;
    drift -= Math.round(drift);
    if (G.back >= 2 && onOne && Math.abs(drift) <= 0.15) {
      this.gap = null; // un break : le morceau continue
      this.low = 0;
      return null;
    }
    return G.off >= 4 || G.back >= 2 ? 'new-song' : null;
  }
}
