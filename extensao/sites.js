// Roda no site oficial, no mundo da página: preenche o formulário com os dados do pedido e pega o PDF da resposta
// do próprio site depois que a PESSOA resolve o captcha e clica em emitir. Sem pedido do sistema, não faz nada.
(() => {
  let pedido = null;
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
  const oOpen = XMLHttpRequest.prototype.open, oSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__hgv = String(u); return oOpen.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener('load', () => {
      const u = new URL(this.__hgv || '', location.href).pathname;
      if (!this.responseType || this.responseType === 'text') resposta(u, this.responseText);
      else if (this.responseType === 'json') resposta(u, JSON.stringify(this.response));
    });
    return oSend.apply(this, arguments);
  };
  const oFetch = window.fetch;
  window.fetch = async function (...a) {
    const r = await oFetch.apply(this, a);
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
  }
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== ORIG || e.data?.higivaroPonte !== 'pedido' || pedido) return;
    pedido = e.data.pedido;
    const vai = () => preenche().catch(() => {});
    document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', vai, { once: true }) : vai();
  });
})();
