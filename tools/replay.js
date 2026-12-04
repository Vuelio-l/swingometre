// Rejoue des écoutes enregistrées (ou n'importe quel WAV) dans le moteur et compare ce qu'il
// trouve aux tapes de l'utilisateur, prises comme vérité :
//  - « C'est le 1 » : le temps le plus proche de la tape devait afficher 1 ;
//  - « Début de chorus » : il devait tomber sur la première mesure d'un chorus.
// Le moteur n'applique pas les tapes ici : on mesure l'analyse automatique.
//
//   bun tools/replay.js [fichier.wav | fichier.zip | dossier]     (par défaut : recordings/)
//   bun tools/replay.js recordings --save           enregistre la référence (*.expected.json)
//   bun tools/replay.js recordings --json           résultats en JSON
//
// Sort en erreur (code 1) si un enregistrement recule par rapport à sa référence.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseWav } from '../src/audio/wav.js';
import { unzipOne } from '../src/audio/zip.js';
import { Engine } from '../src/analysis/engine.js';
import { SURE } from './simulate.js';

/** Ce qu'affichait l'appli sur le temps le plus proche de l'instant t. */
function nearestBeat(engine, t) {
  const pos = engine.positionAt(t);
  if (!pos || !engine.periodSec) return pos;
  const shift = pos.frac > 0.5 ? (1 - pos.frac) * engine.periodSec : -pos.frac * engine.periodSec;
  return engine.positionAt(t + shift + 0.001);
}

function judge(engine, mark) {
  const pos = nearestBeat(engine, mark.t);
  const out = { type: mark.type, t: mark.t, count: pos?.count ?? null, sure: (pos?.conf?.eight ?? 0) >= SURE };
  if (mark.type === 'one') {
    out.ok = pos?.count === 1;
    out.barOk = pos?.beatInBar === 1; // au moins le 1 de la mesure (peut-être le 5 du 8)
  } else {
    out.ok = pos?.beatInBar === 1 && pos?.posInChorus === 0;
    out.barOk = pos?.beatInBar === 1 && pos?.barInSection === 1; // début de phrase
  }
  return out;
}

/** Rejoue un fichier ; renvoie le résumé. */
export function replayFile(path, { denoise } = {}) {
  // Un .zip vient du lien Claude : le .wav est dedans, sans compression.
  let bytes = new Uint8Array(readFileSync(path));
  if (/\.zip$/i.test(path)) bytes = unzipOne(bytes, '.wav').data;
  const wav = parseWav(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const meta = wav.meta ?? {};
  const engine = new Engine({ sampleRate: wav.sampleRate, denoise: denoise ?? !!meta.denoise });
  const marks = (meta.marks ?? []).filter((m) => m.type === 'one' || m.type === 'chorus').sort((a, b) => a.t - b.t);
  const checks = [];
  const timeline = [];
  let k = 0;
  let next = 10;
  for (let i = 0; i < wav.samples.length; i += 1024) {
    engine.push(wav.samples.subarray(i, Math.min(i + 1024, wav.samples.length)));
    // On juge une tape 0,3 s après : ce que l'appli affichait alors, pas ce qu'elle saura plus tard.
    while (k < marks.length && engine.time >= marks[k].t + 0.3) checks.push(judge(engine, marks[k++]));
    if (engine.time >= next) {
      const s = engine.structureView;
      timeline.push({ t: Math.round(engine.time), bpm: engine.bpm ? Math.round(engine.bpm) : null, form: s?.status === 'form' ? s.form : null });
      next += 10;
    }
  }
  while (k < marks.length) checks.push(judge(engine, marks[k++]));
  const rate = (list, key) => (list.length ? list.filter((c) => c[key]).length / list.length : null);
  const ones = checks.filter((c) => c.type === 'one');
  const chs = checks.filter((c) => c.type === 'chorus');
  const sureOnes = ones.filter((c) => c.sure);
  return {
    file: basename(path),
    seconds: Math.round(wav.samples.length / wav.sampleRate),
    sampleRate: wav.sampleRate,
    source: meta.kind ?? null,
    denoise: denoise ?? !!meta.denoise,
    bpm: engine.bpm ? Math.round(engine.bpm * 10) / 10 : null,
    forms: [...new Set(timeline.map((x) => x.form).filter(Boolean))],
    ones: { n: ones.length, ok: rate(ones, 'ok'), barOk: rate(ones, 'barOk'), sureWrong: sureOnes.length ? 1 - rate(sureOnes, 'ok') : null },
    choruses: { n: chs.length, ok: rate(chs, 'ok'), phraseOk: rate(chs, 'barOk') },
    events: engine.events.map((e) => `${Math.round(e.time)} s ${e.text}`),
    timeline,
    checks,
  };
}

/** Reculs par rapport à la référence enregistrée. */
export function compareToExpected(r, expected) {
  const out = [];
  const drop = (a, b, tol, label) => {
    if (a !== null && b !== null && a < b - tol) out.push(`${label} : ${Math.round(100 * b)} % → ${Math.round(100 * a)} %`);
  };
  drop(r.ones.ok, expected.ones?.ok ?? null, 0.1, '« 1 » juste');
  drop(r.choruses.ok, expected.choruses?.ok ?? null, 0.15, 'début de chorus juste');
  if (expected.bpm && r.bpm && Math.abs(r.bpm / expected.bpm - 1) > 0.03) out.push(`tempo : ${expected.bpm} → ${r.bpm} BPM`);
  return out;
}

export function listRecordings(target) {
  if (!existsSync(target)) return [];
  if (statSync(target).isFile()) return [target];
  return readdirSync(target)
    .filter((f) => /\.(wav|zip)$/i.test(f))
    .map((f) => join(target, f));
}

export const expectedPath = (wavPath) => wavPath.replace(/\.(wav|zip)$/i, '.expected.json');

if (import.meta.main) {
  const args = process.argv.slice(2);
  const target = args.find((a) => !a.startsWith('--')) ?? 'recordings';
  const files = listRecordings(target);
  if (!files.length) {
    console.log(`Aucun fichier .wav ou .zip dans ${target}.`);
    process.exit(0);
  }
  const pct = (x) => (x === null ? '—' : `${Math.round(100 * x)} %`);
  let regressions = 0;
  const all = [];
  for (const f of files) {
    const r = replayFile(f);
    all.push(r);
    const exp = existsSync(expectedPath(f)) ? JSON.parse(readFileSync(expectedPath(f), 'utf8')) : null;
    if (!args.includes('--json')) {
      console.log(`\n${r.file} — ${Math.floor(r.seconds / 60)} min ${r.seconds % 60} s, ${r.sampleRate} Hz, source ${r.source ?? '?'}, filtre ${r.denoise ? 'oui' : 'non'}`);
      console.log(`  tempo final ${r.bpm ?? '—'} BPM ; formes vues : ${r.forms.join(', ') || '—'}`);
      console.log(`  « C'est le 1 » : ${r.ones.n} tapes, compte juste ${pct(r.ones.ok)} (1 de la mesure ${pct(r.ones.barOk)}), doré mais faux ${pct(r.ones.sureWrong)}`);
      console.log(`  « Début de chorus » : ${r.choruses.n} tapes, juste ${pct(r.choruses.ok)} (début de phrase ${pct(r.choruses.phraseOk)})`);
      console.log(`  journal : ${r.events.join(' · ')}`);
    }
    if (args.includes('--save')) {
      const { checks, timeline, events, ...summary } = r;
      writeFileSync(expectedPath(f), `${JSON.stringify(summary, null, 2)}\n`);
    } else if (exp) {
      const reg = compareToExpected(r, exp);
      for (const x of reg) console.log(`  ✗ recul : ${x}`);
      regressions += reg.length;
    }
  }
  if (args.includes('--json')) console.log(JSON.stringify(all, null, 2));
  if (args.includes('--save')) console.log('\nRéférences enregistrées (*.expected.json).');
  if (regressions) process.exit(1);
}
