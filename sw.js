const CACHE_NAME = 'checklist-v2-v12';
const urlsToCache = ['./', './index.html', './plantas.js', './cola.js', './vista_aerea.js', './vuelos.js', './vuelos.css', './master.js', './master_con.js', './manifest.json', './favicon.svg'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE_NAME).then(c => c.addAll(urlsToCache)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(names =>
      Promise.all(names.filter(n => n !== CACHE_NAME).map(n => caches.delete(n)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.url.includes('firebase') || e.request.url.includes('googleapis') ||
      e.request.url.includes('arcgisonline') || e.request.url.includes('gstatic') ||
      e.request.url.includes('cdnjs') || e.request.url.includes('fonts.google')) return;
  e.respondWith(
    fetch(e.request).then(r => {
      if (r && r.status === 200) {
        const clone = r.clone();
        caches.open(CACHE_NAME).then(c => c.put(e.request, clone));
      }
      return r;
    }).catch(() => caches.match(e.request))
  );
});
