// Suivi de la forme au fil de l'écoute : à chaque fin de mesure, on regroupe les temps en
// mesures, on analyse la structure (structure.js), puis on décide de la confiance à
// afficher : une réponse doit tenir dans la durée avant d'être dorée.

import { analyzeStructure } from './structure.js';
import { centerNormalize, mod } from './music.js';

const MAX_BARS = 160; // on n'analyse que les 160 dernières mesures (~4 min à 160 BPM)

export class FormTracker {
  /** log(texte, type) : ajoute une ligne au journal. */
  constructor(log) {
    this.log = log;
    this.reset();
  }

  reset() {
    this.result = null; // dernière analyse
    this.stable = null; // { key, count } : depuis combien de mesures elle n'a pas bougé
    this.held = 0; // mesures où une forme sûre a été gardée contre une réponse douteuse
    this.trustedBars = 0; // depuis combien de mesures cette forme sûre est trouvée
    this.bars = []; // infos par mesure pour l'historique
    this.loggedForm = null;
    this.loggedChorus = null;
    this.inBreak = false;
  }

  /** beats : temps finalisés ({ chroma, raw, rms, hi, dens, time }) ; downbeat : phase du 1. */
  update(beats, downbeat, overrides) {
    const all = barsFrom(beats, downbeat);
    if (!all.length) return;
    const start = Math.max(0, all.length - MAX_BARS);
    const res = analyzeStructure(all.slice(start));
    // Numéros de mesure locaux → absolus.
    if (res.offset !== null) res.offset = mod(res.offset + start, res.length);
    if (res.phraseOffset !== null) res.phraseOffset = mod(res.phraseOffset + start, res.sectionLength);
    if (res.parity !== null) res.parity = mod(res.parity + start, 2);
    if (res.blockLabels) res.blockLabels.start += start;

    // Une forme sûre (AABA, blues…) trouvée 4 mesures de suite ne cède pas la place à une
    // réponse douteuse (ABCD, AAAA : harmonie mal entendue) avant 16 mesures : une phrase
    // brouillée ne change pas le morceau.
    const held = this.result;
    const trusted = res.status === 'form' && !!res.trusted;
    if (!trusted && held?.trusted && this.trustedBars >= 4 && this.held < 16) {
      this.held++;
      this._annotate(all, this.view(overrides));
      return;
    }
    this.held = 0;
    this.trustedBars = trusted ? (held?.trusted && held.form === res.form ? this.trustedBars + 1 : 1) : 0;
    // Une réponse qui ne bouge plus d'une mesure à l'autre gagne en confiance.
    const key = `${res.status}|${res.form}|${res.offset}|${res.phraseOffset}`;
    if (this.stable?.key === key) this.stable.count++;
    else this.stable = { key, count: 0 };
    const settle = Math.min(0.9, this.stable.count / 24);
    // Seule une forme courante (AABA, ABAC, blues…) garantit le début des phrases, donc le
    // 1 contre le 5 du 8. Sinon (AAAA, ABCD… : harmonie mal entendue, souvent à cause du
    // bruit), le compte reste affiché sans être doré : il se trompait dans 5 à 10 % des cas.
    const c = res.confidence;
    if (res.phraseOffset !== null) {
      // Une forme qui vient d'apparaître doit tenir quelques mesures.
      const fresh = Math.min(1, this.stable.count / 3);
      c.phrase = trusted ? Math.max(settle, c.form * fresh) : Math.min(0.45, c.phrase, settle);
    }
    if (res.status === 'form') c.form = trusted ? Math.max(c.form, settle) : Math.min(0.3, c.form);
    this.result = res;

    if (res.status === 'form' && c.form > 0.4) {
      const name = res.form === 'blues' ? 'blues 12 mesures' : `${res.form} (${res.length} mesures)`;
      if (this.loggedForm !== name) {
        this.loggedForm = name;
        this.log(`Forme : ${name}`, 'form');
      }
    }
    this._annotate(all, this.view(overrides));
  }

  /** La forme telle qu'affichée : l'analyse, ou le début de chorus tapé à la main. */
  view(overrides) {
    const s = this.result;
    if (overrides.chorusBar === null) return s;
    const form = s?.status === 'form' ? s : { form: 'AABA', length: 32, sectionLength: 8, labels: ['A', 'A', 'B', 'A'] };
    return {
      ...s,
      status: 'form',
      form: form.form,
      length: form.length,
      sectionLength: form.sectionLength,
      labels: form.labels,
      offset: mod(overrides.chorusBar, form.length),
      phraseOffset: mod(overrides.chorusBar, form.sectionLength),
      parity: mod(overrides.chorusBar, 2),
      confidence: { parity: 1, phrase: 1, form: Math.max(0.5, s?.confidence?.form ?? 0) },
      manual: true,
    };
  }

  /** Infos par mesure pour l'historique : place dans la forme, énergie, breaks. */
  _annotate(all, s) {
    const energies = [];
    this.bars = all.map((b) => {
      const recent = energies.slice(-16).sort((x, y) => x - y);
      const isBreak = recent.length >= 8 && b.energy < 0.35 * recent[recent.length >> 1];
      energies.push(b.energy);
      return { number: b.number, time: b.time, energy: b.energy, isBreak, ...placeOfBar(b.number, s) };
    });
    const last = this.bars.at(-1);
    if (last.chorus !== null && last.posInChorus === 0 && this.loggedChorus !== last.chorus) {
      this.loggedChorus = last.chorus;
      this.log(`Chorus ${last.chorus}`, 'chorus');
    }
    if (last.isBreak && !this.inBreak) this.log('Break !', 'break'); // une fois par break
    this.inBreak = last.isBreak;
  }
}

/** Mesures de 4 temps à partir du temps qui porte le 1 : harmonie, énergie, accents. */
function barsFrom(B, downbeat) {
  const bars = [];
  const first = mod(downbeat, 4);
  for (let s = first; s + 3 < B.length && B[s + 3].chroma; s += 4) {
    const raw = new Float32Array(12);
    let energy = 0;
    for (let k = 0; k < 4; k++) {
      for (let q = 0; q < 12; q++) raw[q] += B[s + k].raw[q];
      energy += B[s + k].rms / 4;
    }
    bars.push({
      number: (s - first) / 4,
      time: B[s].time,
      raw,
      chroma: centerNormalize(raw),
      energy,
      accent: B[s].hi, // crash sur le 1
      fill: (B[s + 2].dens + B[s + 3].dens) / 2, // roulement en fin de mesure
    });
  }
  return bars;
}

/** Place d'une mesure dans la forme : section, mesure dans la section, numéro de chorus. */
export function placeOfBar(bar, s) {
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
    out.barInSection = mod(bar - s.phraseOffset, 8) + 1;
    if (s.blockLabels) out.label = s.blockLabels.labels[Math.floor((bar - s.blockLabels.start) / 8)] ?? null;
  }
  return out;
}
