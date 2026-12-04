// Le moteur écoute des morceaux de swing synthétiques dont on connaît la vérité.
// Lancer : bun test

import { describe, expect, test } from 'bun:test';
import { simulate } from '../tools/simulate.js';

const CASES = [
  { bpm: 120, tune: 'aaba', choruses: 3, form: 'AABA' },
  { bpm: 160, tune: 'aaba', choruses: 3, start: 37, form: 'AABA' },
  { bpm: 200, tune: 'aaba', choruses: 3, form: 'AABA' },
  { bpm: 240, tune: 'aaba', choruses: 4, form: 'AABA' },
  { bpm: 140, tune: 'blues', choruses: 6, form: 'blues' },
  { bpm: 180, tune: 'blues', choruses: 6, start: 20, form: 'blues' },
];

describe('analyse en direct sur swing synthétique', () => {
  for (const c of CASES) {
    const name = `${c.tune} à ${c.bpm} BPM${c.start ? `, écoute à partir de ${c.start} s` : ''}`;
    test(name, () => {
      const { checkpoints } = simulate({ ...c, seed: 7 });
      const last = checkpoints[checkpoints.length - 1];
      expect(Math.abs(last.bpm / c.bpm - 1)).toBeLessThan(0.01);
      expect(last.beatAcc).toBeGreaterThanOrEqual(0.9);
      expect(last.oneAcc).toBeGreaterThanOrEqual(0.9);
      expect(last.eightAcc).toBeGreaterThanOrEqual(0.9);
      expect(last.form).toBe(c.form);
      expect(last.placeAcc).toBeGreaterThanOrEqual(0.9);
    }, 60000);
  }

  test('le tempo est trouvé en moins de 10 s', () => {
    const { checkpoints } = simulate({ bpm: 168, tune: 'aaba', choruses: 1, seed: 3 });
    expect(Math.abs(checkpoints[0].bpm / 168 - 1)).toBeLessThan(0.02);
  }, 60000);
});
