const CACHE_NAME = 'cs-v2-shell-v3';
const ASSET_CACHE_NAME = 'cs-v2-assets-v1';
const SHELL_URLS = ['/', '/manifest.webmanifest'];
const ASSET_URL_RE = /\/assets\/[^"'\s)>]+/g;

function extractAssetUrls(text) {
  const urls = new Set();
  for (const match of text.matchAll(ASSET_URL_RE)) {
    urls.add(match[0]);
  }
  return [...urls];
}

async function precacheAppShell() {
  const cache = await caches.open(CACHE_NAME);
  await Promise.all(
    SHELL_URLS.map(async (url) => {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`Precache failed for ${url}: ${res.status}`);
      await cache.put(url, res.clone());
      if (url !== '/') return;

      const html = await res.text();
      const assets = new Set(extractAssetUrls(html));
      const cssUrls = [...assets].filter((u) => u.endsWith('.css'));
      await Promise.all(
        cssUrls.map(async (cssUrl) => {
          try {
            const cssRes = await fetch(cssUrl);
            if (!cssRes.ok) return;
            await cache.put(cssUrl, cssRes.clone());
            for (const nested of extractAssetUrls(await cssRes.text())) {
              assets.add(nested);
            }
          } catch {
            // Optional asset precache; runtime fetch still caches on use.
          }
        }),
      );

      const remaining = [...assets].filter((u) => !cssUrls.includes(u));
      await Promise.all(
        remaining.map((assetUrl) =>
          fetch(assetUrl)
            .then((r) => (r.ok ? cache.put(assetUrl, r) : undefined))
            .catch(() => undefined),
        ),
      );
    }),
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheAppShell());
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME && k !== ASSET_CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      }),
    );
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/', copy));
          }
          return response;
        })
        .catch(async () => (await caches.match(request)) || (await caches.match('/'))),
    );
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request)),
  );
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Character Sheet',
    body: 'Quest or Check-in reminder',
    url: '/',
    tag: 'cs-reminder',
  };
  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      tag: payload.tag,
      icon: '/assets/painted/logo.webp',
      badge: '/assets/painted/logo.webp',
      data: { url: payload.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
