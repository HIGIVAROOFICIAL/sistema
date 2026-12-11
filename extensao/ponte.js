// Roda no site oficial (mundo isolado da extensão): entrega o pedido ao sites.js, mostra o aviso na tela e,
// quando o sites.js pega o PDF, envia para o sistema pelos links de uso único (o captcha é sempre da pessoa).
(async () => {
  const FONTE = { 'servicos.receitafederal.gov.br': 'receita', 'certidoes.apps.tcu.gov.br': 'tcu', 'portalcertidoes.tjba.jus.br': 'tjba', 'gpi19.cloud.el.com.br': 'gpi', 'www.cnj.jus.br': 'cnj', 'certidoes.cgu.gov.br': 'cgu' }[location.host] || '';
  const { pedido } = await chrome.storage.local.get('pedido');
  if (!FONTE || !pedido || pedido.fonte !== FONTE || Date.now() - pedido.ts > 30 * 60e3) return;

  const faixa = (txt, tipo) => {
    const mostra = () => {
      let d = document.getElementById('higivaro-faixa');
      if (!d) { d = document.createElement('div'); d.id = 'higivaro-faixa'; document.body.appendChild(d); }
      d.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483647;padding:12px 14px;border-radius:10px;font:600 14px Arial,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.25);'
        + (tipo === 'ok' ? 'background:#e8f7df;color:#1f5d06;border:1px solid #6cc531' : tipo === 'erro' ? 'background:#fdecea;color:#8a1f11;border:1px solid #f5c6c0' : 'background:#032344;color:#fff;border:1px solid #6cc531');
      d.textContent = txt;
    };
    document.body ? mostra() : document.addEventListener('DOMContentLoaded', mostra, { once: true });
  };

  // pessoa física: CPF e dados vêm da tela da extensão (ficam só neste Chrome)
  const { pessoa = {} } = pedido.titular === 'pf' ? await chrome.storage.local.get('pessoa') : {};
  if (pedido.titular === 'pf' && !pessoa.cpf) return faixa('HIGIVARO: falta o CPF. Clique no ícone da extensão HIGIVARO Certidões, preencha seus dados e emita de novo pelo sistema.', 'erro');
  const entrega = () => window.postMessage({ higivaroPonte: 'pedido', pedido: { fonte: FONTE, titular: pedido.titular || 'pj', cnpj: pedido.cnpj, razao: pedido.razao || '', endereco: pedido.endereco || '', pessoa: pedido.titular === 'pf' ? pessoa : null } }, location.origin);
  entrega(); document.addEventListener('DOMContentLoaded', entrega, { once: true });
  faixa(FONTE === 'cnj' ? 'HIGIVARO: pesquisando e gerando a certidão sozinho, aguarde…' : 'HIGIVARO: dados preenchidos. Resolva o captcha (se aparecer) e clique em emitir. A certidão vai sozinha para o sistema.');

  let enviando = false;
  window.addEventListener('message', async (e) => {
    if (e.source !== window || e.origin !== location.origin || e.data?.higivaroPonte !== 'pdf' || enviando) return;
    enviando = true;
    try {
      const bin = Uint8Array.from(atob(e.data.b64), (c) => c.charCodeAt(0));
      if (String.fromCharCode(...bin.slice(0, 5)) !== '%PDF-') throw new Error('o arquivo não é PDF');
      faixa('HIGIVARO: enviando a certidão para o sistema…');
      const put = async (url, corpo, tipo) => { const r = await fetch(url, { method: 'PUT', headers: { 'content-type': tipo, 'x-upsert': 'false' }, body: corpo }); if (!r.ok) throw new Error('o sistema respondeu ' + r.status); };
      await put(pedido.pdfUrl, bin, 'application/pdf');
      const { resultados = [] } = await chrome.storage.local.get('resultados');
      await chrome.storage.local.set({ resultados: [...resultados, { tipo: pedido.tipo, base: pedido.base, meta: e.data.meta || {} }] });
      await chrome.storage.local.remove('pedido');
      faixa('✓ Certidão guardada no sistema HIGIVARO. Pode fechar esta aba e voltar ao sistema.', 'ok');
    } catch (err) {
      enviando = false;
      faixa('HIGIVARO: não consegui mandar a certidão ao sistema (' + (err.message || err) + '). Baixe o PDF e envie pelo botão 📤 no sistema.', 'erro');
    }
  });
})();
