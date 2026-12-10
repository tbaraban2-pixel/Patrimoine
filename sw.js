// Service worker, garde l'app utilisable hors connexion. Incrémenter VERSION à chaque mise à jour.
const VERSION = 'v15';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'store.js', 'valuation.js', 'config.js', 'manifest.webmanifest', 'icons/apple-touch-icon.png', 'icons/icon-192.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const own = url.origin === location.origin;
  const lib = url.hostname === 'www.gstatic.com' || url.hostname.startsWith('fonts.');
  if (!own && !lib) return; // Firestore, CoinGecko, etc. passent directement
  // Réseau d'abord pour nos fichiers (mises à jour immédiates), cache en secours hors connexion.
  e.respondWith(
    fetch(e.request, own ? { cache: 'no-cache' } : undefined).then((r) => {
      if (r.ok || r.type === 'opaque') { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: own }))
  );
});
