// sw.js — service worker: rede primeiro (atualizações chegam logo), cache como reserva offline
const CACHE = 'vtt-v31';
const CORE = [
  './',
  './index.html',
  './audio.html',
  './ficha/index.html',
  './manifest.webmanifest',
  './css/style.css',
  './js/main.js', './js/util.js', './js/net.js', './js/state.js', './js/render.js',
  './js/input.js', './js/ui.js', './js/tokens.js', './js/resources.js', './js/initiative.js',
  './js/undo.js', './js/clock.js', './js/session.js', './js/templates.js', './js/handouts.js',
  './js/walls.js', './js/fog.js', './js/dice.js', './js/audio.js', './js/spatial.js', './js/storage.js', './js/grid.js',
  './js/icons.js', './js/rbus.js', './js/audiobridge.js', './js/audio-remote.js', './js/audio-pop.js', './js/ficha.js', './js/mic.js',
  './vendor/peerjs.min.js', './vendor/jszip.min.js',
  './icons/icon-192.png', './icons/icon-512.png',
  './icons/icon-64.png', './icons/maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // broker/STUN vão direto
  // rede primeiro de verdade: cache:'reload' ignora o cache HTTP do navegador.
  // Sem isso, módulos de versões diferentes podem se misturar por alguns minutos após um deploy.
  e.respondWith(
    fetch(e.request, { cache: 'reload' }).then((res) => {
      if (res.ok) caches.open(CACHE).then((c) => c.put(e.request, res.clone()));
      return res;
    }).catch(() => caches.match(e.request).then((hit) => hit || caches.match('./index.html')))
  );
});
