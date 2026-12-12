// Roda no site oficial, no mundo da página. Só age quando há pedido do sistema (entregue pelo ponte.js):
// preenche o formulário e pega o PDF que o próprio site devolve depois que a PESSOA resolve o captcha.
// O captcha nunca é resolvido aqui. No CNJ, que não tem captcha, a pesquisa e a certidão saem sozinhas.
(() => {
  let pedido = null;
  const ORIG = location.origin;
  const oFetch = window.fetch;
  const b64 = (buf) => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
  const envia = (b, meta) => pedido && window.postMessage({ higivaroPonte: 'pdf', b64: b, meta: meta || {} }, ORIG);
  const data = (v) => { const s = String(v || ''); const m = s.match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : (s.match(/^\d{4}-\d{2}-\d{2}/) || [''])[0]; };
  const dig = (v) => String(v || '').replace(/\D/g, '');
  const pf = () => pedido?.titular === 'pf';
  const doc = () => (pf() ? pedido.pessoa?.cpf : pedido.cnpj) || '';

  // ---------- captura do PDF ----------
  const ehPdf = (buf) => String.fromCharCode(...new Uint8Array(buf.slice(0, 5))) === '%PDF-';
  const pegaBlob = async (blob, meta) => { try { const buf = await blob.arrayBuffer(); if (ehPdf(buf)) envia(b64(buf), meta); } catch (e) { /* não é PDF */ } };
  const generico = () => pedido && (pedido.fonte === 'tjba' || pedido.fonte === 'gpi');
  const TCU_PDF = { 'contas-julgadas-irregulares': 'contas-irregulares', 'licitantes-inidoneos': 'licitantes-inidoneos' };

  async function resposta(url, texto) {
    if (!pedido || !texto) return;
    try {
      if (pedido.fonte === 'receita' && /\/api\/Emissao/i.test(url)) {
        const j = JSON.parse(texto);
        if (j.pdf) envia(j.pdf, { emissao: data(j.mensagem?.data) || null });
      }
      const t = pedido.fonte === 'tcu' && url.match(/\/api\/publico\/certidoes\/(contas-julgadas-irregulares|licitantes-inidoneos)\/pessoa-(fisica|juridica)$/);
      if (t) {
        const d = JSON.parse(texto).dadosCertidao || {};
        if (!d.codigoControle) return;
        const r = await oFetch(`/api/publico/certidoes/${TCU_PDF[t[1]]}/${encodeURIComponent(d.codigoControle)}?download=true`);
        const buf = await r.arrayBuffer(); if (!ehPdf(buf)) return; // vem como application/octet-stream
        const neg = d.negativa ?? d.seNegativa ?? d.certidaoNegativa;
        envia(b64(buf), { numero: d.codigoControle, emissao: data(d.dataEmissao), validade: data(d.dataValidade), situacao: neg === true ? 'negativa' : neg === false ? 'positiva' : null });
      }
      if (pedido.fonte === 'cgu' && /\/api\/publico\/emissao\//.test(url)) {
        const j = JSON.parse(texto);
        if (j.conteudo) envia(j.conteudo, {});
      }
    } catch (e) { /* resposta que não é a da certidão */ }
  }
  const URLc = URL.createObjectURL;
  URL.createObjectURL = function (o) { if (generico() && o instanceof Blob) pegaBlob(o); return URLc.apply(this, arguments); };
  const oWin = window.open;
  window.open = function (u) {
    if (generico() && u && !String(u).startsWith('blob:')) oFetch(new URL(String(u), location.href).href, { credentials: 'include' }).then((r) => r.blob()).then((b) => pegaBlob(b)).catch(() => {});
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
    try { if (generico() && /pdf/i.test(r.headers.get('content-type') || '')) r.clone().blob().then((b) => pegaBlob(b)); } catch (e) { /* ignora */ }
    try { const u = new URL(String(a[0]?.url || a[0]), location.href).pathname; if (/Emissao|pessoa-(fisica|juridica)$|\/api\/publico\/emissao\//i.test(u)) r.clone().text().then((t) => resposta(u, t)); } catch (e) { /* ignora */ }
    return r;
  };

  // ---------- preenchimento ----------
  const poe = (el, v) => {
    if (!el || v == null || v === '') return;
    if (el.tagName === 'SELECT') {
      const o = [...el.options].find((x) => x.text.trim().toLowerCase().startsWith(String(v).toLowerCase().slice(0, 5)));
      if (!o) return; el.value = o.value;
    } else {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      el.focus(); set.call(el, v);
    }
    ['input', 'change', 'keyup'].forEach((t) => el.dispatchEvent(new Event(t, { bubbles: true })));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  };
  const espera = (achar, ms = 20000) => new Promise((ok) => { const t0 = Date.now(); const v = () => { const x = achar(); if (x) return ok(x); if (Date.now() - t0 > ms) return ok(null); setTimeout(v, 300); }; v(); });
  const aCada = (fn, ms = 600e3) => { const t0 = Date.now(); const v = () => { fn(); if (Date.now() - t0 < ms) setTimeout(v, 1000); }; v(); };

  async function preenche() {
    const f = pedido.fonte;
    if (f === 'receita') {
      if (!/#\/home\/cnpj$/.test(location.hash)) location.hash = '#/home/cnpj';
      const i = await espera(() => [...document.querySelectorAll('input')].find((x) => /CNPJ/i.test(x.placeholder || '')));
      if (i && !i.value) poe(i, pedido.cnpj);
    }
    if (f === 'tcu') {
      // o campo alterna entre CPF e CNPJ pelo botão "Alternar consulta por CPF/CNPJ"
      const quer = pf() ? 'CPF' : 'CNPJ';
      const campo = () => [...document.querySelectorAll('input[type=text]')].find((x) => new RegExp(quer + ' do', 'i').test(x.getAttribute('aria-label') || ''));
      if (!(await espera(() => campo() || document.querySelector('button[aria-label*="Alternar consulta"]')))) return;
      if (!campo()) document.querySelector(`button[aria-label*="${quer}" i]`)?.click();
      const i = await espera(campo, 5000);
      if (i && !i.value) poe(i, dig(doc()));
    }
    if (f === 'tjba') {
      // tela 1: tipo de pessoa e modelo; a pessoa clica em Avançar (captcha do Google)
      const radio = await espera(() => [...document.querySelectorAll('input[name=radioPessoa]')].find((r) => (pf() ? /F[ií]sica/i : /Jur/i).test(r.parentElement?.innerText || document.querySelector(`label[for="${r.id}"]`)?.innerText || '')));
      if (radio && !radio.checked) radio.click();
      const ambas = await espera(() => document.getElementById('radioAmbas'), 8000);
      if (ambas && !ambas.checked) ambas.click();
      const modelo = pf() ? /Insolv/i : /Fal[eê]ncia/i;
      const sel = await espera(() => { const s = document.querySelector('#selectModelo'); return s && [...s.options].some((o) => modelo.test(o.text)) ? s : null; }, 8000);
      if (sel) { const o = [...sel.options].find((x) => modelo.test(x.text)); sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true })); }
      // tela 2: dados pelo id do campo
      const p = pedido.pessoa || {};
      const valores = pf()
        ? { nome: p.nome, cpf: p.cpf, rg: p.rg, orgao: p.orgao, nacionalidade: p.nacionalidade, selectEstadoCivil: p.estadoCivil, estadoCivil: p.estadoCivil, endereco: p.endereco, filiacao1: p.nomeMae, filiacao2: p.nomePai, nomeMae: p.nomeMae, nomePai: p.nomePai }
        : { cnpj: pedido.cnpj, razaoSocial: pedido.razao, endereco: pedido.endereco };
      const feitos = new WeakSet();
      aCada(() => { for (const [id, v] of Object.entries(valores)) { const el = document.getElementById(id); const sel = el?.tagName === 'SELECT'; if (el && v && !feitos.has(el) && (sel ? ['', '99'].includes(el.value) : !el.value && el.offsetParent !== null)) { feitos.add(el); poe(el, v); } } });
    }
    if (f === 'gpi') {
      // Portal GWT. Abre o cartão certo (título em <p class="gpi-fav-card-title">); na CND marca o filtro CNPJ.
      // Os campos não têm <label> ligado: o rótulo é o texto à esquerda na mesma linha ou logo acima.
      //   CND:  "CNPJ" (com máscara)           -> CNPJ
      //   BCE:  "Documento do Proprietário (CPF/CNPJ)" -> CNPJ; "Inscrição Mobiliária" -> inscrição municipal da empresa
      //   BCI:  "Digite sua Inscrição Municipal" -> inscrição municipal da empresa (a mesma 0000140306, confirmado pelo dono)
      // O site troca o setter de value, então aqui é atribuição direta. A pessoa confere e clica em Imprimir.
      const CARTAO = { cnd_municipal: /^EMISS[ÃA]O DE DOCUMENTOS$/i, boletim_imobiliario: /^BCI - BOLETIM DE CADASTRO IMOBILI[AÁ]RIO$/i, boletim_economico: /^BOLETIM DE CADASTRO ECON[OÔ]MICO/i }[pedido.tipo];
      const rotulo = (i) => {
        const ri = i.getBoundingClientRect(); let melhor = '', nota = 1e9;
        for (const e of document.querySelectorAll('label,span,div,td,b,strong,p')) {
          if (e.children.length || e.offsetParent === null) continue;
          const t = e.textContent.trim(); if (!t || t.length > 70) continue;
          const r = e.getBoundingClientRect();
          const esquerda = r.right <= ri.left + 4 && r.bottom > ri.top - 12 && r.top < ri.bottom + 12 ? ri.left - r.right : 1e9;
          const acima = ri.top - r.bottom >= -4 && ri.top - r.bottom < 60 && r.left < ri.right && r.right > ri.left ? (ri.top - r.bottom) + 1000 : 1e9;
          const n = Math.min(esquerda, acima); if (n < nota) { nota = n; melhor = t; }
        }
        return melhor;
      };
      // Nos boletins cada campo fica numa caixa cujo texto é o rótulo da linha: sobe até a primeira com texto curto.
      const rotuloLinha = (i) => { let e = i; for (let k = 0; k < 4 && e; k++) { e = e.parentElement; const t = (e?.innerText || '').replace(/\s+/g, ' ').trim(); if (t) return t.length < 80 ? t : ''; } return ''; };
      const poeGpi = (i, v) => { i.focus(); i.value = v; ['input', 'change', 'keyup'].forEach((t) => i.dispatchEvent(new Event(t, { bubbles: true }))); i.dispatchEvent(new Event('blur', { bubbles: true })); };
      let abriu = false, filtro = false;
      const feitos = new WeakSet();
      aCada(() => {
        if (!abriu && CARTAO) {
          const c = [...document.querySelectorAll('p.gpi-fav-card-title, p, div, span, a, b, strong')].find((e) => e.children.length === 0 && CARTAO.test(e.textContent.trim()) && e.offsetParent !== null);
          if (c) { abriu = true; (c.closest('.gpi-fav-card') || c).click(); }
        }
        if (pedido.tipo === 'cnd_municipal' && !filtro) {
          const r = [...document.querySelectorAll('input[type=radio][name=tipoFiltro]')].find((x) => /^\s*CNPJ\s*$/.test(x.parentElement?.innerText || ''));
          if (r && r.offsetParent !== null) { filtro = true; if (!r.checked) r.click(); }
        }
        for (const i of document.querySelectorAll('input.gwt-TextBox, input[type=text]')) {
          if (feitos.has(i) || i.offsetParent === null || /Pesquisar/i.test(i.placeholder || '') || /\d{3}/.test(i.value)) continue;
          const rot = rotuloLinha(i) || rotulo(i);
          let v = '';
          if (pedido.tipo === 'boletim_imobiliario') v = /Inscri/i.test(rot) ? (pedido.inscricao || '') : '';
          else if (/CNPJ/i.test(rot)) v = /_|\./.test(i.value + (i.placeholder || '')) ? pedido.cnpj : dig(pedido.cnpj);
          else if (/Inscri[cç][aã]o\s*(Municipal|Mobili|Econ)/i.test(rot)) v = pedido.inscricao || '';
          if (v) { feitos.add(i); poeGpi(i, v); }
        }
      }, 300e3);
    }
    if (f === 'cgu') {
      // "Ente Privado", marca a certidão e põe o CPF/CNPJ; a pessoa clica em Consultar (captcha) e depois em Emitir
      // (abrir /consulta-certidao direto manda para o login: começa pela página inicial e clica em "Emitir Certidão")
      aCada(() => {
        if (!/consulta-certidao|resultado/.test(location.pathname)) { const a = [...document.querySelectorAll('a,button')].find((x) => /Emitir Certid[aã]o/i.test(x.innerText)); if (a && !a.dataset.hgv) { a.dataset.hgv = '1'; a.click(); } return; }
        const r = document.querySelectorAll('input[type=radio]')[0]; if (r && !r.checked && !r.dataset.hgv) { r.dataset.hgv = '1'; r.click(); }
        const c = document.querySelector('input[type=checkbox]'); if (c && !c.checked && !c.dataset.hgv) { c.dataset.hgv = '1'; c.click(); }
        const i = document.querySelector('#cpfCnpj, input[name=cpfCnpj]'); if (i && !i.value && !i.dataset.hgv) { i.dataset.hgv = '1'; poe(i, dig(doc())); }
      }, 300e3);
    }
    if (f === 'cartao') {
      const i = await espera(() => [...document.querySelectorAll('input[type=text]')].find((x) => x.maxLength === 18 && x.offsetParent !== null));
      if (i && !i.value) poe(i, pedido.cnpj);
      return;
    }
    if (f === 'tcuapf') {
      // consulta consolidada do TCU (sem captcha): situação de cada cadastro e o PDF único que vale para todos
      const d = dig(pedido.cnpj), url = '/api/rest/publico/certidoes/' + d;
      const j = await (await oFetch(url, { headers: { Accept: 'application/json' } })).json();
      const sit = (tipo) => { const c = (j.certidoes || []).find((x) => x.tipo === tipo); return c?.situacao === 'NADA_CONSTA' ? 'negativa' : c?.situacao === 'CONSTA' ? 'positiva' : ''; };
      const extras = { tcu_inidoneos: sit('Inidôneos'), improbidade: sit('CNIA') };
      const todas = (j.certidoes || []).every((c) => c.situacao === 'NADA_CONSTA');
      const r = await oFetch(url, { headers: { Accept: 'application/pdf', 'X-Slow-Request': 'true' } });
      await pegaBlob(await r.blob(), { situacao: todas ? 'negativa' : 'positiva', extras });
      return;
    }
    if (f === 'cnj') {
      // sem captcha: pesquisa e, sem nenhum registro, gera a certidão negativa (com registro, a positiva)
      const d = dig(doc()), tp = pf() ? 'F' : 'J';
      if (/validar=form/.test(location.search)) {
        // o resultado chega depois do carregamento: espera aparecer "nenhum requerido" ou o botão da positiva
        const nadaConsta = () => /Nenhum Requerido encontrado/i.test(document.body?.innerText || '');
        const positiva = () => { const b = document.getElementById('btnCertidaoPositiva'); return b && b.offsetParent !== null; };
        if (!(await espera(() => nadaConsta() || positiva(), 30000))) return;
        const nada = nadaConsta();
        const tipo = nada ? 'N' : 'P';
        const r = await oFetch(`certidao.php?tipoCertidao=${tipo}&cpfCnpj=${d}&tipoPessoa=${tp}`);
        await pegaBlob(await r.blob(), { situacao: nada ? 'negativa' : 'positiva' });
      } else {
        document.getElementById(pf() ? 'tipoPessoaFisica' : 'tipoPessoaJuridica')?.click();
        const c = document.getElementById('num_cpf_cnpj'); if (!c) return;
        poe(c, d);
        setTimeout(() => window.verificarCampos?.(), 500);
      }
    }
  }
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== ORIG || e.data?.higivaroPonte !== 'pedido' || pedido) return;
    pedido = e.data.pedido;
    const vai = () => preenche().catch(() => {});
    document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', vai, { once: true }) : vai();
  });
})();
