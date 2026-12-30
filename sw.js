// Service worker do Sistema HIGIVARO: recebe as notificações (Web Push, script 53) e guarda uma cópia das telas para o
// "Pedido sem internet". A página vem sempre da internet primeiro (o sistema continua carregando a versão publicada);
// os arquivos com versão abrem pela cópia do aparelho. Dados do banco (Supabase) nunca passam pelo cache.
const CACHE = 'hgv-telas-v1';
const BASE = ['./', 'index.html', 'app.js', 'config.js', 'style.css', 'escuro.css', 'visual.css', 'manifest.json', 'logo.png', 'logo-topo.webp', 'icone-192.png', 'logo-inicio.webp', 'logo-inicio-escuro.webp',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js'];
const CDN = /^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com)\//;
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => Promise.all(BASE.map((u) => fetch(u, { cache: 'no-cache' }).then((r) => r.ok && c.put(u, r)).catch(() => {}))))); });
self.addEventListener('activate', (e) => e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k); await self.clients.claim(); })()));
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  // "Compartilhar → HIGIVARO" do celular (manifest.json share_target): guarda o texto e os arquivos só neste aparelho
  // e abre a tela Orçamentos › Pedido do cliente, que lê e apaga. Nada vai para servidor.
  if (r.method === 'POST' && u.origin === self.location.origin && u.pathname.endsWith('/compartilhar')) {
    e.respondWith((async () => {
      try {
        const f = await r.formData(), arqs = f.getAll('arquivos').filter((a) => a && typeof a !== 'string' && a.size).slice(0, 6);
        await caches.delete('hgv-compartilhado'); const c = await caches.open('hgv-compartilhado');
        for (const [k, a] of arqs.entries()) await c.put('arq-' + k, new Response(a, { headers: { 'Content-Type': a.type || 'application/octet-stream' } }));
        await c.put('meta', new Response(JSON.stringify({ titulo: f.get('titulo') || '', texto: f.get('texto') || '', url: f.get('url') || '', arquivos: arqs.map((a) => ({ nome: a.name, tipo: a.type })) }), { headers: { 'Content-Type': 'application/json' } }));
      } catch (err) { /* abre a tela mesmo assim */ }
      return Response.redirect(new URL('./#/orcamentos/pedido-cliente', self.registration.scope).href, 303);
    })());
    return;
  }
  if (r.method !== 'GET' || !(u.origin === self.location.origin || CDN.test(r.url))) return;
  // Arquivo com versão (?v=…) e bibliotecas de fora: abre pela cópia do aparelho na hora. O nosso ainda é conferido na
  // internet por trás. Versão nova muda o endereço, então não mostra arquivo velho; as cópias das versões antigas saem.
  const versao = u.origin === self.location.origin && u.searchParams.has('v');
  if (versao || CDN.test(r.url)) {
    const guardado = caches.open(CACHE).then((c) => c.match(r)).catch(() => undefined);
    const busca = guardado.then(async (s) => {
      if (s && !versao) return s;
      const resp = await fetch(r), et = resp.headers.get('etag');
      if (resp.ok && resp.type !== 'opaque' && !(s && et && et === s.headers.get('etag'))) {
        const copia = resp.clone(), c = await caches.open(CACHE);
        e.waitUntil(c.put(r, copia).then(async () => { if (versao) for (const k of await c.keys()) { const o = new URL(k.url); if (o.origin === u.origin && o.pathname === u.pathname && o.searchParams.has('v') && o.search !== u.search) await c.delete(k); } }).catch(() => {}));
      }
      return resp;
    });
    e.waitUntil(busca.catch(() => {}));
    e.respondWith(guardado.then((s) => s || busca.catch(async (err) => { const x = await (await caches.open(CACHE)).match(r, { ignoreSearch: true }); if (x) return x; throw err; })));
    return;
  }
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      const resp = await fetch(r);
      const inicio = r.mode === 'navigate' && /\/(index\.html)?$/.test(u.pathname);
      if (resp.ok && resp.type !== 'opaque') c.put(inicio ? './' : r, resp.clone()).catch(() => {});
      return resp;
    } catch (err) {
      const salvo = await c.match(r) || (r.mode === 'navigate' && /\/(index\.html)?$/.test(u.pathname) && await c.match('./')) || await c.match(r, { ignoreSearch: true }) || await c.match(u.pathname.split('/').pop() || './');
      if (salvo) return salvo;
      throw err;
    }
  })());
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { corpo: e.data ? e.data.text() : '' }; }
  const titulo = d.titulo || 'Sistema HIGIVARO';
  e.waitUntil((async () => {
    await self.registration.showNotification(titulo, { body: d.corpo || '', icon: 'icone-192.png', tag: d.tag || undefined, renotify: !!d.tag, ...(d.imagem ? { image: d.imagem } : {}), data: { url: d.url || './' } });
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
