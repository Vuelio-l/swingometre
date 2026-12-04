// Vrais morceaux : ceux de audio/ (non versionnés, la musique reste chez vous), décrits dans
// tests/real-songs.json. Sans le fichier .wav, le test est ignoré.
// Les défauts connus sont listés en test.todo : à corriger, puis à passer en test.
// Lancer : bun test (bun test --todo pour voir où en sont les défauts connus)

import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { replayFile } from '../tools/replay.js';
import { parseWav } from '../src/audio/wav.js';
import { applyRoom } from '../src/demo/room.js';
import { Engine } from '../src/analysis/engine.js';

const SONGS = JSON.parse(readFileSync(new URL('./real-songs.json', import.meta.url), 'utf8'));
const near = (bpm, ref, tol = 0.03) => bpm !== null && Math.abs(bpm / ref - 1) <= tol;
/** Le morceau entendu au micro dans une salle bruyante (comme l'iPhone près d'une enceinte). */
function throughRoom(path) {
  const b = readFileSync(path);
  const w = parseWav(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const x = applyRoom(w.samples, w.sampleRate, { snr: 12, babbleSnr: 4 });
  const e = new Engine({ sampleRate: w.sampleRate, denoise: true });
  const tempos = []; // { t, bpm } toutes les 5 s
  let next = 10;
  for (let i = 0; i < x.length; i += 1024) {
    e.push(x.subarray(i, i + 1024));
    if (e.time >= next) {
      tempos.push({ t: next, bpm: e.bpm });
      next += 5;
    }
  }
  return { tempos, events: e.events };
}
const cache = new Map();
const once = (key, fn) => {
  if (!cache.has(key)) cache.set(key, fn());
  return cache.get(key);
};
const replay = (path) => once(path, () => replayFile(path));
const room = (path) => once(`${path} salle`, () => throughRoom(path));

for (const [name, info] of Object.entries(SONGS)) {
  if (name.startsWith('_')) continue;
  const path = `audio/${name}.wav`;
  describe(info.title, () => {
    if (!existsSync(path)) {
      test.skip(`pas de ${path} sur cette machine`, () => {});
      return;
    }
    test('tempo juste à la fin', () => {
      const r = replay(path);
      expect(near(r.timeline.at(-2)?.bpm ?? null, info.bpm)).toBe(true);
    }, 120000);

    test('tempo juste au moins 80 % du temps après 30 s', () => {
      const late = replay(path).timeline.filter((x) => x.t >= 30);
      expect(late.filter((x) => near(x.bpm, info.bpm)).length / late.length).toBeGreaterThanOrEqual(0.8);
    }, 120000);

    test('une forme est reconnue', () => {
      expect(replay(path).forms.length).toBeGreaterThan(0);
    }, 120000);

    test('au micro dans une salle bruyante : tempo juste et stable après 30 s', () => {
      const r = room(path);
      const late = r.tempos.filter((x) => x.t >= 30);
      expect(late.filter((x) => near(x.bpm, info.bpm, 0.05)).length / late.length).toBeGreaterThanOrEqual(0.9);
      expect(r.events.filter((e) => e.time > 30 && e.text.startsWith('Changement de tempo')).map((e) => e.text)).toEqual([]);
    }, 120000);

    if (info.forme) {
      test(`la forme reconnue à la fin est la bonne (${info.forme})`, () => {
        expect(replay(path).timeline.findLast((x) => x.form)?.form).toBe(info.forme);
      }, 120000);
    }

    // Défauts connus : test.todo tant qu'ils ne sont pas corrigés (bun test --todo pour les voir).
    const check = (key, label, fn) => ((info.defauts ?? []).includes(key) ? test.todo : test)(label, fn, 120000);
    check('tempoDebut', 'tempo juste dès le début (10 à 30 s)', () => {
      expect(replay(path).timeline.filter((x) => x.t <= 30 && !near(x.bpm, info.bpm))).toEqual([]);
    });
    check('tempoDebutMicro', 'au micro : tempo juste dès le début (10 à 30 s)', () => {
      expect(room(path).tempos.filter((x) => x.t < 30 && !near(x.bpm, info.bpm, 0.05))).toEqual([]);
    });
    check('fauxNouveau', 'aucun faux « Nouveau morceau » pendant le morceau', () => {
      expect(replay(path).events.filter((e) => e.endsWith('Nouveau morceau'))).toEqual([]);
    });
    check('formeInstable', 'la forme ne change pas une fois trouvée', () => {
      expect(replay(path).forms.length).toBe(1);
    });
  });
}
