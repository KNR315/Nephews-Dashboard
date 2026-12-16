// NDash service worker: lets the lock screen open offline.
// CACHE_VERSION is a hash of the PRECACHE files, written by tools/encrypt-dashboard.mjs
// (encrypting, or --stamp). Do not edit it by hand; `npm test` fails if it is stale.
const CACHE_VERSION = 'ndash-bf6ef0fdde4f';
const PAGE = './index.html';
const PRECACHE = [
  './',
  PAGE,
  './manifest.webmanifest',
  './icons/nephews-icon-180.png',
  './icons/nephews-icon-192.png',
  './icons/nephews-icon-512.png',
  './icons/nephews-icon-1024.png'
];
const PAGE_PATHS = new Set(['./', PAGE].map(p => new URL(p, self.location).pathname));

// Hosts with "clean URLs" redirect index.html to the folder. A cached redirected
// response cannot answer a navigation, so store a plain copy instead.
const plain = response => response.redirected
  ? response.blob().then(body => new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers }))
  : Promise.resolve(response);

const cacheable = response => response && response.ok && response.status === 200 && response.type === 'basic';

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      // cache: 'reload' skips the HTTP cache, so a new version never precaches an old page.
      .then(cache => Promise.all(PRECACHE.map(url =>
        fetch(new Request(url, { cache: 'reload' })).then(response => {
          if (!cacheable(response)) throw new Error(`Precache failed for ${url}: ${response.status}`);
          return plain(response).then(clean => cache.put(url, clean));
        })
      )))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('ndash-') && k !== CACHE_VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Pages: network first (revalidating the HTTP cache) so updates arrive; cached copy when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then(response => {
          // Only the app page itself is stored, never some other page or an error.
          if (PAGE_PATHS.has(url.pathname) && cacheable(response)) {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE_VERSION).then(cache => cache.put(PAGE, copy)));
          }
          return response;
        })
        .catch(() => caches.match(PAGE, { cacheName: CACHE_VERSION }).then(hit => hit || Response.error()))
    );
    return;
  }

  // Precached files (icons, manifest): cache first.
  // Anything else on this origin: network first, keeping a copy for offline use.
  event.respondWith(
    caches.match(request, { cacheName: CACHE_VERSION }).then(hit => {
      if (hit && PRECACHE.some(p => new URL(p, self.location).href === url.href)) return hit;
      return fetch(request)
        .then(response => {
          if (cacheable(response) && !request.headers.has('range')) {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE_VERSION).then(cache => cache.put(request, copy)));
          }
          return response;
        })
        .catch(err => hit || Promise.reject(err));
    })
  );
});
