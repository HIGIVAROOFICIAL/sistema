// Roda no site oficial (mundo isolado da extensão): entrega o pedido ao sites.js, mostra o aviso na tela e,
// quando o sites.js pega o PDF, envia para o sistema pelos links de uso único (o captcha é sempre da pessoa).
(async () => {
  const FONTE = { 'servicos.receitafederal.gov.br': 'receita', 'certidoes.apps.tcu.gov.br': 'tcu', 'portalcertidoes.tjba.jus.br': 'tjba', 'gpi19.cloud.el.com.br': 'gpi', 'www.cnj.jus.br': 'cnj', 'certidoes-apf.apps.tcu.gov.br': 'tcuapf', 'certidoes.cgu.gov.br': 'cgu', 'solucoes.receita.fazenda.gov.br': 'cartao' }[location.host] || '';
  // o pedido desta aba: mesma fonte e, no TCU, o tipo pelo endereço (contas irregulares x inidôneos); o mais recente
  const { pedidos = [] } = await chrome.storage.local.get('pedidos');
  const TIPO_TCU = /contas-julgadas-irregulares/.test(location.href) ? 'tcu_contas_irregulares' : /inidoneos/.test(location.href) ? 'tcu_inidoneos' : '';
  const pedido = pedidos.filter((p) => p.fonte === FONTE && Date.now() - p.ts < 30 * 60e3 && (FONTE !== 'tcu' || !TIPO_TCU || p.tipo === TIPO_TCU)).sort((a, b) => b.ts - a.ts)[0];
  if (!FONTE || !pedido) return;
  const topo = window.top === window;

  const faixa = (txt, tipo) => {
    if (!topo) return;
    const mostra = () => {
      let d = document.getElementById('higivaro-faixa');
      if (!d) { d = document.createElement('div'); d.id = 'higivaro-faixa'; document.body.appendChild(d); }
      d.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483647;padding:12px 14px;border-radius:10px;font:600 14px Arial,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.25);'
        + (tipo === 'ok' ? 'background:#e8f7df;color:#1f5d06;border:1px solid #6cc531' : tipo === 'erro' ? 'background:#fdecea;color:#8a1f11;border:1px solid #f5c6c0' : 'background:#032344;color:#fff;border:1px solid #6cc531');
      d.textContent = txt;
    };
    document.body ? mostra() : document.addEventListener('DOMContentLoaded', mostra, { once: true });
  };

  let enviando = false;
  async function enviar(b64, meta) {
    if (enviando) return;
    enviando = true;
    try {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      if (String.fromCharCode(...bin.slice(0, 5)) !== '%PDF-') throw new Error('o arquivo não é PDF');
      faixa('HIGIVARO: enviando a certidão para o sistema…');
      const r = await fetch(pedido.pdfUrl, { method: 'PUT', headers: { 'content-type': 'application/pdf', 'x-upsert': 'false' }, body: bin });
      if (!r.ok) throw new Error('o sistema respondeu ' + r.status);
      const { resultados = [] } = await chrome.storage.local.get('resultados');
      await chrome.storage.local.set({ resultados: [...resultados, { tipo: pedido.tipo, base: pedido.base, meta: meta || {} }] });
      const { pedidos: resto = [] } = await chrome.storage.local.get('pedidos');
      await chrome.storage.local.set({ pedidos: resto.filter((p) => p.base !== pedido.base) });
      faixa('✓ Certidão guardada no sistema HIGIVARO. Pode fechar esta aba e voltar ao sistema.', 'ok');
    } catch (err) {
      enviando = false;
      faixa('HIGIVARO: não consegui mandar a certidão ao sistema (' + (err.message || err) + '). Salve o PDF e envie pelo botão 📤 no sistema.', 'erro');
    }
  }

  // Prefeitura: CND e boletins abrem numa aba como página HTML (relatório; qualquer endereço do portal fora do
  // /acessoBase/, que é o próprio portal). Lê os dados do texto e pede ao fundo.js o PDF da aba
  // (antes de pôr qualquer faixa, para ela não sair impressa).
  if (FONTE === 'gpi' && /^\/ServerExec\//.test(location.pathname) && !/\/acessoBase\//.test(location.pathname)) {
    if (!topo) return;
    if (document.readyState !== 'complete') await new Promise((ok) => window.addEventListener('load', ok, { once: true }));
    await new Promise((ok) => setTimeout(ok, 800));
    const t = (document.body?.innerText || '').replace(/\s+/g, ' ');
    if (t.length < 80) return; // página vazia ou de erro, não é o relatório
    const iso = (s) => { const m = String(s || '').match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
    const emissao = iso((t.match(/emitida em:?\s*(\d{2}\/\d{2}\/\d{4})/i) || [])[1]);
    const dias = +((t.match(/Validade de (\d+) dias/i) || [])[1] || 0);
    let validade = iso((t.match(/v[aá]lida at[eé]:?\s*(\d{2}\/\d{2}\/\d{4})/i) || [])[1]);
    if (!validade && emissao && dias) { const d = new Date(emissao + 'T12:00:00'); d.setDate(d.getDate() + dias); validade = d.toISOString().slice(0, 10); }
    const numero = ((t.match(/N[º°o]\s*([\d.]+\s*\/\s*\d{4})/) || [])[1] || '').replace(/\s/g, '') || null;
    const situacao = /POSITIVA COM EFEITO/i.test(t) ? 'positiva_efeito_negativa' : /N[ÃA]O CONSTAM D[ÉE]BITOS|CERTID[ÃA]O NEGATIVA/i.test(t) ? 'negativa' : /POSITIVA/i.test(t) ? 'positiva' : null;
    const r = await chrome.runtime.sendMessage({ acao: 'pdfDaAba' });
    if (!r?.b64) return faixa('HIGIVARO: não consegui transformar a certidão em PDF (' + (r?.erro || 'sem resposta') + '). Use Ctrl+P > Salvar como PDF e envie pelo botão 📤 no sistema.', 'erro');
    return enviar(r.b64, { emissao, validade, numero, situacao });
  }

  // pessoa física: CPF e dados vêm da tela da extensão (ficam só neste Chrome)
  const { pessoa = {} } = pedido.titular === 'pf' ? await chrome.storage.local.get('pessoa') : {};
  if (pedido.titular === 'pf' && !pessoa.cpf) return faixa('HIGIVARO: falta o CPF. Clique no ícone da extensão HIGIVARO Certidões, preencha seus dados e emita de novo pelo sistema.', 'erro');
  const entrega = () => window.postMessage({ higivaroPonte: 'pedido', pedido: { fonte: FONTE, tipo: pedido.tipo, titular: pedido.titular || 'pj', cnpj: pedido.cnpj, inscricao: pedido.inscricao || (FONTE === 'gpi' ? '0000140306' : ''), razao: pedido.razao || '', endereco: pedido.endereco || '', pessoa: pedido.titular === 'pf' ? pessoa : null } }, location.origin);
  entrega(); document.addEventListener('DOMContentLoaded', entrega, { once: true });
  faixa(FONTE === 'cnj' || FONTE === 'tcuapf' ? 'HIGIVARO: pesquisando e gerando a certidão sozinho, aguarde…'
    : FONTE === 'cartao' ? 'HIGIVARO: CNPJ preenchido. Clique em Consultar e resolva a verificação se aparecer. O cartão vai sozinho para o sistema.'
    : FONTE === 'gpi' ? 'HIGIVARO: abrindo a emissão e preenchendo o CNPJ. Confira, clique em Imprimir e resolva a verificação se aparecer. A certidão vai sozinha para o sistema.'
    : 'HIGIVARO: dados preenchidos. Resolva o captcha (se aparecer) e clique em emitir. A certidão vai sozinha para o sistema.');

  if (FONTE === 'cartao' && topo) {
    const vigia = setInterval(async () => {
      const p = document.getElementById('principal');
      if (!/\/comprovante\/?$/.test(location.pathname) || !p || !/COMPROVANTE DE INSCRI/i.test(p.innerText || '')) return;
      clearInterval(vigia);
      await new Promise((ok) => setTimeout(ok, 1500));
      document.getElementById('higivaro-faixa')?.remove(); // não sai no PDF
      const r = await chrome.runtime.sendMessage({ acao: 'pdfDaAba' });
      if (!r?.b64) return faixa('HIGIVARO: não consegui transformar o cartão em PDF (' + (r?.erro || 'sem resposta') + '). Use Imprimir > Salvar como PDF e envie pelo botão 📤 no sistema.', 'erro');
      enviar(r.b64, {});
    }, 1000);
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== location.origin || e.data?.higivaroPonte !== 'pdf') return;
    enviar(e.data.b64, e.data.meta);
  });
})();
