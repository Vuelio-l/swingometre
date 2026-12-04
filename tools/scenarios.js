// Situations de la vraie vie, fabriquées à partir de morceaux synthétiques :
// playlist (morceaux enchaînés), pause puis reprise. La vérité suit (temps, mesures).

const shiftBar = (b, dt, song) => ({ ...b, time: b.time + dt, song });

/**
 * Enchaîne des morceaux de même fréquence d'échantillonnage.
 * parts : [{ song, gap }] — gap : blanc après le morceau, en secondes.
 */
export function joinSongs(parts) {
  const sr = parts[0].song.sampleRate;
  let length = 0;
  for (const { song, gap = 0 } of parts) length += song.samples.length + Math.round(gap * sr);
  const samples = new Float32Array(length);
  const out = { samples, sampleRate: sr, beats: [], downbeats: [], chorusStarts: [], bars: [], songs: [] };
  let offset = 0;
  parts.forEach(({ song, gap = 0 }, k) => {
    samples.set(song.samples, offset);
    const dt = offset / sr;
    out.beats.push(...song.beats.map((t) => t + dt));
    out.downbeats.push(...song.downbeats.map((t) => t + dt));
    out.chorusStarts.push(...song.chorusStarts.map((t) => t + dt));
    out.bars.push(...song.bars.map((b) => shiftBar(b, dt, k)));
    out.songs.push({ start: dt, musicEnd: song.musicEnd + dt, bpm: song.bpm, form: song.form, formLength: song.formLength });
    offset += song.samples.length + Math.round(gap * sr);
  });
  const last = parts.at(-1).song;
  Object.assign(out, { bpm: last.bpm, form: last.form, formLength: last.formLength, musicEnd: out.songs.at(-1).musicEnd });
  return out;
}

/** Met le morceau en pause à l'instant at (s) pendant len secondes, puis reprend. */
export function pauseSong(song, at, len) {
  const sr = song.sampleRate;
  const cut = Math.round(at * sr);
  const hole = Math.round(len * sr);
  const samples = new Float32Array(song.samples.length + hole);
  samples.set(song.samples.subarray(0, cut), 0);
  samples.set(song.samples.subarray(cut), cut + hole);
  const later = (t) => (t >= at ? t + len : t);
  return {
    ...song,
    samples,
    beats: song.beats.map(later),
    downbeats: song.downbeats.map(later),
    chorusStarts: song.chorusStarts.map(later),
    bars: song.bars.map((b) => ({ ...b, time: later(b.time) })),
    musicEnd: later(song.musicEnd),
    pause: { at, len },
  };
}
