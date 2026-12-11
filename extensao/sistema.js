// Roda na página do sistema HIGIVARO. Faz três coisas:
// 1) avisa a página que a extensão está instalada;
// 2) guarda o pedido de emissão (tipo, CNPJ e o link de envio de uso único criado pelo sistema) para o site oficial usar;
// 3) entrega à página as certidões que o site oficial já subiu, até a página confirmar que registrou.
document.documentElement.dataset.higivaroExt = '1';
// avisa se o CPF já foi cadastrado na tela da extensão (o CPF em si não sai da extensão)
chrome.storage.local.get('pessoa').then(({ pessoa }) => { document.documentElement.dataset.higivaroPf = pessoa?.cpf ? '1' : '0'; });
const SUPA = /^https:\/\/mhwilrexiplamaziufmm\.supabase\.co\/storage\/v1\/object\/upload\/sign\/documentos\//;
const entrega = async () => {
  const { resultados = [] } = await chrome.storage.local.get('resultados');
  if (resultados.length) window.postMessage({ higivaro: 'resultados', lista: resultados }, location.origin);
};
window.addEventListener('message', async (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  if (e.data?.higivaro === 'pedido') {
    const p = e.data.pedido || {};
    if (p.fonte && p.base && SUPA.test(p.pdfUrl || '')) chrome.storage.local.set({ pedido: { ...p, ts: Date.now() } });
  }
  if (e.data?.higivaro === 'ack') {
    const { resultados = [] } = await chrome.storage.local.get('resultados');
    chrome.storage.local.set({ resultados: resultados.filter((r) => r.base !== e.data.base) });
  }
});
chrome.storage.onChanged.addListener((m) => { if (m.resultados) entrega(); });
// espera o sistema abrir e o login carregar antes de entregar o que ficou pendente
setTimeout(entrega, 4000); setInterval(entrega, 30000);
