/**
 * WashQ / KodiQuett — Service Worker para funcionamiento 100% Offline
 * Permite que el sistema opere en PC, Tablets y Celulares sin conexión a internet.
 * Optimizado para PWA en Android (Samsung Galaxy S26 Ultra) y Chrome.
 */

// ============================================================================
// BYPASS EN DESARROLLO LOCAL: NUNCA CACHEAR EN LOCALHOST NI 127.0.0.1
// ============================================================================
const isLocalhost = Boolean(
  self.location.hostname === 'localhost' ||
  self.location.hostname === '127.0.0.1' ||
  self.location.hostname === '[::1]' ||
  self.location.protocol === 'file:'
);

if (isLocalhost) {
  // En desarrollo local, omitir completamente el Service Worker para reflejar cambios al instante
  self.addEventListener('install', () => self.skipWaiting());
  self.addEventListener('activate', (event) => {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== 'washq-bundles-v1').map((k) => caches.delete(k))))
        .then(() => self.clients.claim())
    );
  });
  self.addEventListener('fetch', (event) => {
    // Pasar directo a la red sin interceptar
    event.respondWith(fetch(event.request));
  });
} else {
  // Configuración de Producción PWA Offline (Doble Bucket: núcleo vs bundles por plan)
  const CORE_CACHE = 'washq-core-v6.6.1';
  const BUNDLES_CACHE = 'washq-bundles-v1';
  const CORE_ASSETS = [
    '/',
    '/index.html',
    '/manifest.json',
    '/css/main.css',
    '/js/config.js',
    '/js/license.js',
    '/js/storage-idb.js',
    '/js/utils.js',
    '/js/state.js',
    '/js/backup.js',
    '/js/views/patio.js',
    '/js/views/caja.js',
    '/js/views/comisiones.js',
    '/js/views/historial.js',
    '/js/views/settings.js',
    '/js/components/orders.js',
    '/js/components/pos-ticket.js',
    '/js/components/modals.js',
    '/js/app.js',
    '/assets/icon-192.png',
    '/assets/icon-512.png',
    '/assets/icon-maskable-192.png',
    '/assets/icon-maskable-512.png',
    '/assets/apple-touch-icon.png'
  ];

  self.addEventListener('install', (event) => {
    event.waitUntil(
      caches.open(CORE_CACHE).then((cache) => {
        console.log('⚡ [WashQ PWA] Precargando núcleo modular ' + CORE_CACHE);
        return Promise.allSettled(
          CORE_ASSETS.map((url) => cache.add(url).catch((err) => console.warn('[WashQ PWA] No se pudo precargar:', url, err)))
        );
      }).then(() => self.skipWaiting())
    );
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil(
      caches.keys().then((keys) => {
        return Promise.all(
          keys.map((key) => {
            // Limpiar únicamente cachés del núcleo obsoletas; preservar BUNDLES_CACHE
            if (key !== CORE_CACHE && key !== BUNDLES_CACHE) {
              console.log('🧹 [WashQ PWA] Eliminando caché obsoleta:', key);
              return caches.delete(key);
            }
          })
        );
      }).then(() => self.clients.claim())
    );
  });

  self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    let url;
    try {
      url = new URL(req.url);
    } catch (e) {
      return;
    }
    if (
      url.origin !== self.location.origin ||
      url.pathname.startsWith('/api/') ||
      /^\/master(\.html)?(\/|$)/i.test(url.pathname)
    ) {
      return;
    }

    if (req.mode === 'navigate' || req.destination === 'document') {
      event.respondWith(
        fetch(req)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const copy = networkResponse.clone();
              caches.open(CORE_CACHE).then((cache) => cache.put(req, copy));
            }
            return networkResponse;
          })
          .catch(() => caches.match(req).then((cached) => cached || caches.match('/index.html') || caches.match('/')))
      );
      return;
    }

    event.respondWith(
      caches.match(req).then((cachedResponse) => {
        if (cachedResponse) {
          fetch(req).then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              caches.open(CORE_CACHE).then((cache) => cache.put(req, networkResponse));
            }
          }).catch(() => {});
          return cachedResponse;
        }

        return fetch(req).then((networkResponse) => {
          if (!networkResponse || networkResponse.status !== 200 || networkResponse.type === 'opaque') {
            return networkResponse;
          }
          const responseToCache = networkResponse.clone();
          caches.open(CORE_CACHE).then((cache) => {
            if (req.url.startsWith('http') || req.url.startsWith('https')) {
              cache.put(req, responseToCache);
            }
          });
          return networkResponse;
        }).catch(() => Response.error());
      })
    );
  });
}
