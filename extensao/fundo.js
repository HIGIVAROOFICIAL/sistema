// Clique no ícone da extensão: abre a tela de dados numa aba (a janelinha fechava ao clicar fora e perdia o que foi digitado).
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

// A prefeitura (GPI) entrega a certidão como página HTML, não PDF. Aqui a página é convertida em PDF
// igual ao "Salvar como PDF" do Chrome (Page.printToPDF), só na aba que pediu e só durante a conversão.
chrome.runtime.onMessage.addListener((msg, sender, responder) => {
  if (msg?.acao !== 'pdfDaAba' || !sender.tab?.id || !/^https:\/\/gpi19\.cloud\.el\.com\.br\/ServerExec\//.test(sender.tab.url || '') || /\/acessoBase\//.test(sender.tab.url || '')) return;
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
