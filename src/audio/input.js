// Sources audio : micro, son de l'ordinateur (partage d'écran avec audio), fichier, démo.
//  - micro et son de l'ordi passent par un processeur Web Audio qui transmet les échantillons ;
//  - fichier et démo : on connaît déjà tout le son, on le transmet au moteur au rythme de la
//    lecture (aucun accès au micro nécessaire, marche aussi dans une page encadrée).

import { synthSwing } from '../demo/synth.js';

const CLEAN_AUDIO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

export const isFramed = () => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

// Seuls Chrome et Edge (ordinateur) savent partager le son d'un onglet ou de l'écran :
// Firefox et Safari ne partagent que l'image.
export const canCaptureSystemAudio = () => {
  const ua = navigator.userAgent;
  return (
    !!navigator.mediaDevices?.getDisplayMedia &&
    /Chrome\/|Edg\//.test(ua) &&
    !/Firefox|FxiOS|iPhone|iPad|iPod|Android/i.test(ua)
  );
};

export class AudioInput {
  constructor({ onSamples, onEnded }) {
    this.onSamples = onSamples;
    this.onEnded = onEnded;
    this.ctx = null;
    this.mode = null;
    this.nodes = [];
    this.stream = null;
    this.player = null;
    this.feedTimer = null;
    this.firstFrame = null;
    this.streamRate = 44100;
  }

  get sampleRate() {
    return this.streamRate;
  }

  /**
   * À appeler directement dans le gestionnaire du clic (sans await avant) :
   * Safari n'autorise le son que s'il est démarré pendant un geste de l'utilisateur.
   */
  unlock() {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    const blip = this.ctx.createBufferSource();
    blip.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
    blip.connect(this.ctx.destination);
    blip.start();
  }

  /** kind : 'mic' | 'system' | 'file' | 'demo'. */
  async start(kind, { file = null, onStatus = () => {} } = {}) {
    this.stop();
    if (!this.ctx) this.unlock();
    const ctx = this.ctx;
    if (ctx.state === 'suspended') await ctx.resume();

    if (kind === 'file' || kind === 'demo') {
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
      this._playBuffer(buffer);
      return;
    }

    if (kind === 'mic') {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: CLEAN_AUDIO });
    } else {
      this.stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: CLEAN_AUDIO, systemAudio: 'include' });
      if (this.stream.getAudioTracks().length === 0) {
        this.stop();
        throw new Error('Aucun son partagé : cochez « Partager aussi l’audio » dans la fenêtre de partage.');
      }
      this.stream.getAudioTracks()[0].addEventListener('ended', () => this.onEnded?.());
    }
    const src = ctx.createMediaStreamSource(new MediaStream(this.stream.getAudioTracks()));
    const tap = await this._tap();
    src.connect(tap);
    this.nodes.push(src);
    this.streamRate = ctx.sampleRate;
    this.mode = 'live';
  }

  /** Processeur qui transmet le son capté ; repli sur ScriptProcessor si AudioWorklet manque. */
  async _tap() {
    const ctx = this.ctx;
    const silent = ctx.createGain();
    silent.gain.value = 0;
    silent.connect(ctx.destination);
    this.nodes.push(silent);
    this.firstFrame = null;
    try {
      if (this.workletCtx !== ctx) {
        await ctx.audioWorklet.addModule(new URL('./tap-worklet.js', import.meta.url));
        this.workletCtx = ctx;
      }
      const node = new AudioWorkletNode(ctx, 'tap-processor', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2 });
      node.port.onmessage = ({ data }) => {
        if (this.firstFrame === null) this.firstFrame = data.frame;
        this.onSamples(data.samples);
      };
      node.connect(silent);
      this.nodes.push(node);
      return node;
    } catch {
      const size = 2048;
      const node = ctx.createScriptProcessor(size, 2, 1);
      node.onaudioprocess = (e) => {
        const ins = e.inputBuffer;
        const out = new Float32Array(ins.length);
        for (let c = 0; c < ins.numberOfChannels; c++) {
          const ch = ins.getChannelData(c);
          for (let i = 0; i < ch.length; i++) out[i] += ch[i] / ins.numberOfChannels;
        }
        if (this.firstFrame === null) this.firstFrame = Math.round(ctx.currentTime * ctx.sampleRate) - size;
        this.onSamples(out);
      };
      node.connect(silent);
      this.nodes.push(node);
      return node;
    }
  }

  _playBuffer(buffer) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    const t0 = ctx.currentTime + 0.15;
    src.onended = () => {
      if (this.player === src) this.onEnded?.();
    };
    src.start(t0);
    this.player = src;
    this.t0 = t0;
    this.streamRate = buffer.sampleRate;
    this.mode = 'buffer';
    const chans = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
    let pushed = 0;
    const feed = () => {
      const pos = Math.min(buffer.length, Math.floor((ctx.currentTime - t0) * buffer.sampleRate));
      if (pos <= pushed) return;
      const out = new Float32Array(pos - pushed);
      for (const ch of chans) for (let i = 0; i < out.length; i++) out[i] += ch[pushed + i] / chans.length;
      pushed = pos;
      this.onSamples(out);
    };
    this.feedTimer = setInterval(feed, 25);
  }

  /** Instant (en secondes de son analysé) de ce que l'on entend maintenant. */
  heardNow(offsetMs = 0) {
    const ctx = this.ctx;
    if (!ctx || !this.mode) return null;
    let t;
    if (this.mode === 'buffer') {
      t = ctx.currentTime - this.t0 - ((ctx.outputLatency || 0) + (ctx.baseLatency || 0));
    } else {
      if (this.firstFrame === null) return null;
      t = ctx.currentTime - this.firstFrame / ctx.sampleRate;
    }
    return t - offsetMs / 1000;
  }

  stop() {
    clearInterval(this.feedTimer);
    this.feedTimer = null;
    const player = this.player;
    this.player = null;
    try {
      player?.stop();
    } catch {
      /* déjà arrêté */
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    for (const n of this.nodes) {
      try {
        n.disconnect();
      } catch {
        /* déjà déconnecté */
      }
      if (n.port) n.port.onmessage = null;
      if ('onaudioprocess' in n) n.onaudioprocess = null;
    }
    this.nodes = [];
    this.mode = null;
    this.firstFrame = null;
  }
}
