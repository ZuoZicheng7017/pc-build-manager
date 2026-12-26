/* 装机管家 Service Worker：应用外壳 + 只读接口离线缓存，写操作由前端队列联网后重放 */
const SHELL_CACHE = 'pcbm-shell-v9'
const DATA_CACHE = 'pcbm-data-v1'
const SHELL = ['/', '/index.html', '/icon-260.svg', '/icon-260.png', '/favicon.svg', '/login-bg.jpg']
const DATA_LIMIT = 120
const NO_CACHE_API = /^\/api\/(health|auth\/(login-brand|login-avatar|avatar)|settings\/(backup|import|export))/

async function pruneDataCache() {
  const cache = await caches.open(DATA_CACHE)
  const keys = await cache.keys()
  if (keys.length <= DATA_LIMIT) return
  for (const key of keys.slice(0, keys.length - DATA_LIMIT)) await cache.delete(key)
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== SHELL_CACHE && key !== DATA_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/uploads/')) return

  // 只读 JSON 接口：网络优先，成功时缓存，断网时回退到最近一次缓存
  if (url.pathname.startsWith('/api/')) {
    if (NO_CACHE_API.test(url.pathname)) return
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && (response.headers.get('content-type') || '').includes('application/json')) {
            const copy = response.clone()
            caches.open(DATA_CACHE)
              .then((cache) => cache.put(request, copy))
              .then(() => pruneDataCache())
              .catch(() => {})
          }
          return response
        })
        .catch(() => caches.match(request).then((cached) => cached
          || new Response(JSON.stringify({ error: '当前离线，且没有该数据的缓存' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          }))),
    )
    return
  }

  // 页面导航：网络优先，离线时回退到缓存的外壳页
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone()
          caches.open(SHELL_CACHE).then((cache) => cache.put('/index.html', copy)).catch(() => {})
          return response
        })
        .catch(() => caches.match('/index.html').then((cached) => cached || caches.match('/'))),
    )
    return
  }

  // 带哈希的静态资源：缓存优先，命中后直接返回
  if (url.pathname.startsWith('/assets/') || SHELL.includes(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached
        return fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone()
            caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy)).catch(() => {})
          }
          return response
        })
      }),
    )
  }
})
