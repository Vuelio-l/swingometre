// Banc d'essai complet : beaucoup de morceaux synthétiques et de situations, et des taux
// de réussite plutôt qu'un seul cas qui passe. Plus long que bun test (quelques minutes).
//
//   bun tools/bench.js                 tableau des résultats, comparé à la référence enregistrée
//   bun tools/bench.js --save          enregistre les résultats comme nouvelle référence
//   bun tools/bench.js --only "salle bal"   un seul groupe
//   bun tools/bench.js --detail        une ligne par écoute
//   bun tools/bench.js --sans-filtre   filtre anti-bruit coupé partout : ce qu'il apporte
//   bun tools/bench.js --filtre '{"chromaHold":5}'   autres réglages du filtre (voir DENOISE)
//
// Sort en erreur (code 1) si un groupe recule nettement par rapport à la référence.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { simulate } from './simulate.js';
import { synthSwing } from '../src/demo/synth.js';
import { DENOISE } from '../src/analysis/features.js';
import { joinSongs, pauseSong } from './scenarios.js';

const BASELINE = new URL('./bench-baseline.json', import.meta.url);
// Salles simulées (src/demo/room.js) : rapport signal/bruit du souffle et des conversations, en dB.
const ROOMS = { calme: { snr: 20, babbleSnr: 12 }, bal: { snr: 12, babbleSnr: 4 }, bondée: { snr: 6, babbleSnr: 0 } };
const CH = { aaba: 3, abac: 3, rhythm: 3, blues: 6 };

/** Chaque groupe : une liste d'écoutes { name, opts } (options de simulate). */
export const GROUPS = {
  grilles: () => {
    const out = [];
    for (const tune of ['aaba', 'abac', 'rhythm', 'blues']) {
      for (const bpm of [130, 170, 210]) for (const seed of [1, 2]) out.push({ name: `${tune} ${bpm} g${seed}`, opts: { tune, bpm, choruses: CH[tune], seed } });
    }
    return out;
  },
  '48 kHz': () =>
    ['aaba', 'blues'].flatMap((tune) => [1, 2].map((seed) => ({ name: `${tune} 160 g${seed}`, opts: { tune, bpm: 160, choruses: CH[tune], seed, sampleRate: 48000 } }))),
  variantes: () => {
    const V = {
      'intro + tag': { intro: 4, tag: true },
      breaks: { breaks: true },
      balais: { drums: 'brushes' },
      'sans batterie': { drums: 'none' },
      'two-beat': { bass: 'two' },
      'accélère 4 %': { drift: 0.04 },
      'autre tonalité': { key: 5 },
      'en cours de route': { start: 37 },
      'swing léger': { swing: 0.6 },
    };
    return Object.entries(V).flatMap(([v, o]) =>
      [['aaba', 160], ['blues', 150]].map(([tune, bpm]) => ({ name: `${v} ${tune}`, opts: { tune, bpm, choruses: CH[tune], seed: 3, ...o } })),
    );
  },
  // Micro dans une salle de danse, une salle par groupe.
  ...Object.fromEntries(
    Object.entries(ROOMS).map(([room, r]) => [
      `salle ${room}`,
      () =>
        [['aaba', 150], ['blues', 140], ['aaba', 185], ['blues', 165]].flatMap(([tune, bpm]) =>
          [1, 2].map((seed) => ({ name: `${tune} ${bpm} g${seed}`, opts: { tune, bpm, choruses: CH[tune], seed, room: r, denoise: true } })),
        ),
    ]),
  ),
  // L'orchestre s'arrête deux mesures, le soliste continue : le morceau ne change pas.
  'breaks en salle': () =>
    Object.entries(ROOMS).flatMap(([room, r]) =>
      [['aaba', 160], ['blues', 150]].map(([tune, bpm]) => ({
        name: `${room} ${tune} ${bpm}`,
        opts: { tune, bpm, choruses: CH[tune], seed: 4, breaks: true, room: r, denoise: true },
      })),
    ),
  playlist: () =>
    [null, ROOMS.bal].flatMap((room) =>
      [[150, 0.4], [152, 2], [180, 1]].map(([bpmB, gap]) => ({
        name: `${room ? 'bal' : 'propre'} 150 → ${bpmB}, blanc ${gap} s`,
        song: () =>
          joinSongs([
            { song: synthSwing({ bpm: 150, tune: 'aaba', choruses: 2, seed: 4 }), gap },
            { song: synthSwing({ bpm: bpmB, tune: 'blues', choruses: 5, seed: 5 }) },
          ]),
        opts: { room, denoise: !!room },
        playlist: true,
      })),
    ),
  pause: () =>
    [null, ROOMS.bal].map((room) => ({
      name: `${room ? 'bal' : 'propre'} pause 4 s au milieu`,
      song: () => pauseSong(synthSwing({ bpm: 160, tune: 'aaba', choruses: 3, seed: 6 }), 50.3, 4),
      opts: { room, denoise: !!room },
    })),
};

function endBpm(song) {
  const end = song.musicEnd ?? Infinity;
  const b = song.beats.filter((t) => t < end - 1);
  return b.length > 8 ? (60 * 8) / (b.at(-1) - b.at(-9)) : song.bpm;
}

const median = (a) => {
  const v = a.filter((x) => x !== null && Number.isFinite(x)).sort((x, y) => x - y);
  return v.length ? v[v.length >> 1] : null;
};
const meanOf = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

/** Fait tourner un groupe et renvoie ses chiffres. noFilter : filtre anti-bruit coupé partout. */
export function runGroup(name, { verbose = false, noFilter = false } = {}) {
  const runs = GROUPS[name]();
  const rows = [];
  for (const run of runs) {
    const r = simulate({ ...run.opts, ...(noFilter && { denoise: false }), song: run.song ? run.song() : null });
    const d = r.dancer;
    const expected = r.song.form;
    const songChanges = r.engine.events.filter((e) => e.text === 'Nouveau morceau').length;
    rows.push({
      écoute: run.name,
      // Tempo de la fin du morceau (il peut avoir accéléré) : écart des derniers temps joués.
      tempo: Math.abs(r.final.bpm / endBpm(r.song) - 1) < 0.02,
      compte: d.countAcc,
      doré: d.sureShare,
      dorFaux: d.sureWrong,
      nDoré: d.sureCount,
      nDoréFaux: d.sureWrongCount,
      justeDès: d.lockAt,
      sauts: d.jumpsPerMin,
      forme: d.finalForm === expected,
      place: d.placeAcc,
      ...(run.playlist ? { nouveau: songChanges >= 1 } : {}),
    });
  }
  if (verbose) {
    console.table(
      rows.map(({ nDoré, nDoréFaux, ...x }) => ({
        ...x,
        compte: `${Math.round(100 * x.compte)} %`,
        doré: `${Math.round(100 * x.doré)} %`,
        dorFaux: `${Math.round(100 * x.dorFaux)} %`,
        justeDès: x.justeDès === null ? '—' : `${Math.round(x.justeDès)} s`,
        sauts: x.sauts.toFixed(1),
        place: `${Math.round(100 * x.place)} %`,
      })),
    );
  }
  const summary = {
    écoutes: rows.length,
    tempo: meanOf(rows.map((x) => (x.tempo ? 1 : 0))),
    compte: meanOf(rows.map((x) => x.compte)),
    doré: meanOf(rows.map((x) => x.doré)),
    // Sur l'ensemble du temps doré de toutes les écoutes du groupe.
    dorFaux: rows.reduce((t, x) => t + x.nDoréFaux, 0) / Math.max(1, rows.reduce((t, x) => t + x.nDoré, 0)),
    justeDès: median(rows.map((x) => x.justeDès)),
    sauts: meanOf(rows.map((x) => x.sauts)),
    forme: meanOf(rows.map((x) => (x.forme ? 1 : 0))),
    place: meanOf(rows.map((x) => x.place)),
  };
  if (rows.some((x) => 'nouveau' in x)) summary.nouveau = meanOf(rows.map((x) => (x.nouveau ? 1 : 0)));
  return { rows, summary };
}

// Reculs tolérés avant de signaler une régression (en points de pourcentage).
const TOLERANCE = { tempo: 0.05, compte: 0.05, forme: 0.1, place: 0.1, nouveau: 0.1 };
const WORSE_IF_HIGHER = { dorFaux: 0.03 };

if (import.meta.main) {
  const args = process.argv.slice(2);
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
  const names = only ? [only] : Object.keys(GROUPS);
  const verbose = args.includes('--detail');
  const noFilter = args.includes('--sans-filtre');
  const tweak = args.includes('--filtre') ? JSON.parse(args[args.indexOf('--filtre') + 1]) : null;
  if (tweak) Object.assign(DENOISE, tweak);
  // Réglages modifiés : rien à comparer à la référence, ni à enregistrer.
  const base = noFilter || tweak ? {} : existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {};
  const results = {};
  const t0 = performance.now();
  for (const name of names) {
    results[name] = runGroup(name, { verbose, noFilter }).summary;
    console.log(`… ${name} (${results[name].écoutes} écoutes)`);
  }
  const pct = (x) => (x === undefined ? '' : `${Math.round(100 * x)} %`);
  console.table(
    Object.fromEntries(
      Object.entries(results).map(([k, s]) => [
        k,
        {
          tempo: pct(s.tempo),
          'compte juste': pct(s.compte),
          doré: pct(s.doré),
          'doré mais faux': pct(s.dorFaux),
          'juste dès': s.justeDès === null ? '—' : `${Math.round(s.justeDès)} s`,
          'sauts/min': s.sauts.toFixed(2),
          forme: pct(s.forme),
          place: pct(s.place),
          'nouveau morceau': pct(s.nouveau),
        },
      ]),
    ),
  );
  const regressions = [];
  for (const [k, s] of Object.entries(results)) {
    const b = base[k];
    if (!b) continue;
    for (const [m, tol] of Object.entries(TOLERANCE)) if (b[m] !== undefined && s[m] < b[m] - tol) regressions.push(`${k} : ${m} ${pct(b[m])} → ${pct(s[m])}`);
    for (const [m, tol] of Object.entries(WORSE_IF_HIGHER)) if (b[m] !== undefined && s[m] > b[m] + tol) regressions.push(`${k} : ${m} ${pct(b[m])} → ${pct(s[m])}`);
  }
  console.log(`Durée : ${((performance.now() - t0) / 1000).toFixed(0)} s`);
  if (args.includes('--save') && !noFilter && !tweak) {
    writeFileSync(BASELINE, `${JSON.stringify({ ...base, ...results }, null, 2)}\n`);
    console.log('Référence enregistrée dans tools/bench-baseline.json');
  } else if (regressions.length) {
    console.log('Recul par rapport à la référence :');
    for (const r of regressions) console.log('  ✗', r);
    process.exit(1);
  } else if (Object.keys(base).length) {
    console.log('Aucun recul par rapport à la référence.');
  }
}
