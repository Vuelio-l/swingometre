// Tests pièce par pièce : chaque étage de l'analyse sur des entrées fabriquées à la main.
// Quand un test de bout en bout échoue, ceux-ci montrent quelle pièce est en cause.
// Lancer : bun test

import { describe, expect, test } from 'bun:test';
import { TempoEstimator } from '../src/analysis/tempo.js';
import { BeatTracker } from '../src/analysis/beats.js';
import { MeterTracker } from '../src/analysis/meter.js';
import { analyzeStructure } from '../src/analysis/structure.js';
import { FeatureExtractor, hopSizeFor } from '../src/analysis/features.js';
import { centerNormalize, chordVector } from '../src/analysis/music.js';
import { synthSwing, TUNES } from '../src/demo/synth.js';
import { makeTruth } from '../tools/simulate.js';
import { joinSongs, pauseSong } from '../tools/scenarios.js';

const FR = 22050 / 256; // trames par seconde du moteur à 22,05 kHz
const mod = (a, n) => ((a % n) + n) % n;

/** Courbe d'attaques : une bosse par temps (et la croche swing avant 2 et 4). */
function swingEnvelope({ bpm, seconds, swing = 2 / 3, eighths = 0.5, phase = 0.3 }) {
  const n = Math.round(seconds * FR);
  const env = new Float32Array(n);
  const P = (60 * FR) / bpm;
  const bump = (c, a) => {
    for (let k = Math.floor(c - 3); k <= Math.ceil(c + 3); k++) {
      if (k >= 0 && k < n) env[k] += a * Math.exp(-0.5 * ((k - c) / 1.2) ** 2);
    }
  };
  for (let b = 0; phase * FR + b * P < n; b++) {
    const c = phase * FR + b * P;
    bump(c, b % 2 ? 1 : 0.8);
    if (b % 2 === 0) bump(c + swing * P, eighths);
  }
  return { env, P, first: phase * FR };
}

describe('tempo', () => {
  for (const bpm of [120, 160, 220]) {
    test(`trouve ${bpm} BPM sur une courbe d'attaques swing`, () => {
      const { env } = swingEnvelope({ bpm, seconds: 8 });
      const tempo = new TempoEstimator(FR);
      let est = null;
      for (let k = 0; k < 6; k++) est = tempo.update(env); // l'estimation s'affermit à chaque mise à jour
      expect(Math.abs(est.bpm / bpm - 1)).toBeLessThan(0.02);
      // Plus le tempo est rapide, plus la demi-pulsation lui fait concurrence : confiance moindre.
      expect(est.confidence).toBeGreaterThan(bpm > 200 ? 0.15 : 0.3);
    });
  }

  test('ne prend pas les croches swing pour le temps (piège de l’octave)', () => {
    const { env } = swingEnvelope({ bpm: 130, seconds: 8, eighths: 0.9 });
    const est = new TempoEstimator(FR).update(env);
    expect(Math.abs(est.bpm / 130 - 1)).toBeLessThan(0.02);
  });

  test('silence : pas de tempo', () => {
    expect(new TempoEstimator(FR).update(new Float32Array(Math.round(8 * FR)))).toBeNull();
  });
});

describe('suivi des temps', () => {
  test('se cale sur les temps et y reste', () => {
    const { env, P, first } = swingEnvelope({ bpm: 150, seconds: 20, eighths: 0.3 });
    const envAt = (f) => {
      const i = Math.floor(f);
      if (i < 0 || i + 1 >= env.length) return 0;
      return env[i] + (env[i + 1] - env[i]) * (f - i);
    };
    const tracker = new BeatTracker(FR);
    const beats = [];
    for (let cur = 0; cur < env.length; cur += 8) beats.push(...tracker.step(envAt, cur, 0, P));
    expect(beats.length).toBeGreaterThan(30);
    // Chaque temps trouvé tombe à moins de 30 ms d'un vrai temps.
    for (const b of beats.slice(5)) {
      const k = Math.round((b.frame - first) / P);
      expect(Math.abs(b.frame - (first + k * P)) / FR).toBeLessThan(0.03);
    }
  });
});

describe('le « 1 »', () => {
  /** Indices fabriqués : charleston sur 2 et 4, accords nets et crash sur le 1. */
  function feed(meter, d, beats, { clear = true } = {}) {
    for (let i = 0; i < beats; i++) {
      const r = mod(i - d, 4);
      meter.add(i, { hc: clear && r === 0 ? 0.6 : 0.3, hi: clear ? (r % 2 ? 0.6 : 0.3) + (r === 0 ? 0.1 : 0) : 0.4 });
      meter.addBarFit(i, clear ? [0.8, 0.6, 0.7, 0.6][r] : 0.65);
    }
    return meter.estimate();
  }

  test('trouve la phase du 1 avec assurance', () => {
    const est = feed(new MeterTracker(), 2, 96);
    expect(est.phase).toBe(2);
    expect(est.confidence).toBeGreaterThan(0.6);
  });

  test('sans indice, il ne se dit pas sûr', () => {
    expect(feed(new MeterTracker(), 0, 96, { clear: false }).confidence).toBeLessThan(0.2);
  });

  test('trop tôt pour décider : pas de réponse', () => {
    expect(feed(new MeterTracker(), 1, 6).phase).toBeNull();
  });
});

describe('structure', () => {
  /** Mesures « idéales » d'une grille, à partir d'une position dans le chorus. */
  function tuneBarsFrom(tune, choruses, startPos = 0, noise = 0.15, seed = 1) {
    let a = seed;
    const rnd = () => ((a = (a * 16807) % 2147483647) / 2147483647) * 2 - 1;
    const T = TUNES[tune];
    const form = [];
    T.sections.forEach(([label, bars]) => {
      for (const chords of bars ?? T.sections.find(([l, x]) => l === label && x)[1]) form.push(chords);
    });
    const out = [];
    for (let j = startPos; j < startPos + choruses * form.length; j++) {
      const raw = new Float32Array(12);
      for (const c of form[j % form.length]) chordVector(c.root, c.quality, 1 / form[j % form.length].length, raw);
      for (let k = 0; k < 12; k++) raw[k] = Math.max(0, raw[k] + noise * rnd());
      out.push({ raw, chroma: centerNormalize(raw), energy: 1, accent: 1, fill: 1 });
    }
    return { bars: out, L: form.length };
  }

  for (const [tune, form, start] of [['aaba', 'AABA', 5], ['abac', 'ABAC', 11], ['rhythm', 'AABA', 0], ['blues', 'blues', 7]]) {
    test(`${tune} : forme ${form} et début du chorus, en arrivant mesure ${start + 1}`, () => {
      const { bars, L } = tuneBarsFrom(tune, tune === 'blues' ? 5 : 3, start);
      const res = analyzeStructure(bars);
      expect(res.form).toBe(form);
      expect(res.length).toBe(L);
      expect(res.offset).toBe(mod(-start, L));
    });
  }

  test('trop peu de mesures : on apprend encore', () => {
    expect(analyzeStructure(tuneBarsFrom('aaba', 1).bars.slice(0, 12)).status).toBe('learning');
  });
});

describe('descripteurs et filtre anti-bruit', () => {
  test('taille de saut : ~11,6 ms quelle que soit la fréquence', () => {
    expect(hopSizeFor(22050)).toBe(256);
    expect(hopSizeFor(44100)).toBe(512);
    expect(hopSizeFor(48000)).toBe(512);
  });

  const sr = 22050;
  const lcg = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  /** Moyenne du flux (attaques) et du chroma après 2 s, filtre coupé ou activé. */
  function features(x, denoise) {
    const fx = new FeatureExtractor(sr, { denoise });
    let flux = 0;
    let n = 0;
    const chroma = new Float32Array(12);
    for (let i = 0; i < x.length; i += 1024) {
      fx.push(x.subarray(i, i + 1024), (f) => {
        if (f.time < 2) return;
        flux += f.flux;
        n++;
        if (f.chroma) for (let k = 0; k < 12; k++) chroma[k] += f.chroma[k];
      });
    }
    return { flux: flux / n, chroma: centerNormalize(chroma) };
  }

  // Les bandes sous 60 Hz sont ignorées, mais un choc grave déborde un peu au-dessus :
  // il reste une partie des attaques (c'est le plafond des pics, dans le moteur, qui finit le travail).
  test('les pas des danseurs (grave sourd) font moins d’attaques', () => {
    const x = new Float32Array(8 * sr);
    for (let t = 0.1; t < 8; t += 0.37) {
      const s0 = Math.round(t * sr);
      for (let i = 0; i < 0.12 * sr; i++) x[s0 + i] += 0.5 * Math.sin((2 * Math.PI * 45 * i) / sr) * Math.exp(-i / sr / 0.035);
    }
    expect(features(x, true).flux).toBeLessThan(0.85 * features(x, false).flux);
  });

  test('sous un souffle fort, l’accord tenu ressort mieux dans l’harmonie', () => {
    const rnd = lcg(11);
    let lp = 0;
    const x = Float32Array.from({ length: 8 * sr }, (_, i) => {
      let v = 0;
      for (const midi of [60, 64, 67, 70]) v += 0.05 * Math.sin((2 * Math.PI * 440 * 2 ** ((midi - 69) / 12) * i) / sr);
      lp = 0.9 * lp + 0.1 * rnd();
      return v + 1.2 * lp + 0.15 * rnd();
    });
    const target = centerNormalize(chordVector(0, '7'));
    const fit = (c) => c.reduce((t, v, k) => t + v * target[k], 0);
    expect(fit(features(x, true).chroma)).toBeGreaterThan(fit(features(x, false).chroma));
  });
});

describe('outils de test', () => {
  test('même graine, même morceau à 22 et 48 kHz', () => {
    const a = synthSwing({ tune: 'blues', choruses: 1, seed: 9, sampleRate: 22050 });
    const b = synthSwing({ tune: 'blues', choruses: 1, seed: 9, sampleRate: 48000 });
    expect(b.beats).toEqual(a.beats);
    expect(b.bars.map((x) => x.label)).toEqual(a.bars.map((x) => x.label));
  });

  test('intro, tag et fin : la vérité compte le 8 à partir du chorus', () => {
    const song = synthSwing({ tune: 'aaba', choruses: 1, seed: 1, intro: 4, tag: true });
    const kinds = song.bars.map((b) => b.kind);
    expect(kinds.slice(0, 4)).toEqual(['intro', 'intro', 'intro', 'intro']);
    expect(kinds.at(-1)).toBe('end');
    const truth = makeTruth(song);
    const firstChorus = song.bars.find((b) => b.kind === 'chorus');
    expect(truth.at(firstChorus.time + 0.01).count).toBe(1);
    expect(truth.at(song.musicEnd + 0.5)).toBeNull();
  });

  test('playlist et pause : la vérité suit le son', () => {
    const s1 = synthSwing({ tune: 'blues', choruses: 1, seed: 1 });
    const s2 = synthSwing({ tune: 'blues', choruses: 1, seed: 2 });
    const joined = joinSongs([{ song: s1, gap: 2 }, { song: s2 }]);
    expect(joined.samples.length).toBe(s1.samples.length + 2 * s1.sampleRate + s2.samples.length);
    expect(joined.songs[1].start).toBeCloseTo(s1.samples.length / s1.sampleRate + 2, 5);
    const paused = pauseSong(s1, 10, 3);
    expect(paused.beats.find((t) => t >= 10)).toBeGreaterThanOrEqual(13);
    expect(makeTruth(paused).at(11.5)).toBeNull();
  });
});
