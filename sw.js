/**
 * WashQ / KodiQuett — Service Worker para funcionamiento 100% Offline
 * Permite que el sistema opere en PC, Tablets y Celulares sin conexión a internet.
 * Optimizado para PWA en Android y Chrome sobre Cloudflare Static Assets.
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
    event.respondWith(fetch(event.request));
  });
} else {
  // Configuración de Producción PWA Offline (Doble Bucket: núcleo vs bundles por plan)
  const CORE_CACHE = 'washq-core-v6.6.2';
  const BUNDLES_CACHE = 'washq-bundles-v1';
  // Nota: Cloudflare Static Assets redirige /index.html -> / (HTTP 307).
  // Se precachea únicamente '/' (HTTP 200 directo, redirected: false) para evitar ERR_FAILED en Chrome Android offline.
  const CORE_ASSETS = [
    '/',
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

  // Garantiza que ninguna respuesta guardada o devuelta en navegación tenga redirected === true
  async function toCleanResponse(response) {
    if (!response) return response;
    if (!response.redirected) return response;
    const body = await response.clone().arrayBuffer();
    const headers = new Headers(response.headers);
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers
    });
  }

  self.addEventListener('install', (event) => {
    event.waitUntil(
      caches.open(CORE_CACHE).then(async (cache) => {
        console.log('⚡ [WashQ PWA] Precargando núcleo modular ' + CORE_CACHE);
        await Promise.allSettled(
          CORE_ASSETS.map(async (url) => {
            try {
              const resp = await fetch(url, { cache: 'reload' });
              if (resp && resp.ok && resp.status === 200) {
                const clean = await toCleanResponse(resp);
                await cache.put(url, clean);
              }
            } catch (err) {
              console.warn('[WashQ PWA] No se pudo precargar:', url, err);
            }
          })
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

  async function handleNavigationRequest(req) {
    try {
      const networkResponse = await fetch(req);
      if (networkResponse && networkResponse.ok && networkResponse.status === 200) {
        const clean = await toCleanResponse(networkResponse.clone());
        const cache = await caches.open(CORE_CACHE);
        await cache.put('/', clean);
      }
      return networkResponse;
    } catch (e) {
      // Modo offline / avión: responder siempre con copia local limpia de '/' (sin redirected: true)
      const cache = await caches.open(CORE_CACHE);
      const cachedRoot = await cache.match('/', { ignoreSearch: true });
      if (cachedRoot) return toCleanResponse(cachedRoot);
      const cachedExact = await cache.match(req, { ignoreSearch: true });
      if (cachedExact) return toCleanResponse(cachedExact);
      const anyRoot = await caches.match('/', { ignoreSearch: true });
      if (anyRoot) return toCleanResponse(anyRoot);
      return new Response(
        '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WashQ Sin Conexión</title></head><body style="font-family:system-ui,sans-serif;padding:24px;text-align:center;"><h2>WashQ requiere conexión inicial</h2><p>Conéctate a internet una vez, abre la app unos segundos y luego podrás usarla en modo avión.</p></body></html>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    }
  }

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
      event.respondWith(handleNavigationRequest(req));
      return;
    }

    event.respondWith(
      caches.match(req, { ignoreSearch: true }).then((cachedResponse) => {
        if (cachedResponse) {
          fetch(req).then(async (networkResponse) => {
            if (networkResponse && networkResponse.status === 200 && networkResponse.type !== 'opaque') {
              const clean = await toCleanResponse(networkResponse);
              const cache = await caches.open(CORE_CACHE);
              await cache.put(req, clean);
            }
          }).catch(() => {});
          return cachedResponse;
        }

        return fetch(req).then(async (networkResponse) => {
          if (!networkResponse || networkResponse.status !== 200 || networkResponse.type === 'opaque') {
            return networkResponse;
          }
          const clean = await toCleanResponse(networkResponse.clone());
          const cache = await caches.open(CORE_CACHE);
          if (req.url.startsWith('http') || req.url.startsWith('https')) {
            await cache.put(req, clean);
          }
          return networkResponse;
        }).catch(() => Response.error());
      })
    );
  });
}
