// Petits outils partagés : modulo, vecteurs chroma (12 notes), accords, tonalité.

/** Modulo toujours positif : mod(-1, 4) = 3. */
export const mod = (a, n) => ((a % n) + n) % n;

export const NOTE_PC = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6,
  G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

export const CHORD_INTERVALS = {
  maj7: [0, 4, 7, 11],
  6: [0, 4, 7, 9],
  7: [0, 4, 7, 10],
  m7: [0, 3, 7, 10],
  m6: [0, 3, 7, 9],
  m7b5: [0, 3, 6, 10],
  dim7: [0, 3, 6, 9],
};

export function dot(a, b) {
  let s = 0;
  for (let i = 0; i < 12; i++) s += a[i] * b[i];
  return s;
}

/** Centre (retire la moyenne) puis normalise : le produit scalaire devient une corrélation. */
export function centerNormalize(v) {
  const out = new Float32Array(12);
  let m = 0;
  for (let i = 0; i < 12; i++) m += v[i];
  m /= 12;
  let n = 0;
  for (let i = 0; i < 12; i++) {
    out[i] = v[i] - m;
    n += out[i] * out[i];
  }
  n = Math.sqrt(n);
  if (n > 1e-9) for (let i = 0; i < 12; i++) out[i] /= n;
  return out;
}

/** Ajoute à `into` les notes d'un accord (la fondamentale un peu plus forte). */
export function chordVector(rootPc, quality, weight = 1, into = new Float32Array(12)) {
  CHORD_INTERVALS[quality].forEach((x, k) => {
    into[(rootPc + x) % 12] += weight * (k === 0 ? 1.2 : 1);
  });
  return into;
}

const TEMPLATES = [];
for (let r = 0; r < 12; r++) {
  for (const q of ['7', 'm7', 'maj7', 'dim7', '6']) TEMPLATES.push(centerNormalize(chordVector(r, q)));
}

/** Ressemblance (−1…1) entre un profil chroma et l'accord à 4 sons le plus proche. */
export function chordFit(v) {
  const c = centerNormalize(v);
  let best = -1;
  for (const t of TEMPLATES) best = Math.max(best, dot(c, t));
  return best;
}

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/** Tonalité la plus probable (profils de Krumhansl) à partir d'un profil chroma cumulé. */
export function estimateKey(profile) {
  const p = centerNormalize(profile);
  let best = { tonic: 0, mode: 'majeur', score: -Infinity };
  for (const [mode, prof] of [['majeur', MAJOR], ['mineur', MINOR]]) {
    for (let t = 0; t < 12; t++) {
      const rot = new Float32Array(12);
      for (let i = 0; i < 12; i++) rot[(i + t) % 12] = prof[i];
      const s = dot(p, centerNormalize(rot));
      if (s > best.score) best = { tonic: t, mode, score: s };
    }
  }
  return best;
}
