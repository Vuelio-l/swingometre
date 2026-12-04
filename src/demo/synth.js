// Petit orchestre de swing synthétique : contrebasse, piano, batterie, et un soliste
// pendant les breaks. Sert aux tests (on connaît la vérité : temps, « 1 », sections,
// chorus) et au mode Démo de l'appli.
//
// Variantes, pour ne pas régler l'analyse sur un seul orchestre :
//  - grilles : AABA, ABAC, rhythm changes, blues ; transposition (key) ;
//  - intro (mesures de vamp), tag et accord final ;
//  - breaks : l'orchestre s'arrête deux mesures en fin de chorus, le soliste continue ;
//  - batterie : ride + charleston, balais, ou aucune ; contrebasse walking ou « two-beat » ;
//  - tempo qui dérive (un orchestre live qui accélère) ; swing et jeu humain réglables.

import { NOTE_PC, CHORD_INTERVALS } from '../analysis/music.js';

const parse = (bars) =>
  bars.map((bar) =>
    bar.split(' ').map((sym) => {
      const m = /^([A-G][b#]?)(.*)$/.exec(sym);
      return { root: NOTE_PC[m[1]], quality: m[2] || 'maj7' };
    }),
  );

export const TUNES = {
  // AABA de 32 mesures, grille d'esprit « standard » en Si♭.
  aaba: {
    name: 'AABA en Si♭',
    form: 'AABA',
    tonic: NOTE_PC.Bb,
    sections: [
      ['A', parse(['Bbmaj7', 'G7', 'Cm7', 'F7', 'Bbmaj7 Bb7', 'Ebmaj7 Ebm7', 'Bbmaj7 G7', 'Cm7 F7'])],
      ['A', null],
      ['B', parse(['D7', 'D7', 'G7', 'G7', 'C7', 'C7', 'Cm7', 'F7'])],
      ['A', null],
    ],
  },
  // ABAC de 32 mesures en Do.
  abac: {
    name: 'ABAC en Do',
    form: 'ABAC',
    tonic: NOTE_PC.C,
    sections: [
      ['A', parse(['Cmaj7', 'Cmaj7', 'E7', 'E7', 'A7', 'A7', 'Dm7', 'Dm7'])],
      ['B', parse(['E7', 'E7', 'Am7', 'Am7', 'D7', 'D7', 'Dm7', 'G7'])],
      ['A', null],
      ['C', parse(['Fmaj7', 'Fm6', 'Cmaj7 Em7', 'A7', 'Dm7', 'G7', 'C6', 'Dm7 G7'])],
    ],
  },
  // Rhythm changes (AABA) en Si♭ : deux accords par mesure dans les A, harmonie rapide.
  rhythm: {
    name: 'Rhythm changes en Si♭',
    form: 'AABA',
    tonic: NOTE_PC.Bb,
    sections: [
      ['A', parse(['Bbmaj7 G7', 'Cm7 F7', 'Bbmaj7 G7', 'Cm7 F7', 'Fm7 Bb7', 'Ebmaj7 Ebm7', 'Bbmaj7 G7', 'Cm7 F7'])],
      ['A', null],
      ['B', parse(['D7', 'D7', 'G7', 'G7', 'C7', 'C7', 'F7', 'F7'])],
      ['A', null],
    ],
  },
  // Blues jazz de 12 mesures en Fa.
  blues: {
    name: 'Blues en Fa',
    form: 'blues',
    tonic: NOTE_PC.F,
    sections: [
      ['I', parse(['F7', 'Bb7', 'F7', 'Cm7 F7'])],
      ['IV', parse(['Bb7', 'Bdim7', 'F7', 'D7'])],
      ['V', parse(['Gm7', 'C7', 'F7 D7', 'Gm7 C7'])],
    ],
  },
};

/** Générateur pseudo-aléatoire reproductible (même graine, même suite). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const midiHz = (m) => 440 * 2 ** ((m - 69) / 12);
/** Fondamentale à la contrebasse : entre Do 2 et Sol 2. */
const bassMidi = (pc) => (36 + pc > 43 ? 24 + pc : 36 + pc);

/** Mesures d'un chorus : [{ chords:[{root,quality}], label, section, barInSection }]. */
function tuneBars(tune, key) {
  const out = [];
  tune.sections.forEach(([label, bars], s) => {
    const b = bars ?? tune.sections.find(([l, x]) => l === label && x)[1];
    b.forEach((chords, k) =>
      out.push({ chords: chords.map((c) => ({ ...c, root: (c.root + key) % 12 })), label, section: s, barInSection: k }),
    );
  });
  return out;
}

/** Vamp d'intro dans la tonalité : I – VI7 – IIm7 – V7, une mesure chacun. */
function introBars(tonic, n) {
  const vamp = [
    [{ root: tonic, quality: '6' }],
    [{ root: (tonic + 9) % 12, quality: '7' }],
    [{ root: (tonic + 2) % 12, quality: 'm7' }],
    [{ root: (tonic + 7) % 12, quality: '7' }],
  ];
  return Array.from({ length: n }, (_, k) => ({ chords: vamp[k % 4], label: 'intro' }));
}

/**
 * Génère un morceau. Renvoie { samples, sampleRate, bpm, beats, chorusStarts, bars,
 * formLength, form, musicEnd }. Les temps renvoyés sont les temps « vrais » (sans le jeu
 * humain). bars[k] : { time, label, kind ('intro' | 'chorus' | 'tag' | 'end'),
 * section, posInChorus (null hors chorus), chorus, breakBar, inEight }.
 */
export function synthSwing({
  sampleRate = 22050,
  bpm = 160,
  tune = 'aaba',
  choruses = 3,
  seed = 1,
  swing = 2 / 3,
  jitterMs = 8,
  noise = 0.004,
  key = 0,
  intro = 0,
  tag = false,
  breaks = false,
  drums = 'ride',
  bass = 'walk',
  drift = 0,
} = {}) {
  // Deux hasards séparés : les choix musicaux ne dépendent pas de la fréquence
  // d'échantillonnage (même graine = même morceau à 22 ou 48 kHz).
  const rnd = mulberry32(seed);
  const noiseRnd = mulberry32(seed * 7919 + 17);
  const gauss = () => {
    let u = 0;
    let v = 0;
    while (u === 0) u = rnd();
    while (v === 0) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const T = TUNES[tune];
  const tonic = (T.tonic + key) % 12;
  const form = tuneBars(T, key);
  const L = form.length;
  const secLen = tune === 'blues' ? 4 : 8;

  // Déroulé du morceau : intro, chorus, tag (4 dernières mesures deux fois), accord final.
  const plan = introBars(tonic, intro).map((b) => ({ ...b, kind: 'intro', posInChorus: null, chorus: null }));
  for (let ch = 0; ch < choruses; ch++) {
    form.forEach((bar, pos) => {
      const breakBar = breaks && ch < choruses - 1 && pos >= L - 2;
      plan.push({ ...bar, kind: 'chorus', posInChorus: pos, chorus: ch + 1, breakBar });
    });
  }
  if (tag) {
    for (let r = 0; r < 2; r++) {
      for (let pos = L - 4; pos < L; pos++) plan.push({ ...form[pos], label: 'tag', kind: 'tag', posInChorus: null, chorus: null });
    }
  }
  plan.push({ chords: [{ root: tonic, quality: '6' }], label: 'fin', kind: 'end', posInChorus: null, chorus: null });

  // Temps vrais, avec un tempo qui peut dériver d'une mesure à l'autre.
  const lead = 0.5;
  const barTimes = [];
  const beatLen = [];
  let t = lead;
  plan.forEach((_, j) => {
    const local = 60 / (bpm * (1 + (drift * j) / Math.max(1, plan.length - 1)));
    barTimes.push(t);
    beatLen.push(local);
    t += 4 * local;
  });
  const total = t + 3;
  const N = Math.ceil(total * sampleRate);
  const out = new Float32Array(N);
  const noiseBuf = new Float32Array(sampleRate * 2);
  for (let i = 0; i < noiseBuf.length; i++) noiseBuf[i] = noiseRnd() * 2 - 1;
  const jit = () => (gauss() * jitterMs) / 1000;

  const tone = (t0, dur, freq, amp, partials, decay) => {
    const s0 = Math.max(0, Math.round(t0 * sampleRate));
    const n = Math.min(N - s0, Math.round(dur * sampleRate));
    const w = (2 * Math.PI * freq) / sampleRate;
    for (let i = 0; i < n; i++) {
      const tt = i / sampleRate;
      const env = Math.min(1, tt / 0.006) * Math.exp(-tt / decay) * Math.min(1, (n - i) / (0.02 * sampleRate));
      let s = 0;
      for (let h = 0; h < partials.length; h++) s += partials[h] * Math.sin(w * (h + 1) * i);
      out[s0 + i] += amp * env * s;
    }
  };
  const hit = (t0, dur, amp, decay, bright, attack = 0) => {
    const s0 = Math.max(0, Math.round(t0 * sampleRate));
    const n = Math.min(N - s0, Math.round(dur * sampleRate));
    // Le tampon de bruit est relu en boucle : un son peut durer plus que lui.
    const off = Math.floor(noiseRnd() * noiseBuf.length);
    let prev = 0;
    for (let i = 0; i < n; i++) {
      const x = noiseBuf[(off + i) % noiseBuf.length];
      const hp = x - bright * prev;
      prev = x;
      const tt = i / sampleRate;
      const env = (attack > 0 ? Math.min(1, tt / attack) : 1) * Math.exp(-tt / decay);
      out[s0 + i] += amp * hp * env;
    }
  };
  const pianoChord = (t0, chord, dur, amp = 0.045) => {
    const iv = CHORD_INTERVALS[chord.quality];
    for (const x of [iv[1], iv[3], iv[2], 14]) {
      let m = 52 + ((chord.root + x) % 12);
      if (m < 52) m += 12;
      tone(t0 + jit(), dur, midiHz(m), amp, [1, 0.5, 0.25, 0.12, 0.06], 0.6);
    }
  };

  const beats = [];
  const chorusStarts = [];
  const bars = [];
  let prevRoot = null;
  plan.forEach((bar, j) => {
    const t0 = barTimes[j];
    const beatSec = beatLen[j];
    // inEight : 0 pour la mesure qui porte le « 1 » du 8 des danseurs, 1 pour celle du « 5 ».
    const inEight = (((j - intro) % 2) + 2) % 2;
    bars.push({ time: t0, label: bar.label, kind: bar.kind, section: bar.section ?? null, posInChorus: bar.posInChorus, chorus: bar.chorus, breakBar: !!bar.breakBar, inEight });
    if (bar.kind === 'chorus' && bar.posInChorus === 0) chorusStarts.push(t0);
    const chordAt = (beat) => bar.chords[bar.chords.length === 1 ? 0 : beat < 2 ? 0 : 1];
    const nextBar = plan[j + 1] ?? bar;
    for (let b = 0; b < 4; b++) beats.push(t0 + b * beatSec);

    // Accord final : tout l'orchestre sur le 1, qui résonne, puis plus rien.
    if (bar.kind === 'end') {
      const c = bar.chords[0];
      tone(t0 + jit(), 4 * beatSec, midiHz(bassMidi(c.root)), 0.32, [1, 0.6, 0.35, 0.2, 0.1], 1.2);
      pianoChord(t0, c, 4 * beatSec, 0.06);
      if (drums !== 'none') hit(t0 + jit(), 2.5, 0.12, 0.9, 0.8);
      return;
    }

    // Break : l'orchestre joue le 1 de la première mesure puis s'arrête ; le soliste
    // enchaîne des croches swing sur les notes de l'accord.
    if (bar.breakBar) {
      const first = bar.posInChorus === L - 2;
      if (first) {
        const c = chordAt(0);
        tone(t0 + jit(), beatSec * 0.9, midiHz(bassMidi(c.root)), 0.32, [1, 0.6, 0.35, 0.2, 0.1], 0.4);
        pianoChord(t0, c, beatSec * 0.8, 0.06);
        if (drums !== 'none') hit(t0 + jit(), 0.9, 0.1, 0.35, 0.8);
      }
      for (let b = first ? 1 : 0; b < 4; b++) {
        for (const e of [0, swing]) {
          const c = chordAt(b);
          const iv = CHORD_INTERVALS[c.quality];
          const m = 64 + ((c.root + iv[Math.floor(rnd() * 4)]) % 12);
          tone(t0 + (b + e) * beatSec + jit(), beatSec * (e ? 1 - swing : swing) * 0.95, midiHz(m), 0.05, [1, 0.7, 0.5, 0.35, 0.2, 0.1], 0.3);
        }
      }
      return;
    }

    for (let b = 0; b < 4; b++) {
      const tb = t0 + b * beatSec;
      const chord = chordAt(b);
      const iv = CHORD_INTERVALS[chord.quality];
      // Contrebasse : walking (4 temps) ou « two-beat » (1 et 3).
      if (bass === 'walk' || b % 2 === 0) {
        let pc;
        const changes = b === 0 || (b === 2 && bar.chords.length > 1);
        if (changes) pc = chord.root;
        else if (bass === 'two') pc = (chord.root + 7) % 12;
        else if (b === 3) pc = (nextBar.chords[0].root + (rnd() < 0.5 ? 1 : 11)) % 12;
        else pc = (chord.root + iv[1 + Math.floor(rnd() * 3)]) % 12;
        let midi = bassMidi(pc);
        if (prevRoot !== null && Math.abs(midi - prevRoot) > 7) midi += midi > prevRoot ? -12 : 12;
        midi = Math.max(28, Math.min(48, midi));
        prevRoot = midi;
        const len = bass === 'walk' ? 0.95 : 1.9;
        tone(tb + jit(), beatSec * len, midiHz(midi), 0.32, [1, 0.6, 0.35, 0.2, 0.1], bass === 'walk' ? 0.5 : 0.8);
      }
      if (drums === 'ride') {
        // Ride : chaque temps + croche swing avant 3 et 1 ; charleston au pied sur 2 et 4 ;
        // grosse caisse « plume » sur les 4 temps.
        hit(tb + jit(), 0.5, 0.05, 0.25, 0.95);
        if (b === 1 || b === 3) hit(tb + swing * beatSec + jit(), 0.3, 0.035, 0.2, 0.95);
        if (b === 1 || b === 3) hit(tb + jit(), 0.08, 0.09, 0.03, 0.6);
        tone(tb + jit(), 0.15, 55, 0.08, [1], 0.05);
      } else if (drums === 'brushes') {
        // Balais : un frottement continu, un peu plus appuyé sur 2 et 4.
        hit(tb + jit(), beatSec, b % 2 ? 0.03 : 0.018, beatSec * 0.6, 0.9, 0.05);
        if (b === 1 || b === 3) hit(tb + jit(), 0.12, 0.035, 0.05, 0.7);
      }
    }
    // Piano : accords rythmés (charleston, anticipations).
    const patterns = [[0, 1 + swing], [1 + swing, 3 + swing], [0], [0, 2], [swing, 2 + swing]];
    const pat = patterns[Math.floor(rnd() * patterns.length)];
    for (const pb of pat) pianoChord(t0 + pb * beatSec, chordAt(Math.floor(pb)), beatSec * 0.8);
    // Batterie : crash sur le 1 d'une nouvelle section, mise en place à la fin de la précédente.
    if (drums !== 'none' && bar.kind === 'chorus') {
      const pos = bar.posInChorus;
      const afterBreak = breaks && pos === 0 && bar.chorus > 1;
      if (pos % secLen === 0 && (afterBreak || rnd() < (pos === 0 ? 0.8 : 0.4))) hit(t0 + jit(), 1.2, 0.1, 0.5, 0.8);
      const nextBreak = plan[j + 1]?.breakBar;
      if (pos % secLen === secLen - 1 && !nextBreak && rnd() < 0.6) {
        hit(t0 + (2 + swing) * beatSec + jit(), 0.12, 0.12, 0.06, 0.3);
        hit(t0 + 3 * beatSec + jit(), 0.12, 0.14, 0.06, 0.3);
      }
    }
  });
  for (let i = 0; i < N; i++) out[i] += noise * (noiseRnd() * 2 - 1);
  let peak = 0;
  for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0) for (let i = 0; i < N; i++) out[i] *= 0.8 / peak;
  const musicEnd = barTimes[plan.length - 1];
  return { samples: out, sampleRate, bpm, beats, chorusStarts, bars, formLength: L, form: T.form, musicEnd };
}
