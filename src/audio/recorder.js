// Enregistre une écoute (le son exactement tel que le moteur l'a reçu) et les tapes de
// l'utilisateur, pour la rejouer ensuite hors ligne : bun tools/replay.js <fichier.wav>.
// Les temps des tapes sont dans le même repère que le moteur (secondes depuis le début).

import { encodeWav, toInt16 } from './wav.js';

const MAX_MINUTES = 12; // ~70 Mo à 48 kHz : au-delà on arrête d'enregistrer

export class Recorder {
  constructor() {
    this.on = false;
    this.reset();
  }

  reset() {
    this.chunks = [];
    this.length = 0;
    this.marks = [];
    this.meta = null;
    this.truncated = false;
  }

  /** meta : réglages de l'écoute (source, filtre, décalage…). */
  start(meta) {
    this.reset();
    this.meta = { app: 'swingometre', format: 1, started: new Date().toISOString(), ...meta };
    this.on = true;
  }

  push(samples, sampleRate) {
    if (!this.on) return;
    if (!this.meta.sampleRate) this.meta.sampleRate = sampleRate;
    if (this.length > MAX_MINUTES * 60 * sampleRate) {
      this.truncated = true;
      return;
    }
    this.chunks.push(toInt16(samples));
    this.length += samples.length;
  }

  /** type : 'one' (c'est le 1), 'chorus' (début de chorus), 'tempo×2', 'tempo÷2', 'auto'. */
  mark(type, t) {
    if (this.on && Number.isFinite(t)) this.marks.push({ type, t: Math.round(t * 1000) / 1000 });
  }

  /** Termine ; renvoie { buffer (ArrayBuffer WAV), seconds, name } ou null si rien d'enregistré. */
  stop(extra = {}) {
    if (!this.on) return null;
    this.on = false;
    if (!this.length || !this.meta.sampleRate) return null;
    const sr = this.meta.sampleRate;
    const meta = { ...this.meta, ...extra, seconds: this.length / sr, truncated: this.truncated, marks: this.marks };
    const d = new Date(this.meta.started);
    const two = (x) => String(x).padStart(2, '0');
    const name = `swingometre-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}h${two(d.getMinutes())}.wav`;
    const buffer = encodeWav(this.chunks, sr, meta);
    this.reset();
    return { buffer, seconds: meta.seconds, name };
  }
}
