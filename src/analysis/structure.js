// Structure du morceau à partir de l'harmonie mesure par mesure :
//  1. famille de forme : sections de 8 mesures (AABA, ABAC…) ou blues de 12 mesures ;
//  2. début des phrases : là où la ressemblance entre sections bascule ;
//  3. étiquettes des sections (A, B…) et début du chorus.
// Tout est recalculé à chaque mesure : la réponse « se décante » au fil des chorus.

import { dot, chordVector, estimateKey } from './music.js';

const mod = (a, n) => ((a % n) + n) % n;
const LETTERS = 'ABCDEFGH';

const PATTERN_PRIOR = {
  AABA: 1.0, ABAC: 0.8, ABAB: 0.5, AAAA: 0.3, ABCD: 0.2, AB: 0.6, AA: 0.5,
};

// Blues jazz de 12 mesures (degrés relatifs à la tonique), une ou deux harmonies par mesure.
const BLUES = [
  [[0, '7']], [[5, '7'], [0, '7']], [[0, '7']], [[0, '7']],
  [[5, '7']], [[5, '7']], [[0, '7']], [[0, '7'], [9, '7']],
  [[2, 'm7'], [7, '7']], [[7, '7']], [[0, '7']], [[7, '7'], [2, 'm7']],
];

function centered(v) {
  const out = new Float32Array(12);
  let m = 0;
  for (let i = 0; i < 12; i++) m += v[i];
  m /= 12;
  let n = 0;
  for (let i = 0; i < 12; i++) {
    out[i] = v[i] - m;
    n += out[i] * out[i];
  }
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < 12; i++) out[i] /= n;
  return out;
}

const BLUES_TEMPLATES = [];
for (let t = 0; t < 12; t++) {
  BLUES_TEMPLATES.push(
    BLUES.map((chords) => {
      const v = new Float32Array(12);
      chords.forEach(([deg, q], k) => chordVector(mod(t + deg, 12), q, k === 0 ? 1 : 0.6, v));
      return centered(v);
    }),
  );
}

function relabel(seq) {
  const map = new Map();
  return seq
    .map((l) => {
      if (!map.has(l)) map.set(l, LETTERS[map.size]);
      return map.get(l);
    })
    .join('');
}

/** Regroupe des éléments par similarité (seuil sur le plus grand écart). */
function greedyLabels(n, simOf) {
  const pairs = [];
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) pairs.push(simOf(a, b));
  let thr;
  if (pairs.length === 0) thr = 0.5;
  else {
    const s = [...pairs].sort((x, y) => x - y);
    let gap = 0;
    let at = s[0];
    for (let i = 1; i < s.length; i++) {
      if (s[i] - s[i - 1] > gap) {
        gap = s[i] - s[i - 1];
        at = (s[i] + s[i - 1]) / 2;
      }
    }
    if (gap > 0.15) thr = at;
    else thr = s[0] > 0.55 ? -Infinity : Infinity;
  }
  const labels = [];
  for (let a = 0; a < n; a++) {
    let best = -Infinity;
    let who = -1;
    for (let b = 0; b < a; b++) {
      const s = simOf(a, b);
      if (s > best) {
        best = s;
        who = b;
      }
    }
    if (who >= 0 && best >= thr) labels.push(labels[who]);
    else labels.push(LETTERS[new Set(labels).size] ?? '?');
  }
  return { labels, threshold: thr };
}

/**
 * bars : [{ chroma (centré-normé), raw, energy }], dans l'ordre, index = numéro de mesure local.
 * Les décalages renvoyés sont des numéros de mesure locaux (modulo la longueur indiquée).
 */
export function analyzeStructure(bars) {
  const n = bars.length;
  // On retire le profil moyen du morceau (la tonalité commune à toutes les mesures) :
  // il ne reste que ce qui distingue une mesure d'une autre.
  const meanVec = new Float32Array(12);
  for (const b of bars) for (let i = 0; i < 12; i++) meanVec[i] += b.chroma[i] / Math.max(1, n);
  const X = bars.map((b) => {
    const v = new Float32Array(12);
    for (let i = 0; i < 12; i++) v[i] = b.chroma[i] - meanVec[i];
    return centered(v);
  });
  const res = {
    status: 'learning',
    form: null,
    length: null,
    sectionLength: 8,
    offset: null,
    phraseOffset: null,
    labels: null,
    parity: null,
    blockLabels: null,
    key: null,
    confidence: { parity: 0, phrase: 0, form: 0 },
  };
  if (n < 4) return res;
  const sim = (a, b) => dot(X[a], X[b]);

  // Parité des « 8 » : les accords changent plus souvent en début de groupe de 2 mesures.
  let even = 0;
  let odd = 0;
  for (let j = 1; j < n; j++) {
    const ch = 1 - sim(j, j - 1);
    if (j % 2 === 0) even += ch;
    else odd += ch;
  }
  res.parity = even >= odd ? 0 : 1;
  res.confidence.parity =
    Math.min(1, (3 * Math.abs(even - odd)) / (even + odd + 1e-9)) * Math.min(1, n / 16) * 0.6;

  const profile = new Float32Array(12);
  for (const b of bars) for (let i = 0; i < 12; i++) profile[i] += b.raw[i];
  res.key = estimateKey(profile);

  if (n < 20) return res;

  const lagMean = (lag) => {
    let s = 0;
    let c = 0;
    for (let a = 0; a + lag < n; a++) {
      s += sim(a, a + lag);
      c++;
    }
    return c >= 6 ? s / c : null;
  };
  const r = {};
  for (const lag of [8, 12, 16, 24, 32]) r[lag] = lagMean(lag);
  const maxOf = (...v) => Math.max(...v.filter((x) => x !== null), -1);
  const bluesEv = maxOf(r[12], r[24]);
  const eightEv = maxOf(r[8], r[16], r[32]);
  res.debug = { r, bluesEv, eightEv };

  const bluesLike = r[12] !== null && r[12] > eightEv + 0.05 && (r[24] === null || r[24] > maxOf(r[8], r[16]));
  if (bluesLike) {
    const fit = bluesFit(X);
    res.debug.blues = fit;
    // Le bruit de salle atténue toutes les ressemblances : on juge l'accord avec la grille du
    // blues relativement à la netteté de la répétition (√r12), pas dans l'absolu.
    const fitRel = fit.score / Math.sqrt(Math.max(r[12], 0.01));
    res.debug.blues.rel = fitRel;
    if (fit.score > 0.08 && fitRel > 0.22) {
      res.status = 'form';
      res.form = 'blues';
      res.length = 12;
      res.sectionLength = 4;
      res.offset = fit.offset;
      res.phraseOffset = mod(fit.offset, 4);
      res.parity = mod(fit.offset, 2);
      res.labels = ['I', 'IV', 'V'];
      res.trusted = true;
      const sep = Math.min(1, (bluesEv - eightEv) * 4);
      const nCh = Math.min(1, n / 24);
      res.confidence.phrase = Math.min(1, fit.margin * 6) * nCh;
      res.confidence.form = Math.min(1, 0.5 * sep + 0.5 * Math.min(1, fit.margin * 6)) * nCh;
      res.confidence.parity = res.confidence.phrase;
      return res;
    }
  }

  // Formes à sections de 8 mesures.
  const cue = accentCue(bars, 8);
  const phase = phrasePhase(sim, n, 8, [8, 16, 24, 32], cue);
  res.debug.phase = { scores: phase.scores, cue: Array.from(cue) };
  if (phase.phase === null) return res;
  const p = phase.phase;
  res.status = 'phrases';
  res.phraseOffset = p;
  res.parity = mod(p, 2);
  res.confidence.phrase = phase.confidence;
  res.confidence.parity = Math.max(res.confidence.parity, phase.confidence);

  // Blocs de 8 mesures complets à partir de la phase.
  const starts = [];
  for (let s = p; s + 8 <= n; s += 8) starts.push(s);
  const secSim = (s1, s2) => {
    let t = 0;
    for (let j = 0; j < 8; j++) t += sim(s1 + j, s2 + j);
    return t / 8;
  };
  if (starts.length >= 2) {
    res.blockLabels = { start: p, labels: greedyLabels(starts.length, (a, b) => secSim(starts[a], starts[b])).labels };
  }

  // Longueur du chorus : 32 mesures (4 sections) ou 16 (2 sections).
  if (r[32] === null || starts.length < 4) return res;
  const Q = r[16] !== null && r[16] >= 0.9 * r[32] ? 2 : 4;
  const L = Q * 8;
  const M = [];
  for (let u = 0; u < Q; u++) {
    M.push([]);
    for (let v = 0; v < Q; v++) {
      let t = 0;
      let c = 0;
      for (let a = 0; a < starts.length; a++) {
        for (let b = 0; b < starts.length; b++) {
          if (a === b || mod(a, Q) !== u || mod(b, Q) !== v) continue;
          t += secSim(starts[a], starts[b]);
          c++;
        }
      }
      M[u].push(c ? t / c : null);
    }
  }
  const mSim = (u, v) => (M[u][v] ?? M[v][u] ?? 0);
  const { labels: posLabels, threshold } = greedyLabels(Q, mSim);

  // Tonique : sert à départager les rotations (un chorus finit le plus souvent sur la tonique).
  const tonicVec = centered(chordVector(res.key.tonic, res.key.mode === 'majeur' ? '6' : 'm6'));
  const tonicAt = (pos) => {
    let t = 0;
    let c = 0;
    for (let j = mod(pos, L); j < n; j += L) {
      t += dot(X[j], tonicVec);
      c++;
    }
    return c ? t / c : 0;
  };

  // Accent de batterie (crash) moyen à une position du chorus, relatif à la médiane.
  const accMed = [...bars.map((b) => b.accent ?? 0)].sort((x, y) => x - y)[n >> 1] || 1e-9;
  const accentAt = (pos) => {
    let t = 0;
    let c = 0;
    for (let j = mod(pos, L); j < n; j += L) {
      t += (bars[j].accent ?? 0) / accMed - 1;
      c++;
    }
    return c ? t / c : 0;
  };

  // Rotation : où commence le chorus parmi les Q sections. Le motif (AABA plus probable
  // qu'ABAA…) décide le plus souvent ; quand deux rotations donnent le même motif (ABAC et
  // ACAB s'écrivent tous deux ABAC), on départage par la cadence (un chorus finit sur la
  // tonique, la moitié de chorus le plus souvent sur une demi-cadence) et par le crash du
  // batteur, plus fréquent au début du chorus qu'au milieu.
  let best = null;
  for (let rot = 0; rot < Q; rot++) {
    const seq = [];
    for (let k = 0; k < Q; k++) seq.push(posLabels[(k + rot) % Q]);
    const pattern = relabel(seq);
    const c0 = p + 8 * rot;
    const cadence = tonicAt(c0 - 1) + tonicAt(c0 - 2) + 0.5 * tonicAt(c0 - 3) + 0.5 * tonicAt(c0);
    const score = (PATTERN_PRIOR[pattern] ?? 0.1) + 0.12 * cadence + 0.05 * Math.max(-2, Math.min(2, accentAt(c0)));
    if (!best || score > best.score) best = { rot, pattern, score, c0 };
  }

  // Clarté des étiquettes : écart entre sections « pareilles » et « différentes ».
  const same = [];
  const diff = [];
  for (let u = 0; u < Q; u++) {
    for (let v = u + 1; v < Q; v++) {
      (posLabels[u] === posLabels[v] ? same : diff).push(mSim(u, v));
    }
  }
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const gap = same.length && diff.length ? avg(same) - avg(diff) : Number.isFinite(threshold) ? 0.2 : 0.1;
  const choruses = Math.min(1, (n - 8) / L);

  res.status = 'form';
  res.form = best.pattern;
  res.length = L;
  res.offset = mod(best.c0, L);
  res.labels = best.pattern.split('');
  // Forme courante en swing (AABA, ABAC, ABAB, AB) : elle peut garantir le début des
  // phrases. Les autres (AAAA, ABCC, ABCD…) viennent surtout d'une harmonie mal entendue.
  res.trusted = (PATTERN_PRIOR[best.pattern] ?? 0) >= 0.5 && new Set(res.labels).size > 1;
  res.confidence.form = Math.min(1, Math.max(0, gap) * 2.5) * choruses * Math.max(0.4, phase.confidence);
  return res;
}

/**
 * Indices rythmiques de début de phrase : accent (cymbale crash) sur le 1 de la
 * première mesure, remplissage de batterie à la fin de la mesure précédente.
 */
function accentCue(bars, len) {
  const out = new Float64Array(len);
  const acc = bars.map((b) => b.accent ?? 0);
  const fill = bars.map((b) => b.fill ?? 0);
  const med = (a) => {
    const s = [...a].sort((x, y) => x - y);
    return s[Math.floor(s.length / 2)] || 1e-9;
  };
  const ma = med(acc);
  const mf = med(fill);
  const sums = new Float64Array(len);
  const counts = new Float64Array(len);
  for (let j = 0; j < bars.length; j++) {
    const r = mod(j, len);
    sums[r] += acc[j] / ma - 1;
    counts[r]++;
    if (j > 0) {
      sums[r] += 0.5 * (fill[j - 1] / mf - 1);
    }
  }
  let mean = 0;
  for (let r = 0; r < len; r++) {
    out[r] = counts[r] ? sums[r] / counts[r] : 0;
    mean += out[r] / len;
  }
  for (let r = 0; r < len; r++) out[r] -= mean;
  return out;
}

/** Phase des sections : celle qui explique le mieux les bascules de ressemblance. */
function phrasePhase(sim, n, len, lags, cue = null) {
  const scores = new Float64Array(len);
  let weight = 0;
  for (const lag of lags) {
    const m = n - lag;
    if (m < 2 * len) continue;
    const g = new Float64Array(m);
    let mean = 0;
    for (let a = 0; a < m; a++) {
      g[a] = sim(a, a + lag);
      mean += g[a];
    }
    mean /= m;
    let total = 0;
    for (let a = 0; a < m; a++) total += (g[a] - mean) ** 2;
    if (total < 1e-9) continue;
    for (let ph = 0; ph < len; ph++) {
      const sums = new Map();
      for (let a = 0; a < m; a++) {
        const k = Math.floor((a - ph) / len);
        const e = sums.get(k) ?? { s: 0, c: 0 };
        e.s += g[a];
        e.c++;
        sums.set(k, e);
      }
      let between = 0;
      for (const { s, c } of sums.values()) between += c * (s / c - mean) ** 2;
      scores[ph] += (between / total) * m;
    }
    weight += m;
  }
  if (weight === 0) return { phase: null, confidence: 0 };
  for (let ph = 0; ph < len; ph++) {
    scores[ph] /= weight;
    if (cue) scores[ph] += 0.5 * cue[ph];
  }
  let best = 0;
  for (let ph = 1; ph < len; ph++) if (scores[ph] > scores[best]) best = ph;
  let second = -Infinity;
  for (let ph = 0; ph < len; ph++) if (ph !== best && scores[ph] > second) second = scores[ph];
  const b = scores[best];
  const confidence = Math.max(0, Math.min(1, ((b - second) / Math.max(Math.abs(b), 1e-9)) * 3)) * Math.min(1, weight / 40);
  return { phase: best, confidence, scores: Array.from(scores) };
}

/** Meilleur calage du blues de 12 mesures : tonique et mesure de départ. */
function bluesFit(X) {
  const n = X.length;
  let best = { score: -Infinity, offset: 0, tonic: 0 };
  let second = -Infinity;
  for (let t = 0; t < 12; t++) {
    const T = BLUES_TEMPLATES[t];
    for (let c = 0; c < 12; c++) {
      let s = 0;
      for (let j = 0; j < n; j++) s += dot(X[j], T[mod(j - c, 12)]);
      s /= n;
      if (s > best.score) {
        second = best.score;
        best = { score: s, offset: c, tonic: t };
      } else if (s > second) second = s;
    }
  }
  return { ...best, margin: best.score - second };
}
