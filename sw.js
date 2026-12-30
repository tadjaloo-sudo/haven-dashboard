// Runs in the background for one thing: showing a nudge when it arrives, and
// opening the To do list when it is tapped. It keeps nothing and reads nothing else.
self.addEventListener('push', (event) => {
  let message = {};
  try { message = event.data.json(); } catch { /* shown without its words */ }
  event.waitUntil(self.registration.showNotification(String(message.title ?? 'Haven'), { body: String(message.body ?? 'Something is still open.'), icon: 'icon.png' }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const [page] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!page) return self.clients.openWindow('./#todo');
    page.postMessage('todo');
    return page.focus();
  })());
});
