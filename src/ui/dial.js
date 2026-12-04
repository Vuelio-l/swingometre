// Le cadran : trois anneaux concentriques.
//  - intérieur : les 8 temps du danseur ;
//  - milieu : les mesures de la phrase (ou de la ligne de blues) ;
//  - extérieur : le chorus entier, coloré par section (A, B…), avec un curseur qui tourne.

const NS = 'http://www.w3.org/2000/svg';
const C = 200;
const R_COUNT = 118;
const R_BARS = 152;
const R_CHORUS = 178;

const el = (name, attrs = {}, parent = null) => {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
};

/** Arc de cercle, angles en tours (0 = en haut, sens horaire). */
function arc(r, a0, a1) {
  const p = (a) => {
    const t = a * 2 * Math.PI - Math.PI / 2;
    return [C + r * Math.cos(t), C + r * Math.sin(t)];
  };
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${a1 - a0 > 0.5 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

const polar = (r, a) => {
  const t = a * 2 * Math.PI - Math.PI / 2;
  return [C + r * Math.cos(t), C + r * Math.sin(t)];
};

export const sectionColor = (label) => {
  if (!label) return 'var(--unknown)';
  const k = { A: 'var(--sec-a)', B: 'var(--sec-b)', C: 'var(--sec-c)', D: 'var(--sec-d)', I: 'var(--sec-a)', IV: 'var(--sec-b)', V: 'var(--sec-c)' };
  return k[label] ?? 'var(--sec-d)';
};

export class Dial {
  constructor(svg) {
    this.svg = svg;
    svg.setAttribute('viewBox', '-12 -12 424 424');
    const defs = el('defs', {}, svg);
    const glow = el('filter', { id: 'glow', x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs);
    el('feGaussianBlur', { stdDeviation: '6', result: 'b' }, glow);
    const merge = el('feMerge', {}, glow);
    el('feMergeNode', { in: 'b' }, merge);
    el('feMergeNode', { in: 'SourceGraphic' }, merge);

    this.gChorus = el('g', { class: 'ring-chorus' }, svg);
    this.gBars = el('g', { class: 'ring-bars' }, svg);
    this.gCount = el('g', { class: 'ring-count' }, svg);
    this.cursor = el('circle', { r: 7, class: 'chorus-cursor', cx: C, cy: C - R_CHORUS }, svg);
    this.cursor.style.opacity = '0';

    this.countSegs = [];
    this.countLabels = [];
    const gap = 0.012;
    for (let i = 0; i < 8; i++) {
      const seg = el('path', { d: arc(R_COUNT, i / 8 + gap, (i + 1) / 8 - gap), class: `count-seg${i % 4 === 0 ? ' strong' : ''}` }, this.gCount);
      const [x, y] = polar(R_COUNT, (i + 0.5) / 8);
      const t = el('text', { x, y, class: `count-num${i % 4 === 0 ? ' strong' : ''}` }, this.gCount);
      t.textContent = String(i + 1);
      this.countSegs.push(seg);
      this.countLabels.push(t);
    }
    this.chorusKey = null;
    this.barsKey = null;
    this.setChorus(null);
    this.setBars(8);
    this.last = {};
  }

  /** Construit l'anneau extérieur pour une forme donnée (ou une phrase de 8 mesures inconnue). */
  setChorus(form) {
    const key = form ? `${form.length}|${form.sectionLength}|${form.labels.join('')}` : 'none';
    if (key === this.chorusKey) return;
    this.chorusKey = key;
    this.gChorus.replaceChildren();
    this.chorusSegs = [];
    const L = form?.length ?? 32;
    const secLen = form?.sectionLength ?? 8;
    const labels = form?.labels ?? null;
    const counts = {};
    for (let b = 0; b < L; b++) {
      const sec = Math.floor(b / secLen);
      const startGap = b % secLen === 0 ? 0.008 : 0.002;
      const endGap = b % secLen === secLen - 1 ? 0.008 : 0.002;
      const seg = el('path', { d: arc(R_CHORUS, b / L + startGap, (b + 1) / L - endGap), class: 'chorus-seg' }, this.gChorus);
      seg.style.stroke = labels ? sectionColor(labels[sec]) : 'var(--unknown)';
      this.chorusSegs.push(seg);
    }
    if (labels) {
      labels.forEach((lab, sec) => {
        counts[lab] = (counts[lab] ?? 0) + 1;
        const many = labels.filter((l) => l === lab).length > 1 && form.form !== 'blues';
        const [x, y] = polar(R_CHORUS + 22, (sec + 0.5) / labels.length);
        const t = el('text', { x, y, class: 'chorus-label' }, this.gChorus);
        t.textContent = many ? `${lab}${counts[lab]}` : lab;
        t.style.fill = sectionColor(lab);
      });
    }
    this.gChorus.classList.toggle('unknown', !labels);
  }

  setBars(n) {
    if (n === this.barsKey) return;
    this.barsKey = n;
    this.gBars.replaceChildren();
    this.barSegs = [];
    for (let b = 0; b < n; b++) {
      this.barSegs.push(el('path', { d: arc(R_BARS, b / n + 0.006, (b + 1) / n - 0.006), class: 'bar-seg' }, this.gBars));
    }
  }

  /** pos : sortie de Engine.positionAt ; null = rien à afficher. */
  update(pos) {
    const count = pos?.count ?? null;
    if (count !== this.last.count) {
      this.countSegs.forEach((s, i) => s.classList.toggle('on', count === i + 1));
      this.countLabels.forEach((s, i) => s.classList.toggle('on', count === i + 1));
      this.last.count = count;
    }
    const form = pos?.form ? { form: pos.form, length: pos.length, sectionLength: pos.sectionLength, labels: pos.labels } : null;
    this.setChorus(form);
    this.setBars(pos?.sectionLength ?? 8);

    const inSec = pos?.barInSection ?? null;
    const label = pos?.label ?? null;
    const barKey = `${inSec}|${label}`;
    if (barKey !== this.last.barKey) {
      this.barSegs.forEach((s, i) => {
        s.classList.toggle('done', inSec !== null && i < inSec - 1);
        s.classList.toggle('on', inSec !== null && i === inSec - 1);
        s.style.stroke = inSec !== null && i <= inSec - 1 ? sectionColor(label) : '';
      });
      this.last.barKey = barKey;
    }

    const posInChorus = pos?.posInChorus ?? null;
    if (posInChorus !== this.last.posInChorus) {
      this.chorusSegs.forEach((s, i) => s.classList.toggle('on', i === posInChorus));
      this.last.posInChorus = posInChorus;
    }
    if (posInChorus !== null && pos.beatInBar) {
      const L = pos.length;
      const a = (posInChorus + (pos.beatInBar - 1 + pos.frac) / 4) / L;
      const [x, y] = polar(R_CHORUS, a);
      this.cursor.setAttribute('cx', x.toFixed(2));
      this.cursor.setAttribute('cy', y.toFixed(2));
      this.cursor.style.opacity = '1';
    } else {
      this.cursor.style.opacity = '0';
    }
    this.svg.style.setProperty('--form-conf', String(0.35 + 0.65 * (pos?.conf?.form ?? 0)));
  }
}
