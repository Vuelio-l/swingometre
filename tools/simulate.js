// Fait écouter un morceau synthétique au moteur et mesure ce qu'il trouve.
// Usage : bun tools/simulate.js [bpm] [aaba|blues] [choruses] [début en s] [graine]

import { synthSwing } from '../src/demo/synth.js';
import { Engine } from '../src/analysis/engine.js';
import { applyRoom } from '../src/demo/room.js';

const mod = (a, n) => ((a % n) + n) % n;

export function simulate({ bpm = 160, tune = 'aaba', choruses = 3, start = 0, seed = 1, sampleRate = 22050, room = null, gain = 1, denoise = false, verbose = false } = {}) {
  const song = synthSwing({ bpm, tune, choruses, seed, sampleRate });
  // room : null (son propre) ou options de applyRoom (salle bruyante entendue au micro).
  if (room) song.samples = applyRoom(song.samples, sampleRate, { seed: seed + 100, ...room });
  // gain : volume d'entrée (un micro de téléphone capte souvent bien plus bas).
  if (gain !== 1) song.samples = song.samples.map((x) => x * gain);
  const engine = new Engine({ sampleRate, denoise });
  const s0 = Math.round(start * sampleRate);
  const chunk = 1024;
  const checkpoints = [];
  let nextCheck = 10;
  for (let i = s0; i < song.samples.length; i += chunk) {
    engine.push(song.samples.subarray(i, Math.min(i + chunk, song.samples.length)));
    if (engine.time >= nextCheck) {
      checkpoints.push(snapshot(engine, song, start));
      nextCheck += 10;
    }
  }
  const result = { song, engine, checkpoints, final: snapshot(engine, song, start) };
  if (verbose) report(result);
  return result;
}

/** Compare l'état du moteur à la vérité, sur les 10 dernières secondes. */
function snapshot(engine, song, start) {
  const now = engine.time;
  const truthBeats = song.beats.map((t) => t - start);
  const beats = engine.beats.filter((b) => b.time > Math.max(8, now - 10) && b.time < now - 0.5);
  let within = 0;
  let bias = 0;
  for (const b of beats) {
    let best = Infinity;
    for (const t of truthBeats) if (Math.abs(t - b.time) < Math.abs(best)) best = b.time - t;
    if (Math.abs(best) < 0.04) within++;
    bias += best;
  }
  // Vérité des positions, mesure par mesure, sur les 10 dernières secondes.
  const L = song.formLength;
  const secLen = L === 12 ? 4 : 8;
  let barsSeen = 0;
  let count1 = 0;
  let one = 0;
  let place = 0;
  song.bars.forEach((bar) => {
    const t = bar.time - start;
    if (t < Math.max(8, now - 10) || t > now - 1) return;
    const pos = engine.positionAt(t + 0.03);
    if (!pos) return;
    barsSeen++;
    if (pos.beatInBar === 1) one++;
    const expectedCount = mod(bar.posInChorus, 2) === 0 ? 1 : 5;
    if (pos.count === expectedCount) count1++;
    if (pos.posInChorus === bar.posInChorus) place++;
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
    placeAcc: barsSeen ? +(place / barsSeen).toFixed(2) : 0,
    secLen,
  };
}

function report({ checkpoints, final, song }) {
  console.log(`Vérité : ${song.bpm} BPM, forme de ${song.formLength} mesures`);
  console.table([...checkpoints, final]);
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
