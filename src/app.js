// Interface : branche la source audio sur le moteur et rafraîchit le cadran à chaque image.

import { Engine } from './analysis/engine.js';
import { AudioInput, canCaptureSystemAudio, isFramed } from './audio/input.js';
import { Dial } from './ui/dial.js';
import { renderHistory, renderJournal } from './ui/history.js';
import { Recorder } from './audio/recorder.js';
import { zipOne } from './audio/zip.js';

const $ = (id) => document.getElementById(id);
const dial = new Dial($('dial'));

let engine = null;
let running = false;
let wakeLock = null;
// Le stockage local peut être refusé (page encadrée, navigation privée) : on s'en passe alors.
const store = {
  get(k) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* tant pis */
    }
  },
};
let offsetMs = Number(store.get('swingometre.offsetMs') || 0);
let kindNow = null;
const recorder = new Recorder();
let savedUrl = null;
let savedRec = null;
// Dans la visionneuse de claude.ai (lien Claude), un lien de téléchargement ne fait rien :
// on passe par son service de téléchargement, qui accepte les .zip mais pas les .wav.
let claudeDownloads = null;
if (window.claude?.use) {
  window.claude
    .use('downloads')
    .then((d) => {
      claudeDownloads = d;
    })
    .catch(() => {});
}
const seen = { bars: -1, struct: '', events: -1, bar: null };

/** Case à cocher dont l'état est gardé d'une visite à l'autre. */
function rememberedBox(id, byDefault) {
  const box = $(id);
  const key = `swingometre.${id}`;
  const saved = store.get(key);
  box.checked = saved === null ? byDefault : saved === '1';
  box.addEventListener('change', () => store.set(key, box.checked ? '1' : '0'));
  return box;
}
// Filtre anti-bruit : actif par défaut, et seulement quand le son vient du micro.
const denoiseBox = rememberedBox('denoise', true);
// Enregistrement des écoutes (désactivé par défaut) : son + tapes, à télécharger.
const recordBox = rememberedBox('record', false);
const denoiseFor = (kind) => kind === 'mic' && denoiseBox.checked;

const input = new AudioInput({
  onSamples: (samples) => {
    if (!engine) engine = new Engine({ sampleRate: input.sampleRate, denoise: denoiseFor(kindNow) });
    recorder.push(samples, input.sampleRate);
    engine.push(samples);
  },
  onEnded: () => stop('Fin du morceau'),
});

// ——— Réglages et sources ———
if (!canCaptureSystemAudio()) $('systemOption').hidden = true;
// Dans une page encadrée (lien Claude), le micro et le partage d'écran sont bloqués.
const framed = isFramed();
if (framed) {
  document.querySelector('input[name="source"][value="demo"]').checked = true;
  $('framedNote').hidden = false;
}
$('offset').value = String(offsetMs);
$('offsetOut').textContent = `${offsetMs} ms`;
$('offset').addEventListener('input', (e) => {
  offsetMs = Number(e.target.value);
  $('offsetOut').textContent = `${offsetMs} ms`;
  store.set('swingometre.offsetMs', String(offsetMs));
});
const source = () => document.querySelector('input[name="source"]:checked').value;

$('go').addEventListener('click', () => {
  if (running) return stop();
  input.unlock();
  if (source() === 'file') return $('file').click();
  return start(source());
});
$('file').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (f) await start('file', f);
});

// ——— Corrections manuelles ———
const now = () => input.heardNow(offsetMs);
const controls = [];
/** Bouton de correction : noté dans l'enregistrement, transmis au moteur, puis un éclair s'il a pris. */
function control(id, mark, act) {
  const btn = $(id);
  controls.push(btn);
  btn.addEventListener('click', () => {
    const t = now();
    recorder.mark(mark, t);
    if (engine && act(t) !== false) {
      btn.animate([{ boxShadow: '0 0 0 6px rgba(255,201,77,.35)' }, { boxShadow: '0 0 0 0 rgba(255,201,77,0)' }], { duration: 450 });
    }
  });
}
control('tapOne', 'one', (t) => engine.tapOne(t));
control('tapChorus', 'chorus', (t) => engine.tapChorus(t));
// scaleTempo multiplie la période : ×0,5 sur la période = tempo × 2.
control('tempoDouble', 'tempo×2', () => engine.scaleTempo(0.5));
control('tempoHalf', 'tempo÷2', () => engine.scaleTempo(2));
control('auto', 'auto', () => engine.clearOverrides());

// ——— Démarrage / arrêt ———
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 6000);
}

function explain(err, kind) {
  if (framed && (kind === 'mic' || kind === 'system')) {
    return 'Ici, le micro et le son de l’ordi sont bloqués par le cadre de la page : utilisez 📁 Fichier ou ✨ Démo.';
  }
  if (!window.isSecureContext) return 'Le navigateur bloque le son : ouvrez l’appli en https (ou sur localhost).';
  if (err?.name === 'NotAllowedError') return 'Accès refusé : autorisez le micro (ou le partage d’écran) pour cette page.';
  if (err?.name === 'NotFoundError') return 'Aucun micro trouvé sur cet appareil.';
  if (err?.name === 'EncodingError') return 'Ce fichier audio n’est pas lisible par le navigateur.';
  return err?.message || 'Impossible de démarrer l’écoute.';
}

function setStatus(state, text) {
  const s = $('status');
  s.dataset.state = state;
  s.textContent = text;
}

/** Bouton principal, dock et boutons de correction selon que l'écoute tourne ou non. */
function showRunning(on) {
  running = on;
  $('go').textContent = on ? 'Arrêter' : 'Écouter';
  $('go').classList.toggle('stop', on);
  document.querySelector('.dock').classList.toggle('running', on);
  for (const btn of controls) btn.disabled = !on;
}

async function start(kind, file = null) {
  setStatus('starting', 'Démarrage…');
  $('go').disabled = true;
  engine = null;
  kindNow = kind;
  if (recordBox.checked) recorder.start({ kind, denoise: denoiseFor(kind), offsetMs });
  seen.bars = -1;
  seen.events = -1;
  try {
    await input.start(kind, { file, onStatus: (t) => ($('where').textContent = t) });
    showRunning(true);
    setStatus('listening', 'À l’écoute');
    $('where').textContent = 'J’écoute…';
    $('whereSub').textContent = `le tempo arrive en quelques secondes${denoiseFor(kind) ? ' · filtre anti-bruit actif' : ''}`;
    await keepAwake();
    requestAnimationFrame(loop);
  } catch (err) {
    console.error(err);
    toast(explain(err, kind));
    input.stop();
    recorder.stop(); // écoute avortée : rien à garder
    setStatus('idle', 'En pause');
    $('where').textContent = 'Lancez l’écoute';
  } finally {
    $('go').disabled = false;
  }
}

function stop(reason = null) {
  showRunning(false);
  input.stop();
  offerRecording();
  setStatus('idle', reason ?? 'En pause');
  $('count').classList.add('idle');
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}

/** Fin d'une écoute enregistrée : lien de téléchargement (.wav, ou .zip chez claude.ai). */
function offerRecording() {
  const rec = recorder.stop({ bpm: engine?.bpm ?? null, events: engine?.events ?? [] });
  if (!rec) return;
  if (savedUrl) URL.revokeObjectURL(savedUrl);
  savedRec = rec;
  savedUrl = URL.createObjectURL(new Blob([rec.buffer], { type: 'audio/wav' }));
  const total = Math.round(rec.seconds);
  const m = Math.floor(total / 60);
  const s = String(total % 60).padStart(2, '0');
  $('savedLen').textContent = m ? `(${m} min ${s} s)` : `(${total} s)`;
  $('savedLink').href = savedUrl;
  $('savedLink').download = rec.name;
  $('savedLink').textContent = claudeDownloads ? 'Télécharger (.zip)' : 'Télécharger le .wav';
  $('saved').hidden = false;
}

$('savedLink').addEventListener('click', async (e) => {
  if (!claudeDownloads || !savedRec) return; // ailleurs, le lien ordinaire suffit
  e.preventDefault();
  const zip = zipOne(savedRec.name, new Uint8Array(savedRec.buffer));
  try {
    await claudeDownloads.save({ filename: savedRec.name.replace(/\.wav$/, '.zip'), data: new Blob([zip]) });
  } catch (err) {
    if (err?.code !== 'declined') toast('Téléchargement impossible ici : ouvrez l’appli en local pour enregistrer.');
  }
});

async function keepAwake() {
  try {
    wakeLock = await navigator.wakeLock?.request('screen');
  } catch {
    wakeLock = null;
  }
}
document.addEventListener('visibilitychange', () => {
  if (running && document.visibilityState === 'visible') keepAwake();
});

// ——— Affichage ———
const pct = (x) => `${Math.round(Math.max(0, Math.min(1, x)) * 100)}%`;

function setChip(id, text, conf) {
  const chip = $(id);
  chip.querySelector('.v').textContent = text;
  chip.querySelector('.bar i').style.width = pct(conf);
  chip.classList.toggle('sure', conf >= 0.6);
}

function sectionName(pos) {
  if (!pos.label) return null;
  if (pos.form === 'blues') return `Blues · ligne ${pos.section + 1}`;
  const many = pos.labels && pos.labels.filter((l) => l === pos.label).length > 1;
  return many ? `${pos.label}${pos.sectionCount}` : pos.label;
}

function renderPosition(pos) {
  const count = $('count');
  if (!pos) {
    count.textContent = '·';
    count.classList.add('idle');
    dial.update(null);
    return;
  }
  count.classList.remove('idle');
  count.textContent = pos.count ?? '·';
  count.classList.toggle('unsure', (pos.conf.eight ?? 0) < 0.5);
  count.style.setProperty('--pulse', ((1 - pos.frac) ** 2.5).toFixed(3));
  dial.update(pos);

  let where;
  let sub;
  if (pos.form) {
    where = sectionName(pos) ?? '';
    sub = `mesure ${pos.barInSection}/${pos.sectionLength}${pos.chorus >= 1 ? ` · chorus ${pos.chorus}` : ''}`;
  } else if (pos.barInSection) {
    where = pos.label ? `Phrase ${pos.label}` : 'Phrase';
    sub = `mesure ${pos.barInSection}/8 · forme en cours d’analyse`;
  } else if (pos.beatInBar) {
    where = `Temps ${pos.beatInBar}/4`;
    sub = 'les phrases se dessinent…';
  } else {
    where = 'Je cherche le « 1 »…';
    sub = '';
  }
  if ($('where').textContent !== where) $('where').textContent = where;
  if ($('whereSub').textContent !== sub) $('whereSub').textContent = sub;
}

function renderState(state, pos) {
  setChip('chipTempo', state.bpm ? `${Math.round(state.bpm)} BPM` : '—', state.bpm ? state.tempoConfidence : 0);
  const s = state.structure;
  const manual = engine.manual;
  const oneConf = pos?.conf?.one ?? 0;
  setChip('chipOne', manual ? 'à la main' : oneConf >= 0.6 ? 'trouvé' : state.meter.phase !== null ? 'probable' : '—', oneConf);
  const phraseConf = s?.confidence?.phrase ?? 0;
  setChip('chipPhrase', s?.phraseOffset != null ? `${s.sectionLength} mesures` : '—', s?.phraseOffset != null ? phraseConf : 0);
  const formName = s?.status === 'form' ? (s.form === 'blues' ? 'Blues 12' : `${s.form} · ${s.length}`) : '—';
  setChip('chipForm', formName, s?.status === 'form' ? s.confidence.form : 0);

  const structKey = s ? `${s.status}|${s.form}|${s.offset}|${s.phraseOffset}|${s.labels?.join('')}` : '';
  const bar = pos?.bar ?? null;
  if (state.bars.length !== seen.bars || structKey !== seen.struct || bar !== seen.bar) {
    renderHistory($('history'), state, bar);
    seen.bars = state.bars.length;
    seen.struct = structKey;
    seen.bar = bar;
  }
  const evKey = state.events.length ? `${state.events.length}|${state.events[state.events.length - 1].time}` : '0';
  if (evKey !== seen.events) {
    renderJournal($('journal'), state.events);
    seen.events = evKey;
  }
  if (running) setStatus(state.listening ? 'listening' : 'quiet', state.listening ? 'À l’écoute' : 'Silence…');
}

let lastState = 0;
function loop(ts) {
  if (!running) return;
  requestAnimationFrame(loop);
  if (!engine) return;
  const t = now();
  const pos = t === null ? null : engine.positionAt(t);
  renderPosition(pos);
  if (ts - lastState > 150) {
    lastState = ts;
    renderState(engine.getState(), pos);
  }
}

renderHistory($('history'), { bars: [], structure: null }, null);
renderJournal($('journal'), []);
if (!window.isSecureContext) toast('Ouvrez l’appli en https (ou sur localhost) pour que le micro fonctionne.');

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
