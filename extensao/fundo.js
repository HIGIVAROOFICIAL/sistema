// Clique no ícone da extensão: abre a tela de dados numa aba (a janelinha fechava ao clicar fora e perdia o que foi digitado).
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

// A prefeitura (GPI) entrega a certidão como página HTML, não PDF. Aqui a página é convertida em PDF
// igual ao "Salvar como PDF" do Chrome (Page.printToPDF), só na aba que pediu e só durante a conversão.
chrome.runtime.onMessage.addListener((msg, sender, responder) => {
  const u = sender.tab?.url || '';
  const gpi = /^https:\/\/gpi19\.cloud\.el\.com\.br\/ServerExec\//.test(u) && !/\/acessoBase\//.test(u);
  const cartao = /^https:\/\/solucoes\.receita\.fazenda\.gov\.br\/Servicos\/cnpjreva\/comprovante/.test(u);
  if (msg?.acao !== 'pdfDaAba' || !sender.tab?.id || !(gpi || cartao)) return;
  const alvo = { tabId: sender.tab.id };
  (async () => {
    try {
      await chrome.debugger.attach(alvo, '1.3');
      const r = await chrome.debugger.sendCommand(alvo, 'Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
      responder({ b64: r.data });
    } catch (e) {
      responder({ erro: String(e?.message || e) });
    } finally {
      chrome.debugger.detach(alvo).catch(() => {});
    }
  })();
  return true; // resposta assíncrona
});

// Boletins da prefeitura saem como PDF de verdade numa aba nova (leitor de PDF do Chrome, onde os scripts da
// extensão não entram). Com pedido da prefeitura pendente, o fundo baixa o mesmo endereço e, se for PDF, manda
// ao sistema pelo link de uso único. Se for HTML (CND), quem cuida é o ponte.js. O ícone mostra OK ou "!".
const vistos = new Set();
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  const url = info.url || (info.status === 'complete' ? tab.url : '');
  if (!url || !/^https:\/\/gpi19\.cloud\.el\.com\.br\/ServerExec\//.test(url) || /\/acessoBase\//.test(url) || vistos.has(url)) return;
  const { pedidos = [] } = await chrome.storage.local.get('pedidos');
  const pedido = pedidos.filter((p) => p.fonte === 'gpi' && Date.now() - p.ts < 30 * 60e3).sort((a, b) => b.ts - a.ts)[0];
  if (!pedido) return;
  vistos.add(url);
  try {
    const r = await fetch(url, { credentials: 'include' });
    const buf = await r.arrayBuffer();
    if (String.fromCharCode(...new Uint8Array(buf.slice(0, 5))) !== '%PDF-') return; // página HTML: ponte.js
    const up = await fetch(pedido.pdfUrl, { method: 'PUT', headers: { 'content-type': 'application/pdf', 'x-upsert': 'false' }, body: buf });
    if (!up.ok) throw new Error('o sistema respondeu ' + up.status);
    const { resultados = [] } = await chrome.storage.local.get('resultados');
    await chrome.storage.local.set({ resultados: [...resultados, { tipo: pedido.tipo, base: pedido.base, meta: {} }] });
    const { pedidos: resto = [] } = await chrome.storage.local.get('pedidos');
    await chrome.storage.local.set({ pedidos: resto.filter((p) => p.base !== pedido.base) });
    chrome.action.setBadgeBackgroundColor({ color: '#6cc531' }); chrome.action.setBadgeText({ text: 'OK' });
    chrome.action.setTitle({ title: 'HIGIVARO Certidões: documento guardado no sistema' });
  } catch (e) {
    chrome.action.setBadgeBackgroundColor({ color: '#c0392b' }); chrome.action.setBadgeText({ text: '!' });
    chrome.action.setTitle({ title: 'HIGIVARO Certidões: não consegui mandar o PDF (' + (e?.message || e) + '). Salve e envie pelo 📤.' });
  }
  setTimeout(() => chrome.action.setBadgeText({ text: '' }), 60e3);
});

// "Emitir todas" do sistema: abre os sites oficiais em abas (só os endereços de emissão conhecidos).
const SITES_OK = /^https:\/\/(solucoes\.receita\.fazenda\.gov\.br\/Servicos\/cnpjreva\/|servicos\.receitafederal\.gov\.br\/servico\/certidoes\/|certidoes\.apps\.tcu\.gov\.br\/|certidoes-apf\.apps\.tcu\.gov\.br\/|portalcertidoes\.tjba\.jus\.br\/|gpi19\.cloud\.el\.com\.br\/|www\.cnj\.jus\.br\/improbidade_adm\/|certidoes\.cgu\.gov\.br\/)/;
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.acao !== 'abrir' || !/^https:\/\/higivarooficial\.github\.io\/sistema\//.test(sender.tab?.url || '')) return;
  (msg.urls || []).filter((u) => SITES_OK.test(String(u))).forEach((url, i) => chrome.tabs.create({ url, active: i === 0, openerTabId: sender.tab.id }));
});
