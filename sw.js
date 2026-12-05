// Service worker : met l'appli en cache pour qu'elle marche hors connexion (piste de danse sans wifi).
// Stratégie : on sert le cache tout de suite et on le rafraîchit en arrière-plan.

const CACHE = 'swingometre-v7';
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'src/styles.css',
  'src/app.js',
  'src/analysis/engine.js',
  'src/analysis/songs.js',
  'src/analysis/form.js',
  'src/analysis/features.js',
  'src/analysis/fft.js',
  'src/analysis/tempo.js',
  'src/analysis/beats.js',
  'src/analysis/meter.js',
  'src/analysis/structure.js',
  'src/analysis/music.js',
  'src/audio/input.js',
  'src/audio/tap-worklet.js',
  'src/audio/recorder.js',
  'src/audio/wav.js',
  'src/audio/zip.js',
  'src/demo/synth.js',
  'src/ui/dial.js',
  'src/ui/history.js',
  'icons/icon.svg',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const fresh = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached || fresh;
    }),
  );
});
