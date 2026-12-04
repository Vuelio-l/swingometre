import { expect, test } from 'bun:test';
import { SpectrumAnalyzer } from '../src/analysis/fft.js';
import { chordFit, chordVector, estimateKey, NOTE_PC } from '../src/analysis/music.js';

test('la FFT retrouve une sinusoïde (fréquence et amplitude)', () => {
  const n = 1024;
  const fft = new SpectrumAnalyzer(n);
  const bin = 37;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * bin * i) / n);
  const mag = fft.magnitudes(x);
  let peak = 0;
  for (let k = 1; k < mag.length; k++) if (mag[k] > mag[peak]) peak = k;
  expect(peak).toBe(bin);
  expect(mag[bin]).toBeCloseTo(0.5, 2);
});

test('la FFT concorde avec une DFT directe', () => {
  const n = 64;
  const fft = new SpectrumAnalyzer(n);
  const x = Float32Array.from({ length: n }, (_, i) => Math.sin(i * 0.7) + 0.3 * Math.cos(i * 2.1));
  const mag = fft.magnitudes(x);
  for (const k of [0, 3, 11, 32]) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const w = x[i] * fft.window[i];
      re += w * Math.cos((2 * Math.PI * k * i) / n);
      im -= w * Math.sin((2 * Math.PI * k * i) / n);
    }
    expect(mag[k]).toBeCloseTo(Math.hypot(re, im) * (4 / n), 4);
  }
});

test('outils harmoniques : accord reconnu, tonalité de Si♭', () => {
  expect(chordFit(chordVector(NOTE_PC.G, '7'))).toBeGreaterThan(0.99);
  const profile = new Float32Array(12);
  chordVector(NOTE_PC.Bb, 'maj7', 3, profile);
  chordVector(NOTE_PC.Eb, 'maj7', 1, profile);
  chordVector(NOTE_PC.F, '7', 2, profile);
  expect(estimateKey(profile).tonic).toBe(NOTE_PC.Bb);
});
