// Runs in the background for two things: showing a nudge when it arrives, and
// opening the page without internet (D84). It keeps only the page's own files,
// never what Haven answers; that is in dashboard/offline.mjs.

// files: written by scripts/build-offline-list.mjs
const FILES = {
  "advice.mjs": "9399d0616b05869b",
  "app.mjs": "41025822d45c725a",
  "asks.mjs": "502672d4e5534c56",
  "bank-done.html": "2bac9f6fe19461db",
  "config.mjs": null,
  "icon.png": "ef344fa0815109bd",
  "index.html": "b268f06fa1c68df5",
  "lock.mjs": "1123a13db1f16bb4",
  "logic.mjs": "a0be0821f4d3f4d5",
  "manifest.webmanifest": "83e56062abcaec03",
  "money.mjs": "f042bda5f7c5db54",
  "not-mine.mjs": "d00718736b63678b",
  "nudges.mjs": "c81164f47485c1d3",
  "offline.mjs": "d746813bc20945f6",
  "route-map.mjs": "d47076c68efc6356",
  "session.mjs": "dab5c9a6722b8fc5",
  "shares.mjs": "b5971f0f257e4f49",
  "style.css": "df079e72ab8c3d25",
  "todo.mjs": "5b054133271b8d8c",
  "walk.mjs": "3c8e664c75304197",
  "maplibre/maplibre-gl.css": "f93fe18e5d97ae02"
};
const CACHE = `haven-${Object.values(FILES).join('').split('').reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 7).toString(16)}`;
const markOf = async (body) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', body))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);

// All files of one version or none: with a wrong one, the old version stays, and the browser tries again later.
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const files = await Promise.all(Object.entries(FILES).map(async ([name, mark]) => {
      const answer = await fetch(name, { cache: 'reload' });
      if (!answer.ok || (mark && await markOf(await answer.clone().arrayBuffer()) !== mark)) throw new Error(`${name} is not ready`);
      return [name, answer];
    }));
    const cache = await caches.open(CACHE);
    await Promise.all(files.map(([name, answer]) => cache.put(name, answer)));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('haven-') && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url), scope = new URL(self.registration.scope);
  if (event.request.method !== 'GET' || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const name = url.pathname.slice(scope.pathname.length) || 'index.html';
  if (!Object.hasOwn(FILES, name)) return; // maps and everything else go over the internet, as before
  event.respondWith((async () => (await (await caches.open(CACHE)).match(name)) ?? fetch(event.request))());
});

self.addEventListener('push', (event) => {
  let message = {};
  try { message = event.data.json(); } catch { /* shown without its words */ }
  event.waitUntil(self.registration.showNotification(String(message.title ?? 'Haven'), { body: String(message.body ?? 'Something is still open.'), icon: 'icon.png', data: message.show === 'day' ? 'day' : 'todo' }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const show = event.notification.data === 'day' ? 'day' : 'todo';
  event.waitUntil((async () => {
    const [page] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!page) return self.clients.openWindow(`./#${show}`);
    page.postMessage(show);
    return page.focus();
  })());
});
