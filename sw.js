// Network first (so a push to GitHub shows up on the next start), cache when offline or slow.
const CACHE = 'fftinspect';
const FILES = ['./', 'index.html', 'style.css', 'manifest.webmanifest',
  'js/main.js', 'js/settings.js', 'js/gestures.js', 'js/plot.js', 'js/line.js', 'js/camera.js',
  'js/sources.js', 'js/dsp.js', 'js/fft.js', 'js/colormaps.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const net = fetch(url.href, { cache: 'no-cache' }).then(async (r) => {
    if (r.ok) await (await caches.open(CACHE)).put(url.pathname, r.clone());
    return r;
  });
  e.waitUntil(net.catch(() => {}));
  const cached = async () => (await caches.open(CACHE)).match(url.pathname);
  const late = new Promise((ok) => setTimeout(ok, 2500)).then(cached).then((r) => r || net);
  e.respondWith(Promise.race([net, late]).catch(async () => (await cached()) || Response.error()));
});
