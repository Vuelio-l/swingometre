// Historique : une ligne par chorus (ou par phrase tant que la forme n'est pas connue),
// une case par mesure, colorée par section ; l'intensité suit l'énergie de l'orchestre.

import { sectionColor } from './dial.js';
import { mod } from '../analysis/music.js';

export function renderHistory(root, state, currentBar) {
  const bars = state.bars;
  if (!bars.length) {
    root.innerHTML = '<p class="empty">L’historique se remplit au fil des mesures.</p>';
    return;
  }
  const s = state.structure;
  const hasForm = s?.status === 'form' && s.offset !== null;
  const width = hasForm ? s.length : 8;
  const secLen = hasForm ? s.sectionLength : 8;
  const offset = hasForm ? s.offset : (s?.phraseOffset ?? 0);
  const maxE = Math.max(...bars.map((b) => b.energy), 1e-9);

  const rows = new Map();
  for (const b of bars) {
    const k = Math.floor((b.number - offset) / width);
    if (!rows.has(k)) rows.set(k, new Array(width).fill(null));
    rows.get(k)[mod(b.number - offset, width)] = b;
  }
  const keys = [...rows.keys()].sort((a, b) => a - b).slice(-8);
  const firstKey = keys[0];

  const html = keys
    .map((k) => {
      const cells = rows.get(k);
      const anyChorus = cells.find((c) => c?.chorus != null)?.chorus;
      const title = hasForm ? (anyChorus != null && anyChorus >= 1 ? `Chorus ${anyChorus}` : 'Avant') : `Phrase ${k - firstKey + 1}`;
      const tds = cells
        .map((b, col) => {
          const cls = ['cell'];
          if (col % secLen === 0) cls.push('sec-start');
          if (!b) return `<i class="${cls.join(' ')} empty"></i>`;
          if (b.number === currentBar) cls.push('now');
          if (b.isBreak) cls.push('break');
          const e = 0.25 + 0.75 * Math.min(1, b.energy / maxE);
          const letter = col % secLen === 0 && b.label ? `<b>${b.label}</b>` : '';
          return `<i class="${cls.join(' ')}" style="--c:${sectionColor(b.label)};--e:${e.toFixed(2)}" title="Mesure ${col + 1}">${letter}</i>`;
        })
        .join('');
      return `<div class="row"><span class="row-title">${title}</span><div class="cells" style="--n:${width}">${tds}</div></div>`;
    })
    .join('');
  root.innerHTML = html;
}

export function renderJournal(root, events) {
  const fmt = (t) => {
    const m = Math.floor(t / 60);
    const s = Math.floor(t % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  };
  const last = events.slice(-7).reverse();
  root.innerHTML = last.length
    ? last.map((e) => `<li class="ev ev-${e.type}"><time>${fmt(e.time)}</time>${e.text}</li>`).join('')
    : '<li class="empty">Les découvertes s’affichent ici.</li>';
}
