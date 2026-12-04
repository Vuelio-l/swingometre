// Enregistrements : la chaîne complète (enregistrer, écrire le WAV, le relire, rejouer) sur
// un morceau synthétique, puis vos vrais enregistrements de recordings/ s'il y en a.
// Lancer : bun test

import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Recorder } from '../src/audio/recorder.js';
import { encodeWav, parseWav, toInt16 } from '../src/audio/wav.js';
import { synthSwing } from '../src/demo/synth.js';
import { compareToExpected, expectedPath, listRecordings, replayFile } from '../tools/replay.js';

describe('fichiers WAV', () => {
  test('écrire puis relire : même son, mêmes réglages', () => {
    const x = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i / 10) * 0.5);
    const meta = { kind: 'mic', marks: [{ type: 'one', t: 1.25 }], note: 'été' };
    const wav = parseWav(encodeWav([toInt16(x.subarray(0, 400)), toInt16(x.subarray(400))], 48000, meta));
    expect(wav.sampleRate).toBe(48000);
    expect(wav.meta).toEqual(meta);
    expect(wav.samples.length).toBe(1000);
    for (let i = 0; i < 1000; i += 97) expect(wav.samples[i]).toBeCloseTo(x[i], 3);
  });
});

describe('enregistrer une écoute puis la rejouer', () => {
  test('les tapes « c’est le 1 » et « début de chorus » servent de vérité', () => {
    const song = synthSwing({ bpm: 160, tune: 'aaba', choruses: 3, seed: 4 });
    const rec = new Recorder();
    rec.start({ kind: 'mic', denoise: false, offsetMs: 0 });
    for (let i = 0; i < song.samples.length; i += 2048) rec.push(song.samples.subarray(i, i + 2048), song.sampleRate);
    // Un danseur tape le 1 du 8 toutes les 4 mesures, avec un peu de retard, et un début de chorus.
    song.bars.forEach((b, j) => {
      if (b.kind === 'chorus' && j % 4 === 0 && b.time > 20) rec.mark('one', b.time + 0.06);
    });
    rec.mark('chorus', song.chorusStarts[2] + 0.05);
    const out = rec.stop({ bpm: 160 });
    const dir = mkdtempSync(join(tmpdir(), 'swing-'));
    try {
      const path = join(dir, out.name);
      writeFileSync(path, new Uint8Array(out.buffer));
      const r = replayFile(path);
      expect(r.source).toBe('mic');
      expect(Math.abs(r.bpm / 160 - 1)).toBeLessThan(0.01);
      expect(r.ones.n).toBeGreaterThan(10);
      expect(r.ones.ok).toBeGreaterThanOrEqual(0.8);
      expect(r.choruses.n).toBe(1);
      expect(r.choruses.ok).toBe(1);
      expect(r.forms).toContain('AABA');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);
});

describe('vos enregistrements (recordings/)', () => {
  const files = listRecordings('recordings').filter((f) => existsSync(expectedPath(f)));
  if (!files.length) {
    test.skip('aucun enregistrement avec référence (bun tools/replay.js recordings --save)', () => {});
  }
  for (const f of files) {
    test(`${f} : pas de recul`, () => {
      const r = replayFile(f);
      expect(compareToExpected(r, JSON.parse(readFileSync(expectedPath(f), 'utf8')))).toEqual([]);
    }, 300000);
  }
});
