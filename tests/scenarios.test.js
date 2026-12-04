// Situations de la vraie vie et ce que voit le danseur.
// Lancer : bun test

import { describe, expect, test } from 'bun:test';
import { simulate } from '../tools/simulate.js';
import { joinSongs, pauseSong } from '../tools/scenarios.js';
import { synthSwing } from '../src/demo/synth.js';

const BAL = { snr: 12, babbleSnr: 4 };
const T = 60000;

describe('ce que voit le danseur (morceaux propres)', () => {
  for (const c of [
    { tune: 'aaba', bpm: 160, choruses: 3 },
    { tune: 'blues', bpm: 140, choruses: 6 },
    { tune: 'rhythm', bpm: 190, choruses: 3 },
  ]) {
    test(`${c.tune} à ${c.bpm} : compte juste vite, jamais doré à tort, sans sauts`, () => {
      const { dancer } = simulate({ ...c, seed: 5 });
      expect(dancer.sureWrong).toBeLessThanOrEqual(0.02);
      expect(dancer.lockAt).not.toBeNull();
      expect(dancer.lockAt).toBeLessThan(45);
      expect(dancer.jumpsPerMin).toBeLessThanOrEqual(1);
      expect(dancer.finalForm).toBe(c.tune === 'blues' ? 'blues' : 'AABA');
    }, T);
  }
});

describe('régressions corrigées', () => {
  test('48 kHz (iPhone, PC) : le « 1 » ne tombe pas sur le 3', () => {
    const { final } = simulate({ bpm: 160, tune: 'aaba', choruses: 3, start: 37, seed: 2, sampleRate: 48000 });
    expect(final.oneAcc).toBeGreaterThanOrEqual(0.9);
    expect(final.eightAcc).toBeGreaterThanOrEqual(0.9);
    expect(final.placeAcc).toBeGreaterThanOrEqual(0.9);
  }, T);

  test('ABAC : le chorus commence au bon A (pas 16 mesures plus loin)', () => {
    const { final } = simulate({ bpm: 170, tune: 'abac', choruses: 3, seed: 1 });
    expect(final.form).toBe('ABAC');
    expect(final.placeAcc).toBeGreaterThanOrEqual(0.9);
  }, T);

  test('salle bruyante : le compte n’est presque jamais doré à tort', () => {
    for (const tune of ['aaba', 'blues']) {
      const { dancer } = simulate({ bpm: 150, tune, choruses: tune === 'blues' ? 6 : 3, seed: 2, room: BAL, denoise: true });
      expect(dancer.sureWrong).toBeLessThanOrEqual(0.05);
    }
  }, T);
});

describe('enchaînements et pauses', () => {
  test('playlist au même tempo dans une salle bruyante : nouveau morceau repéré', () => {
    const song = joinSongs([
      { song: synthSwing({ bpm: 150, tune: 'aaba', choruses: 2, seed: 1 }), gap: 2 },
      { song: synthSwing({ bpm: 152, tune: 'blues', choruses: 5, seed: 2 }) },
    ]);
    const { engine, final } = simulate({ song, room: BAL, denoise: true });
    const changes = engine.events.filter((e) => e.text === 'Nouveau morceau');
    expect(changes.length).toBe(1);
    // Repéré peu après le début du second morceau, pas avant.
    expect(changes[0].time).toBeGreaterThan(song.songs[1].start);
    expect(changes[0].time).toBeLessThan(song.songs[1].start + 8);
    expect(final.form).toBe('blues');
  }, T);

  test('un seul morceau dans une salle bruyante : pas de fausse nouvelle analyse', () => {
    const { engine, song } = simulate({ bpm: 120, tune: 'aaba', choruses: 3, seed: 3, room: BAL, denoise: true });
    const during = engine.events.filter((e) => e.type === 'song' && e.time < song.musicEnd - 0.5);
    expect(during).toEqual([]);
  }, T);

  test('pause de 4 s puis reprise : temps et compte retrouvés', () => {
    const song = pauseSong(synthSwing({ bpm: 160, tune: 'aaba', choruses: 3, seed: 6 }), 50.3, 4);
    const { final } = simulate({ song });
    expect(Math.abs(final.bpm / 160 - 1)).toBeLessThan(0.01);
    expect(final.beatAcc).toBeGreaterThanOrEqual(0.9);
    expect(final.eightAcc).toBeGreaterThanOrEqual(0.9);
  }, T);
});
