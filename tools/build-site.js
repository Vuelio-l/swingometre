// Prépare le dossier site/ : uniquement les fichiers servis (page, appli, icônes), sans
// tests, outils ni enregistrements. C'est ce dossier qu'on met en ligne (Netlify Drop,
// GitHub Pages…) pour avoir une adresse https et le micro sur iPhone.
//
//   bun tools/build-site.js

import { cpSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'site');
const SERVED = ['index.html', 'manifest.webmanifest', 'sw.js', 'icons', 'src'];

rmSync(out, { recursive: true, force: true });
for (const f of SERVED) {
  if (!existsSync(join(root, f))) throw new Error(`Fichier manquant : ${f}`);
  cpSync(join(root, f), join(out, f), { recursive: true });
}
let n = 0;
let bytes = 0;
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else {
      n++;
      bytes += statSync(p).size;
    }
  }
};
walk(out);
console.log(`site/ prêt : ${n} fichiers, ${Math.round(bytes / 1024)} Ko.`);
console.log('À glisser tel quel sur https://app.netlify.com/drop (ou à publier sur GitHub Pages).');
