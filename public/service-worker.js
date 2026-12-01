const CACHE = 'skillbridge-offline-v3'
const OFFLINE_PAGE = '/skillbridge-offline-v1'

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add(OFFLINE_PAGE)))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith('skillbridge-offline-') && key !== CACHE)
      .map((key) => caches.delete(key)),
  )))
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || event.request.mode !== 'navigate' ||
      url.origin !== self.location.origin || url.pathname.startsWith('/api/') ||
      url.pathname.startsWith('/uploads/')) return

  event.respondWith(fetch(event.request).catch(async () => {
    const cache = await caches.open(CACHE)
    return (await cache.match(OFFLINE_PAGE)) ?? Response.error()
  }))
})
