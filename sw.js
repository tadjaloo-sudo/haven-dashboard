// Runs in the background for one thing: showing a nudge when it arrives, and
// opening the To do list, or the day, when it is tapped. It keeps nothing and reads nothing else.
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
