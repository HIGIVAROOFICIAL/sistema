// Service worker do Sistema HIGIVARO: só recebe as notificações (Web Push, script 53) e abre o sistema quando tocadas.
// Não guarda nada em cache: o sistema continua sempre carregando a versão publicada.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { corpo: e.data ? e.data.text() : '' }; }
  const titulo = d.titulo || 'Sistema HIGIVARO';
  e.waitUntil((async () => {
    await self.registration.showNotification(titulo, { body: d.corpo || '', icon: 'logo.png', badge: 'logo.png', tag: d.tag || undefined, renotify: !!d.tag, data: { url: d.url || './' } });
    // Com o sistema aberto, mostra também o aviso dentro da tela.
    for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage({ tipo: 'push', titulo, corpo: d.corpo || '', url: d.url || '' });
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const sistema = abertas.find((c) => c.url.includes('/sistema/'));
    if (sistema) { await sistema.focus(); sistema.postMessage({ tipo: 'abrir', url }); return; }
    await self.clients.openWindow(url);
  })());
});
