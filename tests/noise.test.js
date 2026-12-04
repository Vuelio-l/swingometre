// Le micro dans une salle de danse : souffle, conversations, pas, claquements de mains.
// Le filtre anti-bruit doit garder le tempo, les temps et, dans une salle calme, la forme.
// Lancer : bun test

import { describe, expect, test } from 'bun:test';
import { simulate } from '../tools/simulate.js';
import { FeatureExtractor } from '../src/analysis/features.js';
import { synthSwing } from '../src/demo/synth.js';
import { applyRoom } from '../src/demo/room.js';

const CALME = { snr: 20, babbleSnr: 12 };
const BONDE = { snr: 6, babbleSnr: 0 };

describe('micro dans une salle bruyante, filtre anti-bruit actif', () => {
  for (const c of [
    { bpm: 150, tune: 'aaba', choruses: 3 },
    { bpm: 140, tune: 'blues', choruses: 6 },
  ]) {
    test(`salle bondée : tempo et temps justes (${c.tune} à ${c.bpm} BPM)`, () => {
      const { checkpoints } = simulate({ ...c, seed: 2, room: BONDE, denoise: true });
      const last = checkpoints[checkpoints.length - 1];
      expect(Math.abs(last.bpm / c.bpm - 1)).toBeLessThan(0.01);
      expect(last.beatAcc).toBeGreaterThanOrEqual(0.9);
    }, 60000);

    test(`salle calme : forme reconnue (${c.tune} à ${c.bpm} BPM)`, () => {
      const { checkpoints } = simulate({ ...c, seed: 2, room: CALME, denoise: true });
      const last = checkpoints[checkpoints.length - 1];
      expect(last.form).toBe(c.tune === 'blues' ? 'blues' : 'AABA');
      expect(last.oneAcc).toBeGreaterThanOrEqual(0.9);
    }, 60000);
  }

  test('l’harmonie filtrée ne dépend pas du volume du micro', () => {
    const sr = 22050;
    const song = synthSwing({ bpm: 150, tune: 'aaba', choruses: 1, seed: 4, sampleRate: sr });
    const loud = applyRoom(song.samples, sr, { seed: 9, ...CALME });
    const quiet = loud.map((x) => x * 0.05);
    const chromas = (x) => {
      const fx = new FeatureExtractor(sr, { denoise: true });
      const out = [];
      for (let i = 0; i < x.length; i += 1024) fx.push(x.subarray(i, i + 1024), (f) => f.chroma && out.push(Float32Array.from(f.chroma)));
      return out;
    };
    const a = chromas(loud);
    const b = chromas(quiet);
    let diff = 0;
    let norm = 0;
    for (let k = 40; k < a.length; k++) {
      for (let p = 0; p < 12; p++) {
        diff += Math.abs(a[k][p] - b[k][p]);
        norm += Math.abs(a[k][p]);
      }
    }
    expect(diff / norm).toBeLessThan(0.02);
  }, 60000);
});
