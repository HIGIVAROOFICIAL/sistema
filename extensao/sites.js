// Roda no site oficial, no mundo da página: preenche o formulário com os dados do pedido e pega o PDF da resposta
// do próprio site depois que a PESSOA resolve o captcha e clica em emitir. Sem pedido do sistema, não faz nada.
(() => {
  let pedido = null;
  const oFetch = window.fetch;
  const ORIG = location.origin;
  const b64 = (buf) => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
  const envia = (b, meta) => pedido && window.postMessage({ higivaroPonte: 'pdf', b64: b, meta }, ORIG);
  const data = (v) => { const s = String(v || ''); const m = s.match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : (s.match(/^\d{4}-\d{2}-\d{2}/) || [''])[0]; };

  // ---- respostas do site (o site faz a chamada; aqui só lemos o que voltou) ----
  async function resposta(url, texto) {
    if (!pedido || !texto) return;
    try {
      if (pedido.fonte === 'receita' && /\/api\/Emissao/i.test(url)) {
        const j = JSON.parse(texto);
        if (j.pdf) envia(j.pdf, { emissao: data(j.mensagem?.data) || null });
      }
      if (pedido.fonte === 'tcu_contas' && /\/api\/publico\/certidoes\/contas-julgadas-irregulares\/pessoa-juridica$/.test(url)) {
        const d = JSON.parse(texto).dadosCertidao || {};
        if (!d.codigoControle) return;
        const r = await fetch(`/api/publico/certidoes/contas-irregulares/${encodeURIComponent(d.codigoControle)}?download=true`);
        if (!(r.headers.get('content-type') || '').includes('pdf')) return;
        const neg = d.negativa ?? d.seNegativa ?? d.certidaoNegativa;
        envia(b64(await r.arrayBuffer()), { numero: d.codigoControle, emissao: data(d.dataEmissao), validade: data(d.dataValidade), situacao: neg === true ? 'negativa' : neg === false ? 'positiva' : null });
      }
    } catch (e) { /* resposta que não é a da certidão */ }
  }
  // TJBA (monta o PDF no navegador) e prefeitura: pega qualquer PDF que o site gerar ou abrir.
  const generico = () => pedido && (pedido.fonte === 'tjba' || pedido.fonte === 'gpi');
  const ehPdf = (buf) => { const b = new Uint8Array(buf.slice(0, 5)); return String.fromCharCode(...b) === '%PDF-'; };
  const pegaBlob = async (blob) => { try { const buf = await blob.arrayBuffer(); if (ehPdf(buf)) envia(b64(buf), {}); } catch (e) { /* não é PDF */ } };
  const oURL = URL.createObjectURL;
  URL.createObjectURL = function (o) { if (generico() && o instanceof Blob) pegaBlob(o); return oURL.apply(this, arguments); };
  const oWin = window.open;
  window.open = function (u) {
    if (generico() && u && !String(u).startsWith('blob:')) oFetch(new URL(String(u), location.href).href, { credentials: 'include' }).then((r) => r.blob()).then(pegaBlob).catch(() => {});
    return oWin.apply(this, arguments);
  };
  const oOpen = XMLHttpRequest.prototype.open, oSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__hgv = String(u); return oOpen.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener('load', () => {
      const u = new URL(this.__hgv || '', location.href).pathname;
      if (generico() && (this.responseType === 'blob' || this.responseType === 'arraybuffer') && /pdf/i.test(this.getResponseHeader('content-type') || '')) pegaBlob(this.response instanceof Blob ? this.response : new Blob([this.response]));
      if (!this.responseType || this.responseType === 'text') resposta(u, this.responseText);
      else if (this.responseType === 'json') resposta(u, JSON.stringify(this.response));
    });
    return oSend.apply(this, arguments);
  };
  window.fetch = async function (...a) {
    const r = await oFetch.apply(this, a);
    try { if (generico() && /pdf/i.test(r.headers.get('content-type') || '')) r.clone().blob().then(pegaBlob); } catch (e) { /* ignora */ }
    try { const u = new URL(String(a[0]?.url || a[0]), location.href).pathname; if (/Emissao|pessoa-juridica$/i.test(u)) r.clone().text().then((t) => resposta(u, t)); } catch (e) { /* ignora */ }
    return r;
  };

  // ---- preenchimento ----
  const poe = (el, v) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    el.focus(); set.call(el, v);
    ['input', 'change', 'keyup'].forEach((t) => el.dispatchEvent(new Event(t, { bubbles: true })));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  };
  const espera = (achar, ms = 20000) => new Promise((ok) => { const t0 = Date.now(); const v = () => { const x = achar(); if (x) return ok(x); if (Date.now() - t0 > ms) return ok(null); setTimeout(v, 300); }; v(); });
  async function preenche() {
    if (pedido.fonte === 'receita') {
      if (!/#\/home\/cnpj$/.test(location.hash)) location.hash = '#/home/cnpj';
      const i = await espera(() => [...document.querySelectorAll('input')].find((x) => /CNPJ/i.test(x.placeholder || '')));
      if (i && !i.value) poe(i, pedido.cnpj);
    }
    if (pedido.fonte === 'tcu_contas') {
      // o campo abre em CPF; o botão "Alternar consulta por CNPJ" troca para CNPJ
      const cnpjCampo = () => [...document.querySelectorAll('input[type=text]')].find((x) => /CNPJ/i.test(x.getAttribute('aria-label') || '') || /\/0000|\/0001/.test(x.placeholder || ''));
      if (!(await espera(() => cnpjCampo() || document.querySelector('[aria-label*="CNPJ" i]'))) ) return;
      if (!cnpjCampo()) document.querySelector('button[aria-label*="CNPJ" i]')?.click();
      const i = await espera(cnpjCampo, 5000);
      if (i && !i.value) poe(i, pedido.cnpj.replace(/\D/g, ''));
    }
    if (pedido.fonte === 'tjba') {
      // tela 1: Jurídica + modelo "Recup. Judicial, Falência, Concordata" + participação Passiva (a pessoa clica em Avançar)
      const jur = await espera(() => [...document.querySelectorAll('input[name=radioPessoa]')].find((r) => /Jur/i.test(r.parentElement?.innerText || document.querySelector(`label[for="${r.id}"]`)?.innerText || '')));
      if (jur && !jur.checked) jur.click();
      const sel = await espera(() => { const s = document.querySelector('#selectModelo'); return s && [...s.options].some((o) => /Fal[eê]ncia/i.test(o.text)) ? s : null; }, 8000);
      if (sel) { const o = [...sel.options].find((x) => /Fal[eê]ncia/i.test(x.text)); sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true })); }
    }
    // demais telas (TJBA tela 2, prefeitura): preenche campo vazio pelo rótulo, por até 10 minutos
    if (pedido.fonte === 'tjba' || pedido.fonte === 'gpi') {
      const rotulo = (i) => [i.placeholder, i.getAttribute('aria-label'), i.name, i.id, i.getAttribute('formcontrolname'), document.querySelector(`label[for="${i.id}"]`)?.innerText, i.closest('div')?.innerText].filter(Boolean).join(' ');
      const valor = (r) => /cnpj/i.test(r) ? (pedido.fonte === 'gpi' ? pedido.cnpj.replace(/\D/g, '') : pedido.cnpj) : /raz[aã]o|nome empresarial/i.test(r) ? pedido.razao : /endere[cç]o/i.test(r) ? pedido.endereco : '';
      const feitos = new WeakSet(), t0 = Date.now();
      const passa = () => {
        for (const i of document.querySelectorAll('input[type=text], input:not([type])')) {
          if (feitos.has(i) || i.value || i.offsetParent === null) continue;
          const v = valor(rotulo(i)); if (v) { feitos.add(i); poe(i, v); }
        }
        if (Date.now() - t0 < 600e3) setTimeout(passa, 1000);
      };
      passa();
    }
  }
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== ORIG || e.data?.higivaroPonte !== 'pedido' || pedido) return;
    pedido = e.data.pedido;
    const vai = () => preenche().catch(() => {});
    document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', vai, { once: true }) : vai();
  });
})();
