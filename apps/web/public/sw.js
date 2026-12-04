/*
 * Service worker (bonus PWA). Enregistré uniquement par le build de production.
 *
 * - Navigation (pages) : réseau d'abord ; hors ligne, la copie en cache de index.html est servie
 *   (l'application est une SPA : toutes les routes affichent index.html).
 * - Fichiers statiques de la même origine (bundles hachés /assets/, moteur /stockfish/, icônes) :
 *   cache d'abord, puis réseau ; une réponse réseau valide est mise en cache.
 * - Jamais mis en cache : /api/ (session, comptes, boutique : toujours la réponse du serveur),
 *   /ws (WebSocket), /health, la vérification de version (?version-check), les requêtes autres
 *   que GET et les autres origines.
 *
 * Changer CACHE à chaque évolution de ce fichier : l'ancien cache est supprimé à l'activation.
 */
const CACHE = 'jeux3d-v3';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function neverCached(url) {
  return (
    url.pathname.startsWith('/api/') ||
    url.pathname === '/ws' ||
    url.pathname.startsWith('/ws/') ||
    url.pathname === '/health' ||
    url.searchParams.has('version-check')
  );
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || neverCached(url)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(CACHE).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(async () => (await caches.match('/index.html')) || Response.error()),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone();
            void caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        }),
    ),
  );
});
