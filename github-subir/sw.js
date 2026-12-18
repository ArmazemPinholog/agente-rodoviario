// Só mostra os avisos do motorista na tela do aparelho. Não guarda páginas (o sistema sempre abre atualizado).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => {
    const c = l.find(x => /\/(index\.html)?([?#]|$)/.test(new URL(x.url).pathname + new URL(x.url).search)); if (c) { c.postMessage({ mt: 'abrir' }); return c.focus(); }
    return self.clients.openWindow('/');
  }));
});
