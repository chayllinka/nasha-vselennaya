// Service Worker для офлайн-работы PWA «Наша Вселенная» (cache-first)
const CACHE_NAME = 'nasha-vselennaya-v7';

const PRECACHE_URLS = [
    './',
    './index.html',
    './manifest.json',
    './vendor/three.min.js',
    './styles/main.css',
    './styles/polish.css',
    './src/main.js',
    './src/config.js',
    './src/db.js',
    './src/audio/soundEngine.js',
    './src/models/geometry.js',
    './src/shaders/cosmicShaders.js',
    './src/systems/scene3d.js',
    './src/systems/storage.js',
    './src/systems/cloudSync.js',
    './src/systems/visualEffects.js',
    './src/ui/interface.js',
    './src/ui/photoMode.js',
    './src/ui/stage1Features.js',
    './src/ui/sprint2Features.js',
    './src/ui/sprint3Features.js'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => cache.addAll(PRECACHE_URLS))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(
                keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;

    event.respondWith(
        caches.match(req, { ignoreSearch: true }).then((cached) => {
            if (cached) return cached;
            return fetch(req).then((networkResponse) => {
                if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
                    const responseClone = networkResponse.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(req, responseClone)).catch(() => {});
                }
                return networkResponse;
            }).catch(() => {
                if (req.mode === 'navigate') {
                    return caches.match('./index.html');
                }
                return new Response('', { status: 503, statusText: 'Offline' });
            });
        })
    );
});
