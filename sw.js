// Werkt offline, maar haalt altijd eerst de nieuwste versie op.
// Zo staat een update direct in de app zodra die online staat; zonder internet valt hij terug op de bewaarde versie.
const CACHE = 'finances-v27';
const FILES = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'js/app.js', 'js/store.js', 'js/ing.js', 'js/categories.js', 'js/analysis.js', 'js/crypto.js', 'js/sample.js', 'js/sync-firebase.js', 'js/firebase-config.js', 'icons/blauw-icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async c => {
    try {
      // netwerk eerst, langs de browsercache heen; na 4 seconden zonder antwoord de bewaarde versie
      const r = await Promise.race([fetch(e.request, { cache: 'no-cache' }), new Promise((_, rej) => setTimeout(() => rej(new Error('traag')), 4000))]);
      if (r.ok) c.put(e.request, r.clone());
      return r;
    } catch {
      return (await c.match(e.request)) || (await c.match('index.html'));
    }
  }));
});
