// Fait écouter un morceau synthétique au moteur et mesure ce qu'il trouve.
// Usage : bun tools/simulate.js [bpm] [aaba|abac|rhythm|blues] [chorus] [début en s] [graine]
//
// Deux sortes de mesures :
//  - des relevés toutes les 10 s (checkpoints), sur les 10 dernières secondes, avec
//    l'analyse telle qu'elle est à ce moment-là ;
//  - ce que le danseur voit en direct (live), relevé toutes les 0,25 s : le chiffre du
//    compte affiché, s'il est doré (« sûr »), la place dans le chorus.

import { synthSwing } from '../src/demo/synth.js';
import { Engine } from '../src/analysis/engine.js';
import { applyRoom } from '../src/demo/room.js';
import { mod } from '../src/analysis/music.js';

// Le chiffre est doré dans l'appli quand conf.eight ≥ 0,5 (voir src/app.js).
export const SURE = 0.5;

/**
 * Options : celles de synthSwing (bpm, tune, choruses, seed, key, intro, tag, breaks,
 * drums, bass, drift, swing…), plus start (début de l'écoute en s), sampleRate, room
 * (options de applyRoom), gain, denoise, song (morceau déjà prêt, même forme que
 * synthSwing) et verbose.
 */
export function simulate({ start = 0, sampleRate = 22050, room = null, gain = 1, denoise = false, verbose = false, song: given = null, ...synthOpts } = {}) {
  const song = given
    ? { ...given, samples: Float32Array.from(given.samples) }
    : synthSwing({ bpm: 160, tune: 'aaba', choruses: 3, seed: 1, ...synthOpts, sampleRate });
  sampleRate = song.sampleRate;
  // room : null (son propre) ou options de applyRoom (salle bruyante entendue au micro).
  if (room) song.samples = applyRoom(song.samples, sampleRate, { seed: (synthOpts.seed ?? 1) + 100, ...room });
  // gain : volume d'entrée (un micro de téléphone capte souvent bien plus bas).
  if (gain !== 1) song.samples = song.samples.map((x) => x * gain);
  const engine = new Engine({ sampleRate, denoise });
  const truth = makeTruth(song, start);
  const s0 = Math.round(start * sampleRate);
  const chunk = 1024;
  const checkpoints = [];
  const live = [];
  let nextCheck = 10;
  let nextLive = 0.25;
  for (let i = s0; i < song.samples.length; i += chunk) {
    engine.push(song.samples.subarray(i, Math.min(i + chunk, song.samples.length)));
    while (engine.time >= nextLive) {
      const sample = liveSample(engine, truth, nextLive);
      if (sample) live.push(sample);
      nextLive += 0.25;
    }
    if (engine.time >= nextCheck) {
      checkpoints.push(snapshot(engine, song, start));
      nextCheck += 10;
    }
  }
  const dancer = dancerMetrics(live, song.form ?? null);
  const result = { song, engine, checkpoints, live, final: snapshot(engine, song, start), dancer };
  if (verbose) report(result);
  return result;
}

/** Vérité au temps t de l'écoute : temps, mesure, compte du 8, place dans le chorus. */
export function makeTruth(song, start = 0) {
  const beats = song.beats.map((t) => t - start);
  const bars = song.bars.map((b) => ({ ...b, time: b.time - start }));
  const firstChorus = Math.max(0, bars.findIndex((b) => (b.kind ?? 'chorus') === 'chorus'));
  const musicEnd = (song.musicEnd ?? song.bars.at(-1).time + (4 * 60) / song.bpm) - start;
  const at = (t) => {
    if (!(t >= beats[0]) || t >= musicEnd) return null;
    let lo = 0;
    let hi = beats.length - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (beats[m] <= t) lo = m;
      else hi = m - 1;
    }
    const j = Math.floor(lo / 4);
    const bar = bars[j];
    if (!bar || bar.kind === 'end') return null;
    // Pas de temps depuis trop longtemps : blanc ou pause, rien à compter.
    const step = lo > 0 ? beats[lo] - beats[lo - 1] : 60 / song.bpm;
    if (t - beats[lo] > 1.3 * step) return null;
    const beatInBar = (lo % 4) + 1;
    const half = bar.inEight ?? mod(j - firstChorus, 2);
    return { beat: lo, beatInBar, count: half * 4 + beatInBar, bar, posInChorus: bar.posInChorus ?? null };
  };
  return { beats, bars, firstChorus, musicEnd, at };
}

/** Ce que l'appli afficherait au temps t, comparé à la vérité (70 ms de tolérance au passage d'un temps). */
function liveSample(engine, truth, t) {
  const now = truth.at(t);
  if (!now) return null;
  const before = truth.at(t - 0.07) ?? now;
  const pos = engine.positionAt(t);
  const shown = pos?.count ?? null;
  const sure = shown !== null && (pos.conf.eight ?? 0) >= SURE;
  const countOk = shown !== null && (shown === now.count || shown === before.count);
  // Place dans le chorus : seulement quand l'appli affiche une forme et qu'on est dans un chorus.
  const placeShown = pos?.posInChorus ?? null;
  const inChorus = now.posInChorus !== null;
  const placeOk = placeShown !== null && inChorus && (placeShown === now.posInChorus || placeShown === before.posInChorus);
  const s = engine.structureView;
  return {
    t,
    shown,
    truth: now.count,
    sure,
    countOk,
    placeShown: placeShown !== null && inChorus,
    placeOk,
    form: s?.status === 'form' ? s.form : null,
    // Décalage du compte affiché par rapport au vrai (mod 8) : pour compter les sauts.
    shift: shown === null ? null : countOk ? 0 : mod(shown - now.count, 8),
  };
}

/**
 * Ce qui compte pour un danseur, sur toute l'écoute :
 *  - countAcc : part du temps où le chiffre affiché (1 à 8) est juste ;
 *  - sureShare : part du temps où il est doré (« sûr ») ;
 *  - sureWrong : quand il est doré, part du temps où il a tort (le pire cas) ;
 *  - lockAt : à partir de quand le compte est juste (au moins 95 % jusqu'à la fin) ;
 *  - jumpsPerMin : sauts du compte doré (changement de décalage), par minute ;
 *  - placeAcc : place dans le chorus juste, quand elle est affichée ;
 *  - formAt : à partir de quand la forme affichée est la bonne (et le reste).
 */
export function dancerMetrics(live, expectedForm) {
  const n = live.length;
  if (!n) return null;
  const sure = live.filter((s) => s.sure);
  let lockAt = null;
  let bad = 0;
  for (let k = n - 1; k >= 0; k--) {
    if (!live[k].countOk) bad++;
    if (bad <= 0.05 * (n - k) && live[k].countOk) lockAt = live[k].t;
  }
  // Saut : le compte doré change de décalage et le garde au moins une demi-seconde
  // (un affichage en retard d'un instant au passage d'un temps n'est pas un saut).
  let jumps = 0;
  let held = null;
  for (let k = 0; k + 1 < sure.length; k++) {
    const s = sure[k];
    const steady = sure[k + 1].shift === s.shift && sure[k + 1].t - s.t < 0.3;
    if (!steady) continue;
    if (held !== null && s.shift !== held) jumps++;
    held = s.shift;
  }
  const placed = live.filter((s) => s.placeShown);
  let formAt = null;
  if (expectedForm) {
    for (let k = n - 1; k >= 0 && live[k].form === expectedForm; k--) formAt = live[k].t;
  }
  const minutes = (live[n - 1].t - live[0].t) / 60 || 1;
  return {
    samples: n,
    sureCount: sure.length,
    sureWrongCount: sure.filter((s) => !s.countOk).length,
    countAcc: live.filter((s) => s.countOk).length / n,
    sureShare: sure.length / n,
    sureWrong: sure.length ? sure.filter((s) => !s.countOk).length / sure.length : 0,
    lockAt,
    jumpsPerMin: jumps / minutes,
    placeAcc: placed.length ? placed.filter((s) => s.placeOk).length / placed.length : 0,
    formAt,
    finalForm: live[n - 1].form,
  };
}

/** Compare l'état du moteur à la vérité, sur les 10 dernières secondes. */
function snapshot(engine, song, start) {
  const now = engine.time;
  const truthBeats = song.beats.map((t) => t - start);
  // Seulement pendant la musique : pas après l'accord final ni pendant le silence qui suit.
  const end = (song.musicEnd ?? Infinity) - start;
  const beats = engine.beats.filter((b) => b.time > Math.max(8, now - 10) && b.time < Math.min(now - 0.5, end));
  let within = 0;
  let bias = 0;
  for (const b of beats) {
    let best = Infinity;
    for (const t of truthBeats) if (Math.abs(t - b.time) < Math.abs(best)) best = b.time - t;
    if (Math.abs(best) < 0.04) within++;
    bias += best;
  }
  // Vérité des positions, mesure par mesure, sur les 10 dernières secondes.
  const firstChorus = Math.max(0, song.bars.findIndex((b) => (b.kind ?? 'chorus') === 'chorus'));
  let barsSeen = 0;
  let placeSeen = 0;
  let count1 = 0;
  let one = 0;
  let place = 0;
  song.bars.forEach((bar, j) => {
    const t = bar.time - start;
    if (bar.kind === 'end') return;
    if (t < Math.max(8, now - 10) || t > now - 1) return;
    const pos = engine.positionAt(t + 0.03);
    if (!pos) return;
    barsSeen++;
    if (pos.beatInBar === 1) one++;
    if (pos.count === ((bar.inEight ?? mod(j - firstChorus, 2)) === 0 ? 1 : 5)) count1++;
    if (bar.posInChorus !== null && bar.posInChorus !== undefined) {
      placeSeen++;
      if (pos.posInChorus === bar.posInChorus) place++;
    }
  });
  const s = engine.structureView;
  return {
    t: Math.round(now),
    bpm: engine.bpm ? +engine.bpm.toFixed(1) : null,
    tempoConf: +engine.tempo.confidence.toFixed(2),
    beats: beats.length,
    beatAcc: beats.length ? +(within / beats.length).toFixed(2) : 0,
    biasMs: beats.length ? Math.round((bias / beats.length) * 1000) : null,
    oneAcc: barsSeen ? +(one / barsSeen).toFixed(2) : 0,
    oneConf: +(engine.meterState.confidence ?? 0).toFixed(2),
    eightAcc: barsSeen ? +(count1 / barsSeen).toFixed(2) : 0,
    status: s?.status ?? null,
    form: s?.form ?? null,
    formConf: s?.confidence ? +s.confidence.form.toFixed(2) : 0,
    phraseConf: s?.confidence ? +s.confidence.phrase.toFixed(2) : 0,
    placeAcc: placeSeen ? +(place / placeSeen).toFixed(2) : 0,
  };
}

function report({ checkpoints, final, song, dancer }) {
  console.log(`Vérité : ${song.bpm} BPM, forme ${song.form ?? '?'} de ${song.formLength} mesures`);
  console.table([...checkpoints, final]);
  const pct = (x) => `${Math.round(100 * x)} %`;
  console.log(
    `Danseur : compte juste ${pct(dancer.countAcc)} du temps, doré ${pct(dancer.sureShare)}, ` +
      `doré mais faux ${pct(dancer.sureWrong)}, juste dès ${dancer.lockAt?.toFixed(0) ?? '—'} s, ` +
      `${dancer.jumpsPerMin.toFixed(2)} saut(s)/min, place juste ${pct(dancer.placeAcc)}, ` +
      `forme ${dancer.finalForm ?? '—'} dès ${dancer.formAt?.toFixed(0) ?? '—'} s`,
  );
}

if (import.meta.main) {
  const [bpm, tune, choruses, start, seed] = process.argv.slice(2);
  simulate({
    bpm: Number(bpm ?? 160),
    tune: tune ?? 'aaba',
    choruses: Number(choruses ?? 3),
    start: Number(start ?? 0),
    seed: Number(seed ?? 1),
    verbose: true,
  });
}
