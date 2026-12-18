/* Canto en vivo · funcionamiento sin Internet.
   - Archivos de la app: se sirven desde la caché al instante y se actualizan
     en segundo plano cuando hay red (la versión nueva se usa al reabrir).
   - Librería y modelos de voz local: se guardan la primera vez que se usan.
   Cambia VERSION al publicar cambios en la lista de archivos. */
const VERSION = 'v19';
const SHELL = 'canto-shell-' + VERSION, RUNTIME = 'canto-runtime-v1';
const root = new URL(self.registration.scope);
const FILES = [
  'Canto-voz.html', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'asr-worker.js',
  'css/app.css', 'js/app.js', 'js/modes.js', 'js/music-engine.js', 'js/capture.js', 'js/capture-worklet.js',
  'js/store.js', 'js/lrclib.js', 'js/id3.js', 'js/text-match.js', 'js/phones.js', 'js/migrate.js', 'js/align.js', 'js/pptx.js', 'js/pista.js', 'js/voice-assist.js',
];
const url = p => new URL(p, root).href;

self.addEventListener('install', e => e.waitUntil((async () => {
  const cache = await caches.open(SHELL);
  await cache.addAll(FILES.map(p => new Request(url(p), { cache: 'reload' })));
  await self.skipWaiting();
})()));

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith('canto-') && name !== SHELL && name !== RUNTIME) await caches.delete(name);
  await self.clients.claim();
})()));

const external = u =>
  (u.hostname === 'cdn.jsdelivr.net' && u.pathname.startsWith('/npm/@huggingface/transformers')) ||
  (u.hostname === 'huggingface.co' && /^\/onnx-community\/(whisper-tiny|whisper-base_timestamped|whisper-small_timestamped|wav2vec2-lv-60-espeak-cv-ft-ONNX)\/resolve\//.test(u.pathname));

/* Aislamiento entre orígenes: GitHub Pages no deja poner estas cabeceras,
   así que las agrega el service worker. Con ellas el navegador permite
   memoria compartida y el reconocimiento de voz usa varios núcleos (2–4×
   más rápido). Todo lo externo que usa la app se pide con CORS, que es
   compatible con «require-corp». */
function isolate(res) {
  if (!res || res.status === 0 || res.type === 'opaque') return res;
  const h = new Headers(res.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'require-corp');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin === root.origin && u.pathname.startsWith(root.pathname)) {
    let path = u.pathname.slice(root.pathname.length);
    if (req.mode === 'navigate' && (path === '' || path === 'index.html')) path = 'Canto-voz.html';
    if (!FILES.includes(path)) return;
    e.respondWith((async () => {
      const cache = await caches.open(SHELL), key = url(path), hit = await cache.match(key);
      const update = fetch(key, { cache: 'no-cache' }).then(res => { if (res.ok) cache.put(key, res.clone()); return res; });
      if (hit) { e.waitUntil(update.catch(() => {})); return isolate(hit); }
      return update.then(isolate, () => new Response('Sin conexión y sin copia guardada.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
    })());
  } else if (external(u)) {
    e.respondWith((async () => {
      const cache = await caches.open(RUNTIME), hit = await cache.match(req);
      if (hit) return hit;
      // Transformers.js guarda los pesos .onnx en su propia caché: no duplicarlos.
      const weights = /\.onnx(_data)?$/.test(u.pathname);
      if (weights) { const own = await (await caches.open('transformers-cache')).match(req); if (own) return own; }
      const res = await fetch(req);
      if (!weights && res.ok && res.status !== 206) cache.put(req, res.clone()).catch(() => {});
      return res;
    })());
  }
});
