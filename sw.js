/* Suivi chantier – service worker : l'application s'ouvre sans connexion.
   Fichiers de l'appli : réseau d'abord (toujours à jour), copie locale en secours.
   Fonds de carte : gardés au fil de l'eau (zones déjà consultées) pour rester visibles hors connexion.
   Après une modification du code, change VERSION pour forcer la mise à jour du cache. */
const VERSION = 'v64';
const CACHE = 'suivi-chantier-' + VERSION;
const TILES = 'suivi-chantier-tiles';
const OCR = 'suivi-chantier-ocr'; // lecture du texte (OCR) : gros fichiers, gardés d'une version à l'autre
const OCR_FILES = ['lib/ocr/tesseract.min.js', 'lib/ocr/worker.min.js', 'lib/ocr/tesseract-core-simd-lstm.wasm.js', 'lib/ocr/tesseract-core-lstm.wasm.js', 'lib/ocr/lang/eng.traineddata.gz'];
const MAX_TILES = 1500;
const FILES = ['./', 'index.html', 'manifest.json', 'css/style.css', 'js/i18n.js', 'js/lang.js', 'js/core.js', 'js/sync.js', 'js/drive.js', 'js/reserves.js', 'js/import.js', 'js/qr.js', 'js/exports.js', 'js/plan.js', 'js/features.js', 'js/ui.js', 'js/logo-data.js',
  'lib/leaflet.js', 'lib/leaflet.css', 'lib/leaflet.markercluster.js', 'lib/MarkerCluster.css', 'lib/leaflet-gesture-handling.min.js', 'lib/leaflet-gesture-handling.min.css', 'lib/jspdf.umd.min.js', 'lib/jsQR.js', 'lib/zbar.js', 'lib/firebase-app-compat.js', 'lib/firebase-auth-compat.js', 'lib/firebase-firestore-compat.js', 'img/logo-white.png', 'img/logo.png', 'img/icon-192.png', 'img/icon-512.png', 'img/apple-touch-icon.png'];
const TILE_HOSTS = /(^|\.)(tile\.openstreetmap\.org|arcgisonline\.com|data\.geopf\.fr|mt[0-3]\.google\.com)$/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(FILES.map((f) => c.add(f).catch(() => null)))).then(() => self.skipWaiting()));
  // OCR : téléchargé en arrière-plan une seule fois (sans bloquer l'installation)
  caches.open(OCR).then(async (c) => { for (const f of OCR_FILES) if (!(await c.match(f))) await c.add(f).catch(() => null); });
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('suivi-chantier-') && k !== CACHE && k !== TILES && k !== OCR).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function tile(req) {
  const cache = await caches.open(TILES);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res && (res.ok || res.type === 'opaque')) {
      cache.put(req, res.clone());
      cache.keys().then((k) => { if (k.length > MAX_TILES) k.slice(0, k.length - MAX_TILES).forEach((x) => cache.delete(x)); });
    }
    return res;
  } catch (err) { return Response.error(); }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (TILE_HOSTS.test(url.hostname)) { e.respondWith(tile(req)); return; }
  if (url.origin !== self.location.origin) return; // Google (connexion, Drive) : géré par le navigateur
  if (url.pathname.includes('/lib/ocr/')) { e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req))); return; }
  e.respondWith(fetch(req).then((res) => {
    if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
