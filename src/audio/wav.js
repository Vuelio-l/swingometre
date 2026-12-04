// Fichiers WAV : écriture (enregistrement d'une écoute) et lecture (rejeu dans les tests).
// Sans DOM : sert à la fois à l'appli et aux outils Bun.
//
// Un enregistrement du Swingomètre est un WAV mono 16 bits ordinaire, avec en plus un bloc
// « swng » qui contient en JSON les réglages de l'écoute et les tapes de l'utilisateur
// (« c'est le 1 », « début de chorus »). Les lecteurs audio ignorent ce bloc.

const enc = new TextEncoder();
const dec = new TextDecoder();

/**
 * chunks : liste d'Int16Array (le son, dans l'ordre) ; meta : objet JSON-isable.
 * Renvoie un ArrayBuffer.
 */
export function encodeWav(chunks, sampleRate, meta = null) {
  const length = chunks.reduce((t, c) => t + c.length, 0);
  let json = meta ? enc.encode(JSON.stringify(meta)) : null;
  // Les blocs RIFF ont une taille paire : on complète le JSON par une espace.
  if (json && json.length % 2) json = enc.encode(`${JSON.stringify(meta)} `);
  const metaBytes = json ? 8 + json.length : 0;
  const dataBytes = 2 * length;
  const buf = new ArrayBuffer(12 + 24 + metaBytes + 8 + dataBytes);
  const v = new DataView(buf);
  let p = 0;
  const tag = (s) => {
    for (let i = 0; i < 4; i++) v.setUint8(p++, s.charCodeAt(i));
  };
  const u32 = (x) => {
    v.setUint32(p, x, true);
    p += 4;
  };
  const u16 = (x) => {
    v.setUint16(p, x, true);
    p += 2;
  };
  tag('RIFF');
  u32(buf.byteLength - 8);
  tag('WAVE');
  tag('fmt ');
  u32(16);
  u16(1); // PCM
  u16(1); // mono
  u32(sampleRate);
  u32(sampleRate * 2);
  u16(2);
  u16(16);
  if (json) {
    tag('swng');
    u32(json.length);
    new Uint8Array(buf, p, json.length).set(json);
    p += json.length;
  }
  tag('data');
  u32(dataBytes);
  for (const c of chunks) {
    new Int16Array(buf, p, c.length).set(c);
    p += 2 * c.length;
  }
  return buf;
}

/** Float32 (−1…1) → Int16. */
export function toInt16(samples) {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const x = Math.max(-1, Math.min(1, samples[i]));
    out[i] = Math.round(x * 32767);
  }
  return out;
}

/**
 * Lit un WAV (PCM 8/16/24/32 bits ou flottant 32 bits, mono ou stéréo).
 * Renvoie { sampleRate, channels, samples (Float32Array mono), meta (bloc swng ou null) }.
 */
export function parseWav(arrayBuffer) {
  const v = new DataView(arrayBuffer);
  const tag = (p) => String.fromCharCode(v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Ce fichier n’est pas un WAV.');
  let p = 12;
  let fmt = null;
  let meta = null;
  let data = null;
  while (p + 8 <= v.byteLength) {
    const id = tag(p);
    const size = v.getUint32(p + 4, true);
    const body = p + 8;
    if (id === 'fmt ') {
      fmt = {
        format: v.getUint16(body, true),
        channels: v.getUint16(body + 2, true),
        sampleRate: v.getUint32(body + 4, true),
        bits: v.getUint16(body + 14, true),
      };
      // WAVE_FORMAT_EXTENSIBLE : le vrai format est dans le sous-type.
      if (fmt.format === 0xfffe && size >= 26) fmt.format = v.getUint16(body + 24, true);
    } else if (id === 'swng') {
      meta = JSON.parse(dec.decode(new Uint8Array(arrayBuffer, body, size)).trim());
    } else if (id === 'data') {
      data = { offset: body, size: Math.min(size, v.byteLength - body) };
    }
    p = body + size + (size % 2);
  }
  if (!fmt || !data) throw new Error('WAV incomplet (bloc fmt ou data manquant).');
  const { channels, bits, format } = fmt;
  const bytes = bits / 8;
  const frames = Math.floor(data.size / (bytes * channels));
  const samples = new Float32Array(frames);
  const read = (q) => {
    if (format === 3) return v.getFloat32(q, true);
    if (bits === 16) return v.getInt16(q, true) / 32768;
    if (bits === 8) return (v.getUint8(q) - 128) / 128;
    if (bits === 24) return ((v.getUint8(q) | (v.getUint8(q + 1) << 8) | (v.getInt8(q + 2) << 16)) / 8388608);
    if (bits === 32) return v.getInt32(q, true) / 2147483648;
    throw new Error(`WAV ${bits} bits non pris en charge.`);
  };
  for (let i = 0; i < frames; i++) {
    let s = 0;
    for (let c = 0; c < channels; c++) s += read(data.offset + (i * channels + c) * bytes);
    samples[i] = s / channels;
  }
  return { sampleRate: fmt.sampleRate, channels, samples, meta };
}
