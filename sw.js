const CACHE = 'balcao-v5';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'core.js', 'pix.js', 'qr.js', 'catalog.js', 'catalog-images.js', 'photos.js', 'pedido.html', 'pedido.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))));

// Rede primeiro (recebe atualizações); sem internet, usa o cache.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
