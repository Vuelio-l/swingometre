// Sources audio : micro, son de l'ordinateur (partage d'écran avec audio), fichier, démo.
// Toutes passent par le même processeur, qui transmet les échantillons au moteur.

import { synthSwing } from '../demo/synth.js';

const CLEAN_AUDIO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

export const canCaptureSystemAudio = () =>
  !!navigator.mediaDevices?.getDisplayMedia && !/iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

export class AudioInput {
  constructor({ onSamples, onEnded }) {
    this.onSamples = onSamples;
    this.onEnded = onEnded;
    this.ctx = null;
    this.stream = null;
    this.player = null;
    this.firstFrame = null;
    this.playback = false;
  }

  get sampleRate() {
    return this.ctx?.sampleRate ?? 44100;
  }

  /** kind : 'mic' | 'system' | 'file' | 'demo'. Doit être appelé depuis un geste de l'utilisateur. */
  async start(kind, { file = null, onStatus = () => {} } = {}) {
    await this.stop();
    const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    this.ctx = ctx;
    if (ctx.state === 'suspended') await ctx.resume();
    await ctx.audioWorklet.addModule(new URL('./tap-worklet.js', import.meta.url));
    const tap = new AudioWorkletNode(ctx, 'tap-processor', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2 });
    const silent = ctx.createGain();
    silent.gain.value = 0;
    tap.connect(silent).connect(ctx.destination);
    tap.port.onmessage = ({ data }) => {
      if (this.firstFrame === null) this.firstFrame = data.frame;
      this.onSamples(data.samples);
    };
    this.tap = tap;
    this.firstFrame = null;

    if (kind === 'mic') {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: CLEAN_AUDIO });
      ctx.createMediaStreamSource(this.stream).connect(tap);
      this.playback = false;
    } else if (kind === 'system') {
      this.stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: CLEAN_AUDIO, systemAudio: 'include' });
      if (this.stream.getAudioTracks().length === 0) {
        await this.stop();
        throw new Error('Aucun son partagé : cochez « Partager aussi l’audio » dans la fenêtre de partage.');
      }
      this.stream.getAudioTracks()[0].addEventListener('ended', () => this.onEnded?.());
      ctx.createMediaStreamSource(new MediaStream(this.stream.getAudioTracks())).connect(tap);
      this.playback = false;
    } else {
      let buffer;
      if (kind === 'file') {
        onStatus('Lecture du fichier…');
        buffer = await ctx.decodeAudioData(await file.arrayBuffer());
      } else {
        onStatus('Le petit orchestre s’installe…');
        await new Promise((r) => setTimeout(r, 30));
        const tune = Math.random() < 0.65 ? 'aaba' : 'blues';
        const bpm = [140, 152, 165, 178, 190][Math.floor(Math.random() * 5)];
        const song = synthSwing({ sampleRate: 22050, bpm, tune, choruses: tune === 'blues' ? 8 : 4, seed: Date.now() % 100000 });
        buffer = ctx.createBuffer(1, song.samples.length, song.sampleRate);
        buffer.copyToChannel(song.samples, 0);
        this.demoInfo = { bpm, tune };
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      src.connect(tap);
      src.onended = () => this.onEnded?.();
      src.start();
      this.player = src;
      this.playback = true;
    }
    return { sampleRate: ctx.sampleRate };
  }

  /** Instant (en secondes de flux analysé) de ce que l'on entend maintenant. */
  heardNow(offsetMs = 0) {
    if (!this.ctx || this.firstFrame === null) return null;
    let t = this.ctx.currentTime - this.firstFrame / this.ctx.sampleRate;
    if (this.playback) t -= (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0);
    return t - offsetMs / 1000;
  }

  async stop() {
    try {
      this.player?.stop();
    } catch {
      /* déjà arrêté */
    }
    this.player = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.tap) this.tap.port.onmessage = null;
    this.tap = null;
    if (this.ctx) await this.ctx.close().catch(() => {});
    this.ctx = null;
    this.firstFrame = null;
  }
}
