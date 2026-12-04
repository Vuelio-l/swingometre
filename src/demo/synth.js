// Petit orchestre de swing synthétique : contrebasse walking, piano, ride,
// charleston sur 2 et 4, mise en place des fins de section. Sert aux tests
// (on connaît la vérité : temps, « 1 », sections) et au mode Démo de l'appli.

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
    sections: [
      ['A', parse(['Bbmaj7', 'G7', 'Cm7', 'F7', 'Bbmaj7 Bb7', 'Ebmaj7 Ebm7', 'Bbmaj7 G7', 'Cm7 F7'])],
      ['A', null],
      ['B', parse(['D7', 'D7', 'G7', 'G7', 'C7', 'C7', 'Cm7', 'F7'])],
      ['A', null],
    ],
  },
  // Blues jazz de 12 mesures en Fa.
  blues: {
    name: 'Blues en Fa',
    sections: [
      ['I', parse(['F7', 'Bb7', 'F7', 'Cm7 F7'])],
      ['IV', parse(['Bb7', 'Bdim7', 'F7', 'D7'])],
      ['V', parse(['Gm7', 'C7', 'F7 D7', 'Gm7 C7'])],
    ],
  },
};

function mulberry32(seed) {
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

/** Liste des mesures du morceau : [{ chords:[{root,quality}], label, section, posInChorus }]. */
function tuneBars(tune) {
  const out = [];
  tune.sections.forEach(([label, bars], s) => {
    const b = bars ?? tune.sections.find(([l, x]) => l === label && x)[1];
    b.forEach((chords, k) => out.push({ chords, label, section: s, barInSection: k }));
  });
  return out;
}

/**
 * Génère un morceau. Renvoie { samples, sampleRate, beats, downbeats, chorusStarts, bars }.
 * Les temps renvoyés sont les temps « vrais » (sans le jeu humain).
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
} = {}) {
  const rnd = mulberry32(seed);
  const gauss = () => {
    let u = 0;
    let v = 0;
    while (u === 0) u = rnd();
    while (v === 0) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const T = TUNES[tune];
  const form = tuneBars(T);
  const beatSec = 60 / bpm;
  const lead = 0.5;
  const nBars = form.length * choruses;
  const total = lead + nBars * 4 * beatSec + 2;
  const N = Math.ceil(total * sampleRate);
  const out = new Float32Array(N);
  const noiseBuf = new Float32Array(sampleRate * 2);
  for (let i = 0; i < noiseBuf.length; i++) noiseBuf[i] = rnd() * 2 - 1;
  const jit = () => (gauss() * jitterMs) / 1000;

  const tone = (t0, dur, freq, amp, partials, decay) => {
    const s0 = Math.max(0, Math.round(t0 * sampleRate));
    const n = Math.min(N - s0, Math.round(dur * sampleRate));
    const w = 2 * Math.PI * freq / sampleRate;
    for (let i = 0; i < n; i++) {
      const t = i / sampleRate;
      const env = Math.min(1, t / 0.006) * Math.exp(-t / decay) * Math.min(1, (n - i) / (0.02 * sampleRate));
      let s = 0;
      for (let h = 0; h < partials.length; h++) s += partials[h] * Math.sin(w * (h + 1) * i);
      out[s0 + i] += amp * env * s;
    }
  };
  const hit = (t0, dur, amp, decay, bright) => {
    const s0 = Math.max(0, Math.round(t0 * sampleRate));
    const n = Math.min(N - s0, Math.round(dur * sampleRate));
    const off = Math.floor(rnd() * (noiseBuf.length - n - 2));
    let prev = 0;
    for (let i = 0; i < n; i++) {
      const x = noiseBuf[off + i];
      const hp = x - bright * prev;
      prev = x;
      const t = i / sampleRate;
      out[s0 + i] += amp * hp * Math.exp(-t / decay);
    }
  };

  const beats = [];
  const downbeats = [];
  const chorusStarts = [];
  const bars = [];
  let barIdx = 0;
  let prevRoot = null;
  for (let ch = 0; ch < choruses; ch++) {
    form.forEach((bar, posInChorus) => {
      const t0 = lead + barIdx * 4 * beatSec;
      bars.push({ time: t0, label: bar.label, section: bar.section, posInChorus, chorus: ch + 1 });
      downbeats.push(t0);
      if (posInChorus === 0) chorusStarts.push(t0);
      const chordAt = (beat) => bar.chords[bar.chords.length === 1 ? 0 : beat < 2 ? 0 : 1];
      const nextBar = form[(posInChorus + 1) % form.length];
      for (let b = 0; b < 4; b++) {
        const tb = t0 + b * beatSec;
        beats.push(tb);
        const chord = chordAt(b);
        const iv = CHORD_INTERVALS[chord.quality];
        // Contrebasse : fondamentale, notes de l'accord, approche chromatique.
        let pc;
        const changes = b === 0 || (b === 2 && bar.chords.length > 1);
        if (changes) pc = chord.root;
        else if (b === 3) pc = (nextBar.chords[0].root + (rnd() < 0.5 ? 1 : 11)) % 12;
        else pc = (chord.root + iv[1 + Math.floor(rnd() * 3)]) % 12;
        let midi = 36 + pc;
        if (midi > 43) midi -= 12;
        if (prevRoot !== null && Math.abs(midi - prevRoot) > 7) midi += midi > prevRoot ? -12 : 12;
        midi = Math.max(28, Math.min(48, midi));
        prevRoot = midi;
        tone(tb + jit(), beatSec * 0.95, midiHz(midi), 0.32, [1, 0.6, 0.35, 0.2, 0.1], 0.5);
        // Ride : chaque temps + croche swing avant 3 et 1.
        hit(tb + jit(), 0.5, 0.05, 0.25, 0.95);
        if (b === 1 || b === 3) hit(tb + swing * beatSec + jit(), 0.3, 0.035, 0.2, 0.95);
        // Charleston au pied sur 2 et 4.
        if (b === 1 || b === 3) hit(tb + jit(), 0.08, 0.09, 0.03, 0.6);
        // Grosse caisse « plume » sur les 4 temps.
        tone(tb + jit(), 0.15, 55, 0.08, [1], 0.05);
      }
      // Piano : accords rythmés (charleston, anticipations).
      const patterns = [[0, 1 + swing], [1 + swing, 3 + swing], [0], [0, 2], [swing, 2 + swing]];
      const pat = patterns[Math.floor(rnd() * patterns.length)];
      for (const pb of pat) {
        const chord = chordAt(Math.floor(pb));
        const iv = CHORD_INTERVALS[chord.quality];
        const voicing = [iv[1], iv[3], iv[2], 14];
        for (const x of voicing) {
          let m = 52 + ((chord.root + x) % 12);
          if (m < 52) m += 12;
          tone(t0 + pb * beatSec + jit(), beatSec * 0.8, midiHz(m), 0.045, [1, 0.5, 0.25, 0.12, 0.06], 0.6);
        }
      }
      // Cymbale crash sur le 1 d'une nouvelle section, mise en place à la fin de la précédente.
      const secLen = tune === 'blues' ? 4 : 8;
      if (posInChorus % secLen === 0 && rnd() < (posInChorus === 0 ? 0.8 : 0.4)) {
        hit(t0 + jit(), 1.2, 0.1, 0.5, 0.8);
      }
      if (posInChorus % secLen === secLen - 1 && rnd() < 0.6) {
        hit(t0 + (2 + swing) * beatSec + jit(), 0.12, 0.12, 0.06, 0.3);
        hit(t0 + 3 * beatSec + jit(), 0.12, 0.14, 0.06, 0.3);
      }
      barIdx++;
    });
  }
  for (let i = 0; i < N; i++) out[i] += noise * (rnd() * 2 - 1);
  let peak = 0;
  for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0) for (let i = 0; i < N; i++) out[i] *= 0.8 / peak;
  return { samples: out, sampleRate, bpm, beats, downbeats, chorusStarts, bars, formLength: form.length };
}
