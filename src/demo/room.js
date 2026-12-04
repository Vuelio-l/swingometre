// Simule ce qu'entend un micro de téléphone dans une salle de danse :
// petite enceinte (pas de graves), réverbération, souffle, brouhaha de voix,
// pas des danseurs, claquements. Sert à mesurer l'effet du filtre anti-bruit.

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Filtre biquad (formules du « cookbook » RBJ), appliqué sur place. */
function biquad(x, sr, type, f0, q = 0.707) {
  const w = (2 * Math.PI * f0) / sr;
  const alpha = Math.sin(w) / (2 * q);
  const c = Math.cos(w);
  let b0;
  let b1;
  let b2;
  if (type === 'highpass') {
    b0 = (1 + c) / 2;
    b1 = -(1 + c);
    b2 = (1 + c) / 2;
  } else {
    b0 = (1 - c) / 2;
    b1 = 1 - c;
    b2 = (1 - c) / 2;
  }
  const a0 = 1 + alpha;
  const a1 = -2 * c;
  const a2 = 1 - alpha;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
  return x;
}

/** Réverbération de Schroeder (4 filtres en peigne + 2 passe-tout). */
function reverb(x, sr, rt60 = 0.6, wet = 0.25) {
  const out = new Float32Array(x.length);
  for (const ms of [29.7, 37.1, 41.1, 43.7]) {
    const d = Math.round((ms / 1000) * sr);
    const g = 10 ** ((-3 * (ms / 1000)) / rt60);
    const buf = new Float32Array(d);
    let k = 0;
    for (let i = 0; i < x.length; i++) {
      const y = buf[k];
      buf[k] = x[i] + g * y;
      k = (k + 1) % d;
      out[i] += y / 4;
    }
  }
  for (const ms of [5, 1.7]) {
    const d = Math.round((ms / 1000) * sr);
    const g = 0.7;
    const buf = new Float32Array(d);
    let k = 0;
    for (let i = 0; i < out.length; i++) {
      const v = buf[k];
      const u = out[i] + g * v;
      buf[k] = u;
      out[i] = v - g * u;
      k = (k + 1) % d;
    }
  }
  for (let i = 0; i < x.length; i++) x[i] = (1 - wet) * x[i] + wet * out[i];
  return x;
}

const rms = (x) => {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / x.length);
};

/** Brouhaha : quelques voix (syllabes harmoniques) dans une boucle de 12 s. */
function babble(sr, rnd, voices = 6) {
  const n = Math.round(12 * sr);
  const out = new Float32Array(n);
  for (let v = 0; v < voices; v++) {
    let t = rnd() * 0.5;
    while (t < 12) {
      const dur = 0.12 + rnd() * 0.15;
      const f0 = 90 + rnd() * 170;
      const glide = 1 + (rnd() - 0.5) * 0.3;
      const s0 = Math.round(t * sr);
      const len = Math.min(n - s0, Math.round(dur * sr));
      let phase = 0;
      for (let i = 0; i < len; i++) {
        const f = f0 * (1 + ((glide - 1) * i) / len);
        phase += (2 * Math.PI * f) / sr;
        const env = Math.sin((Math.PI * i) / len);
        let s = 0;
        for (let h = 1; h <= 6; h++) {
          const fh = f * h;
          const formant = Math.exp(-(((fh - 550) / 300) ** 2)) + 0.6 * Math.exp(-(((fh - 1500) / 500) ** 2)) + 0.1;
          s += formant * Math.sin(h * phase);
        }
        out[s0 + i] += env * s;
      }
      t += dur + 0.03 + rnd() * (rnd() < 0.2 ? 0.8 : 0.12);
    }
  }
  return out;
}

/**
 * samples : son « propre » ; renvoie une copie telle qu'un micro l'entendrait.
 * snr : rapport musique / souffle en dB ; babbleSnr : musique / brouhaha en dB.
 */
export function applyRoom(samples, sampleRate, { seed = 11, snr = 15, babbleSnr = 6, steps = true, claps = true, speaker = true } = {}) {
  const rnd = mulberry32(seed);
  const x = Float32Array.from(samples);
  if (speaker) {
    biquad(x, sampleRate, 'highpass', 140);
    biquad(x, sampleRate, 'lowpass', 9000);
  }
  reverb(x, sampleRate);
  const music = rms(x);

  // Souffle (ventilation, foule lointaine) : bruit rosé.
  let lp = 0;
  const hiss = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const w = rnd() * 2 - 1;
    lp = 0.97 * lp + 0.03 * w;
    hiss[i] = 0.6 * lp * 6 + 0.4 * w;
  }
  const hk = (music * 10 ** (-snr / 20)) / (rms(hiss) || 1);
  for (let i = 0; i < x.length; i++) x[i] += hk * hiss[i];

  // Brouhaha de conversations.
  const bab = babble(sampleRate, rnd);
  const bk = (music * 10 ** (-babbleSnr / 20)) / (rms(bab) || 1);
  for (let i = 0; i < x.length; i++) x[i] += bk * bab[i % bab.length];

  // Pas des danseurs (sourds, irréguliers) et claquements (mains, verres).
  const burst = (t, dur, amp, fn) => {
    const s0 = Math.round(t * sampleRate);
    const len = Math.min(x.length - s0, Math.round(dur * sampleRate));
    for (let i = 0; i < len; i++) x[s0 + i] += amp * fn(i / sampleRate);
  };
  const total = x.length / sampleRate;
  if (steps) {
    for (let t = rnd(); t < total; t += 0.15 + rnd() * 0.5) {
      const f = 55 + rnd() * 40;
      burst(t, 0.12, music * 2.5, (u) => Math.sin(2 * Math.PI * f * u) * Math.exp(-u / 0.035));
    }
  }
  if (claps) {
    for (let t = rnd() * 3; t < total; t += 1 + rnd() * 5) {
      burst(t, 0.02, music * 8, (u) => (rnd() * 2 - 1) * Math.exp(-u / 0.004));
    }
  }

  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  if (peak > 0) for (let i = 0; i < x.length; i++) x[i] *= 0.8 / peak;
  return x;
}
