// Banc d'essai du filtre anti-bruit : même morceau, salle plus ou moins bruyante,
// filtre coupé puis activé. Usage : bun tools/noise-bench.js [graines, ex. 1,2,3]

import { simulate } from './simulate.js';
import { DENOISE } from '../src/analysis/features.js';

const ROOMS = {
  propre: null,
  calme: { snr: 20, babbleSnr: 12 },
  bal: { snr: 12, babbleSnr: 4 },
  bondé: { snr: 6, babbleSnr: 0 },
};
const SONGS = [
  { bpm: 150, tune: 'aaba', choruses: 3 },
  { bpm: 190, tune: 'aaba', choruses: 3, start: 20 },
  { bpm: 140, tune: 'blues', choruses: 6 },
];

export function bench(seeds = [1, 2]) {
  const rows = [];
  for (const [roomName, room] of Object.entries(ROOMS)) {
    for (const denoise of [false, true]) {
      if (!room && denoise) continue;
      const acc = { tempo: 0, beat: 0, one: 0, eight: 0, form: 0, place: 0, formAt: [], n: 0 };
      for (const song of SONGS) {
        for (const seed of seeds) {
          const r = simulate({ ...song, seed, room, denoise });
          const last = r.checkpoints[r.checkpoints.length - 1];
          const expected = song.tune === 'blues' ? 'blues' : 'AABA';
          acc.tempo += Math.abs(last.bpm / song.bpm - 1) < 0.02 ? 1 : 0;
          acc.beat += last.beatAcc;
          acc.one += last.oneAcc;
          acc.eight += last.eightAcc;
          acc.form += last.form === expected ? 1 : 0;
          acc.place += last.placeAcc;
          const found = r.checkpoints.find((c) => c.form === expected && c.placeAcc > 0.9);
          acc.formAt.push(found ? found.t : Infinity);
          acc.n++;
        }
      }
      const pct = (x) => `${Math.round((100 * x) / acc.n)} %`;
      const ok = acc.formAt.filter(Number.isFinite);
      rows.push({
        salle: roomName,
        filtre: room ? (denoise ? 'oui' : 'non') : '—',
        tempo: pct(acc.tempo),
        temps: pct(acc.beat),
        '« 1 »': pct(acc.one),
        '« 8 »': pct(acc.eight),
        forme: pct(acc.form),
        place: pct(acc.place),
        'forme en': ok.length ? `${Math.round(ok.reduce((a, b) => a + b, 0) / ok.length)} s` : '—',
      });
    }
  }
  return rows;
}

if (import.meta.main) {
  const seeds = (process.argv[2] ?? '1,2').split(',').map(Number);
  // Réglages du filtre à essayer, en JSON : bun tools/noise-bench.js 1,2 '{"chromaHold":5}'
  if (process.argv[3]) Object.assign(DENOISE, JSON.parse(process.argv[3]));
  console.table(bench(seeds));
}
