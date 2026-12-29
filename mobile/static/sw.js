// Keeps the app usable offline. Only the app's own files are cached; opened documents never pass through here.
// The build replaces __VERSION__, so every release starts a fresh cache.
const CACHE = 'docuedit-__VERSION__'
// Large and named by content, so they are kept across releases.
const ENGINES = 'docuedit-engines'
const ENGINE_PARTS = __ENGINE_PARTS__
const isPart = (url) => url.includes('/engines/') && url.endsWith('.bin')

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(__PRECACHE__)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE && key !== ENGINES).map((key) => caches.delete(key))))
      .then(() => caches.open(ENGINES))
      .then((cache) => cache.keys().then((old) => Promise.all(old.filter((r) => !ENGINE_PARTS.some((part) => r.url.endsWith(part))).map((r) => cache.delete(r)))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return
  const store = (response) => {
    if (response.ok && response.type === 'basic') {
      const copy = response.clone()
      event.waitUntil(caches.open(isPart(request.url) ? ENGINES : CACHE).then((cache) => cache.put(request, copy)))
    }
    return response
  }
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(store, () => caches.match('./', { ignoreSearch: true })))
    return
  }
  event.respondWith(caches.match(request).then((hit) => hit || fetch(request).then(store)))
})
