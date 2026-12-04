// Archive ZIP minimale, sans compression : un seul fichier dedans.
// Sert à télécharger un enregistrement depuis le lien Claude, dont la visionneuse refuse les
// .wav mais accepte les .zip. Le rejeu (tools/replay.js) sait relire ces archives.

let table = null;
function crc32(bytes) {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** name : nom du fichier dans l'archive ; data : Uint8Array. Renvoie un Uint8Array. */
export function zipOne(name, data) {
  const nameBytes = new TextEncoder().encode(name);
  const crc = crc32(data);
  const local = 30 + nameBytes.length;
  const central = 46 + nameBytes.length;
  const out = new Uint8Array(local + data.length + central + 22);
  const v = new DataView(out.buffer);
  const header = (p, sig, isCentral) => {
    v.setUint32(p, sig, true);
    let q = p + 4;
    if (isCentral) {
      v.setUint16(q, 20, true); // version qui a créé l'archive
      q += 2;
    }
    v.setUint16(q, 20, true); // version nécessaire
    v.setUint16(q + 2, 0x0800, true); // nom en UTF-8
    v.setUint16(q + 4, 0, true); // sans compression
    v.setUint16(q + 6, 0, true); // heure
    v.setUint16(q + 8, 0x21, true); // date (1/1/1980)
    v.setUint32(q + 10, crc, true);
    v.setUint32(q + 14, data.length, true);
    v.setUint32(q + 18, data.length, true);
    v.setUint16(q + 22, nameBytes.length, true);
    return q + 24; // juste après la longueur du nom
  };
  let p = header(0, 0x04034b50, false);
  v.setUint16(p, 0, true); // pas d'extra
  out.set(nameBytes, 30);
  out.set(data, local);
  const c0 = local + data.length;
  p = header(c0, 0x02014b50, true);
  // extra, commentaire, disque, attributs internes et externes : 0 ; puis position de l'entête local
  v.setUint32(p + 12, 0, true);
  out.set(nameBytes, c0 + 46);
  const end = c0 + central;
  v.setUint32(end, 0x06054b50, true);
  v.setUint16(end + 8, 1, true);
  v.setUint16(end + 10, 1, true);
  v.setUint32(end + 12, central, true);
  v.setUint32(end + 16, c0, true);
  return out;
}

/** Relit le premier fichier non compressé dont le nom finit par ext. Renvoie { name, data }. */
export function unzipOne(bytes, ext = '') {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  while (p + 30 <= bytes.length && v.getUint32(p, true) === 0x04034b50) {
    const method = v.getUint16(p + 8, true);
    const size = v.getUint32(p + 18, true);
    const nameLen = v.getUint16(p + 26, true);
    const extraLen = v.getUint16(p + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 30, p + 30 + nameLen));
    const start = p + 30 + nameLen + extraLen;
    if (name.toLowerCase().endsWith(ext)) {
      if (method !== 0) throw new Error(`${name} est compressé dans l'archive : décompressez-le d'abord.`);
      return { name, data: bytes.subarray(start, start + size) };
    }
    p = start + size;
  }
  throw new Error(`Aucun fichier ${ext} dans l'archive.`);
}
