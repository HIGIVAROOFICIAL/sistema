// Sistema HIGIVARO (26/11/2026): orçamentos, vendas, estoque e financeiro, com dados no Supabase.
// Janela "carregando" (pedido do dono, 04/12/2026): quando o sistema busca ou processa algo por mais de 0,4 s, aparece
// uma janelinha com a roda girando e o que está sendo feito. Toda busca na internet passa por aqui (fetch) e o
// processamento local pesado usa carregando(msg, fn). Fica ANTES do createClient para o Supabase usar o fetch com aviso.
const carga = { n: 0, t: null, msgs: [] };
const msgDaUrl = (u) => { u = String(u?.url || u || ''); return u.includes('localhost:8765/nfse') ? 'Comunicando com o Sistema Nacional da NFS-e…' : u.includes('localhost:8765') ? 'Comunicando com a SEFAZ pelo programa do PC…' : /pncp\.gov\.br/.test(u) ? 'Consultando o PNCP (Portal Nacional de Contratações)…' : /comunicaapi/.test(u) ? 'Consultando processos na Justiça (CNJ)…' : /functions\/v1\/cnd-ba/.test(u) ? 'Emitindo a certidão de débitos na SEFAZ-BA…' : /cnpj/i.test(u) ? 'Consultando o CNPJ…' : /\/cep\//.test(u) ? 'Consultando o CEP…' : /ibge|nominatim|osrm/.test(u) ? 'Consultando o endereço…' : ''; };
function mostrarCarga() { const el = document.getElementById('carregando'); if (!el) return; document.getElementById('carregandoMsg').textContent = carga.msgs.at(-1) || 'Buscando informações…'; el.hidden = false; }
function cargaIni(msg) { if (msg) carga.msgs.push(msg); if (carga.n++ === 0) carga.t = setTimeout(mostrarCarga, 400); else if (msg) mostrarCargaSeAberta(); }
function mostrarCargaSeAberta() { const el = document.getElementById('carregando'); if (el && !el.hidden) mostrarCarga(); }
function cargaFim(msg) { if (msg) { const i = carga.msgs.lastIndexOf(msg); if (i >= 0) carga.msgs.splice(i, 1); } if (--carga.n <= 0) { carga.n = 0; carga.msgs = []; clearTimeout(carga.t); const el = document.getElementById('carregando'); if (el) el.hidden = true; } else mostrarCargaSeAberta(); }
async function carregando(msg, fn) { cargaIni(msg); try { return await (typeof fn === 'function' ? fn() : fn); } finally { cargaFim(msg); } }
{ const f0 = window.fetch.bind(window); window.fetchQuieto = f0; window.fetch = (...a) => { const m = msgDaUrl(a[0]); cargaIni(m); return f0(...a).finally(() => cargaFim(m)); }; }

const sb = supabase.createClient(HGV.url, HGV.chave);
const $ = (s, el = document) => el.querySelector(s);
// Modo escuro (15/12/2026): segue o celular até o usuário escolher no botão 🌙/☀️ do topo; a escolha fica no aparelho.
// O escuro.css é gerado do style.css por TI/ferramentas/tema-escuro.py (repositório da empresa).
function temaAplicar(escuro) {
  document.documentElement.classList.toggle('escuro', escuro);
  const b = document.getElementById('tema'); if (b) { b.textContent = escuro ? '☀️' : '🌙'; b.title = b.ariaLabel = escuro ? 'Modo claro' : 'Modo escuro'; }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', escuro ? '#011630' : '#032344');
}
temaAplicar(document.documentElement.classList.contains('escuro'));
document.getElementById('tema')?.addEventListener('click', () => { const e = !document.documentElement.classList.contains('escuro'); try { localStorage.setItem('tema', e ? 'escuro' : 'claro'); } catch {} temaAplicar(e); });
try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (ev) => { if (!localStorage.getItem('tema')) temaAplicar(ev.matches); }); } catch {}
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');
const S = { user: null, perfil: null, empresa: null };

// ---------- utilidades ----------
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => Number(String(v ?? '').replace(/\./g, '').replace(',', '.')) || 0;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Bahia' });
const soDig = (v) => String(v || '').replace(/\D/g, '');
const limpaBusca = (t) => String(t || '').replace(/[,()%*\\]/g, ' ').trim();
function aviso(msg, erro = false) {
  if (!erro && /salv|registrad|lançad|excluíd|atualizad|importad/i.test(msg)) S.sujo = false; // só mensagem de salvamento libera a saída
  const a = $('#aviso'); a.textContent = msg; a.className = erro ? 'erro' : ''; a.hidden = false;
  clearTimeout(aviso.t); aviso.t = setTimeout(() => (a.hidden = true), erro ? 6000 : 3000);
}
function falhou(e) { console.error(e); aviso('Erro: ' + (e?.message || e), true); }
async function ok(p) { const { data, error } = await p; if (error) throw error; return data; }
const ehAdmin = () => S.perfil?.role === 'admin';
const statusSelo = (s) => `<span class="selo ${esc(s)}">${esc(s)}</span>`;
// Validade do orçamento (pedido do dono em 04/12/2026): 7 dias a partir da emissão; editar o orçamento renova a emissão e a validade.
const VALIDADE_ORC_DIAS = 7;
const somaDias = (d, n) => { const x = new Date(String(d).slice(0, 10) + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('sv-SE'); };
const validadeOrc = (q) => somaDias(q.date || hoje(), VALIDADE_ORC_DIAS);
const orcVencido = (q) => q.status !== 'vendido' && hoje() > validadeOrc(q);
const seloOrc = (q) => orcVencido(q) ? '<span class="selo vencido">vencido</span>' : statusSelo(q.status);
const textoValidadeOrc = (q) => { if (q.status === 'vendido') return ''; const v = validadeOrc(q), d = diasAtraso(v); return d > 0 ? `Vencido em ${dataBR(v)}` : d === 0 ? `Válido até hoje (${dataBR(v)})` : `Válido até ${dataBR(v)} (${-d === 1 ? 'falta 1 dia' : 'faltam ' + -d + ' dias'})`; };

// ---------- rotas ----------
const ROTAS = [
  [/^#\/o\/([\w-]+)$/, telaOrcamentoPublico, true],
  [/^#\/p\/([\w-]+)$/, telaPedidoCliente, true],
  [/^#\/f\/([\w-]+)$/, telaFichaCredito, true],
  [/^#\/?$/, telaInicio],
  [/^#\/produtos$/, () => telaSecao('produtos')],
  [/^#\/produtos\/(lista|estoque|novo|importar)$/, (m) => telaProdutos(m)],
  [/^#\/produtos\/abc$/, telaCurvaABC],
  [/^#\/produtos\/saude$/, telaSaudeCadastro],
  [/^#\/produtos\/validade$/, telaValidade],
  [/^#\/produtos\/contagem(?:\/(\d+))?$/, telaContagem],
  [/^#\/orcamento\/novo(?:\?cliente=(\d+))?$/, (cod) => telaEditorOrcamento(null, cod)],
  [/^#\/clientes$/, () => telaSecao('clientes')],
  [/^#\/clientes\/(novo|lista)$/, (modo) => telaClientes(modo)],
  [/^#\/clientes\/credito$/, telaCreditoClientes],
  [/^#\/clientes\/prospeccao(\/removidas)?$/, telaProspeccao],
  [/^#\/orcamento\/([\w-]+)\/editar$/, (id) => telaEditorOrcamento(id)],
  [/^#\/orcamento\/([\w-]+)$/, telaOrcamento],
  [/^#\/orcamentos$/, () => telaSecao('orcamentos')],
  [/^#\/orcamentos\/(abertos|todos)$/, (m) => telaOrcamentos(m)],
  [/^#\/orcamentos\/recorrentes$/, telaRecorrentes],
  [/^#\/vendas$/, () => telaSecao('vendas')],
  [/^#\/vendas\/lista$/, () => telaVendas('lista')],
  [/^#\/vendas\/devolvidas$/, () => telaDevolucoes('vendas')],
  [/^#\/vendas\/recompra$/, telaRecompra],
  [/^#\/venda\/([\w-]+)$/, telaVenda],
  [/^#\/financeiro$/, () => telaSecao('financeiro')],
  [/^#\/financeiro\/resumo$/, telaFinanceiro],
  [/^#\/financeiro\/lucro$/, telaLucro],
  [/^#\/financeiro\/contabil$/, telaContabil],
  [/^#\/financeiro\/receber$/, telaAReceber],
  [/^#\/financeiro\/quitadas$/, telaQuitadas],
  [/^#\/financeiro\/devolucoes$/, () => telaDevolucoes('financeiro')],
  [/^#\/financeiro\/comissoes$/, telaComissoes],
  [/^#\/financeiro\/mei$/, telaMei],
  [/^#\/financeiro\/caixa$/, telaCaixa],
  [/^#\/financeiro\/despesas$/, () => telaDespesas('lista')],
  [/^#\/financeiro\/despesas\/nova$/, () => telaDespesas('nova')],
  [/^#\/admin$/, () => telaSecao('admin')],
  [/^#\/notas$/, () => telaSecao('notas')],
  [/^#\/logistica$/, () => telaSecao('logistica')],
  [/^#\/logistica\/(painel|entregas|saidas)$/, telaLogistica],
  [/^#\/logistica\/separacao$/, telaSeparacao],
  [/^#\/notas\/emitidas$/, telaNFeEmitidas],
  [/^#\/notas\/avulsa$/, telaNFeAvulsa],
  [/^#\/notas\/servico$/, telaNFSe],
  [/^#\/notas\/(canceladas|espelhos)$/, (m) => telaNFSituacao(m[1])],
  [/^#\/notas\/servico\/emitir$/, telaEmitirNFSe],
  [/^#\/notas\/(xml|pdf|lista)$/, (m) => telaNotas(m)],
  [/^#\/nota\/([\w-]+)$/, telaNotaEntrada],
  [/^#\/admin\/frete$/, telaAdminFrete],
  [/^#\/documentacao$/, telaDocumentacao],
  [/^#\/licitacoes$/, () => telaSecao('licitacoes')],
  [/^#\/licitacoes\/(abertas|acompanhando|config)$/, (m) => telaLicitacoes(m)],
  [/^#\/licitacoes\/chat$/, telaLicitacoesChat],
  [/^#\/licitacoes\/contratos$/, telaContratos],
  [/^#\/licitacoes\/contrato\/(\d+)$/, telaContrato],
  [/^#\/admin\/(empresa|usuarios|precos|nfe)$/, (m) => telaAdmin(m)],
  [/^#\/pedido-offline$/, telaPedidoOffline],
];
async function rotear() {
  const h = location.hash || '#/';
  for (const [re, fn, publica] of ROTAS) {
    const m = h.match(re);
    if (!m) continue;
    if (publica) { $('#topo').hidden = true; return fn(m[1]).catch(falhou); }
    if (!navigator.onLine && abrirModoOffline()) return;
    try { if (!(await garantirAcesso())) return; } catch (e) { if (/fetch|network|rede|Load failed/i.test(String(e?.message || e)) && abrirModoOffline()) return; throw e; }
    if (navigator.onLine) { offAtualizar().catch(() => {}); if (offFila().length) offEnviar(true); }
    montarMenu(h); S.sujo = false; S.navegacoes = (S.navegacoes || 0) + 1;
    const area = areaDoEndereco(h);
    if ((area && !pode(area)) || !podeSub(h)) { app.innerHTML = '<div class="card vazio">🔒 Você não tem permissão para esta área. Peça ao administrador para liberar em Admin › Usuários e acessos.</div>'; return; }
    app.innerHTML = '<p class="carregando"></p>';
    return fn(m[1]).catch(falhou);
  }
  location.hash = '#/';
}
window.addEventListener('hashchange', rotear);

// ---------- permissões por usuário ----------
// Áreas que o administrador libera para cada usuário (Admin › Usuários e acessos). Sem lista definida = todas liberadas.
const AREAS = [['orcamentos', 'Orçamentos'], ['vendas', 'Vendas e a receber'], ['clientes', 'Clientes'], ['produtos', 'Produtos (consulta)'], ['financeiro', 'Financeiro (resumo)'], ['editar_produtos', 'Editar produtos e preços'], ['emitir_nfe', 'Emitir e cancelar NF-e'], ['documentacao', 'Documentação (certidões)'], ['licitacoes', 'Licitações']];
// "Editar produtos" e "Emitir NF-e" só valem se o administrador marcar; as outras áreas valem quando não há lista definida.
const AREAS_EXPLICITAS = ['editar_produtos', 'emitir_nfe', 'documentacao'];
const pode = (area) => ehAdmin() || (AREAS_EXPLICITAS.includes(area) ? Array.isArray(S.perfil?.permissions) && S.perfil.permissions.includes(area) : !Array.isArray(S.perfil?.permissions) || S.perfil.permissions.includes(area));
const podeEditarProdutos = () => pode('editar_produtos');
// Telas (submódulos) bloqueadas ficam na mesma lista como "nao:<endereço>" (ex.: "nao:#/financeiro/resumo").
// Módulo liberado sem nenhum "nao:" = todas as telas dele liberadas (como antes). O banco só olha o módulo.
const podeSub = (href) => ehAdmin() || !Array.isArray(S.perfil?.permissions) || !S.perfil.permissions.includes('nao:' + String(href).split('?')[0]);
// Janela "Definir acessos" (Admin › Usuários e acessos): cada módulo com as telas dele. Telas só do administrador não aparecem.
const GRUPOS_ACESSO = [['orcamentos', ['orcamentos']], ['vendas', ['vendas', 'logistica']], ['clientes', ['clientes']], ['produtos', ['produtos']], ['financeiro', ['financeiro']], ['emitir_nfe', ['notas']], ['documentacao', []], ['licitacoes', ['licitacoes']]];
const ROTULO_GRUPO = { orcamentos: 'Orçamentos', vendas: 'Vendas, a receber e logística', clientes: 'Clientes', produtos: 'Produtos', financeiro: 'Financeiro', emitir_nfe: 'Notas fiscais (emitir e cancelar)', documentacao: 'Documentação (certidões da empresa)', licitacoes: 'Licitações (busca no PNCP)' };
function resumoAcessos(u) {
  const p = Array.isArray(u.permissions) ? u.permissions : null;
  const tem = (a) => (AREAS_EXPLICITAS.includes(a) ? !!p && p.includes(a) : !p || p.includes(a));
  const mods = GRUPOS_ACESSO.filter(([a]) => tem(a)).map(([a]) => ROTULO_GRUPO[a].split(/[ ,(]/)[0]);
  const bloq = p ? p.filter((x) => String(x).startsWith('nao:')).length : 0;
  return (mods.join(', ') || 'nenhum módulo') + (tem('editar_produtos') ? ' · edita produtos' : '') + (bloq ? ` · ${bloq} ${bloq === 1 ? 'tela bloqueada' : 'telas bloqueadas'}` : '');
}
function janelaAcessos(u) {
  const p = Array.isArray(u.permissions) ? u.permissions : null;
  const temArea = (a) => (AREAS_EXPLICITAS.includes(a) ? !!p && p.includes(a) : !p || p.includes(a));
  const temSub = (href) => !p || !p.includes('nao:' + href);
  const caixa = (attrs, marcado, texto) => `<label class="acesso-item"><input type="checkbox" ${attrs} ${marcado ? 'checked' : ''}> <span>${texto}</span></label>`;
  const vistos = new Set();
  const corpo = GRUPOS_ACESSO.map(([area, secs]) => {
    const blocos = secs.map((s) => {
      const itens = SECOES[s][1].filter((i) => i[3] !== 1 && !vistos.has(i[0])); itens.forEach((i) => vistos.add(i[0]));
      const extra = s === 'produtos' ? caixa('data-area="editar_produtos"', temArea('editar_produtos'), '<b>Editar produtos e preços</b> (libera cadastrar e importar)') : '';
      return `${secs.length > 1 ? `<div class="acesso-sub-tit">${esc(SECOES[s][0])}</div>` : ''}${extra}${itens.map((i) => caixa(`data-sub="${i[0]}"${i[3] === 'ep' ? ' data-ep="1"' : ''}`, temSub(i[0]), esc(i[2]))).join('')}`;
    }).join('');
    return `<fieldset class="acesso-grupo" data-grupo="${area}"><legend>${caixa(`data-area="${area}"`, temArea(area), `<b>${esc(ROTULO_GRUPO[area])}</b>`)}</legend><div class="acesso-subs">${blocos}</div></fieldset>`;
  }).join('');
  let f;
  return dialogo(`<h2 style="margin-top:0">Acessos de ${esc(u.full_name)}</h2><p class="dica" style="margin-top:0">Marque o módulo e, dentro dele, as telas que a pessoa pode abrir. Despesas, Comissões, Admin e entrada de notas são só do administrador e não aparecem aqui.</p><div class="acessos">${corpo}</div>`, 'Salvar acessos', () => {
    const novas = $$('[data-area]', f).filter((x) => x.checked && !x.disabled).map((x) => x.dataset.area);
    if (!novas.some((a) => !AREAS_EXPLICITAS.includes(a))) { aviso('Marque pelo menos um módulo.', true); return undefined; }
    $$('[data-sub]', f).forEach((x) => { if (!x.checked && !x.disabled) novas.push('nao:' + x.dataset.sub); });
    return novas;
  }, () => {
    f = $('.fundo-dialogo:last-child'); f.querySelector('.dialogo').classList.add('largo');
    const atualiza = () => $$('.acesso-grupo', f).forEach((g) => {
      const on = $(`legend [data-area="${g.dataset.grupo}"]`, g).checked; const ep = $('.acesso-subs [data-area="editar_produtos"]', g);
      $$('.acesso-subs input', g).forEach((x) => { x.disabled = !on || (!!x.dataset.ep && !(ep && ep.checked)); x.closest('label').classList.toggle('desligado', x.disabled); });
    });
    $$('input', f).forEach((x) => (x.onchange = atualiza)); atualiza();
  });
}
function areaDoEndereco(h) {
  if (/^#\/orcamento/.test(h)) return 'orcamentos';
  if (h === '#/pedido-offline') return 'orcamentos';
  if (/^#\/financeiro\/(receber|quitadas|devolucoes)$/.test(h)) return pode('vendas') ? 'vendas' : 'financeiro';
  if (/^#\/venda/.test(h)) return 'vendas';
  if (/^#\/cliente/.test(h)) return 'clientes';
  if (/^#\/produto/.test(h)) return 'produtos';
  if (/^#\/financeiro/.test(h)) return 'financeiro';
  if (/^#\/documentacao/.test(h)) return 'documentacao';
  if (/^#\/licitacoes/.test(h)) return 'licitacoes';
  return null;
}

// ---------- voltar e "deseja salvar?" ----------
// Qualquer digitação num formulário marca a tela como "com alterações"; ao sair sem salvar, o sistema pergunta.
const CAMPOS_DE_BUSCA = /^(busca|bp|bcli|addItem|mes|sit|st|tipo|prazo)$/;
['input', 'change'].forEach((ev) => document.addEventListener(ev, (e) => {
  const el = e.target; if (!el.closest || !el.closest('#app') || el.closest('.fundo-dialogo')) return;
  if (CAMPOS_DE_BUSCA.test(el.id) || el.classList.contains('buscaProd') || el.type === 'file' || el.closest('[data-nao-suja]')) return; // filtros e leitores não são "alteração"
  S.sujo = true;
}, true));
// Cliques que mudam o que está sendo montado (escolher produto/sugestão, remover item, parcela) também contam como alteração.
document.addEventListener('click', (e) => {
  if (e.target.closest('#app .sugestoes [data-id], #app [data-sug], #app [data-x], #app [data-xp], #app [data-usar], #app #maisParc')) S.sujo = true;
}, true);
window.addEventListener('beforeunload', (e) => { if (S.sujo) { e.preventDefault(); e.returnValue = ''; } });
function perguntarSalvar() {
  return new Promise((fim) => {
    const f = document.createElement('div'); f.className = 'fundo-dialogo';
    f.innerHTML = `<div class="card dialogo"><h2 style="margin-top:0">Alterações não salvas</h2><p>Você fez alterações nesta tela. Deseja salvar antes de sair?</p>
      <div class="acoes"><button class="btn pri" data-r="salvar">Salvar e sair</button><button class="btn perigo" data-r="sair">Sair sem salvar</button><button class="btn" data-r="continuar">Continuar editando</button></div></div>`;
    document.body.appendChild(f);
    f.querySelectorAll('[data-r]').forEach((b) => (b.onclick = () => { f.remove(); fim(b.dataset.r); }));
  });
}
function voltar(base) { if ((S.navegacoes || 0) > 1 && history.length > 1) history.back(); else location.hash = base || '#/'; }
document.addEventListener('click', async (e) => {
  const v = e.target.closest('[data-voltar]'); const a = !v && e.target.closest('a[href^="#"]');
  if (!v && !a) return; if (a && a.target === '_blank') return;
  if (S.sujo) {
    e.preventDefault(); e.stopPropagation();
    const r = await perguntarSalvar(); if (r === 'continuar') return;
    if (r === 'salvar') {
      const b = $$('#app button.pri, #app .btn.pri').find((x) => x.offsetParent && !x.closest('[data-voltar]'));
      if (!b) return aviso('Não achei o botão de salvar desta tela; salve manualmente.', true);
      b.click(); await new Promise((ok) => setTimeout(ok, 1500)); if (S.sujo) return; // não salvou (faltou campo ou cancelou)
    }
    S.sujo = false;
    if (v) voltar(v.dataset.voltar); else location.hash = a.getAttribute('href');
    return;
  }
  if (v) { e.preventDefault(); voltar(v.dataset.voltar); }
}, true);
const barraVoltar = (titulo, base) => `<div class="topo-secao"><button class="btn voltar" data-voltar="${base}">← Voltar</button><h1>${titulo}</h1></div>`;

// Barra de botões grandes com ícone (estilo sistema de balcão): um clique para cada área.
const ICONES = {
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.4A8 8 0 1 1 21 12z"/><path d="M8.5 11h7M8.5 14h4"/>',
  licitacao: '<path d="M14 3l7 7-3 3-7-7z"/><path d="M11 6l-6 6 3 3 6-6"/><path d="M8 15l-5 5"/><path d="M13 21h8"/>',
  pasta: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 13l2 2 4-4"/>',
  caminhao: '<path d="M3 7h11v9H3z"/><path d="M14 10h4l3 3v3h-7z"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>',
  inicio: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
  novo: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M12 8v8M8 12h8"/>',
  orcamentos: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  vendas: '<path d="M3 17l5-5 4 4 8-8"/><path d="M15 8h5v5"/>',
  produtos: '<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8M12 13v8"/>',
  clientes: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17.5" cy="9" r="2.5"/><path d="M16 14.5a5 5 0 0 1 6 5"/>',
  novoCliente: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M19 8v6M16 11h6"/>',
  lista: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  receber: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  devolucao: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  alerta: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  importar: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5M12 15V3"/>',
  grafico: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
  empresa: '<path d="M3 21h18M5 21V7l7-4 7 4v14"/><path d="M9 9h1M14 9h1M9 13h1M14 13h1M10 21v-4h4v4"/>',
  usuarios: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  despesas: '<path d="M4 3h16v18l-3-2-3 2-2-2-2 2-3-2-3 2z"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  nota: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M8 13h2v4H8zM12 13h1M15 13h1M12 17h4"/>',
  calendario: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/><path d="M12 14v3l2 1"/>',
  foto: '<path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="4"/>',
  financeiro: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>',
  admin: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  sair: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M10 16l-4-4 4-4M6 12h10"/>',
  cancelada: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9.5 12.5l5 5M14.5 12.5l-5 5"/>',
  espelho: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M7.5 15s1.8-3 4.5-3 4.5 3 4.5 3-1.8 3-4.5 3-4.5-3-4.5-3z"/><circle cx="12" cy="15" r="1"/>',
  quitada: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8L16 9.8"/>',
  preco: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
};
const icone = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONES[n]}</svg>`;
// Cada área do menu abre com botões grandes de opções sobre o tema (pedido do dono).
const SECOES = {
  orcamentos: ['Orçamentos', [['#/orcamento/novo', 'novo', 'Novo orçamento'], ['#/orcamentos/abertos', 'orcamentos', 'Orçamentos em aberto'], ['#/orcamentos/todos', 'lista', 'Todos os orçamentos'], ['#/orcamentos/recorrentes', 'calendario', 'Pedidos recorrentes'], ['#/pedido-offline', 'nota', 'Pedido sem internet']]],
  vendas: ['Vendas', [['#/vendas/lista', 'vendas', 'Vendas do mês'], ['#/financeiro/receber', 'receber', 'A receber (em aberto)'], ['#/vendas/recompra', 'clientes', 'Clientes sumidos'], ['#/vendas/devolvidas', 'devolucao', 'Devoluções']]],
  clientes: ['Clientes', [['#/clientes/novo', 'novoCliente', 'Cadastrar novo cliente'], ['#/clientes/lista', 'clientes', 'Clientes cadastrados'], ['#/clientes/prospeccao', 'grafico', 'Prospecção (novos clientes)'], ['#/clientes/prospeccao/removidas', 'cancelada', 'Removidas da prospecção'], ['#/clientes/credito', 'alerta', 'Crédito dos clientes', 1]]],
  produtos: ['Produtos', [['#/produtos/lista', 'produtos', 'Consultar produtos'], ['#/produtos/estoque', 'alerta', 'Estoque zerado ou baixo'], ['#/produtos/contagem', 'lista', 'Contagem de estoque'], ['#/produtos/abc', 'grafico', 'Curva ABC'], ['#/produtos/validade', 'calendario', 'Próximos do vencimento', 1], ['#/produtos/saude', 'alerta', 'Saúde do cadastro', 'ep'], ['#/produtos/novo', 'novo', 'Cadastrar produto', 'ep'], ['#/produtos/importar', 'importar', 'Importar planilha', 'ep']]],
  financeiro: ['Financeiro', [['#/financeiro/resumo', 'grafico', 'Resumo do mês'], ['#/financeiro/lucro', 'grafico', 'Lucro real', 1], ['#/financeiro/receber', 'receber', 'A receber (em aberto)'], ['#/financeiro/despesas', 'despesas', 'Despesas (a pagar)', 1], ['#/financeiro/despesas/nova', 'novo', 'Lançar despesa', 1], ['#/financeiro/caixa', 'grafico', 'Fluxo de caixa', 1], ['#/financeiro/comissoes', 'grafico', 'Comissões dos vendedores', 1], ['#/financeiro/mei', 'alerta', 'Teto do MEI'], ['#/financeiro/contabil', 'pasta', 'Contador e impostos (MEI)', 1], ['#/financeiro/quitadas', 'quitada', 'Quitadas'], ['#/financeiro/devolucoes', 'devolucao', 'Devoluções']]],
  admin: ['Administração', [['#/admin/empresa', 'empresa', 'Dados da empresa', 1], ['#/admin/usuarios', 'usuarios', 'Usuários e acessos', 1], ['#/admin/precos', 'preco', 'Formação de preços', 1], ['#/admin/nfe', 'nota', 'NF-e (certificado e dados fiscais)', 1], ['#/admin/frete', 'vendas', 'Frete e entregas', 1]]],
  logistica: ['Logística', [['#/logistica/painel', 'grafico', 'Painel de entregas'], ['#/logistica/entregas', 'caminhao', 'Entregas'], ['#/logistica/separacao', 'lista', 'Separação do dia'], ['#/logistica/saidas', 'calendario', 'Saídas do carro'], ['#/admin/frete', 'preco', 'Frete e entregas (parâmetros)', 1]]],
  licitacoes: ['Licitações', [['#/licitacoes/abertas', 'licitacao', 'Oportunidades em aberto'], ['#/licitacoes/acompanhando', 'quitada', 'Interesse e participando'], ['#/licitacoes/chat', 'chat', 'Monitoramento de chat'], ['#/licitacoes/contratos', 'pasta', 'Contratos e empenhos'], ['#/licitacoes/config', 'admin', 'Configurar busca', 1]]],
  notas: ['Notas fiscais', [['#/notas/emitidas', 'nota', 'NF emitidas (produtos)', 'nfe'], ['#/notas/servico', 'nota', 'NF emitidas (serviços)', 'nfe'], ['#/notas/canceladas', 'cancelada', 'NF canceladas', 'nfe'], ['#/notas/espelhos', 'espelho', 'Espelhos', 'nfe'], ['#/notas/avulsa', 'novo', 'Emitir NF-e avulsa', 'emit'], ['#/notas/servico/emitir', 'novo', 'Emitir NFS-e (serviço)', 'emit'], ['#/notas/xml', 'importar', 'Entrada por XML', 1], ['#/notas/pdf', 'foto', 'Entrada por PDF ou foto', 1], ['#/notas/lista', 'lista', 'Notas de entrada', 1]]],
};
// Com uma opção escolhida, mostra só o título + "← Voltar" (os outros botões somem); sem opção, mostra os botões.
const secao = (nome, atual) => { const [titulo, itens] = SECOES[nome]; if (atual) { const op = itens.find((i) => i[0] === atual); return barraVoltar(`${titulo}${op ? ' <span class="subtitulo">› ' + op[2] + '</span>' : ''}`, '#/' + nome); } return `<h1>${titulo}</h1><div class="atalhos">${itens.filter((i) => podeSub(i[0])).filter((i) => !i[3] || (i[3] === 'ep' ? podeEditarProdutos() : i[3] === 'nfe' ? pode('emitir_nfe') || pode('vendas') : i[3] === 'emit' ? pode('emitir_nfe') : ehAdmin())).map(([href, ic, rot]) => `<a href="${href}" class="${href === atual ? 'ativo' : ''}">${icone(ic)}<span>${rot}</span></a>`).join('')}</div>`; };
async function telaSecao(nome) { if ((nome === 'admin' || (nome === 'notas' && !pode('emitir_nfe'))) && !ehAdmin()) { app.innerHTML = '<p class="vazio">Acesso restrito ao administrador.</p>'; return; } app.innerHTML = secao(nome, ''); }
function montarMenu(h) {
  $('#topo').hidden = false;
  $('#quem').textContent = (S.perfil?.full_name || '') + (ehAdmin() ? ' · administrador' : '');
  const itens = [['#/', 'Início', 'inicio'], ['#/orcamentos', 'Orçamentos', 'orcamentos'], ['#/vendas', 'Vendas', 'vendas'], ['#/clientes', 'Clientes', 'clientes'], ['#/produtos', 'Produtos', 'produtos'], ['#/financeiro', 'Financeiro', 'financeiro']];
  if (pode('vendas')) itens.push(['#/logistica', 'Logística', 'caminhao']);
  if (ehAdmin() || pode('emitir_nfe')) itens.push(['#/notas', 'Notas fiscais', 'nota']);
  if (pode('licitacoes')) itens.push(['#/licitacoes', 'Licitações', 'licitacao']);
  if (pode('documentacao')) itens.push(['#/documentacao', 'Documentação', 'pasta']);
  if (ehAdmin()) itens.push(['#/admin', 'Admin', 'admin']);
  for (let k = itens.length - 1; k > 0; k--) { const area = itens[k][0].slice(2); if (AREAS.some(([a]) => a === area) && !pode(area)) itens.splice(k, 1); }
  const ativo = (href) => h === href || (href !== '#/' && h.startsWith(href + '/')) || (href === '#/orcamentos' && /^#\/orcamento\/(?!novo)/.test(h)) || (href === '#/vendas' && h.startsWith('#/venda/')) || (href === '#/notas' && h.startsWith('#/nota/')) || (href === '#/financeiro' && h.startsWith('#/financeiro')) || (href === '#/clientes' && h.startsWith('#/clientes'));
  $('#menu').innerHTML = itens.map(([href, t, ic]) => `<a href="${href}" class="${ativo(href) ? 'ativo' : ''}">${icone(ic)}<span>${t}</span></a>`).join('') + `<button id="sair" class="sair">${icone('sair')}<span>Sair</span></button>`;
  $('#sair').onclick = async () => { await sb.auth.signOut(); offLimpar(); S.user = S.perfil = S.empresa = null; location.hash = '#/'; rotear(); };
}

// ---------- login ----------
async function garantirAcesso() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { telaLogin(); return false; }
  S.user = session.user;
  if (!S.perfil || S.perfil.id !== S.user.id) {
    S.perfil = await ok(sb.from('profiles').select('*').eq('id', S.user.id).maybeSingle());
  }
  if (!S.perfil || !S.perfil.active || S.perfil.access_status !== 'liberado') {
    $('#topo').hidden = false; $('#menu').innerHTML = '';
    app.innerHTML = `<div class="card auth"><h1>Aguardando liberação</h1><p>Seu cadastro (${esc(S.user.email)}) foi recebido. O administrador da HIGIVARO precisa liberar o seu acesso.</p><div class="acoes"><button class="btn" onclick="location.reload()">Já fui liberado</button><button class="btn perigo" id="sairEspera">Sair</button></div></div>`;
    $('#sairEspera').onclick = async () => { await sb.auth.signOut(); location.reload(); };
    return false;
  }
  if (S.perfil.must_change_password) { telaTrocarSenha(true); return false; }
  if (!S.empresa) S.empresa = await ok(sb.from('company_settings').select('*').eq('id', 1).maybeSingle());
  return true;
}

function telaLogin(modo = 'entrar') {
  $('#topo').hidden = true;
  const titulo = { entrar: 'Entrar', cadastro: 'Criar acesso', esqueci: 'Recuperar senha' }[modo];
  app.innerHTML = `<div class="auth"><div class="logo"><img src="logo.png" alt="HIGIVARO"></div>
  <div class="card"><h1>${titulo}</h1><form id="f">
    ${modo === 'cadastro' ? '<label>Seu nome</label><input name="nome" required>' : ''}
    ${modo === 'entrar' ? '<label>Nº do usuário ou e-mail</label><input name="email" required autocomplete="username">' : '<label>E-mail</label><input name="email" type="email" required autocomplete="email">'}
    ${modo !== 'esqueci' ? `<label>Senha</label><input name="senha" type="password" minlength="8" required autocomplete="${modo === 'cadastro' ? 'new-password' : 'current-password'}">` : ''}
    <div class="acoes"><button class="btn pri grande">${titulo}</button></div></form>
    <div class="acoes">
      ${modo !== 'entrar' ? '<a href="#" data-m="entrar">Já tenho acesso</a>' : '<a href="#" data-m="esqueci">Esqueci a senha</a> · <small style="color:var(--muted)">Não tem acesso? Peça ao administrador da HIGIVARO.</small>'}
    </div></div></div>`;
  $$('[data-m]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); telaLogin(a.dataset.m); }));
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target)); const b = $('#f button'); b.disabled = true;
    try {
      if (modo === 'entrar') {
        // Número de usuário (definido pelo administrador) vira o e-mail de login.
        let login = String(f.email).trim();
        if (/^[0-9]{1,5}$/.test(login)) { const em = await ok(sb.rpc('email_do_login', { p_num: Number(login) })); if (!em) throw new Error('usuário nº ' + login + ' não encontrado'); login = em; }
        await ok(sb.auth.signInWithPassword({ email: login, password: f.senha })); S.avisosPendentes = true; rotear();
      }
      if (modo === 'cadastro') {
        const r = await ok(sb.auth.signUp({ email: f.email, password: f.senha, options: { data: { full_name: f.nome }, emailRedirectTo: location.origin + location.pathname } }));
        if (r.user) enviarBoasVindas(r.user.id); // e-mail "recebemos seu pedido" + aviso para a empresa
        if (r.session) rotear(); else app.innerHTML = '<div class="card auth"><h1>Confira seu e-mail</h1><p>Enviamos um link de confirmação. Depois de confirmar, entre com seu e-mail e senha.</p><a class="btn" href="#/">Voltar</a></div>';
      }
      if (modo === 'esqueci') {
        await ok(sb.auth.resetPasswordForEmail(f.email, { redirectTo: location.origin + location.pathname }));
        aviso('Se o e-mail estiver cadastrado, chegará um link para criar nova senha.');
      }
    } catch (err) { falhou(err.message === 'Invalid login credentials' ? 'e-mail ou senha incorretos' : err); }
    b.disabled = false;
  };
}

function telaTrocarSenha(obrigatoria) {
  // No primeiro acesso (senha temporária dada pelo administrador) só o logo e o "Sair" ficam visíveis até criar a senha pessoal.
  $('#topo').hidden = !obrigatoria; if (obrigatoria) $('#menu').innerHTML = `<button id="sair" class="sair">${icone('sair')}<span>Sair</span></button>`;
  if ($('#sair')) $('#sair').onclick = async () => { await sb.auth.signOut(); offLimpar(); S.user = S.perfil = S.empresa = null; location.hash = '#/'; rotear(); };
  app.innerHTML = `<div class="auth card"><h1>${obrigatoria ? 'Bem-vindo(a)! Crie a sua senha pessoal' : 'Criar nova senha'}</h1>
    ${obrigatoria ? '<p style="color:var(--muted)">Você entrou com uma <b>senha temporária</b>. Para continuar, crie a sua senha pessoal (mínimo 8 caracteres, diferente da temporária). Só você vai saber essa senha.</p>' : ''}
    <form id="f"><label>Nova senha</label><input name="s1" type="password" minlength="8" required autocomplete="new-password"><label>Repita a senha</label><input name="s2" type="password" minlength="8" required autocomplete="new-password"><div class="acoes"><button class="btn pri grande">Salvar minha senha</button></div></form></div>`;
  $('#f').onsubmit = async (e) => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
    if (f.s1 !== f.s2) return aviso('As senhas não são iguais.', true);
    try {
      const { error } = await sb.auth.updateUser({ password: f.s1 });
      if (error) throw new Error(/different|same/i.test(error.message) ? 'a nova senha precisa ser diferente da senha temporária' : error.message);
      await ok(sb.rpc('atualizar_meu_perfil', { p_nome: null, p_senha_trocada: true }));
      S.perfil = null; aviso('Senha salva.'); location.hash = '#/'; rotear();
    } catch (err) { falhou(err); }
  };
}
sb.auth.onAuthStateChange((ev) => { if (ev === 'PASSWORD_RECOVERY') telaTrocarSenha(false); });

// ---------- início ----------
// Tela inicial: logo da HIGIVARO + janelas com os avisos do dia (vencimentos de hoje, atrasados, validade dos lotes).
// Cada janela só aparece para quem tem acesso àquela área.
async function telaInicio() {
  app.innerHTML = `<div id="inicioPush" class="inicio-push"></div><div class="inicio-logo"><img class="so-claro" src="logo-inicio.webp" alt="HIGIVARO - Distribuidora de produtos de limpeza"><img class="so-escuro" src="logo-inicio-escuro.webp" alt="HIGIVARO - Distribuidora de produtos de limpeza"></div>`;
  // Notificações (14/12): a caixa de ativar aparece no Início enquanto o aparelho não recebe os avisos.
  estadoPush().then((e) => { if (!['ligado', 'sem'].includes(e.st) && $('#inicioPush')) caixaPush($('#inicioPush'), 'inicio'); }).catch(() => {});
  // Avisos do dia: abrem toda vez que o usuário entra no sistema (login ou abrir o sistema); não repetem ao só voltar ao Início.
  if (S.avisosPendentes === true) { S.avisosPendentes = false; mostrarAvisos(); } // só logo depois de fazer o login
}
// Janelas de aviso sobre a tela (cada uma com ✕): vencimentos de hoje a receber / a pagar e produtos perto da validade.
async function mostrarAvisos() {
  let d; try { d = await ok(sb.rpc('painel_inicio')); } catch (e) { console.error(e); return; }
  if (!/^#\/?$/.test(location.hash || '#/')) return; // a pessoa já saiu da tela inicial
  const soma = (l) => l.reduce((s, x) => s + Number(x.valor || 0), 0);
  const lista = (itens, linha, max = 5) => `<ul>${itens.slice(0, max).map(linha).join('')}</ul>${itens.length > max ? `<small class="mais">+ ${itens.length - max} ${itens.length - max === 1 ? 'outro' : 'outros'}</small>` : ''}`;
  const rodape = (at, p7, fem) => `<div class="rodape-janela"><span class="${at?.n ? 'ruim' : ''}">⚠️ ${fem ? 'Atrasadas' : 'Atrasados'}: <b>${at?.n || 0}</b>${at?.n ? ' · ' + brl(at.valor) : ''}</span><span>📅 Próximos 7 dias: <b>${p7?.n || 0}</b>${p7?.n ? ' · ' + brl(p7.valor) : ''}</span></div>`;
  const janela = (cls, titulo, corpo, href, rotLink) => `<div class="janela ${cls}"><button class="fechar-janela" title="Fechar">✕</button><h3>${titulo}</h3>${corpo}${href ? `<a class="ver-mais" href="${href}">${rotLink} →</a>` : ''}</div>`;
  const jan = [];
  if (d.receber_hoje && (d.receber_hoje.length || d.receber_atrasado?.n))
    jan.push(janela('receber', '💰 Vencem hoje · a receber', `<div class="valor">${brl(soma(d.receber_hoje))}<small>${d.receber_hoje.length} ${d.receber_hoje.length === 1 ? 'venda' : 'vendas'} vencendo hoje</small></div>
      ${d.receber_hoje.length ? lista(d.receber_hoje, (x) => `<li><span>Nº ${esc(x.numero)} · ${esc(x.cliente)}</span><b>${brl(x.valor)}</b></li>`) : '<p class="tudo-ok">Nenhum recebimento vence hoje.</p>'}${rodape(d.receber_atrasado, d.receber_7d)}`, '#/financeiro/receber', 'Ver a receber'));
  if (d.pagar_hoje && (d.pagar_hoje.length || d.pagar_atrasado?.n))
    jan.push(janela('pagar', '🧾 Vencem hoje · a pagar', `<div class="valor">${brl(soma(d.pagar_hoje))}<small>${d.pagar_hoje.length} ${d.pagar_hoje.length === 1 ? 'conta vencendo' : 'contas vencendo'} hoje</small></div>
      ${d.pagar_hoje.length ? lista(d.pagar_hoje, (x) => `<li><span>${esc(x.descricao)}${x.fornecedor ? ' · ' + esc(x.fornecedor) : ''}</span><b>${brl(x.valor)}</b></li>`) : '<p class="tudo-ok">Nenhuma conta vence hoje.</p>'}${rodape(d.pagar_atrasado, d.pagar_7d, true)}`, '#/financeiro/despesas', 'Ver despesas'));
  if (d.validade && d.validade.length) {
    const vn = d.validade_n || {};
    jan.push(janela('validade', '⏳ Produtos próximos do vencimento', `<div class="chips-validade"><span class="v1">${vn.vencidos || 0} vencidos</span><span class="v2">${vn.em30 || 0} em até 30 dias</span><span class="v3">${vn.em60 || 0} em 31 a 60 dias</span></div>
      ${lista(d.validade, (x) => `<li><span>${dataBR(x.validade)} · ${esc(x.produto)}${x.lote ? ' <small>lote ' + esc(x.lote) + '</small>' : ''}</span><b class="${x.dias < 0 ? 'ruim' : x.dias <= 30 ? 'atencao' : ''}">${x.dias < 0 ? 'venceu' : x.dias === 0 ? 'hoje' : 'em ' + x.dias + (x.dias === 1 ? ' dia' : ' dias')}</b></li>`, 6)}`, ehAdmin() ? '#/produtos/validade' : '', 'Ver todos'));
  }
  if (pode('documentacao')) {
    try {
      const vence = (await documentosAtuais()).filter((x) => x.validade && diasAte(x.validade) <= 10).sort((a, b) => diasAte(a.validade) - diasAte(b.validade));
      if (vence.length) jan.push(janela('validade', '📁 Documentos vencendo', lista(vence, (x) => { const n = diasAte(x.validade); return `<li><span>${esc(nomeDoc(x))}</span><b class="${n < 0 ? 'ruim' : 'atencao'}">${n < 0 ? 'venceu' : n === 0 ? 'vence hoje' : n === 1 ? 'amanhã' : 'em ' + n + ' dias'}</b></li>`; }), '#/documentacao', 'Abrir a Documentação'));
    } catch (e) { console.error(e); }
  }
  if (!jan.length) jan.push(janela('receber', '✅ Tudo em dia', '<p class="tudo-ok" style="margin:4px 0 0">Nada vence hoje, nada atrasado e nenhum produto perto do vencimento. Bom trabalho!</p>'));
  const f = document.createElement('div'); f.className = 'fundo-avisos';
  f.innerHTML = `<div class="avisos"><div class="avisos-topo"><b>Avisos do dia · ${dataBR(hoje())}</b><button class="btn" id="fecharAvisos">Fechar todos</button></div><div class="avisos-lista">${jan.join('')}</div></div>`;
  document.body.appendChild(f);
  const fechar = () => f.remove();
  $('#fecharAvisos', f).onclick = fechar;
  f.onclick = (e) => { if (e.target === f) fechar(); };
  $$('.fechar-janela', f).forEach((b) => (b.onclick = () => { b.closest('.janela').remove(); if (!$('.janela', f)) fechar(); }));
  $$('.ver-mais', f).forEach((a) => a.addEventListener('click', fechar));
  window.addEventListener('hashchange', fechar, { once: true });
}

// ---------- documentação (certidões da empresa e do titular; script 48 + função "documentos") ----------
// Pedido do dono (11/12/2026): documentos com validade, para baixar quando precisar (licitação, cadastro em fornecedor...).
// Pessoa jurídica (CNPJ da HIGIVARO) e pessoa física (o titular do MEI). A CND estadual da empresa a função renova sozinha
// (site da SEFAZ-BA sem captcha); as outras são renovadas pelo navegador do Claude com o dono (captcha) e enviadas aqui.
// [rótulo, site oficial, validade sugerida em dias (0 = sem validade; vale a data impressa), para quem: 'pj' | 'pf' | 'ambos']
const PORTAL_BARREIRAS = 'https://gpi19.cloud.el.com.br/ServerExec/acessoBase/?idPortal=1AFF9FECC742DED8980F1F08BA1323B9';
const TIPOS_DOC = {
  cnd_estadual: ['CND Estadual (SEFAZ-BA)', 'https://servicos.sefaz.ba.gov.br/sistemas/DSCRE/Modulos/Publico/EmissaoCertidao.aspx', 60, 'pj'],
  cnd_federal: ['CND Federal (Receita/PGFN)', 'https://servicos.receitafederal.gov.br/servico/certidoes/', 180, 'pj'],
  cndt: ['CNDT Trabalhista (TST)', 'https://cndt-certidao.tst.jus.br/', 180, 'pj'],
  crf_fgts: ['CRF do FGTS (Caixa)', 'https://consulta-crf.caixa.gov.br/consultacrf/pages/consultaEmpregador.jsf', 30, 'pj'],
  cnd_municipal: ['CND Municipal (Prefeitura de Barreiras)', PORTAL_BARREIRAS, 90, 'pj'],
  boletim_economico: ['Boletim de Atividade Econômica (Prefeitura)', PORTAL_BARREIRAS, 0, 'pj'],
  boletim_imobiliario: ['Boletim Imobiliário (Prefeitura)', PORTAL_BARREIRAS, 0, 'pj'],
  cartao_cnpj: ['Cartão CNPJ (Receita)', 'https://solucoes.receita.fazenda.gov.br/Servicos/cnpjreva/Cnpjreva_Solicitacao.asp', 0, 'pj'],
  ccmei: ['CCMEI (Certificado do MEI)', 'https://www.gov.br/empresas-e-negocios/pt-br/empreendedor/servicos-para-mei/emissao-de-comprovante-ccmei', 0, 'pj'],
  falencia: ['Falência e recuperação judicial (TJBA)', 'https://portalcertidoes.tjba.jus.br/#/primeirograu', 30, 'pj'],
  insolvencia: ['Insolvência civil (TJBA)', 'https://portalcertidoes.tjba.jus.br/#/primeirograu', 30, 'pf'],
  improbidade: ['Improbidade administrativa (CNJ)', 'https://www.cnj.jus.br/improbidade_adm/consultar_requerido.php', 30, 'ambos'],
  ceis_cnep: ['Consulta CEIS/CNEP (CGU)', 'https://portaldatransparencia.gov.br/sancoes/consulta', 30, 'ambos'],
  tcu_consolidada: ['Consulta consolidada de pessoa jurídica (TCU)', 'https://certidoes-apf.apps.tcu.gov.br/', 30, 'pj'],
  tcu_inidoneos: ['Licitantes inidôneos (TCU)', 'https://certidoes.apps.tcu.gov.br/emitir-certidao-inidoneos', 30, 'ambos'],
  tcu_contas_irregulares: ['Contas julgadas irregulares (TCU)', 'https://certidoes.apps.tcu.gov.br/emitir-certidao-contas-julgadas-irregulares', 30, 'ambos'],
  outro: ['Outro documento', '', 0, 'ambos'],
};
// Renovados sozinhos (só da empresa), 10 dias antes de vencer, pela tarefa agendada "Renovar certidões" do app do Claude
// no PC da empresa (TI/CERTIDOES-AUTOMATICAS.md): SEFAZ-BA e TCU recusam servidores de nuvem, então quem emite é o
// navegador do app e quem guarda é esta página (guardarDocAuto), com o login de quem usa o PC.
// A consulta consolidada do TCU cobre de uma vez TCU inidôneos, improbidade (CNJ) e CEIS/CNEP (CGU).
// CEIS/CNEP da empresa saiu daqui (11/12, pedido do dono): é a certidão da CGU com o CNPJ, pela extensão.
const AUTO_DOC = { cnd_estadual: 'sefaz', tcu_consolidada: 'tcu', tcu_inidoneos: 'tcu', improbidade: 'tcu' };
// Para a tarefa: quais automáticos estão vencendo (10 dias ou menos), vencidos ou nunca emitidos.
window.docsAutoVencendo = async () => {
  const atuais = (await documentosAtuais()).filter((d) => (d.titular || 'pj') === 'pj');
  return Object.keys(AUTO_DOC).filter((t) => { const d = atuais.find((x) => x.tipo === t); return !d || !d.validade || diasAte(d.validade) <= 10; })
    .map((t) => ({ tipo: t, fonte: AUTO_DOC[t], validade: atuais.find((x) => x.tipo === t)?.validade || null }));
};
// Para a tarefa: guarda um PDF (base64) emitido no site oficial, registrado em um ou mais tipos da empresa.
window.guardarDocAuto = async ({ tipos, situacoes = {}, b64, emissao, validade, numero = null, obs = null }) => {
  if (!pode('documentacao')) throw new Error('sem acesso à Documentação');
  tipos = (tipos || []).filter((t) => t !== 'ceis_cnep'); // a tarefa antiga ainda pode mandar
  if (!tipos.length || tipos.some((t) => !AUTO_DOC[t])) throw new Error('tipo inválido');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(emissao || '') || !/^\d{4}-\d{2}-\d{2}$/.test(validade || '') || validade < emissao) throw new Error('datas inválidas');
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  if (String.fromCharCode(...bin.slice(0, 5)) !== '%PDF-') throw new Error('o arquivo não é PDF');
  const caminho = `pj/${tipos[0]}/${emissao}-${Date.now()}.pdf`;
  const up = await sb.storage.from('documentos').upload(caminho, new Blob([bin], { type: 'application/pdf' }), { contentType: 'application/pdf' }); if (up.error) throw up.error;
  await ok(sb.from('documentos').insert(tipos.map((tipo) => ({ titular: 'pj', tipo, situacao: situacoes[tipo] || null, numero, emissao, validade, arquivo: caminho, origem: 'automatica', enviado_por: 'tarefa automática (Claude no PC)', obs }))));
  return { ok: true, caminho, tipos };
};
// Certidões com captcha de imagem que o próprio sistema emite: mostra o captcha (vindo da função "documentos"),
// o usuário digita e o PDF já é guardado. As outras têm captcha que só funciona no site oficial (hCaptcha, reCAPTCHA...).
const CAPTCHA_DOC = { cndt: 'TST' };
async function emitirComCaptcha(tipo, depois) {
  const chama = async (body) => { const { data, error } = await sb.functions.invoke('documentos', { body: { tipo, ...body } }); if (error) throw error; return data; };
  let erro = '';
  for (;;) {
    aviso('Buscando o captcha no ' + CAPTCHA_DOC[tipo] + '…');
    const c = await chama({ acao: 'captcha' }); if (!c?.ok) throw new Error(c?.motivo || 'captcha não veio');
    const r = await dialogo(`<h2 style="margin-top:0">🧩 ${esc(TIPOS_DOC[tipo][0])}</h2>
      ${erro ? `<p class="dica" style="color:var(--red)">${esc(erro)}</p>` : ''}
      <p class="dica">Digite os caracteres da imagem. O sistema emite no site oficial e guarda o PDF.</p>
      <img src="${c.imagem}" alt="captcha" style="display:block;margin:8px 0;max-width:100%;border:1px solid var(--line);border-radius:8px;background:#fff">
      <label>Caracteres da imagem</label><input id="capResp" autocomplete="off" autocapitalize="off" spellcheck="false">`, '🧾 Emitir',
      () => { const v = $('#capResp').value.trim(); if (!v) { aviso('Digite os caracteres da imagem.', true); return undefined; } return v; },
      () => setTimeout(() => $('#capResp')?.focus(), 50));
    if (!r) return;
    aviso('Emitindo no ' + CAPTCHA_DOC[tipo] + '…');
    const e = await chama({ acao: 'emitir_captcha', token: c.token, resposta: r });
    if (e?.ok) { aviso('Certidão emitida e guardada' + (e.documento?.validade ? ', válida até ' + dataBR(e.documento.validade) : '') + '.'); depois && depois(); return; }
    if (!e?.captcha) throw new Error(e?.motivo || 'não saiu');
    erro = e.motivo + ' Tente de novo.';
  }
}
// Certidões emitidas no site oficial com a extensão "HIGIVARO Certidões" (pasta extensao/ deste repositório, Chrome no PC):
// o sistema cria dois links de envio de uso único (PDF e dados), entrega à extensão e abre o site; a extensão preenche o
// CNPJ, a pessoa resolve o captcha e clica em emitir, e o PDF volta sozinho para cá (o ouvinte "resultados" abaixo registra).
// pf: true = serve também para a pessoa física (CPF e dados cadastrados na tela da extensão, só no Chrome dela).
const EXT_DOC = {
  cnd_federal: { fonte: 'receita', site: 'https://servicos.receitafederal.gov.br/servico/certidoes/#/home/cnpj' },
  tcu_contas_irregulares: { fonte: 'tcu', pf: true, site: 'https://certidoes.apps.tcu.gov.br/emitir-certidao-contas-julgadas-irregulares' },
  tcu_inidoneos: { fonte: 'tcu', pf: true, site: 'https://certidoes.apps.tcu.gov.br/emitir-certidao-inidoneos' },
  improbidade: { fonte: 'cnj', pf: true, site: 'https://www.cnj.jus.br/improbidade_adm/consultar_requerido.php' },
  ceis_cnep: { fonte: 'cgu', pf: true, site: 'https://certidoes.cgu.gov.br/' },
  tcu_consolidada: { fonte: 'tcuapf', site: 'https://certidoes-apf.apps.tcu.gov.br/' },
  cartao_cnpj: { fonte: 'cartao', site: 'https://solucoes.receita.fazenda.gov.br/Servicos/cnpjreva/Cnpjreva_Solicitacao.asp' },
  falencia: { fonte: 'tjba', site: 'https://portalcertidoes.tjba.jus.br/#/primeirograu' },
  insolvencia: { fonte: 'tjba', pf: true, site: 'https://portalcertidoes.tjba.jus.br/#/primeirograu' },
  cnd_municipal: { fonte: 'gpi', site: PORTAL_BARREIRAS },
  boletim_imobiliario: { fonte: 'gpi', site: PORTAL_BARREIRAS },
  boletim_economico: { fonte: 'gpi', site: PORTAL_BARREIRAS },
};
const INSCRICAO_MUNICIPAL = '0000140306'; // cadastro econômico da HIGIVARO na Prefeitura de Barreiras
const temExtensao = () => document.documentElement.dataset.higivaroExt === '1';
const temCpfExtensao = () => document.documentElement.dataset.higivaroPf === '1';
let recarregarDocs = null, esperandoExt = null;
// A extensão devolve { tipo, base, meta } depois de subir o PDF pelo link de uso único; aqui só falta registrar a linha.
window.addEventListener('message', async (e) => {
  if (e.source !== window || e.origin !== location.origin || e.data?.higivaro !== 'resultados' || typeof S === 'undefined' || !S.perfil) return;
  for (const r of e.data.lista || []) {
    const tit = (String(r.base || '').match(/^(pj|pf)\/([a-z_]+)\/\d{4}-\d{2}-\d{2}-\d+$/) || [])[1];
    if (!EXT_DOC[r.tipo] || !tit || !String(r.base).startsWith(tit + '/' + r.tipo + '/') || (tit === 'pf' && !EXT_DOC[r.tipo].pf)) continue;
    try {
      const arquivo = r.base + '.pdf', ja = await ok(sb.from('documentos').select('id').eq('arquivo', arquivo));
      if (!ja.length) {
        const m = r.meta || {}, dt = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null;
        const emissao = dt(m.emissao) || hoje(), dias = TIPOS_DOC[r.tipo][2], validade = dt(m.validade) || (dias ? somaDias(emissao, dias) : null);
        await ok(sb.from('documentos').insert({ titular: tit, tipo: r.tipo, situacao: ['negativa', 'positiva', 'positiva_efeito_negativa'].includes(m.situacao) ? m.situacao : null, numero: m.numero ? String(m.numero).slice(0, 80) : null, emissao, validade, arquivo, origem: 'manual', enviado_por: S.perfil.full_name, obs: 'emitida no site oficial com a extensão HIGIVARO' + (dt(m.validade) ? '' : ' (validade pelo prazo padrão)') }));
        // consulta consolidada do TCU: o mesmo PDF vale para os cadastros que deram "nada consta" (inidôneos, CNIA, CEIS/CNEP)
        const extras = Object.entries(m.extras || {}).filter(([t, s]) => tit === 'pj' && t !== r.tipo && TIPOS_DOC[t] && ['negativa', 'positiva'].includes(s));
        for (const [t, s] of extras) await ok(sb.from('documentos').insert({ titular: 'pj', tipo: t, situacao: s, emissao, validade, arquivo, origem: 'manual', enviado_por: S.perfil.full_name, obs: 'pela consulta consolidada do TCU (extensão HIGIVARO)' }));
        aviso(TIPOS_DOC[r.tipo][0] + ': certidão recebida e guardada' + (extras.length ? ' (também ' + extras.map(([t]) => TIPOS_DOC[t][0]).join(', ') + ')' : '') + '.');
      }
      window.postMessage({ higivaro: 'ack', base: r.base }, location.origin);
      if (esperandoExt === r.base) esperandoExt = null;
      if (recarregarDocs && location.hash.includes('documentacao')) recarregarDocs();
    } catch (err) { falhou(err); }
  }
});
function guiaExtensao() {
  dialogo(`<h2 style="margin-top:0">🧩 Extensão HIGIVARO Certidões</h2>
    <p>Para o sistema preencher os sites da Receita, TCU, CGU, CNJ, TJBA e prefeitura por você, instale a extensão no <b>Chrome do computador</b> (uma vez em cada PC):</p>
    <ol style="padding-left:18px;line-height:1.6"><li>Clique em <b>Baixar a extensão</b> e descompacte o ZIP numa pasta que não vai apagar (ex.: Documentos).</li>
    <li>No Chrome, abra <b>chrome://extensions</b> e ligue o <b>Modo do desenvolvedor</b> (canto de cima, à direita).</li>
    <li>Clique em <b>Carregar sem compactação</b> e escolha a pasta.</li><li>Para as certidões de pessoa física: clique no ícone da extensão (peça 🧩 no Chrome), preencha seus dados e salve. Ficam só no seu Chrome.</li><li>Volte aqui e recarregue a página (F5).</li></ol>
    <p class="dica">No celular não há extensão: lá use o botão 🌐 Site e envie o PDF pelo 📤.</p>`, '⬇️ Baixar a extensão', () => true).then(async (r) => {
    if (!r) return;
    try {
      const arqs = [];
      for (const n of ['manifest.json', 'sistema.js', 'ponte.js', 'sites.js', 'opcoes.html', 'opcoes.js', 'fundo.js']) { const x = await fetch('extensao/' + n + '?v=' + Date.now()); if (!x.ok) throw new Error('não achei ' + n); arqs.push({ nome: 'HIGIVARO-extensao/' + n, bytes: new Uint8Array(await x.arrayBuffer()) }); }
      salvarBlob(zipar(arqs), 'HIGIVARO-extensao.zip');
    } catch (e) { falhou(e); }
  });
}
async function emitirPelaExtensao(tipo, titular = 'pj') {
  if (!temExtensao()) return guiaExtensao();
  if (titular === 'pf' && !temCpfExtensao()) return aviso('Antes, cadastre seus dados: clique no ícone da extensão HIGIVARO Certidões no Chrome (peça 🧩 no canto de cima), preencha e salve; depois recarregue o sistema (F5).', true);
  const aba = window.open('', '_blank');
  try {
    esperandoExt = await pedirExtensao(tipo, titular, await dadosEmpresaExt());
    await new Promise((r) => setTimeout(r, 400));
    if (aba) aba.location.href = EXT_DOC[tipo].site; else window.open(EXT_DOC[tipo].site, '_blank');
    aviso('Site aberto e preenchido: resolva o captcha e clique em emitir. A certidão aparece aqui sozinha.');
  } catch (e) { if (aba) aba.close(); falhou(e); }
}
// Dados da empresa para os sites (sem acesso: o TJBA pede o resto na tela).
async function dadosEmpresaExt() {
  const cfg = (await sb.from('company_settings').select('nfe_config').eq('id', 1).maybeSingle()).data?.nfe_config || {};
  return { razao: cfg.razao || '', endereco: [cfg.logradouro, cfg.numero, cfg.complemento, cfg.bairro, cfg.municipio || cfg.xMun].filter(Boolean).join(', ') };
}
// Cria o link de envio de uso único e entrega o pedido à extensão; devolve a base do arquivo.
async function pedirExtensao(tipo, titular, emp) {
  const base = `${titular}/${tipo}/${hoje()}-${Date.now()}`;
  const { data, error } = await sb.storage.from('documentos').createSignedUploadUrl(base + '.pdf'); if (error) throw error;
  window.postMessage({ higivaro: 'pedido', pedido: { tipo, base, titular, fonte: EXT_DOC[tipo].fonte, cnpj: '69.959.700/0001-04', inscricao: INSCRICAO_MUNICIPAL, razao: emp.razao, endereco: emp.endereco, pdfUrl: data.signedUrl } }, location.origin);
  return base;
}
// "Emitir todas" da pessoa física: um pedido por certidão e a extensão abre os sites em abas (1.6.0 em diante).
const extNova = () => { const [a, b] = String(document.documentElement.dataset.higivaroExtVer || '0').split('.').map(Number); return a > 1 || (a === 1 && b >= 6); };
async function emitirTodasPf(tipos) {
  if (!tipos.length) return;
  if (!temExtensao()) return guiaExtensao();
  if (!temCpfExtensao()) return aviso('Antes, cadastre seus dados: clique no ícone da extensão HIGIVARO Certidões no Chrome (peça 🧩 no canto de cima), preencha e salve; depois recarregue o sistema (F5).', true);
  if (!extNova()) return aviso('Atualize a extensão (botão 🧩 Extensão, versão 1.6.0 ou mais nova), recarregue em chrome://extensions e aperte F5 aqui.', true);
  try {
    const emp = await dadosEmpresaExt();
    for (const t of tipos) await pedirExtensao(t, 'pf', emp);
    await new Promise((r) => setTimeout(r, 400));
    window.postMessage({ higivaro: 'abrir', urls: tipos.map((t) => EXT_DOC[t].site) }, location.origin);
    aviso(tipos.length + ' sites abertos em abas e preenchidos: em cada um resolva a verificação e clique em emitir. Cada certidão aparece aqui sozinha.');
  } catch (e) { falhou(e); }
}
const TITULAR = { pj: '🏢 Empresa (CNPJ)', pf: '👤 Pessoa física (titular)' };
const tipoServe = (t, tit) => [tit, 'ambos'].includes(TIPOS_DOC[t]?.[3]);
const nomeDoc = (d) => (d.tipo === 'outro' && d.nome ? d.nome : TIPOS_DOC[d.tipo]?.[0] || d.tipo) + (d.titular === 'pf' ? ' · pessoa física' : '');
const diasAte = (d) => Math.round((new Date(String(d).slice(0, 10) + 'T12:00:00') - new Date(hoje() + 'T12:00:00')) / 864e5);
const SITUACAO_DOC = { negativa: 'negativa', positiva_efeito_negativa: 'positiva com efeito de negativa', positiva: 'POSITIVA' };
// O documento atual de cada tipo (e titular) é o último enviado; os anteriores ficam no histórico.
const chaveDoc = (d) => (d.titular || 'pj') + '|' + d.tipo + '|' + (d.nome || '');
async function documentosAtuais() {
  const todos = await ok(sb.from('documentos').select('*').order('created_at', { ascending: false }).limit(2000));
  const m = new Map(); todos.forEach((d) => { const k = chaveDoc(d); if (!m.has(k)) m.set(k, d); });
  return [...m.values()];
}
const seloDoc = (d) => {
  if (!d) return '<span class="selo">não cadastrado</span>';
  if (!d.validade) return '<span class="selo recebido">sem validade</span>';
  const n = diasAte(d.validade);
  return n < 0 ? '<span class="selo vencido">vencido</span>' : n <= 10 ? `<span class="selo aberto">${n === 0 ? 'vence hoje' : 'vence em ' + n + (n === 1 ? ' dia' : ' dias')}</span>` : '<span class="selo recebido">em dia</span>';
};
const nomeArquivoDoc = (d) => `HIGIVARO - ${nomeDoc(d).replace(/[\\/:*?"<>|·]/g, '').replace(/\s+/g, ' ')}${d.validade ? ' - valida ate ' + dataBR(d.validade).replace(/\//g, '-') : ''}.${(d.arquivo.match(/\.(\w+)$/) || [, 'pdf'])[1]}`;
const salvarBlob = (blob, nome) => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
};
async function baixarDoc(d) {
  const { data, error } = await sb.storage.from('documentos').download(d.arquivo); if (error) throw error;
  salvarBlob(data, nomeArquivoDoc(d));
}
// ZIP simples (sem compressão: PDF e JPG já vêm comprimidos), nomes em UTF-8. arquivos: [{ nome, bytes: Uint8Array }]
const CRC_TAB = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC_TAB[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zipar(arquivos) {
  const agora = new Date(), hora = (agora.getHours() << 11) | (agora.getMinutes() << 5) | (agora.getSeconds() >> 1);
  const dia = ((agora.getFullYear() - 1980) << 9) | ((agora.getMonth() + 1) << 5) | agora.getDate();
  const partes = [], central = []; let pos = 0;
  for (const { nome, bytes } of arquivos) {
    const n = new TextEncoder().encode(nome), crc = crc32(bytes);
    const loc = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, hora, 2], [12, dia, 2], [14, crc, 4], [18, bytes.length, 4], [22, bytes.length, 4], [26, n.length, 2], [28, 0, 2]]
      .forEach(([o, v, t]) => (t === 4 ? loc.setUint32(o, v, true) : loc.setUint16(o, v, true)));
    const cen = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, hora, 2], [14, dia, 2], [16, crc, 4], [20, bytes.length, 4], [24, bytes.length, 4], [28, n.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, pos, 4]]
      .forEach(([o, v, t]) => (t === 4 ? cen.setUint32(o, v, true) : cen.setUint16(o, v, true)));
    partes.push(loc, n, bytes); central.push(cen, n); pos += 30 + n.length + bytes.length;
  }
  const tamCentral = central.reduce((s, p) => s + p.byteLength, 0), fim = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, arquivos.length, 2], [10, arquivos.length, 2], [12, tamCentral, 4], [16, pos, 4], [20, 0, 2]]
    .forEach(([o, v, t]) => (t === 4 ? fim.setUint32(o, v, true) : fim.setUint16(o, v, true)));
  return new Blob([...partes, ...central, fim], { type: 'application/zip' });
}
async function enviarDocumento(tipoInicial, nomeInicial, titularInicial, depois) {
  const r = await dialogo(`<h2 style="margin-top:0">📁 Enviar documento</h2>
    <label>De quem é</label><select id="dTit"><option value="pj" ${titularInicial !== 'pf' ? 'selected' : ''}>${TITULAR.pj}</option><option value="pf" ${titularInicial === 'pf' ? 'selected' : ''}>${TITULAR.pf}</option></select>
    <label>Documento</label><select id="dTipo"></select>
    <div id="dNomeBox"><label>Nome do documento</label><input id="dNome" value="${esc(nomeInicial || '')}" placeholder="Ex.: Alvará de funcionamento"></div>
    <div class="linha"><div><label>Emitido em</label><input type="date" id="dEmi" value="${hoje()}" max="${hoje()}"></div><div><label>Válido até <small>(vazio = sem validade)</small></label><input type="date" id="dVal"></div></div>
    <label>Número / código de controle <small>(opcional)</small></label><input id="dNum">
    <label>Situação <small>(se for certidão)</small></label><select id="dSit"><option value="">—</option><option value="negativa">Negativa / nada consta</option><option value="positiva_efeito_negativa">Positiva com efeito de negativa</option><option value="positiva">Positiva</option></select>
    <label>Arquivo (PDF ou foto, até 10 MB)</label><input type="file" id="dArq" accept="application/pdf,.pdf,image/jpeg,image/png">
    <p class="dica" id="dDica"></p>`, '📤 Enviar', () => {
      const titular = $('#dTit').value, tipo = $('#dTipo').value, arq = $('#dArq').files[0], nome = $('#dNome').value.trim();
      if (!arq) { aviso('Escolha o arquivo do documento.', true); return undefined; }
      if (arq.size > 10 * 1024 * 1024) { aviso('Arquivo maior que 10 MB.', true); return undefined; }
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(arq.type)) { aviso('Envie um PDF ou uma foto (JPG/PNG).', true); return undefined; }
      if (tipo === 'outro' && !nome) { aviso('Dê um nome ao documento.', true); return undefined; }
      const emissao = $('#dEmi').value || hoje(), validade = $('#dVal').value || null;
      if (validade && validade < emissao) { aviso('A validade não pode ser antes da emissão.', true); return undefined; }
      return { titular, tipo, nome: tipo === 'outro' ? nome : null, emissao, validade, numero: $('#dNum').value.trim() || null, situacao: $('#dSit').value || null, arq };
    }, () => {
      const tipos = () => { const tit = $('#dTit').value, atual = $('#dTipo').value || tipoInicial; $('#dTipo').innerHTML = Object.entries(TIPOS_DOC).filter(([k]) => tipoServe(k, tit)).map(([k, [rot]]) => `<option value="${k}" ${k === atual ? 'selected' : ''}>${esc(rot)}</option>`).join(''); sinc(); };
      const sinc = () => { const t = $('#dTipo').value, [, site, dias] = TIPOS_DOC[t]; $('#dNomeBox').hidden = t !== 'outro';
        $('#dVal').value = dias ? somaDias($('#dEmi').value || hoje(), dias) : '';
        $('#dDica').innerHTML = (dias ? `Validade sugerida: ${dias} dias. <b>Confira a data impressa no documento</b> e corrija se for diferente.` : 'Sem validade sugerida: preencha se o documento tiver.') + (site ? ` · <a href="${site}" target="_blank" rel="noopener">emitir no site oficial</a>` : ''); };
      $('#dTit').onchange = tipos; $('#dTipo').onchange = sinc; $('#dEmi').onchange = sinc; tipos();
    });
  if (!r) return;
  try {
    aviso('Enviando o documento…');
    const ext = r.arq.type === 'application/pdf' ? 'pdf' : r.arq.type === 'image/png' ? 'png' : 'jpg';
    const caminho = `${r.titular}/${r.tipo}/${r.emissao}-${Date.now()}.${ext}`;
    const up = await sb.storage.from('documentos').upload(caminho, r.arq, { contentType: r.arq.type }); if (up.error) throw up.error;
    await ok(sb.from('documentos').insert({ titular: r.titular, tipo: r.tipo, nome: r.nome, numero: r.numero, situacao: r.situacao, emissao: r.emissao, validade: r.validade, arquivo: caminho, origem: 'manual', enviado_por: S.perfil.full_name }));
    aviso('Documento guardado.'); depois && depois();
  } catch (e) { falhou(e); }
}
async function telaDocumentacao() {
  const cab = '<thead><tr><th>Documento</th><th>Situação</th><th class="esconde-cel">Emissão</th><th>Validade</th><th></th></tr></thead>';
  app.innerHTML = `<h1>📁 Documentação</h1>
  <p class="dica" style="margin-top:0">Certidões e documentos da HIGIVARO e do titular, para baixar quando precisar (licitação, cadastro em fornecedor, banco…). O sistema avisa no início e por e-mail <b>10 dias antes</b> de vencer. Os marcados com 🤖 <b>renovam sozinhos 10 dias antes de vencer</b> (CND estadual e as consultas do TCU, CNJ e CGU da empresa), pelo app do Claude no PC da empresa, que precisa estar aberto; os outros têm captcha: peça à T.I. no Claude ("renova as certidões") ou emita no site oficial e envie o PDF aqui.</p>
  <div class="acoes"><button class="btn pri" id="novoDoc">📤 Enviar documento</button><button class="btn azul" id="baixarTodos">🗜️ Baixar todas em ZIP</button><button class="btn" id="guiaExt" title="Extensão do Chrome que preenche os sites oficiais">🧩 Extensão</button></div>
  ${['pj', 'pf'].map((tit) => `<h2 style="margin:18px 0 6px">${TITULAR[tit]}${tit === 'pf' ? ' <button class="btn pri" id="emitirTodasPf" style="font-size:14px;margin-left:8px" hidden title="Abre de uma vez os sites das certidões que vencem em até 10 dias (ou faltam), já preenchidos; você só resolve a verificação de cada um">🧾 Emitir todas</button>' : ''}</h2><div class="tabela"><table>${cab}<tbody id="lista_${tit}"><tr><td colspan="5" class="carregando"></td></tr></tbody></table></div>`).join('')}`;
  let atuais = [], linhas = [];
  const carregar = async () => {
    recarregarDocs = carregar;
    atuais = await documentosAtuais(); linhas = [];
    for (const tit of ['pj', 'pf']) {
      const ini = linhas.length;
      Object.keys(TIPOS_DOC).filter((t) => t !== 'outro' && tipoServe(t, tit)).forEach((t) => linhas.push([tit, t, atuais.find((d) => (d.titular || 'pj') === tit && d.tipo === t)]));
      atuais.filter((d) => (d.titular || 'pj') === tit && d.tipo === 'outro').forEach((d) => linhas.push([tit, 'outro', d]));
      $('#lista_' + tit).innerHTML = linhas.slice(ini).map(([, t, d], j) => {
        const k = ini + j, site = TIPOS_DOC[t][1], auto = tit === 'pj' ? AUTO_DOC[t] : '';
        // Em dia (ou sem validade): só baixar. Vencendo em 10 dias, vencida ou sem nenhuma: aparecem as formas de emitir.
        // CEIS/CNEP da empresa guardado da consulta do TCU: pede a certidão da CGU. Cartão CNPJ: novo a cada 30 dias.
        const renovar = !d || (d.validade && diasAte(d.validade) <= 10) || (t === 'ceis_cnep' && tit === 'pj' && /\/tcu_consolidada\//.test(d.arquivo || '')) || (t === 'cartao_cnpj' && diasAte(d.emissao) < -30);
        const emitir = !renovar ? '' : auto === 'tcu' ? `<button class="btn pri" data-ext="tcu_consolidada" data-tit="pj" title="Emite agora a consulta consolidada do TCU (cobre inidôneos, improbidade/CNJ e CEIS/CNEP); sem captcha, sai sozinha">🧾 Emitir</button>`
          : auto ? '<span class="btn" style="cursor:default" title="Renova sozinho 10 dias antes de vencer (tarefa do Claude no PC da empresa)">🤖 automático</span>'
          : tit === 'pj' && CAPTCHA_DOC[t] ? `<button class="btn pri" data-captcha="${t}" title="O sistema mostra o captcha, você digita e o PDF já fica guardado">🧾 Emitir</button>`
          : EXT_DOC[t] && (tit === 'pj' || EXT_DOC[t].pf) ? `<button class="btn pri" data-ext="${t}" data-tit="${tit}" title="Abre o site oficial já preenchido; você só resolve o captcha (precisa da extensão no Chrome do PC)">🧾 Emitir</button>`
          : site ? `<a class="btn" href="${site}" target="_blank" rel="noopener">🌐 Site</a>` : '';
        return `<tr><td><b>${esc(d?.tipo === 'outro' && d.nome ? d.nome : TIPOS_DOC[t][0])}</b>${d?.situacao ? `<br><small style="color:${d.situacao === 'positiva' ? 'var(--red);font-weight:700' : 'var(--muted)'}">certidão ${esc(SITUACAO_DOC[d.situacao] || d.situacao)}</small>` : ''}${d?.origem === 'automatica' ? '<br><small style="color:var(--muted)">🤖 emitida pelo sistema</small>' : ''}</td>
          <td>${seloDoc(d)}</td><td class="esconde-cel">${d ? dataBR(d.emissao) : '—'}</td><td>${d ? (d.validade ? dataBR(d.validade) : 'sem validade') : '—'}</td>
          <td style="white-space:nowrap">${d ? `<button class="btn" data-baixar="${k}">⬇️ Baixar</button>` : ''}${emitir}${renovar ? `<button class="btn" data-enviar="${k}" title="Enviar um PDF já emitido">📤</button>` : ''}${d ? `<button class="btn" data-hist="${k}" title="Versões anteriores">🕘</button>` : ''}</td></tr>`;
      }).join('');
    }
    $$('[data-ext]').forEach((b) => (b.onclick = () => emitirPelaExtensao(b.dataset.ext, b.dataset.tit)));
    const todasPf = [...new Set($$('#lista_pf [data-ext]').map((b) => b.dataset.ext))];
    $('#emitirTodasPf').hidden = todasPf.length < 2;
    $('#emitirTodasPf').onclick = () => emitirTodasPf(todasPf);
    $$('[data-captcha]').forEach((b) => (b.onclick = () => emitirComCaptcha(b.dataset.captcha, carregar).catch(falhou)));
    $$('[data-baixar]').forEach((b) => (b.onclick = () => baixarDoc(linhas[b.dataset.baixar][2]).catch(falhou)));
    $$('[data-enviar]').forEach((b) => (b.onclick = () => { const [tit, t, d] = linhas[b.dataset.enviar]; enviarDocumento(t, d?.nome, tit, carregar); }));
    $$('[data-hist]').forEach((b) => (b.onclick = async () => {
      const d = linhas[b.dataset.hist][2];
      let q = sb.from('documentos').select('*').eq('tipo', d.tipo).eq('titular', d.titular || 'pj').order('created_at', { ascending: false }).limit(50); q = d.nome ? q.eq('nome', d.nome) : q;
      const hs = await ok(q);
      dialogo(`<h2 style="margin-top:0">🕘 ${esc(nomeDoc(d))}</h2><div class="tabela"><table><thead><tr><th>Emissão</th><th>Validade</th><th>Enviado por</th><th></th></tr></thead><tbody>${hs.map((h, i) => `<tr><td>${dataBR(h.emissao)}</td><td>${h.validade ? dataBR(h.validade) : '—'}</td><td>${esc(h.enviado_por || '')}</td><td><button class="btn" data-hb="${i}">⬇️</button></td></tr>`).join('')}</tbody></table></div><p style="margin:10px 0 0"><button class="btn" id="novaVersao">📤 Enviar nova versão</button></p>`, 'Fechar', () => true,
        () => { $$('[data-hb]').forEach((x) => (x.onclick = () => baixarDoc(hs[x.dataset.hb]).catch(falhou))); $('#novaVersao').onclick = () => { $('#novaVersao').closest('dialog')?.close?.(); enviarDocumento(d.tipo, d.nome, d.titular || 'pj', carregar); }; });
    }));
  };
  $('#novoDoc').onclick = () => enviarDocumento('cnd_federal', '', 'pj', carregar);
  $('#guiaExt').onclick = guiaExtensao;
  // Um ZIP com o documento atual de cada tipo que está válido (vencidos ficam de fora), em pastas Empresa e Pessoa física.
  $('#baixarTodos').onclick = async () => {
    const validos = atuais.filter((d) => !d.validade || diasAte(d.validade) >= 0), vencidos = atuais.length - validos.length;
    if (!validos.length) return aviso('Nenhum documento válido para baixar.', true);
    const b = $('#baixarTodos'); b.disabled = true;
    try {
      aviso(`Juntando ${validos.length} documento(s)…`);
      const arquivos = [], usados = new Set();
      for (const d of validos) {
        const { data, error } = await sb.storage.from('documentos').download(d.arquivo); if (error) throw error;
        let nome = ((d.titular || 'pj') === 'pf' ? 'Pessoa fisica/' : 'Empresa/') + nomeArquivoDoc(d), k = 2;
        while (usados.has(nome)) nome = nome.replace(/(\.\w+)$/, ` (${k++})$1`);
        usados.add(nome); arquivos.push({ nome, bytes: new Uint8Array(await data.arrayBuffer()) });
      }
      salvarBlob(zipar(arquivos), `HIGIVARO - Certidoes ${dataBR(hoje()).replace(/\//g, '-')}.zip`);
      aviso(`ZIP com ${arquivos.length} documento(s)` + (vencidos ? ` (${vencidos} vencido(s) ficaram de fora)` : '') + '.');
    } catch (e) { falhou(e); } finally { b.disabled = false; }
  };
  carregar().catch(falhou);
}

// ---------- produtos ----------
// Busca por palavras-chave: cada palavra precisa aparecer (em qualquer ordem) no código, descrição, marca ou unidade,
// sem diferenciar acento e maiúscula. Resultado do mais barato para o mais caro.
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// estoquePrimeiro (orçamento, pedido do dono em 08/12/2026): primeiro os produtos com estoque, depois os sem estoque (cada grupo do mais barato ao mais caro).
async function buscarProdutos(t, limite = 30, incluirInativos = false, estoquePrimeiro = false) {
  const monta = () => {
    let q = sb.from('products').select('*').order('price', { ascending: true }).order('description').limit(limite);
    for (const p of semAcento(limpaBusca(t)).split(/\s+/).filter(Boolean)) q = q.ilike('busca', `%${p}%`);
    if (!incluirInativos) q = q.neq('active', false);
    return q;
  };
  if (!estoquePrimeiro) return ok(monta());
  const [com, sem] = await Promise.all([ok(monta().gt('stock', 0)), ok(monta().or('stock.lte.0,stock.is.null'))]);
  return [...com, ...sem].slice(0, limite);
}
// ---------- Curva ABC ----------
// Faturamento por produto nas vendas confirmadas do período; A = até 80% do faturamento acumulado, B = até 95%, C = o resto.
async function telaCurvaABC() {
  app.innerHTML = `${secao('produtos', '#/produtos/abc')}
  <div class="linha"><div style="flex:0 1 220px"><label>Período</label><select id="per"><option value="30">Últimos 30 dias</option><option value="90" selected>Últimos 90 dias</option><option value="180">Últimos 6 meses</option><option value="365">Últimos 12 meses</option></select></div>
    <div style="flex:0 1 220px"><label>Mostrar</label><select id="cls"><option value="">Todas as classes</option><option>A</option><option>B</option><option>C</option><option value="S">Sem venda (com estoque)</option></select></div>
    <div><label>Buscar</label><input id="busca" placeholder="Palavras-chave do produto"></div></div>
  <div class="acoes"><button class="btn azul" id="relatorio">📄 Gerar relatório (PDF)</button></div>
  <div id="kpis" class="grade" style="margin-top:12px"></div>
  <p style="color:var(--muted);font-size:13px;margin:8px 0 0"><b>A</b> = produtos que somam até 80% do faturamento (os mais importantes) · <b>B</b> = até 95% · <b>C</b> = os 5% finais · <b>Sem venda</b> = têm estoque mas não venderam no período.</p>
  <div class="tabela" style="margin-top:10px"><table><thead><tr><th>Classe</th><th>Código</th><th>Produto</th><th class="num">Qtd vendida</th><th class="num">Faturamento</th><th class="num esconde-cel">% do total</th><th class="num esconde-cel">% acumulado</th><th class="num">Estoque</th></tr></thead><tbody id="lista"></tbody></table></div>`;
  let linhas = [], resumo = {};
  const carregar = async () => {
    const ini = new Date(Date.now() - Number($('#per').value) * 864e5).toLocaleDateString('sv-SE');
    const [its, prods] = await Promise.all([
      ok(sb.from('sale_items').select('product_id,code,description,brand,quantity,total,sales!inner(date,status)').eq('sales.status', 'confirmada').gte('sales.date', ini).limit(20000)),
      ok(sb.from('products').select('id,code,description,brand,stock,price').limit(5000)),
    ]);
    const porProd = new Map();
    its.forEach((i) => { const k = i.product_id || 'cod:' + i.code; const x = porProd.get(k) || { id: i.product_id, code: i.code, description: i.description, brand: i.brand, qtd: 0, fat: 0 }; x.qtd += Number(i.quantity); x.fat += Number(i.total); porProd.set(k, x); });
    const total = [...porProd.values()].reduce((s, x) => s + x.fat, 0);
    let acum = 0;
    const vendidos = [...porProd.values()].sort((a, b) => b.fat - a.fat).map((x) => { const pct = total ? (x.fat / total) * 100 : 0; const antes = acum; acum += pct; const est = prods.find((p) => p.id === x.id); return { ...x, pct, acum, classe: antes < 80 ? 'A' : antes < 95 ? 'B' : 'C', stock: est ? est.stock : null }; });
    const semVenda = prods.filter((p) => Number(p.stock) > 0 && !porProd.has(p.id)).map((p) => ({ id: p.id, code: p.code, description: p.description, brand: p.brand, qtd: 0, fat: 0, pct: 0, acum: null, classe: 'S', stock: p.stock }));
    linhas = [...vendidos, ...semVenda];
    resumo = { total, A: vendidos.filter((x) => x.classe === 'A'), B: vendidos.filter((x) => x.classe === 'B'), C: vendidos.filter((x) => x.classe === 'C'), S: semVenda };
    const soma = (l) => l.reduce((s, x) => s + x.fat, 0);
    $('#kpis').innerHTML = ['A', 'B', 'C'].map((c) => `<div class="kpi"><small>Classe ${c} · ${resumo[c].length} produto(s)</small><strong>${brl(soma(resumo[c]))}</strong></div>`).join('') + `<div class="kpi"><small>Sem venda (com estoque)</small><strong>${resumo.S.length}</strong></div>`;
    desenhar();
  };
  const desenhar = () => {
    let l = linhas; const c = $('#cls').value; if (c) l = l.filter((x) => x.classe === c);
    const ps = semAcento(limpaBusca($('#busca').value)).split(/\s+/).filter(Boolean); if (ps.length) l = l.filter((x) => ps.every((p) => semAcento(`${x.code} ${x.description} ${x.brand || ''}`).includes(p)));
    $('#lista').innerHTML = l.slice(0, 600).map((x) => `<tr><td><span class="selo classe-${x.classe}">${x.classe === 'S' ? 'sem venda' : x.classe}</span></td><td>${esc(x.code)}</td><td>${esc(x.description)}<br><small style="color:var(--muted)">${esc(x.brand || '')}</small></td><td class="num">${String(x.qtd).replace('.', ',')}</td><td class="num"><b>${brl(x.fat)}</b></td><td class="num esconde-cel">${x.pct.toFixed(1).replace('.', ',')}%</td><td class="num esconde-cel">${x.acum == null ? '—' : x.acum.toFixed(1).replace('.', ',') + '%'}</td><td class="num">${x.stock ?? '—'}</td></tr>`).join('') || '<tr><td colspan="8" class="vazio">Nenhuma venda no período.</td></tr>';
  };
  $('#per').onchange = carregar; $('#cls').onchange = desenhar; let t; $('#busca').oninput = () => { clearTimeout(t); t = setTimeout(desenhar, 200); };
  $('#relatorio').onclick = () => pdfTabela('CURVA ABC', $('#per').selectedOptions[0].text + ($('#cls').value ? ' • ' + $('#cls').selectedOptions[0].text : ''),
    [['Faturamento', brl(resumo.total)], ['Classe A', `${resumo.A.length} prod.`], ['Classe B', `${resumo.B.length} prod.`], ['Classe C', `${resumo.C.length} prod.`]],
    ['Classe', 'Código', 'Produto', 'Qtd', 'Faturamento', '%', '% acum.', 'Estoque'],
    linhas.filter((x) => !$('#cls').value || x.classe === $('#cls').value).map((x) => [x.classe === 'S' ? 'Sem venda' : x.classe, x.code, x.description, String(x.qtd).replace('.', ','), brl(x.fat), x.pct.toFixed(1).replace('.', ',') + '%', x.acum == null ? '—' : x.acum.toFixed(1).replace('.', ',') + '%', String(x.stock ?? '—')]),
    { 0: { cellWidth: 16, fontStyle: 'bold' }, 1: { cellWidth: 14 }, 3: { cellWidth: 14, halign: 'right' }, 4: { cellWidth: 26, halign: 'right', fontStyle: 'bold' }, 5: { cellWidth: 14, halign: 'right' }, 6: { cellWidth: 16, halign: 'right' }, 7: { cellWidth: 16, halign: 'right' } }, 'Curva-ABC').catch(falhou);
  carregar();
}
// ---------- Saúde do cadastro e fichas dos produtos (15/12/2026) ----------
// Pedido do dono: "preencha todos automaticamente". O sistema completa o que dá sozinho e mostra o que falta, do produto que mais vende para o que menos vende.
// - FDS (FISPQ) e ficha técnica: biblioteca dos fabricantes (public.fds_biblioteca) casada pelo nome do produto e pela marca.
// - NCM, grupo, subgrupo e classe: copiados do produto cadastrado mais parecido (o usuário confere).
// - Código de barras: vem da nota de entrada e da contagem (código lido que não é de ninguém pergunta de qual produto é).
const FDS_MARCAS = { AZULIM: ['azulim'], START: ['start', 'start-pro'], STARTPRO: ['start-pro', 'start'], 'START PRO': ['start-pro', 'start'], ONLY: ['only'], TUFF: ['tuff'], VOREL: ['vorel'], ASSEPTGEL: ['asseptgel', 'gelalcool'], INDY: ['indy-cryl'], 'INDY STUDIO': ['indy-cryl'], 'INDY CRYL': ['indy-cryl'], 'FREE PET': ['free-pet'], MAXIMOOM: ['maximoom'], GELALCOOL: ['gelalcool', 'asseptgel'], PEDREX: ['pedrex'], GALENO: ['galeno'], POLYLAR: ['polylar'], ALUMIL: ['alumil'], AQUAPOOL: ['aquapool'] };
const FDS_FORA = new Set('de da do das dos com para e em sem a o un und unidade unidades kit c pct pacote cx caixa frasco galao refil sache bag gl fr bb'.split(' '));
const FDS_IGUAIS = { roupas: 'roupa', loucas: 'louca', pisos: 'piso', moveis: 'movel', vidros: 'vidro', perfumado: 'perfume', perfumes: 'perfume', concentrada: 'concentrado', liquida: 'liquido', aromatizante: 'aromatizador', desinfetantes: 'desinfetante' };
const FDS_NOMES = ['start', 'azulim', 'tuff', 'only', 'vorel', 'asseptgel', 'indy', 'cryl', 'free', 'pet'];
const fdsTokens = (s, marcas = []) => {
  let t = ' ' + semAcento(s).replace(/&/g, ' ').replace(/[-/]/g, ' ') + ' ';
  t = t.replace(/\d+([.,]\d+)?\s*(ml|l|lt|lts|litros?|g|gr|kg|kgs|mm|cm|m|un|und|fls|folhas|rolos?)\b/g, ' ').replace(/\bc\s*\/\s*\d+/g, ' ').replace(/\d+%?/g, ' ');
  for (const m of marcas) t = t.replace(new RegExp('\\b' + semAcento(m).replace(/-/g, ' ').replace(/[^a-z0-9 ]/g, '') + '\\b', 'g'), ' ');
  return [...new Set(t.split(/[^a-z]+/).filter((w) => w.length > 1 && !FDS_FORA.has(w)).map((w) => FDS_IGUAIS[w] || w.replace(/s$/, '')))];
};
// Melhor FDS e melhor ficha técnica do mesmo fabricante (nota de 0 a 1; aceita a partir de 0,55).
function fdsCasar(prod, biblio) {
  const slugs = FDS_MARCAS[String(prod.brand || '').toUpperCase().trim()]; if (!slugs) return {};
  const nomes = [prod.brand, ...slugs, ...FDS_NOMES];
  const tp = fdsTokens(prod.description, nomes); if (!tp.length) return {};
  const res = {};
  for (const tipo of ['fds', 'ficha']) {
    let best = null;
    for (const b of biblio) {
      if (b.tipo !== tipo || !slugs.includes(b.marca)) continue;
      const tb = b._t || (b._t = fdsTokens(b.produto, nomes)); if (!tb.length) continue;
      const comum = tp.filter((w) => tb.includes(w)).length; if (!comum) continue;
      const nota = (2 * comum / (tp.length + tb.length)) * 0.6 + (comum / tp.length) * 0.4 + (slugs[0] === b.marca ? 0.02 : 0);
      if (!best || nota > best.nota) best = { nota, b };
    }
    if (best && best.nota >= 0.55) res[tipo] = { url: best.b.url, produto: best.b.produto, nota: Math.round(best.nota * 100) / 100 };
  }
  return res;
}
let FDS_BIBLIO = null;
const fdsBiblioteca = async () => FDS_BIBLIO || (FDS_BIBLIO = await ok(sb.from('fds_biblioteca').select('marca,tipo,produto,url').limit(10000)));
// Liga FDS/ficha automaticamente nos produtos que ainda não têm. Devolve quantos documentos entraram.
async function fdsLigarAuto(prods) {
  if (!podeEditarProdutos()) return 0;
  prods = prods.filter((p) => FDS_MARCAS[String(p.brand || '').toUpperCase().trim()]); if (!prods.length) return 0;
  const biblio = await fdsBiblioteca();
  const ja = new Set(), novos = [];
  for (let i = 0; i < prods.length; i += 150) (await ok(sb.from('produto_documentos').select('product_id,tipo').in('tipo', ['fds', 'ficha']).in('product_id', prods.slice(i, i + 150).map((p) => p.id)))).forEach((d) => ja.add(d.product_id + d.tipo));
  for (const p of prods) {
    const r = fdsCasar(p, biblio);
    for (const tipo of ['fds', 'ficha']) if (r[tipo] && !ja.has(p.id + tipo)) novos.push({ product_id: p.id, tipo, titulo: (tipo === 'fds' ? 'FDS · ' : 'Ficha técnica · ') + r[tipo].produto, url: r[tipo].url, origem: 'automatica', nota: r[tipo].nota, criado_por: S.perfil?.full_name || null });
  }
  for (let i = 0; i < novos.length; i += 300) await ok(sb.from('produto_documentos').insert(novos.slice(i, i + 300)));
  return novos.length;
}
// Produto já cadastrado mais parecido (mesma marca vale mais): de onde vêm NCM, grupo, subgrupo e classe sugeridos.
function produtoParecido(desc, marca, prods, campo) {
  const tp = fdsTokens(desc); if (!tp.length) return null;
  let best = null;
  for (const p of prods) {
    if (campo && !String(p[campo] || '').trim()) continue;
    const tb = p._t || (p._t = fdsTokens(p.description)); if (!tb.length) continue;
    const comum = tp.filter((w) => tb.includes(w)).length; if (!comum) continue;
    // A primeira palavra (o tipo do produto: detergente, sabão, luva...) pesa mais.
    const nota = (2 * comum / (tp.length + tb.length)) + (tp[0] === tb[0] ? 0.3 : 0) + (marca && String(p.brand || '').toUpperCase() === String(marca).toUpperCase() ? 0.1 : 0);
    if (!best || nota > best.nota) best = { nota, p };
  }
  return best && best.nota >= 0.7 ? best.p : null;
}
const ehQuimico = (ncm) => { const n = soDig(ncm); return /^(28|29|33|34|38)/.test(n) || /^(2207|2208|2710|3808)/.test(n); };
let FOTOS_LISTA = null;
const fotosLista = async () => FOTOS_LISTA || (FOTOS_LISTA = new Set(await fetch('fotos/lista.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : [])).catch(() => [])));

// Consulta pública da Anvisa (saneantes) pelo número: registro (3.XXXX.XXXX) ou processo da notificação (25351.XXXXXX/AAAA-DD).
const anvisaUrl = (n) => { const d = soDig(n); return d.length >= 15 ? 'https://consultas.anvisa.gov.br/#/saneantes/produtos/q/?numeroProcesso=' + d : d.length >= 9 ? 'https://consultas.anvisa.gov.br/#/saneantes/produtos/q/?numeroRegistro=' + d : null; };
const DOC_TIPOS = { fds: 'FDS (FISPQ)', ficha: 'Ficha técnica', anvisa: 'Registro / notificação ANVISA', laudo: 'Laudo', outro: 'Outro' };
// Janela com os documentos do produto: abrir, adicionar link, enviar arquivo (PDF/foto), registro ANVISA com validade, apagar.
async function dialogoDocsProduto(p, depois) {
  const pode2 = podeEditarProdutos();
  const desenhar = async () => {
    const ds = await ok(sb.from('produto_documentos').select('*').eq('product_id', p.id).order('tipo').order('criado_em', { ascending: false }));
    const f = $('.fundo-dialogo:last-child #docsLista'); if (!f) return;
    f.innerHTML = ds.length ? ds.map((d) => `<div class="doc-linha"><div><b>${esc(DOC_TIPOS[d.tipo] || d.tipo)}</b>${d.origem === 'automatica' ? ' <span class="selo aberto" title="Achado pelo sistema na biblioteca do fabricante; confira">automático</span>' : ''}<br>
      <small>${(() => { const u = d.url || (d.tipo === 'anvisa' && d.numero ? anvisaUrl(d.numero) : null); return u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(d.titulo || 'abrir')}</a>` : esc(d.titulo || ''); })()}${d.numero ? ` · nº <b class="copiavel" title="Toque para copiar" data-copia="${esc(d.numero)}">${esc(d.numero)}</b>` : ''}${d.validade ? ` · validade ${dataBR(d.validade)}${d.validade < hoje() ? ' <b style="color:var(--red)">vencido</b>' : ''}` : ''}</small></div>
      ${pode2 ? `<button class="btn mini perigo" data-xd="${d.id}" title="Apagar">🗑</button>` : ''}</div>`).join('') : '<p class="vazio">Nenhum documento ainda.</p>';
    $$('[data-copia]', f).forEach((b) => (b.onclick = () => { navigator.clipboard?.writeText(b.dataset.copia).then(() => aviso('Número copiado: cole na busca da Anvisa se o link não abrir o produto.')).catch(() => {}); }));
    $$('[data-xd]', f).forEach((b) => (b.onclick = async () => { if (!await confirmar('Apagar este documento do produto?')) return; const d = ds.find((x) => x.id === b.dataset.xd); try { if (d.arquivo) await sb.storage.from('fichas').remove([d.arquivo]); await ok(sb.from('produto_documentos').delete().eq('id', d.id)); desenhar(); } catch (e) { falhou(e); } }));
  };
  await dialogo(`<h2 style="margin-top:0">Fichas e documentos</h2><p style="color:var(--muted);margin-top:0">${esc(p.code)} · ${esc(p.description)}${p.brand ? ' · ' + esc(p.brand) : ''}</p>
    <div id="docsLista"><p class="vazio">Carregando…</p></div>
    ${pode2 ? `<h3 style="margin:14px 0 4px">Adicionar</h3>
    <div class="linha"><div style="flex:0 1 220px"><label>Tipo</label><select id="dTipo">${Object.entries(DOC_TIPOS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div><div style="flex:0 1 180px"><label>Nº (ANVISA / laudo)</label><input id="dNum"></div><div style="flex:0 1 160px"><label>Validade</label><input id="dVal" type="date"></div></div>
    <div class="linha"><div><label>Link (site do fabricante)</label><input id="dUrl" placeholder="https://..."></div><div style="flex:0 1 auto;align-self:flex-end"><label class="btn" style="margin:0">📎 Enviar arquivo<input type="file" id="dArq" accept="application/pdf,image/jpeg,image/png" hidden></label></div></div>
    <div class="acoes" style="margin-top:6px"><button class="btn azul" id="dAdd">＋ Adicionar link</button><button class="btn" id="dAuto">🔎 Procurar na biblioteca</button></div>` : ''}`, 'Fechar', null, () => {
    const j = $('.fundo-dialogo:last-child'); $('.dialogo', j).classList.add('largo'); const c = $('#dCancela', j); if (c) c.remove();
    desenhar().catch(falhou);
    if (!pode2) return;
    const reg = (extra) => ({ product_id: p.id, tipo: $('#dTipo', j).value, numero: $('#dNum', j).value.trim() || null, validade: $('#dVal', j).value || null, origem: 'manual', criado_por: S.perfil?.full_name || null, ...extra });
    $('#dAdd', j).onclick = async () => {
      const u = $('#dUrl', j).value.trim(), tipo = $('#dTipo', j).value;
      if (u && !/^https?:\/\//i.test(u)) return aviso('O link precisa começar com http:// ou https://', true);
      if (!u && !$('#dNum', j).value.trim()) return aviso('Informe o link ou o número do registro.', true);
      try { await ok(sb.from('produto_documentos').insert(reg({ url: u || null, titulo: DOC_TIPOS[tipo] }))); $('#dUrl', j).value = ''; $('#dNum', j).value = ''; $('#dVal', j).value = ''; desenhar(); if (depois) depois(); } catch (e) { falhou(e); }
    };
    $('#dArq', j).onchange = async (ev) => {
      const arq = ev.target.files[0]; if (!arq) return;
      if (arq.size > 10 * 1024 * 1024) return aviso('Arquivo maior que 10 MB.', true);
      const ext = (arq.name.split('.').pop() || 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '');
      const caminho = `${p.code}/${$('#dTipo', j).value}-${Date.now()}.${ext}`;
      try {
        const { error } = await sb.storage.from('fichas').upload(caminho, arq, { contentType: arq.type, upsert: false }); if (error) throw error;
        const url = sb.storage.from('fichas').getPublicUrl(caminho).data.publicUrl;
        await ok(sb.from('produto_documentos').insert(reg({ url, arquivo: caminho, titulo: arq.name })));
        aviso('Arquivo enviado.'); desenhar(); if (depois) depois();
      } catch (e) { falhou(e); }
      ev.target.value = '';
    };
    $('#dAuto', j).onclick = async () => { try { const n = await fdsLigarAuto([p]); aviso(n ? `${n} documento(s) achado(s) na biblioteca do fabricante.` : 'Nada novo na biblioteca para este produto.'); desenhar(); if (depois) depois(); } catch (e) { falhou(e); } };
  });
}

async function telaSaudeCadastro() {
  if (!podeEditarProdutos()) { location.hash = '#/produtos'; return; }
  app.innerHTML = `${secao('produtos', '#/produtos/saude')}
  <p class="dica">O sistema completa sozinho o que consegue (fichas do fabricante, NCM e grupo de produtos parecidos, custo da planilha, código de barras pela nota e pela contagem) e mostra aqui o que ainda falta, <b>do produto que mais vende para o que menos vende</b>. Toque num número para filtrar. Custo, código de barras e NCM podem ser corrigidos direto na lista.</p>
  <div id="kpis" class="grade saude-kpis"></div>
  <div class="linha" style="margin-top:10px"><div><label>Buscar</label><input id="busca" placeholder="Palavras-chave do produto"></div></div>
  <div class="tabela" style="margin-top:8px"><table><thead><tr><th>Produto</th><th class="num">Vendeu (90 d)</th><th class="num">Custo</th><th>Cód. de barras</th><th>NCM</th><th>Fichas</th></tr></thead><tbody id="lista"><tr><td colspan="6" class="vazio">Carregando…</td></tr></tbody></table></div>
  <div id="form"></div>`;
  let ps = [], filtro = '', auto = '';
  const FALTAS = [
    ['custo', 'Sem custo', (p) => !(Number(p.cost) > 0)],
    ['ean', 'Sem código de barras', (p) => !String(p.ean || '').trim()],
    ['ncm', 'Sem NCM', (p) => soDig(p.ncm).length !== 8],
    ['foto', 'Sem foto', (p) => !FOTOS_LISTA.has(String(p.code))],
    ['fds', 'Químico sem FDS', (p) => ehQuimico(p.ncm) && !p.fds],
    ['ficha', 'Químico sem ficha técnica', (p) => ehQuimico(p.ncm) && !p.ficha],
  ];
  const carregar = async () => {
    await fotosLista();
    ps = await ok(sb.rpc('saude_cadastro'));
    // Automático: liga as fichas que a biblioteca já tem para quem ainda está sem (só a primeira vez que abre na sessão).
    if (!S.fdsAutoFeito) {
      S.fdsAutoFeito = true;
      try { const n = await fdsLigarAuto(ps.filter((p) => !p.fds || !p.ficha)); if (n) { auto = `🔎 ${n} ficha(s) do fabricante ligada(s) agora automaticamente.`; ps = await ok(sb.rpc('saude_cadastro')); } } catch (e) { console.warn(e); }
    }
    desenhar();
  };
  const desenhar = () => {
    $('#kpis').innerHTML = (auto ? `<p class="dica" style="grid-column:1/-1;margin:0">${auto}</p>` : '') + FALTAS.map(([k, rot, fn]) => `<button type="button" class="kpi ${filtro === k ? 'ativo' : ''}" data-f="${k}"><small>${rot}</small><strong>${ps.filter(fn).length}</strong></button>`).join('')
      + `<button type="button" class="kpi ${!filtro ? 'ativo' : ''}" data-f=""><small>Ativos</small><strong>${ps.length}</strong></button>`;
    $$('#kpis [data-f]').forEach((b) => (b.onclick = () => { filtro = b.dataset.f; desenhar(); }));
    let l = filtro ? ps.filter(FALTAS.find((x) => x[0] === filtro)[2]) : ps.filter((p) => FALTAS.some((x) => x[2](p)));
    const pal = semAcento(limpaBusca($('#busca').value)).split(/\s+/).filter(Boolean); if (pal.length) l = l.filter((p) => pal.every((w) => semAcento(`${p.code} ${p.description} ${p.brand || ''} ${p.ean || ''}`).includes(w)));
    const falta = (p) => FALTAS.filter((x) => x[2](p)).map((x) => x[1].replace(/^Sem /, '').replace('Químico sem ', '')).join(', ');
    $('#lista').innerHTML = l.slice(0, 300).map((p) => `<tr data-id="${p.id}"><td><a href="#" data-ed="${p.id}"><b>${esc(p.description)}</b></a><br><small style="color:var(--muted)">${esc(p.code)}${p.brand ? ' · ' + esc(p.brand) : ''} · falta: ${esc(falta(p)) || '—'}</small></td>
      <td class="num">${Number(p.vendido) ? String(p.vendido).replace('.', ',') + ` <small style="color:var(--muted)">${brl(p.faturado)}</small>` : Number(p.orcado) ? `<small>${p.orcado} orç.</small>` : '—'}</td>
      <td class="num"><input data-c="cost" inputmode="decimal" value="${Number(p.cost) > 0 ? String(p.cost).replace('.', ',') : ''}" placeholder="custo" style="width:80px"></td>
      <td><input data-c="ean" inputmode="numeric" value="${esc(p.ean || '')}" placeholder="EAN" style="width:130px"></td>
      <td><input data-c="ncm" inputmode="numeric" maxlength="8" value="${esc(p.ncm || '')}" placeholder="NCM" style="width:104px"></td>
      <td><button class="btn mini txt doc-bt" data-docs="${p.id}" title="Fichas e documentos"><span class="${p.fds ? 'tem' : ''}">FDS</span><span class="${p.ficha ? 'tem' : ''}">Ficha</span></button></td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Nada faltando aqui. 🎉</td></tr>';
    if (l.length > 300) $('#lista').insertAdjacentHTML('beforeend', `<tr><td colspan="6" class="vazio">Mostrando os 300 que mais vendem de ${l.length}. Use a busca para achar os outros.</td></tr>`);
    $$('#lista [data-c]').forEach((i) => (i.onchange = async () => {
      const p = ps.find((x) => x.id === i.closest('tr').dataset.id), c = i.dataset.c; let v;
      if (c === 'cost') { v = i.value.trim() ? num(i.value) : null; if (v != null && !(v > 0)) return aviso('Custo inválido.', true); }
      if (c === 'ean') { v = soDig(i.value) || null; if (v && (v.length < 8 || v.length > 14)) return aviso('Código de barras precisa ter de 8 a 14 números.', true); }
      if (c === 'ncm') { v = soDig(i.value) || null; if (v && v.length !== 8) return aviso('O NCM precisa ter 8 números.', true); }
      try {
        if (c === 'ean' && v && !p.ean) await ok(sb.rpc('produto_vincular_codigo', { p_product: p.id, p_codigo: v }));
        else await ok(sb.from('products').update({ [c]: v, updated_at: new Date().toISOString() }).eq('id', p.id));
        p[c] = v; i.classList.add('salvo'); setTimeout(() => i.classList.remove('salvo'), 1200); desenhar();
      } catch (e) { falhou(e); }
    }));
    $$('#lista [data-docs]').forEach((b) => (b.onclick = () => { const p = ps.find((x) => x.id === b.dataset.docs); dialogoDocsProduto(p, () => { S.saudeSujo = true; }).then(async () => { if (S.saudeSujo) { S.saudeSujo = false; ps = await ok(sb.rpc('saude_cadastro')); desenhar(); } }); }));
    $$('#lista [data-ed]').forEach((a) => (a.onclick = async (e) => { e.preventDefault(); try { const p = await ok(sb.from('products').select('*').eq('id', a.dataset.ed).single()); await formProduto(p, () => carregar().catch(falhou)); } catch (er) { falhou(er); } }));
  };
  let t; $('#busca').oninput = () => { clearTimeout(t); t = setTimeout(desenhar, 200); };
  carregar().catch(falhou);
}
// Contagem: código de barras desconhecido. Busca pelo nome e devolve o produto escolhido (ou null).
function escolherProdutoCodigo(cod, prods) {
  let escolha = null;
  return dialogo(`<h2 style="margin-top:0">Código ${esc(cod)} sem produto</h2><p style="margin-top:0">Esse código de barras ainda não está em nenhum produto. <b>De qual produto ele é?</b> O código fica gravado no cadastro e a leitura já conta.</p>
    <input id="dBusca" placeholder="Digite o nome do produto"><div class="cont-escolha" id="dRes" style="margin-top:8px"></div>`, 'Escolher', () => escolha, () => {
    const f = $('.fundo-dialogo:last-child'); $('#dOk', f).hidden = true;
    const buscar = () => {
      const ps = semAcento(limpaBusca($('#dBusca', f).value)).split(/\s+/).filter(Boolean);
      const l = ps.length ? prods.filter((p) => p.active !== false && ps.every((w) => semAcento(`${p.code} ${p.description} ${p.brand || ''}`).includes(w))).slice(0, 30) : [];
      $('#dRes', f).innerHTML = l.map((p) => `<button class="btn" data-pp="${p.id}"><b>${esc(p.description)}</b><small>${esc(p.code)}${p.brand ? ' · ' + esc(p.brand) : ''}${p.ean ? ' · já tem ' + esc(p.ean) : ''}</small></button>`).join('') || (ps.length ? '<p class="vazio">Nenhum produto com esse nome.</p>' : '');
      $$('[data-pp]', f).forEach((b) => (b.onclick = () => { escolha = prods.find((p) => p.id === b.dataset.pp); $('#dOk', f).click(); }));
    };
    let t; $('#dBusca', f).oninput = () => { clearTimeout(t); t = setTimeout(buscar, 150); }; setTimeout(() => $('#dBusca', f).focus(), 30);
  });
}
// ---------- Próximos do vencimento ----------
// Lotes que entraram pelas notas fiscais, com validade, de produtos que ainda têm estoque.
async function telaValidade() {
  if (!ehAdmin()) { app.innerHTML = '<p class="vazio">Acesso restrito ao administrador.</p>'; return; }
  app.innerHTML = `${secao('produtos', '#/produtos/validade')}
  <div class="linha"><div style="flex:0 1 240px"><label>Mostrar</label><select id="prazo"><option value="0">Já vencidos</option><option value="30">Vencem em até 30 dias</option><option value="60" selected>Vencem em até 60 dias</option><option value="90">Vencem em até 90 dias</option><option value="180">Vencem em até 6 meses</option><option value="9999">Todos com validade</option></select></div>
    <div><label>Buscar</label><input id="busca" placeholder="Palavras-chave do produto ou lote"></div></div>
  <div class="acoes"><button class="btn azul" id="relatorio">📄 Gerar relatório (PDF)</button></div>
  <div id="kpis" class="grade" style="margin-top:12px"></div>
  <p style="color:var(--muted);font-size:13px;margin:8px 0 0">A validade vem do lote informado na <b>entrada da nota fiscal</b>. Só aparecem produtos com estoque. O sistema ainda não sabe de qual lote saiu cada venda; use a lista para priorizar a venda dos lotes mais antigos.</p>
  <div class="tabela" style="margin-top:10px"><table><thead><tr><th>Validade</th><th>Situação</th><th>Produto</th><th>Lote</th><th class="num esconde-cel">Entrou</th><th class="num">Estoque atual</th><th class="esconde-cel">NF / fornecedor</th></tr></thead><tbody id="lista"></tbody></table></div>`;
  let linhas = [];
  const carregar = async () => {
    const dias = Number($('#prazo').value), lim = new Date(Date.now() + dias * 864e5).toLocaleDateString('sv-SE');
    let q = sb.from('purchase_items').select('lot,expiry,stock_added,quantity,products!inner(id,code,description,brand,stock),purchase_invoices(number,supplier_name)').not('expiry', 'is', null).gt('products.stock', 0).order('expiry').limit(3000);
    q = dias === 0 ? q.lt('expiry', hoje()) : q.lte('expiry', lim);
    linhas = await ok(q);
    const venc = linhas.filter((l) => diasAtraso(l.expiry) > 0), em30 = linhas.filter((l) => diasAtraso(l.expiry) <= 0 && diasAtraso(l.expiry) > -30);
    $('#kpis').innerHTML = `<div class="kpi"><small>Lotes na lista</small><strong>${linhas.length}</strong></div><div class="kpi"><small>Já vencidos</small><strong style="color:var(--red)">${venc.length}</strong></div><div class="kpi"><small>Vencem em até 30 dias</small><strong style="color:#b07800">${em30.length}</strong></div>`;
    desenhar();
  };
  const situacao = (l) => { const d = diasAtraso(l.expiry); return d > 0 ? `Vencido há ${d} ${d === 1 ? 'dia' : 'dias'}` : d === 0 ? 'Vence hoje' : `Vence em ${-d} ${d === -1 ? 'dia' : 'dias'}`; };
  const desenhar = () => {
    let l = linhas; const ps = semAcento(limpaBusca($('#busca').value)).split(/\s+/).filter(Boolean);
    if (ps.length) l = l.filter((x) => ps.every((p) => semAcento(`${x.products.code} ${x.products.description} ${x.lot || ''}`).includes(p)));
    $('#lista').innerHTML = l.map((x) => { const d = diasAtraso(x.expiry); return `<tr><td><b>${dataBR(x.expiry)}</b></td><td><span class="selo ${d > 0 ? 'vencido' : d > -30 ? 'aviso-venc' : 'aberto'}">${situacao(x)}</span></td><td>${esc(x.products.code)} · ${esc(x.products.description)}<br><small style="color:var(--muted)">${esc(x.products.brand || '')}</small></td><td>${esc(x.lot || '—')}</td><td class="num esconde-cel">${x.stock_added}</td><td class="num"><b>${x.products.stock}</b></td><td class="esconde-cel"><small>${x.purchase_invoices ? 'NF ' + esc(x.purchase_invoices.number || '') + ' · ' + esc(x.purchase_invoices.supplier_name || '') : ''}</small></td></tr>`; }).join('') || '<tr><td colspan="7" class="vazio">Nenhum lote neste prazo. 🎉</td></tr>';
  };
  $('#prazo').onchange = carregar; let t; $('#busca').oninput = () => { clearTimeout(t); t = setTimeout(desenhar, 200); };
  $('#relatorio').onclick = () => pdfTabela('PRÓXIMOS DO VENCIMENTO', $('#prazo').selectedOptions[0].text, [['Lotes', String(linhas.length)], ['Já vencidos', String(linhas.filter((l) => diasAtraso(l.expiry) > 0).length)]],
    ['Validade', 'Situação', 'Código', 'Produto', 'Lote', 'Estoque'], linhas.map((x) => [dataBR(x.expiry), situacao(x), x.products.code, x.products.description, x.lot || '—', String(x.products.stock)]),
    { 0: { cellWidth: 20, fontStyle: 'bold' }, 1: { cellWidth: 30 }, 2: { cellWidth: 14 }, 4: { cellWidth: 24 }, 5: { cellWidth: 18, halign: 'right' } }, 'Vencimentos').catch(falhou);
  carregar();
}
// ---------- Lucro real (pedido do dono, 14/12/2026; script 69) ----------
// Receita = valor dos itens já com desconto (sem frete). Custo = custo dos lotes que saíram na venda; a parte sem lote usa o
// custo do cadastro (marcada como estimada). Bonificação entra só com o custo. Vendas devolvidas ou canceladas não entram.
const pctBR = (v) => (isFinite(v) ? (v * 100).toFixed(1).replace('.', ',') + '%' : '—');
async function telaLucro() {
  if (!ehAdmin()) { app.innerHTML = '<p class="vazio">Acesso restrito ao administrador.</p>'; return; }
  const mesAtual = hoje().slice(0, 7);
  app.innerHTML = `${abasFinanceiro('lucro')}
  <div class="linha"><div style="flex:0 1 200px"><label>Mês</label><input id="mes" type="month" value="${mesAtual}"></div>
    <div style="flex:0 1 220px"><label>Ver por</label><select id="por" data-nao-suja><option value="venda">Venda</option><option value="cliente">Cliente</option><option value="vendedor">Vendedor</option><option value="produto">Produto</option></select></div>
    <div><label>Buscar</label><input id="busca" placeholder="Cliente, produto, vendedor ou nº"></div></div>
  <p class="dica" style="margin-top:6px">Lucro bruto da mercadoria: valor vendido (com desconto, sem frete) menos o custo <b>dos lotes que saíram</b> em cada venda. Quando não há lote, usa o custo do cadastro (marcado com <b>≈</b>). Bonificação entra só com o custo. Frete, comissão e despesas não estão descontados aqui.</p>
  <div id="kpis" class="grade" style="margin-top:10px"></div>
  <div class="acoes"><button class="btn azul" id="pdf">📄 Relatório (PDF)</button></div>
  <div id="lucro" style="margin-top:8px"></div>`;
  let L = [], mesCarregado = '', comissao = {};
  const carregar = async () => {
    const m = $('#mes').value || mesAtual, [a, b] = mesRange(m);
    const [its, ps] = await Promise.all([ok(sb.rpc('lucro_itens', { p_ini: a, p_fim: b })), ok(sb.from('profiles').select('full_name,comissao_pct'))]);
    L = its || []; mesCarregado = m; comissao = Object.fromEntries((ps || []).map((p) => [p.full_name, Number(p.comissao_pct) || 0]));
    desenhar();
  };
  const agrupar = (por) => {
    const g = {};
    L.forEach((i) => {
      const k = por === 'venda' ? i.sale_id : por === 'cliente' ? (i.cliente_codigo || i.cliente || '—') : por === 'vendedor' ? (i.vendedor || '—') : (i.product_id || i.codigo || i.descricao);
      const x = (g[k] = g[k] || { k, numero: i.numero, data: i.data, sale_id: i.sale_id, cliente: i.cliente, codigo: por === 'produto' ? i.codigo : i.cliente_codigo, vendedor: i.vendedor, descricao: i.descricao, marca: i.marca, unidade: i.unidade, bonif: i.bonificacao, receita: 0, custo: 0, qtd: 0, est: false, sem: false, vendas: new Set() });
      x.receita += Number(i.receita) || 0; x.custo += Number(i.custo) || 0; x.qtd += Number(i.qtd) || 0; x.est = x.est || i.estimado; x.sem = x.sem || i.sem_custo; x.vendas.add(i.sale_id);
    });
    return Object.values(g).map((x) => ({ ...x, lucro: x.receita - x.custo, margem: x.receita ? (x.receita - x.custo) / x.receita : NaN, n: x.vendas.size }));
  };
  const nome = (x, por) => (por === 'venda' ? `Venda #${x.numero}${x.bonif ? ' 🎁' : ''}` : por === 'cliente' ? x.cliente || '—' : por === 'vendedor' ? x.vendedor : x.descricao);
  const filtrar = (G, por) => {
    const ps = semAcento(limpaBusca($('#busca').value)).split(/\s+/).filter(Boolean);
    return ps.length ? G.filter((x) => ps.every((w) => semAcento(`${x.numero || ''} ${x.cliente || ''} ${x.vendedor || ''} ${x.descricao || ''} ${x.codigo || ''} ${nome(x, por)}`).includes(w))) : G;
  };
  const corMargem = (x) => (x.lucro < 0 ? 'var(--red)' : x.margem < 0.1 ? '#b26a00' : 'var(--green-d)');
  const desenhar = () => {
    const por = $('#por').value;
    const vend = L.filter((i) => !i.bonificacao), bon = L.filter((i) => i.bonificacao);
    const rec = vend.reduce((s, i) => s + Number(i.receita), 0), cus = vend.reduce((s, i) => s + Number(i.custo), 0), cbon = bon.reduce((s, i) => s + Number(i.custo), 0);
    const nEst = L.filter((i) => i.estimado && !i.sem_custo).length, nSem = L.filter((i) => i.sem_custo).length;
    $('#kpis').innerHTML = `<div class="kpi"><small>Vendido (mercadoria)</small><strong>${brl(rec)}</strong></div><div class="kpi"><small>Custo da mercadoria</small><strong>${brl(cus)}</strong></div>
      <div class="kpi"><small>Lucro bruto</small><strong style="color:${rec - cus < 0 ? 'var(--red)' : 'var(--green-d)'}">${brl(rec - cus)}</strong></div><div class="kpi"><small>Margem</small><strong>${pctBR(rec ? (rec - cus) / rec : NaN)}</strong></div>
      ${cbon ? `<div class="kpi"><small>Bonificações (custo)</small><strong style="color:var(--red)">${brl(cbon)}</strong></div>` : ''}`;
    let G = filtrar(agrupar(por), por);
    G.sort(por === 'venda' ? (a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : Number(b.numero) - Number(a.numero)) : (a, b) => b.lucro - a.lucro);
    const avisoCusto = nSem || nEst ? `<p class="dica">${nSem ? `⚠️ <b>${nSem}</b> item(ns) sem custo nenhum (lucro desses itens está superestimado: cadastre o custo do produto). ` : ''}${nEst ? `≈ ${nEst} item(ns) com custo do cadastro (venda sem lote registrado).` : ''}</p>` : '';
    const cab = por === 'venda' ? '<th>Venda</th><th>Cliente</th><th class="esconde-cel">Vendedor</th>' : por === 'cliente' ? '<th>Cliente</th><th class="num">Vendas</th>' : por === 'vendedor' ? '<th>Vendedor</th><th class="num">Vendas</th>' : '<th>Produto</th><th class="num">Qtd</th>';
    const col1 = (x) => por === 'venda' ? `<td><b>#${esc(x.numero)}</b>${x.bonif ? ' <span class="selo">🎁 bonificação</span>' : ''}<br><small style="color:var(--muted)">${dataBR(x.data)}</small></td><td>${esc(x.cliente || '')}</td><td class="esconde-cel">${esc(x.vendedor || '')}</td>`
      : por === 'produto' ? `<td>${esc(x.descricao)}<br><small style="color:var(--muted)">${esc(x.codigo || '')}${x.marca ? ' · ' + esc(x.marca) : ''}</small></td><td class="num">${fq(x.qtd)} <small>${esc(x.unidade || '')}</small></td>`
      : `<td><b>${esc(nome(x, por))}</b>${por === 'vendedor' && comissao[x.vendedor] ? `<br><small style="color:var(--muted)">comissão ${String(comissao[x.vendedor]).replace('.', ',')}% ≈ ${brl(x.receita * comissao[x.vendedor] / 100)} · fica ${brl(x.lucro - x.receita * comissao[x.vendedor] / 100)}</small>` : ''}</td><td class="num">${x.n}</td>`;
    $('#lucro').innerHTML = `${avisoCusto}<div class="tabela"><table><thead><tr>${cab}<th class="num">Vendido</th><th class="num esconde-cel">Custo</th><th class="num">Lucro</th><th class="num">Margem</th></tr></thead><tbody>
      ${G.map((x) => `<tr${por === 'venda' ? ` class="clica" data-venda="${x.sale_id}"` : ''}>${col1(x)}<td class="num">${brl(x.receita)}</td><td class="num esconde-cel">${x.sem ? '⚠️ ' : x.est ? '≈ ' : ''}${brl(x.custo)}</td>
        <td class="num"><b style="color:${corMargem(x)}">${brl(x.lucro)}</b></td><td class="num" style="color:${corMargem(x)}">${pctBR(x.margem)}</td></tr>`).join('') || `<tr><td colspan="7" class="vazio">Nenhuma venda confirmada neste mês.</td></tr>`}</tbody></table></div>`;
    $$('#lucro [data-venda]').forEach((tr) => (tr.onclick = () => { location.hash = '#/venda/' + tr.dataset.venda; }));
  };
  $('#mes').onchange = () => carregar().catch(falhou); $('#por').onchange = desenhar; let tb; $('#busca').oninput = () => { clearTimeout(tb); tb = setTimeout(desenhar, 200); };
  $('#pdf').onclick = () => {
    const por = $('#por').value, G = filtrar(agrupar(por), por).sort((a, b) => b.lucro - a.lucro);
    const vend = L.filter((i) => !i.bonificacao), rec = vend.reduce((s, i) => s + Number(i.receita), 0), cus = vend.reduce((s, i) => s + Number(i.custo), 0);
    const nomeMes = new Date(Number(mesCarregado.slice(0, 4)), Number(mesCarregado.slice(5, 7)) - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    pdfTabela('LUCRO REAL', `${nomeMes} · por ${$('#por').selectedOptions[0].text.toLowerCase()}`, [['Vendido', brl(rec)], ['Custo', brl(cus)], ['Lucro bruto', brl(rec - cus)], ['Margem', pctBR(rec ? (rec - cus) / rec : NaN)]],
      [por === 'venda' ? 'Venda' : $('#por').selectedOptions[0].text, por === 'venda' ? 'Cliente' : por === 'produto' ? 'Qtd' : 'Vendas', 'Vendido', 'Custo', 'Lucro', 'Margem'],
      G.map((x) => [por === 'venda' ? `#${x.numero} ${dataBR(x.data)}${x.bonif ? ' (bonif.)' : ''}` : nome(x, por), por === 'venda' ? x.cliente || '' : por === 'produto' ? fq(x.qtd) : String(x.n), brl(x.receita), (x.sem ? '! ' : x.est ? '~ ' : '') + brl(x.custo), brl(x.lucro), pctBR(x.margem)]),
      { 2: { halign: 'right', cellWidth: 24 }, 3: { halign: 'right', cellWidth: 24 }, 4: { halign: 'right', cellWidth: 24, fontStyle: 'bold' }, 5: { halign: 'right', cellWidth: 18 } }, 'Lucro-' + mesCarregado).catch(falhou);
  };
  carregar().catch(falhou);
}

// ---------- Contador e impostos do MEI (pedido do dono, 14/12/2026) ----------
// 1) Pacote do mês para o contador (ZIP: XML das notas, relatório mensal das receitas brutas e planilhas).
// 2) Espelho do DAS-MEI do mês e 3) espelho da declaração anual (DASN-SIMEI): o que deve aparecer no Portal do Empreendedor,
//    para conferir. Não é documento oficial: o DAS e a declaração saem só no PGMEI (sem código de barras aqui).
// 4) Imposto de Renda do dono: parte isenta e tributável do lucro (LC 123/2006, art. 14, §1º).
// O MEI não entrega DEFIS (é do Simples Nacional de ME/EPP); a declaração do MEI é a DASN-SIMEI.
// Configuração em company_settings.mei_config: atividade (comercio | servicos | ambos), salario_minimo { ano: valor }, empregado.
const PGMEI = 'https://www8.receita.fazenda.gov.br/SimplesNacional/Aplicacoes/ATSPO/pgmei.app/Identificacao';
const DASN_URL = 'https://www8.receita.fazenda.gov.br/SimplesNacional/Aplicacoes/ATSPO/dasnsimei.app/Identificacao';
const SM_PADRAO = { 2025: 1518, 2026: 1621 };
const RETIRADA = 'Retirada do dono (pessoal)';
// Tabela anual do IRPF (Receita Federal): [até, alíquota, parcela a deduzir], limite do desconto simplificado (20%) e se vale a redução da Lei 15.270/2025.
const IRPF_TAB = {
  2025: { faixas: [[28467.2, 0, 0], [33919.8, 0.075, 2135.04], [45012.6, 0.15, 4679.03], [55976.16, 0.225, 8054.97], [Infinity, 0.275, 10853.78]], simp: 16754.34 },
  2026: { faixas: [[29145.6, 0, 0], [33919.8, 0.075, 2185.92], [45012.6, 0.15, 4729.91], [55976.16, 0.225, 8105.85], [Infinity, 0.275, 10904.66]], simp: 17640, red: true },
};
// IR anual estimado de quem só tem esse rendimento tributável, no desconto simplificado.
function irpfAnual(ano, rend) {
  const anos = Object.keys(IRPF_TAB).map(Number), anoT = IRPF_TAB[ano] ? ano : (ano > Math.max(...anos) ? Math.max(...anos) : Math.min(...anos)), t = IRPF_TAB[anoT];
  const desconto = r2(Math.min(rend * 0.2, t.simp)), base = r2(Math.max(0, rend - desconto));
  const [, aliq, ded] = t.faixas.find(([ate]) => base <= ate), bruto = r2(Math.max(0, base * aliq - ded));
  const reducao = !t.red ? 0 : r2(rend <= 60000 ? bruto : rend <= 88200 ? Math.min(bruto, Math.max(0, 8429.73 - 0.095575 * rend)) : 0);
  return { anoT, t, desconto, base, aliq, bruto, reducao, imposto: r2(Math.max(0, bruto - reducao)) };
}
const ATIV_TXT = { comercio: 'Comércio e indústria (ICMS)', servicos: 'Prestação de serviços (ISS)', ambos: 'Comércio e serviços (ICMS e ISS)' };
// Valor do DAS-MEI de um ano: 5% do salário mínimo (INSS) + R$ 1 de ICMS (comércio) + R$ 5 de ISS (serviços).
function dasMei(cfg, ano) {
  const sm = Number((cfg.salario_minimo || {})[ano] || SM_PADRAO[ano] || 0), at = cfg.atividade || 'comercio';
  const inss = r2(sm * 0.05), icms = at !== 'servicos' ? 1 : 0, iss = at !== 'comercio' ? 5 : 0;
  return { sm, inss, icms, iss, total: r2(inss + icms + iss), at };
}
const csvCel = (v) => { const s = typeof v === 'number' ? String(v).replace('.', ',') : String(v ?? ''); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const csv = (cab, linhas) => new TextEncoder().encode('﻿' + [cab, ...linhas].map((l) => l.map(csvCel).join(';')).join('\r\n'));
// Espelho em PDF: cabeçalho da empresa, faixa "não é documento oficial", campos como no portal e marca d'água.
async function pdfEspelho(titulo, subtitulo, faixa, secoes, rodapeTxt, arquivo) {
  const c = S.empresa || {}; const { jsPDF } = window.jspdf; const pdf = new jsPDF({ unit: 'mm', format: 'a4' }); const logo = await carregarLogo();
  const M = 12, NAVY = [3, 35, 68], TINTA = [13, 42, 74], LINHA = [223, 231, 240];
  cabecalhoPdf(pdf, c, logo, titulo, subtitulo, 'Gerado em ' + new Date().toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).slice(0, 17).replace(',', ' às'));
  pdf.setFillColor(253, 236, 234); pdf.setDrawColor(214, 69, 69); pdf.roundedRect(M, 46, 186, 13, 2, 2, 'FD');
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(8.6); pdf.setTextColor(170, 30, 30); pdf.text(pdf.splitTextToSize(faixa, 180), M + 3, 51);
  let y = 64;
  for (const [nome, linhas] of secoes) {
    pdf.autoTable({ startY: y, margin: { left: M, right: M, top: 20, bottom: 22 }, theme: 'plain', head: [[{ content: nome, colSpan: 2 }]], body: linhas,
      styles: { font: 'helvetica', fontSize: 9, cellPadding: 2.2, textColor: TINTA, lineColor: LINHA, lineWidth: { bottom: 0.2 }, valign: 'middle' },
      headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8.5 }, columnStyles: { 1: { halign: 'right', cellWidth: 52, fontStyle: 'bold' } } });
    y = pdf.lastAutoTable.finalY + 6;
  }
  if (rodapeTxt) { pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8); pdf.setTextColor(96, 114, 138); const ls = pdf.splitTextToSize(rodapeTxt, 186); if (y + ls.length * 3.8 > 270) { pdf.addPage(); y = 24; } pdf.text(ls, M, y); }
  const n = pdf.getNumberOfPages();
  for (let p = 1; p <= n; p++) { pdf.setPage(p); pdf.saveGraphicsState(); pdf.setGState(new pdf.GState({ opacity: 0.07 })); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(70); pdf.setTextColor(214, 69, 69); pdf.text('ESPELHO', 105, 190, { align: 'center', angle: 35 }); pdf.restoreGraphicsState(); }
  rodapePdf(pdf, c); pdf.save(`${arquivo}.pdf`);
}

async function telaContabil() {
  if (!ehAdmin()) { app.innerHTML = '<p class="vazio">Acesso restrito ao administrador.</p>'; return; }
  const h = hoje(), anoAtual = Number(h.slice(0, 4));
  const mesAnt = (() => { const d = new Date(h + 'T12:00:00'); d.setMonth(d.getMonth() - 1); return d.toLocaleDateString('sv-SE').slice(0, 7); })();
  app.innerHTML = `${abasFinanceiro('contabil')}
  <div class="atalhos cont-abas"><a href="#" data-aba="pacote" class="ativo">📦 <span>Pacote do mês para o contador</span></a><a href="#" data-aba="das">🧾 <span>DAS-MEI do mês</span></a><a href="#" data-aba="dasn">📋 <span>Declaração anual (DASN-SIMEI)</span></a><a href="#" data-aba="ir">👤 <span>Imposto de Renda do dono</span></a></div>
  <div class="acoes" style="margin-top:0"><button class="btn" id="cfgMei">⚙️ Atividade, salário mínimo e empregado</button></div>
  <div id="cont" style="margin-top:10px"></div>`;
  let cfg = (await ok(sb.from('company_settings').select('mei_config').eq('id', 1).single())).mei_config || {};
  const emp = S.empresa || {}, cnpj = emp.cnpj || '69.959.700/0001-04', razao = emp.name || 'HIGIVARO';
  const abertura = cfg.abertura || null;
  const anos = []; for (let a = anoAtual; a >= Math.min(abertura ? Number(abertura.slice(0, 4)) : anoAtual, anoAtual); a--) anos.push(a);
  const meiAno = {}; const fatAno = async (ano) => (meiAno[ano] = meiAno[ano] || await ok(sb.rpc('mei_faturamento', { p_ano: ano })));
  const dicaCfg = () => (!cfg.atividade ? `<p class="dica">⚠️ Confira a <b>atividade</b> do MEI (botão ⚙️ acima): o valor do DAS depende dela. Está como "${ATIV_TXT.comercio}". O valor certo aparece no PGMEI e no seu CCMEI.</p>` : '');
  let aba = 'pacote';

  // ---- 1) Pacote do mês para o contador ----
  const pacote = () => {
    $('#cont').innerHTML = `<div class="card"><h2 style="margin-top:0">📦 Pacote do mês para o contador</h2>
      <div class="linha"><div style="flex:0 1 200px"><label>Mês</label><input id="pMes" data-nao-suja type="month" value="${mesAnt}" max="${h.slice(0, 7)}"></div></div>
      <p style="margin:8px 0">Um arquivo ZIP com tudo do mês, para você mandar ao contador:</p>
      <ul class="cont-lista"><li>XML das <b>NF-e emitidas</b> (e o XML do cancelamento das canceladas)</li><li>XML das <b>NFS-e</b> de serviço</li><li>XML das <b>notas de compra</b> (entradas lançadas por XML)</li>
        <li><b>Relatório mensal das receitas brutas</b> (PDF, obrigatório do MEI)</li><li>Planilhas: vendas, despesas, compras e retiradas do dono</li><li>LEIA-ME com o resumo do mês e o que falta</li></ul>
      <div class="acoes"><button class="btn pri" id="pGerar">⬇ Gerar o pacote (ZIP)</button></div><div id="pRes"></div>
      <p class="dica">Só entram notas de <b>produção</b> (as de teste ficam de fora). Nota de compra lançada por PDF ou foto não tem XML: ela vai listada na planilha de compras para você pedir o XML ao fornecedor.</p></div>`;
    $('#pGerar').onclick = async (ev) => {
      const b = ev.target; b.disabled = true;
      try { $('#pRes').innerHTML = await carregando('Montando o pacote do mês…', () => gerarPacote($('#pMes').value || mesAnt)); } catch (e) { falhou(e); }
      b.disabled = false;
    };
  };
  const gerarPacote = async (m) => {
    const [a, b] = mesRange(m), ano = Number(m.slice(0, 4)), mes = Number(m.slice(5, 7)), ref = `${m.slice(5, 7)}/${ano}`, tag = `${ano}-${m.slice(5, 7)}`;
    const iniUtc = new Date(a + 'T00:00:00-03:00').toISOString(), fimUtc = new Date(b + 'T23:59:59-03:00').toISOString();
    const [nfs, ents, vendas, desp, d] = await Promise.all([
      ok(sb.from('nfe').select('modelo,numero,serie,chave,status,valor,cliente,emitida_em,xml,xml_cancelamento,cancelada_em').eq('ambiente', '1').in('status', ['autorizada', 'cancelada']).gte('emitida_em', iniUtc).lte('emitida_em', fimUtc).order('emitida_em').limit(3000)),
      ok(sb.from('purchase_invoices').select('access_key,number,series,issue_date,supplier_name,supplier_cnpj,total,source,xml').gte('issue_date', a).lte('issue_date', b).order('issue_date').limit(2000)),
      ok(sb.from('sales').select('number,date,client_name,client_doc,total,payment_method,payment_status,bonificacao,status').gte('date', a).lte('date', b).order('date').limit(5000)),
      ok(sb.from('expenses').select('description,category,supplier,amount,status,due_date,paid_at').or(`and(due_date.gte.${a},due_date.lte.${b}),and(paid_at.gte.${a},paid_at.lte.${b})`).order('due_date').limit(5000)),
      fatAno(ano),
    ]);
    const enc = (t) => new TextEncoder().encode(t), arqs = [], nomeNf = (n) => `${n.modelo === 'nfse' ? 'NFS-e' : 'NF-e'} ${n.numero || ''}${n.chave ? ' - ' + n.chave : ''}`.trim();
    const nfe = nfs.filter((n) => n.modelo !== 'nfse'), nfse = nfs.filter((n) => n.modelo === 'nfse');
    nfe.forEach((n) => { if (n.xml) arqs.push({ nome: `NF-e emitidas/${n.status === 'cancelada' ? 'canceladas/' : ''}${nomeNf(n)}.xml`, bytes: enc(n.xml) }); if (n.xml_cancelamento) arqs.push({ nome: `NF-e emitidas/canceladas/${nomeNf(n)} - cancelamento.xml`, bytes: enc(n.xml_cancelamento) }); });
    nfse.forEach((n) => { if (n.xml) arqs.push({ nome: `NFS-e/${n.status === 'cancelada' ? 'canceladas/' : ''}${nomeNf(n)}.xml`, bytes: enc(n.xml) }); });
    const entComXml = ents.filter((x) => x.xml);
    entComXml.forEach((x) => arqs.push({ nome: `Notas de compra/NF ${x.number || ''} - ${String(x.supplier_name || '').replace(/[\\/:*?"<>|]/g, '').slice(0, 40)}${x.access_key ? ' - ' + x.access_key : ''}.xml`, bytes: enc(x.xml) }));
    const pdfRel = await pdfReceitasMes(d, mes, { blob: true });
    arqs.push({ nome: `Relatorio mensal das receitas brutas ${tag}.pdf`, bytes: new Uint8Array(await pdfRel.arrayBuffer()) });
    const vOk = vendas.filter((v) => v.status === 'confirmada');
    arqs.push({ nome: `Planilhas/Vendas ${tag}.csv`, bytes: csv(['Nº', 'Data', 'Cliente', 'CPF/CNPJ', 'Total', 'Forma', 'Pagamento', 'Bonificação'], vOk.map((v) => [v.number, dataBR(v.date), v.client_name, v.client_doc || '', Number(v.total), v.payment_method || '', v.payment_status || '', v.bonificacao ? 'sim' : ''])) });
    const dEmp = desp.filter((x) => x.category !== RETIRADA), dRet = desp.filter((x) => x.category === RETIRADA);
    arqs.push({ nome: `Planilhas/Despesas ${tag}.csv`, bytes: csv(['Descrição', 'Categoria', 'Fornecedor', 'Valor', 'Situação', 'Vencimento', 'Pago em'], dEmp.map((x) => [x.description, x.category || '', x.supplier || '', Number(x.amount), x.status, dataBR(x.due_date), dataBR(x.paid_at)])) });
    if (dRet.length) arqs.push({ nome: `Planilhas/Retiradas do dono ${tag}.csv`, bytes: csv(['Descrição', 'Valor', 'Situação', 'Data'], dRet.map((x) => [x.description, Number(x.amount), x.status, dataBR(x.paid_at || x.due_date)])) });
    arqs.push({ nome: `Planilhas/Compras (notas de entrada) ${tag}.csv`, bytes: csv(['Nº', 'Série', 'Emissão', 'Fornecedor', 'CNPJ', 'Total', 'Chave', 'XML no pacote'], ents.map((x) => [x.number || '', x.series || '', dataBR(x.issue_date), x.supplier_name || '', x.supplier_cnpj || '', Number(x.total || 0), x.access_key || '', x.xml ? 'sim' : 'NÃO (pedir ao fornecedor)'])) });
    const mm = d.meses[mes - 1] || {}, rev = Number(mm.com_nf || 0) + Number(mm.sem_nf || 0), sv = Number(mm.servicos || 0);
    const semXml = ents.filter((x) => !x.xml).length, das = dasMei(cfg, ano);
    const leia = [`PACOTE DO MÊS PARA O CONTADOR · ${razao} · CNPJ ${cnpj}`, `Competência: ${ref} · gerado em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Bahia' })}`, '',
      'RECEITA BRUTA DO MÊS (MEI)', `  Revenda com NF-e: ${brl(mm.com_nf)}`, `  Revenda sem NF: ${brl(mm.sem_nf)}`, `  Serviços (NFS-e): ${brl(sv)}`, `  Total: ${brl(rev + sv)}`, '',
      `NF-e emitidas: ${nfe.filter((n) => n.status === 'autorizada').length} autorizadas, ${nfe.filter((n) => n.status === 'cancelada').length} canceladas`, `NFS-e: ${nfse.length}`,
      `Notas de compra: ${ents.length} (${entComXml.length} com XML${semXml ? `, ${semXml} SEM XML: ver a planilha de compras` : ''})`,
      `Vendas confirmadas: ${vOk.length} · Despesas no mês: ${dEmp.length} · Retiradas do dono: ${dRet.length}`, '',
      `DAS-MEI desta competência: ${brl(das.total)} (INSS ${brl(das.inss)}${das.icms ? ` + ICMS ${brl(das.icms)}` : ''}${das.iss ? ` + ISS ${brl(das.iss)}` : ''}), vence em 20/${String(mes % 12 + 1).padStart(2, '0')}/${mes === 12 ? ano + 1 : ano}.`, '',
      'Os valores vêm do sistema HIGIVARO. Notas de teste (homologação) não entram.'].join('\r\n');
    arqs.unshift({ nome: 'LEIA-ME.txt', bytes: enc('﻿' + leia) });
    salvarBlob(zipar(arqs), `HIGIVARO - Contador ${tag}.zip`);
    return `<p class="dica" style="background:#e5f6d8;border-color:#bfe3a5;color:var(--green-d)">✅ Pacote de ${ref} gerado: ${arqs.length} arquivos (${nfe.length} NF-e, ${nfse.length} NFS-e, ${entComXml.length} notas de compra com XML).${semXml ? ` <b>${semXml} nota(s) de compra sem XML</b>: estão na planilha de compras.` : ''}</p>`;
  };

  // ---- 2) Espelho do DAS-MEI ----
  const das = async () => {
    $('#cont').innerHTML = `<div class="card"><h2 style="margin-top:0">🧾 DAS-MEI do mês <small style="font-weight:400;color:var(--muted)">(espelho para conferência)</small></h2>
      <div class="linha"><div style="flex:0 1 200px"><label>Competência (mês)</label><input id="dMes" data-nao-suja type="month" value="${mesAnt}" max="${h.slice(0, 7)}"></div></div><div id="dRes"></div></div>`;
    const mostrar = async () => {
      const m = $('#dMes').value || mesAnt, ano = Number(m.slice(0, 4)), mes = Number(m.slice(5, 7)), x = dasMei(cfg, ano);
      const venc = `${mes === 12 ? ano + 1 : ano}-${String(mes % 12 + 1).padStart(2, '0')}-20`, ref = `${m.slice(5, 7)}/${ano}`;
      const antes = abertura && m < abertura.slice(0, 7);
      const [a, b] = mesRange(venc.slice(0, 7));
      const lanc = await ok(sb.from('expenses').select('id,description,amount,status,due_date,paid_at').eq('category', 'Impostos (DAS/MEI)').gte('due_date', a).lte('due_date', b).limit(20));
      const l = lanc[0];
      $('#dRes').innerHTML = antes ? '<p class="vazio">Antes da abertura do CNPJ: não há DAS nesta competência.</p>' : `${dicaCfg()}${!x.sm ? `<p class="dica">⚠️ Falta o salário mínimo de ${ano} (botão ⚙️).</p>` : ''}
        <div class="espelho"><div class="espelho-faixa">ESPELHO PARA CONFERÊNCIA · não é guia de pagamento</div>
          <div class="espelho-linha"><span>Contribuinte</span><b>${esc(razao)} · CNPJ ${esc(cnpj)}</b></div>
          <div class="espelho-linha"><span>Período de apuração (competência)</span><b>${ref}</b></div>
          <div class="espelho-linha"><span>Data de vencimento</span><b>${dataBR(venc)}</b></div>
          <div class="espelho-linha"><span>Atividade</span><b>${ATIV_TXT[x.at]}</b></div>
          <div class="espelho-sub">Composição</div>
          <div class="espelho-linha"><span>INSS (5% do salário mínimo de ${brl(x.sm)})</span><b>${brl(x.inss)}</b></div>
          ${x.icms ? `<div class="espelho-linha"><span>ICMS (Estado da Bahia)</span><b>${brl(x.icms)}</b></div>` : ''}${x.iss ? `<div class="espelho-linha"><span>ISS (Município de Barreiras)</span><b>${brl(x.iss)}</b></div>` : ''}
          <div class="espelho-linha total"><span>Valor total do documento</span><b>${brl(x.total)}</b></div></div>
        <p style="margin:10px 0 4px">${l ? `Em despesas: <b>${esc(l.description)}</b> · ${brl(l.amount)} · ${l.status === 'pago' ? `<span class="selo recebido">pago em ${dataBR(l.paid_at)}</span>` : '<span class="selo aberto">a pagar</span>'}${Math.abs(Number(l.amount) - x.total) > 0.009 ? ` <span class="selo vencido">valor diferente do espelho</span>` : ''}` : '⚠️ Este DAS não está lançado em Despesas.'}</p>
        <div class="acoes"><a class="btn pri" href="${PGMEI}" target="_blank" rel="noopener">🌐 Emitir a guia oficial no PGMEI</a><button class="btn" id="dPdf">📄 Espelho (PDF)</button>${l ? '' : '<button class="btn" id="dLanc">＋ Lançar em despesas</button>'}</div>
        <p class="dica">Vence todo dia 20 do mês seguinte. Se cair em fim de semana ou feriado, vale o primeiro dia útil seguinte. Atraso: multa de 0,33% por dia (até 20%) e juros Selic. No PGMEI o valor tem que bater com este espelho; se não bater, confira a atividade e o salário mínimo no botão ⚙️.</p>`;
      if ($('#dPdf')) $('#dPdf').onclick = () => pdfEspelho('DAS-MEI', `Competência ${ref}`, 'ESPELHO PARA CONFERÊNCIA. Não é documento de arrecadação e não serve para pagamento. Emita a guia oficial no Portal do Empreendedor (PGMEI).',
        [['Identificação', [['Contribuinte', razao], ['CNPJ', cnpj], ['Período de apuração', ref], ['Data de vencimento', dataBR(venc)], ['Atividade', ATIV_TXT[x.at]]]],
          ['Composição do documento', [[`INSS (5% do salário mínimo de ${brl(x.sm)})`, brl(x.inss)], ...(x.icms ? [['ICMS (Estado da Bahia)', brl(x.icms)]] : []), ...(x.iss ? [['ISS (Município de Barreiras)', brl(x.iss)]] : []), [{ content: 'Valor total do documento', styles: { fontStyle: 'bold' } }, brl(x.total)]]]],
        `Onde pagar: gere o DAS em ${PGMEI.replace('https://', '')} (Portal do Empreendedor > Pagamento de contribuição mensal). Vencimento no dia 20 do mês seguinte à competência; se não for dia útil, vale o primeiro dia útil seguinte. Pagamento em atraso: multa de 0,33% ao dia (limitada a 20%) e juros pela taxa Selic, calculados pelo próprio PGMEI.`, `DAS-MEI espelho ${ano}-${m.slice(5, 7)}`).catch(falhou);
      if ($('#dLanc')) $('#dLanc').onclick = async () => {
        try { await ok(sb.from('expenses').insert({ description: `DAS-MEI ${ref}`, category: 'Impostos (DAS/MEI)', supplier: 'Receita Federal (PGMEI)', amount: x.total, original_due_date: venc, due_date: venc, business_day: false, status: 'aberto', paid_at: null, notes: 'Lançado pelo espelho do DAS-MEI (Contador e MEI)', created_by: S.perfil?.full_name })); aviso('DAS lançado em despesas.'); mostrar().catch(falhou); } catch (e) { falhou(e); }
      };
    };
    $('#dMes').onchange = () => mostrar().catch(falhou); await mostrar();
  };

  // ---- 3) Espelho da DASN-SIMEI ----
  const dasn = async () => {
    $('#cont').innerHTML = `<div class="card"><h2 style="margin-top:0">📋 Declaração anual do MEI (DASN-SIMEI) <small style="font-weight:400;color:var(--muted)">(espelho para conferência)</small></h2>
      <div class="linha"><div style="flex:0 1 160px"><label>Ano-calendário</label><select id="aAno" data-nao-suja>${anos.map((a) => `<option ${a === (Number(h.slice(5, 7)) <= 5 && anos.includes(anoAtual - 1) ? anoAtual - 1 : anoAtual) ? 'selected' : ''}>${a}</option>`).join('')}</select></div></div><div id="aRes"></div></div>`;
    const mostrar = async () => {
      const ano = Number($('#aAno').value), d = await fatAno(ano);
      const rev = d.meses.reduce((s, m) => s + Number(m.com_nf) + Number(m.sem_nf), 0), sv = d.meses.reduce((s, m) => s + Number(m.servicos), 0), tot = rev + sv;
      const emp2 = cfg.empregado ? 'Sim' : 'Não', fechado = ano < anoAtual;
      $('#aRes').innerHTML = `${fechado ? '' : `<p class="dica">${ano} ainda não terminou: os valores vão mudar até 31/12. A declaração de ${ano} é entregue de 1º/01 a 31/05/${ano + 1}.</p>`}
        <div class="espelho"><div class="espelho-faixa">ESPELHO PARA CONFERÊNCIA · não é a declaração oficial</div>
          <div class="espelho-linha"><span>CNPJ</span><b>${esc(cnpj)}</b></div><div class="espelho-linha"><span>Nome empresarial</span><b>${esc(razao)}</b></div>
          <div class="espelho-linha"><span>Ano-calendário</span><b>${ano}</b></div><div class="espelho-linha"><span>Situação especial (extinção)?</span><b>Não</b></div>
          <div class="espelho-sub">Receita bruta</div>
          <div class="espelho-linha"><span>Receita bruta de comércio, indústria e transporte (sujeita ao ICMS)</span><b>${brl(rev)}</b></div>
          <div class="espelho-linha"><span>Receita bruta de prestação de serviços (sujeita ao ISS)</span><b>${brl(sv)}</b></div>
          <div class="espelho-linha total"><span>Receita bruta total</span><b>${brl(tot)}</b></div>
          <div class="espelho-sub">Empregado</div>
          <div class="espelho-linha"><span>Possuiu empregado durante o período abrangido pela declaração?</span><b>${emp2}</b></div></div>
        <div class="tabela" style="margin-top:10px"><table><thead><tr><th>Mês</th><th class="num">Comércio (ICMS)</th><th class="num">Serviços (ISS)</th><th class="num">Total</th></tr></thead><tbody>
          ${d.meses.filter((m) => Number(m.com_nf) + Number(m.sem_nf) + Number(m.servicos) > 0).map((m) => `<tr><td>${MESES_BR[m.mes - 1]}</td><td class="num">${brl(Number(m.com_nf) + Number(m.sem_nf))}</td><td class="num">${brl(m.servicos)}</td><td class="num"><b>${brl(Number(m.com_nf) + Number(m.sem_nf) + Number(m.servicos))}</b></td></tr>`).join('') || '<tr><td colspan="4" class="vazio">Sem receita neste ano.</td></tr>'}</tbody></table></div>
        ${tot > Number(d.teto) ? `<p class="dica" style="background:#fdecea;color:var(--red)">⚠️ A receita passou do teto do MEI de ${ano} (${brl(d.teto)}). Fale com o contador antes de declarar: a declaração calcula o DAS complementar sobre o excesso.</p>` : ''}
        <div class="acoes"><a class="btn pri" href="${DASN_URL}" target="_blank" rel="noopener">🌐 Fazer a declaração no portal</a><button class="btn" id="aPdf">📄 Espelho (PDF)</button></div>
        <p class="dica">Prazo: 31 de maio de ${ano + 1}. Atraso: multa de 2% ao mês sobre os tributos declarados (mínimo de R$ 50,00), com redução de 50% se entregar antes de qualquer intimação. Revenda com ou sem nota entra em "comércio"; NFS-e entra em "serviços". O MEI não entrega DEFIS: a DEFIS é do Simples Nacional de ME e EPP.</p>`;
      $('#aPdf').onclick = () => pdfEspelho('DASN-SIMEI', `Ano-calendário ${ano}`, 'ESPELHO PARA CONFERÊNCIA. Não é a declaração oficial. Transmita a DASN-SIMEI no Portal do Empreendedor; os campos abaixo são os que o portal pede.',
        [['Identificação', [['CNPJ', cnpj], ['Nome empresarial', razao], ['Ano-calendário', String(ano)], ['Situação especial (extinção)?', 'Não']]],
          ['Receita bruta', [['Receita bruta de comércio, indústria e transporte (ICMS)', brl(rev)], ['Receita bruta de prestação de serviços (ISS)', brl(sv)], [{ content: 'Receita bruta total', styles: { fontStyle: 'bold' } }, brl(tot)]]],
          ['Empregado', [['Possuiu empregado durante o período abrangido pela declaração?', emp2]]],
          ['Receita por mês (do sistema)', d.meses.filter((m) => Number(m.com_nf) + Number(m.sem_nf) + Number(m.servicos) > 0).map((m) => [`${MESES_BR[m.mes - 1]}: comércio ${brl(Number(m.com_nf) + Number(m.sem_nf))} · serviços ${brl(m.servicos)}`, brl(Number(m.com_nf) + Number(m.sem_nf) + Number(m.servicos))])]],
        `Prazo de entrega: 31/05/${ano + 1}. Atraso: multa de 2% ao mês sobre os tributos declarados, mínimo de R$ 50,00 (50% de redução se entregue antes de intimação). Valores apurados pelo sistema HIGIVARO (vendas confirmadas sem bonificação e sem devolvidas, pela data da venda, e NFS-e autorizadas). Confira com o contador antes de transmitir.`, `DASN-SIMEI espelho ${ano}`).catch(falhou);
    };
    $('#aAno').onchange = () => mostrar().catch(falhou); await mostrar();
  };

  // ---- 4) Imposto de Renda do dono ----
  const ir = async () => {
    $('#cont').innerHTML = `<div class="card"><h2 style="margin-top:0">👤 Imposto de Renda do dono <small style="font-weight:400;color:var(--muted)">(lucro do MEI na sua declaração)</small></h2>
      <div class="linha"><div style="flex:0 1 160px"><label>Ano-calendário</label><select id="iAno" data-nao-suja>${anos.map((a) => `<option ${a === (Number(h.slice(5, 7)) <= 5 && anos.includes(anoAtual - 1) ? anoAtual - 1 : anoAtual) ? 'selected' : ''}>${a}</option>`).join('')}</select></div></div><div id="iRes"></div></div>`;
    const mostrar = async () => {
      const ano = Number($('#iAno').value), d = await fatAno(ano);
      const desp = await ok(sb.from('expenses').select('category,amount,paid_at').eq('status', 'pago').gte('paid_at', `${ano}-01-01`).lte('paid_at', `${ano}-12-31`).limit(10000));
      const rev = d.meses.reduce((s, m) => s + Number(m.com_nf) + Number(m.sem_nf), 0), sv = d.meses.reduce((s, m) => s + Number(m.servicos), 0), rb = rev + sv;
      const ret = desp.filter((x) => x.category === RETIRADA).reduce((s, x) => s + Number(x.amount), 0);
      const porCat = {}; desp.filter((x) => x.category !== RETIRADA).forEach((x) => { const k = x.category || 'Outros'; porCat[k] = (porCat[k] || 0) + Number(x.amount); });
      const despesas = Object.values(porCat).reduce((s, v) => s + v, 0), lucro = r2(rb - despesas);
      // §1º desconta só o IRPJ contido no DAS; o DAS do MEI não tem IRPJ (só INSS, ICMS e ISS), então nada é descontado.
      const partes = (rv, sr, dp) => { const lu = r2(rv + sr - dp), lim = r2(Math.max(0, rv * 0.08 + sr * 0.32)), is = r2(Math.max(0, Math.min(Math.max(lu, 0), lim))); return { lu, is, tr: r2(Math.max(0, lu - is)) }; };
      const { is: isento, tr: tributavel } = partes(rev, sv, despesas);
      // Estimativa do IR na pessoa física (só com o lucro da HIGIVARO). No ano corrente, projeta até 31/12 no ritmo dos dias de atividade.
      const est = irpfAnual(ano, tributavel), iniAtiv = abertura && abertura.slice(0, 4) === String(ano) ? abertura : `${ano}-01-01`;
      const dias = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5) + 1;
      const fator = ano === anoAtual && h >= iniAtiv ? dias(iniAtiv, `${ano}-12-31`) / dias(iniAtiv, h) : 1;
      const proj = fator > 1.01 ? partes(rev * fator, sv * fator, despesas * fator) : null, estP = proj ? irpfAnual(ano, proj.tr) : est;
      const mesesAtiv = 12 - Number(iniAtiv.slice(5, 7)) + 1, porMes = r2(estP.imposto / mesesAtiv);
      const tabTxt = `tabela anual de ${est.anoT} da Receita${est.anoT !== ano ? ` (a de ${ano} ainda não está no sistema)` : ''}`;
      const linha = (r, v, cls = '') => `<div class="espelho-linha ${cls}"><span>${r}</span><b>${v}</b></div>`;
      $('#iRes').innerHTML = `${dicaCfg()}${ano === anoAtual ? `<p class="dica">${ano} ainda não terminou: os números mudam até 31/12. A declaração de ${ano} é feita em ${ano + 1}.</p>` : ''}
        <div class="espelho"><div class="espelho-faixa">CÁLCULO PARA CONFERÊNCIA COM O CONTADOR</div>
          <div class="espelho-sub">1. Lucro do MEI no ano</div>
          ${linha('Receita bruta (a mesma da DASN-SIMEI)', brl(rb))}
          ${Object.entries(porCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => linha('− ' + esc(k), brl(v))).join('')}
          ${linha('= Lucro evidenciado (receita − despesas pagas)', brl(lucro), 'total')}
          <div class="espelho-sub">2. Parte isenta (LC 123/2006, art. 14, §1º)</div>
          ${linha(`8% da receita de comércio (${brl(rev)})`, brl(rev * 0.08))}${sv ? linha(`32% da receita de serviços (${brl(sv)})`, brl(sv * 0.32)) : ''}
          ${linha('− IRPJ contido no DAS (o DAS do MEI não tem IRPJ)', brl(0))}
          ${linha('= Lucro isento (limitado ao lucro do ano)', brl(isento), 'total')}
          <div class="espelho-sub">3. Na sua declaração de Imposto de Renda (pessoa física)</div>
          ${linha('Rendimentos isentos e não tributáveis › Lucros e dividendos recebidos (fonte: CNPJ da HIGIVARO)', brl(isento))}
          ${linha('Rendimentos tributáveis recebidos de pessoa jurídica (fonte: CNPJ da HIGIVARO)', brl(tributavel))}
          ${linha('Retiradas do dono registradas no ano (para conferir)', brl(ret))}
          <div class="espelho-sub">4. Estimativa do imposto (só com o lucro da HIGIVARO)</div>
          ${linha('Rendimento tributável da HIGIVARO', brl(tributavel))}
          ${linha(`− Desconto simplificado (20%, até ${brl(est.t.simp)})`, brl(est.desconto))}
          ${linha(`= Base de cálculo (alíquota ${String(est.aliq * 100).replace('.', ',')}%)`, brl(est.base))}
          ${linha(`Imposto pela ${tabTxt}`, brl(est.bruto))}
          ${est.t.red ? linha('− Redução da Lei 15.270/2025 (zera até R$ 60 mil de rendimento no ano)', brl(est.reducao)) : ''}
          ${linha(proj ? 'Imposto estimado sobre o lucro até hoje' : 'Imposto estimado do ano', brl(est.imposto), 'total')}
          ${proj ? `${linha(`No ritmo atual, ${ano} fecha com rendimento tributável de`, brl(proj.tr))}${linha(`Imposto estimado de ${ano} inteiro`, brl(estP.imposto), 'total')}` : ''}
          ${linha(`Reserva sugerida por mês (${brl(estP.imposto)} ÷ ${mesesAtiv} ${mesesAtiv === 1 ? 'mês' : 'meses'} de atividade em ${ano})`, brl(porMes), 'total')}</div>
        <div class="acoes"><button class="btn" id="iPdf">📄 Cálculo (PDF)</button></div>
        <p class="dica">Regra usada: a parte isenta é 8% da receita de comércio (32% de serviços), limitada ao lucro. A lei manda descontar só o IRPJ que vem dentro do DAS, e o DAS do MEI não tem IRPJ (só INSS e ICMS/ISS), por isso nada é descontado. O que passar disso é rendimento tributável na sua declaração. <b>Tributável não é imposto a pagar</b>: ele soma com as suas outras rendas na tabela do IR, que tem faixa de isenção. Despesas = só as <b>pagas no ano e com documento</b> (as "Retiradas do dono" não entram). Se a empresa tiver <b>escrituração contábil</b> feita por contador, o lucro inteiro pode ser isento (art. 14, §2º). Quem é obrigado a declarar e o valor final do imposto dependem das suas outras rendas: confira com o contador.</p>
        <p class="dica"><b>Estimativa do imposto (item 4):</b> conta como se o lucro da HIGIVARO fosse a sua única renda, no desconto simplificado e pela ${tabTxt}. Se você tiver salário, aluguel ou outra renda, o imposto sobe; dependentes e despesas médicas podem baixar. O imposto é pago na declaração do ano seguinte (à vista ou em até 8 quotas): a reserva mensal é para não pesar de uma vez.</p>`;
      $('#iPdf').onclick = () => pdfEspelho('IR DO DONO', `Lucro do MEI · ${ano}`, 'CÁLCULO PARA CONFERÊNCIA COM O CONTADOR. Não é declaração nem documento oficial. Valores do sistema HIGIVARO.',
        [['1. Lucro do MEI no ano', [['Receita bruta', brl(rb)], ...Object.entries(porCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => ['(-) ' + k, brl(v)]), [{ content: '(=) Lucro evidenciado', styles: { fontStyle: 'bold' } }, brl(lucro)]]],
          ['2. Parte isenta (LC 123/2006, art. 14, §1º)', [[`8% da receita de comércio (${brl(rev)})`, brl(rev * 0.08)], ...(sv ? [[`32% da receita de serviços (${brl(sv)})`, brl(sv * 0.32)]] : []), ['(-) IRPJ contido no DAS (o DAS do MEI não tem IRPJ)', brl(0)], [{ content: '(=) Lucro isento (limitado ao lucro)', styles: { fontStyle: 'bold' } }, brl(isento)]]],
          ['3. Na declaração de IR da pessoa física', [['Rendimentos isentos: lucros e dividendos recebidos (CNPJ ' + cnpj + ')', brl(isento)], ['Rendimentos tributáveis recebidos de PJ (CNPJ ' + cnpj + ')', brl(tributavel)], ['Retiradas do dono registradas no ano', brl(ret)]]],
          ['4. Estimativa do imposto (só com o lucro da HIGIVARO, desconto simplificado)', [['Rendimento tributável da HIGIVARO', brl(tributavel)], [`(-) Desconto simplificado (20%, até ${brl(est.t.simp)})`, brl(est.desconto)], [`(=) Base de cálculo (alíquota ${String(est.aliq * 100).replace('.', ',')}%)`, brl(est.base)], [`Imposto pela ${tabTxt}`, brl(est.bruto)],
            ...(est.t.red ? [['(-) Redução da Lei 15.270/2025', brl(est.reducao)]] : []), [{ content: proj ? '(=) Imposto estimado sobre o lucro até hoje' : '(=) Imposto estimado do ano', styles: { fontStyle: 'bold' } }, brl(est.imposto)],
            ...(proj ? [[`No ritmo atual, rendimento tributável de ${ano} inteiro`, brl(proj.tr)], [{ content: `Imposto estimado de ${ano} inteiro`, styles: { fontStyle: 'bold' } }, brl(estP.imposto)]] : []), [`Reserva sugerida por mês (÷ ${mesesAtiv} ${mesesAtiv === 1 ? 'mês' : 'meses'} de atividade)`, brl(porMes)]]]],
        'Despesas consideradas: pagas no ano e com documento; retiradas do dono não entram. Com escrituração contábil, o lucro inteiro pode ser isento (LC 123/2006, art. 14, §2º). A obrigatoriedade de declarar e o imposto final dependem das demais rendas do titular: confira com o contador. A estimativa do item 4 considera o lucro da HIGIVARO como única renda, sem dependentes nem despesas dedutíveis.', `IR do dono ${ano}`).catch(falhou);
    };
    $('#iAno').onchange = () => mostrar().catch(falhou); await mostrar();
  };

  const abrir = (x) => { aba = x; $$('.cont-abas a').forEach((a) => a.classList.toggle('ativo', a.dataset.aba === x)); ({ pacote, das, dasn, ir })[x]()?.catch?.(falhou); };
  $$('.cont-abas a').forEach((a) => (a.onclick = (ev) => { ev.preventDefault(); abrir(a.dataset.aba); }));
  $('#cfgMei').onclick = async () => {
    const sm = { ...SM_PADRAO, ...(cfg.salario_minimo || {}) };
    const r = await dialogo(`<h2 style="margin-top:0">MEI: atividade, salário mínimo e empregado</h2>
      <label>Atividade registrada no MEI (está no CCMEI)</label><select id="cAt">${Object.entries(ATIV_TXT).map(([k, v]) => `<option value="${k}" ${(cfg.atividade || 'comercio') === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <label>Salário mínimo de ${anoAtual} (R$)</label><input id="cSm" inputmode="decimal" value="${String(sm[anoAtual] || '').replace('.', ',')}">
      <label>Teve empregado com carteira assinada?</label><select id="cEmp"><option value="">Não</option><option value="1" ${cfg.empregado ? 'selected' : ''}>Sim</option></select>
      <p class="dica" style="margin:8px 0 0">O DAS do MEI é 5% do salário mínimo (INSS) + R$ 1 de ICMS (comércio) + R$ 5 de ISS (serviços). Em 2026, com salário mínimo de R$ 1.621: comércio R$ 82,05, serviços R$ 86,05, os dois R$ 87,05.</p>`,
      'Salvar', () => ({ atividade: $('#cAt').value, sm: num($('#cSm').value), empregado: !!$('#cEmp').value }));
    if (!r) return;
    const novo = { ...cfg, atividade: r.atividade, empregado: r.empregado, salario_minimo: { ...(cfg.salario_minimo || {}), ...(r.sm > 0 ? { [anoAtual]: r.sm } : {}) } };
    try { await ok(sb.from('company_settings').update({ mei_config: novo }).eq('id', 1)); cfg = novo; aviso('Configuração do MEI salva.'); abrir(aba); } catch (e) { falhou(e); }
  };
  abrir('pacote');
}

// ---------- Contagem de estoque pelo celular (pedido do dono, 14/12/2026) ----------
// A câmera (ou o leitor USB, ou o código digitado) acha o produto; cada leitura soma 1 (caixa cadastrada soma o fator dela).
// Quem edita produtos revisa as diferenças e aplica: estoque = contado, e os lotes acompanham (no banco, função contagem_aplicar).
// Só os produtos contados mudam.
const SIT_CONT = { aberta: ['aberto', 'aberta'], aplicada: ['recebido', 'aplicada'], cancelada: ['devolvida', 'cancelada'] };
const fq = (n) => (Number(n) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
async function telaContagem(id) {
  if (id) return telaUmaContagem(Number(id));
  const cs = await ok(sb.from('contagens').select('id,nome,status,criada_por,criada_em,aplicada_por,aplicada_em,resumo,contagem_itens(count)').order('id', { ascending: false }).limit(60));
  app.innerHTML = `${secao('produtos', '#/produtos/contagem')}
  <p class="dica">📱 Abra uma contagem e leia o código de barras de cada produto com a câmera do celular (ou com o leitor, ou digitando o código). Cada leitura soma 1; a caixa fechada soma a quantidade da caixa. No fim, quem edita produtos confere as diferenças e <b>aplica</b>: o estoque do sistema passa a ser o que foi contado. <b>Só os produtos contados mudam.</b> Se puder, conte sem vender ao mesmo tempo.</p>
  <div class="acoes"><button class="btn pri" id="nova">＋ Nova contagem</button></div>
  <div class="tabela" style="margin-top:10px"><table><thead><tr><th>Nº</th><th>Contagem</th><th>Situação</th><th class="num">Produtos</th><th class="esconde-cel">Aberta por</th><th class="esconde-cel">Resultado</th></tr></thead><tbody>
  ${cs.map((c) => { const [cl, rot] = SIT_CONT[c.status] || ['', c.status], r = c.resumo || {}; return `<tr class="clica" data-c="${c.id}"><td>${c.id}</td><td><b>${esc(c.nome || 'Contagem ' + c.id)}</b><br><small style="color:var(--muted)">${quandoBR(c.criada_em)}</small></td><td><span class="selo ${cl}">${rot}</span></td><td class="num">${c.contagem_itens?.[0]?.count ?? 0}</td><td class="esconde-cel">${esc(c.criada_por || '')}</td>
    <td class="esconde-cel">${c.status === 'aplicada' ? `${r.ajustados || 0} ajustado(s) · faltas ${brl(r.valor_faltas)} · sobras ${brl(r.valor_sobras)}<br><small style="color:var(--muted)">${esc(c.aplicada_por || '')} · ${quandoBR(c.aplicada_em)}</small>` : '—'}</td></tr>`; }).join('') || '<tr><td colspan="6" class="vazio">Nenhuma contagem ainda.</td></tr>'}</tbody></table></div>`;
  $$('[data-c]').forEach((tr) => (tr.onclick = () => { location.hash = '#/produtos/contagem/' + tr.dataset.c; }));
  $('#nova').onclick = async () => {
    const nome = await dialogo('<h2 style="margin-top:0">Nova contagem</h2><label>Nome (opcional)</label><input id="dNome" placeholder="Ex.: Prateleira A, Contagem geral de dezembro">', '＋ Abrir contagem', () => $('#dNome').value.trim(), () => $('#dNome').focus());
    if (nome === null) return;
    try { const n = await ok(sb.rpc('contagem_nova', { p_nome: nome })); location.hash = '#/produtos/contagem/' + n; } catch (e) { falhou(e); }
  };
}

async function telaUmaContagem(id) {
  const [c] = await ok(sb.from('contagens').select('*').eq('id', id).limit(1));
  if (!c) { app.innerHTML = `${secao('produtos', '#/produtos/contagem')}<p class="vazio">Contagem não encontrada.</p>`; return; }
  const [prods, its] = await Promise.all([
    ok(sb.from('products').select('id,code,description,brand,unit,stock,cost,ean,barcodes,packages,location,shelf,active').limit(10000)),
    ok(sb.from('contagem_itens').select('product_id,qtd,contado_por,atualizado_em,estoque_antes,diferenca').eq('contagem_id', id)),
  ]);
  const porId = Object.fromEntries(prods.map((p) => [p.id, p]));
  // Índice dos códigos de barras (EAN, outros códigos e EAN das embalagens com o fator). Produto ativo tem preferência.
  const porBarra = {}, porCodigo = {};
  const poe = (k, p, f = 1) => { k = String(k || '').trim(); if (k && !porBarra[k]) porBarra[k] = { p, f }; };
  [...prods].sort((a, b) => (a.active === false) - (b.active === false)).forEach((p) => {
    poe(p.ean, p); (Array.isArray(p.barcodes) ? p.barcodes : []).forEach((b) => poe(b, p));
    (Array.isArray(p.packages) ? p.packages : []).forEach((e) => poe(e.ean, p, Number(e.factor) || 1));
    if (p.code != null && !porCodigo[String(p.code)]) porCodigo[String(p.code)] = p;
  });
  const itens = Object.fromEntries(its.map((i) => [i.product_id, i]));
  const aberta = c.status === 'aberta', aplicada = c.status === 'aplicada', podeAplicar = podeEditarProdutos();
  const [cl, rot] = SIT_CONT[c.status] || ['', c.status];
  const local = (p) => [p.location, p.shelf].filter(Boolean).join(' · ');
  // Diferença: aberta = contado − estoque de agora; aplicada = o que o banco gravou na hora de aplicar.
  const dif = (i) => (aplicada ? Number(i.diferenca || 0) : Number(i.qtd) - Number(porId[i.product_id]?.stock || 0));
  const sist = (i) => (aplicada ? Number(i.estoque_antes || 0) : Number(porId[i.product_id]?.stock || 0));
  app.innerHTML = `${secao('produtos', '#/produtos/contagem')}
  <h2 style="margin:4px 0 2px">${esc(c.nome || 'Contagem ' + c.id)} <span class="selo ${cl}">${rot}</span></h2>
  <small style="color:var(--muted)">Nº ${c.id} · aberta por ${esc(c.criada_por || '—')} em ${quandoBR(c.criada_em)}${aplicada ? ` · aplicada por ${esc(c.aplicada_por || '')} em ${quandoBR(c.aplicada_em)}` : ''}</small>
  ${aberta ? `<div class="card cont-leitor" style="margin-top:12px">
    <div class="linha"><div><label>Código de barras, código ou nome</label><input id="cod" data-nao-suja autocomplete="off" enterkeyhint="go" placeholder="Leia com o leitor ou digite e tecle Enter"></div>
      <div style="flex:0 0 100px"><label>Quantidade</label><input id="qtd" data-nao-suja inputmode="decimal" value="1"></div></div>
    <div class="acoes"><button class="btn azul" id="cam">📷 Ler com a câmera</button><button class="btn" id="buscar">🔎 Buscar</button></div>
    <div id="camBox" class="cont-cam" hidden><video id="video" playsinline muted autoplay></video><div class="cont-mira"></div><button class="btn" id="camFecha">✖ Fechar câmera</button></div>
    <div id="ultimo"></div>
    <small style="color:var(--muted)">A quantidade vale para a próxima leitura (ex.: contou 24 frascos iguais, digite 24 e leia um só) e volta para 1. Para contar o mesmo código de novo pela câmera, tire o produto da frente e aponte de novo.</small>
  </div>` : ''}
  <div id="kpis" class="grade" style="margin-top:12px"></div>
  <div class="linha" style="margin-top:8px"><div style="flex:0 1 240px"><label>Mostrar</label><select id="filtro" data-nao-suja><option value="">Todos os contados</option><option value="dif">Só com diferença</option></select></div><div><label>Buscar na lista</label><input id="busca" placeholder="Produto ou código"></div></div>
  <div class="tabela" style="margin-top:8px"><table><thead><tr><th>Produto</th><th class="esconde-cel">Local</th><th class="num">Contado</th><th class="num">${aplicada ? 'Sistema antes' : 'No sistema'}</th><th class="num">Diferença</th>${aberta ? '<th></th>' : ''}</tr></thead><tbody id="lista"></tbody></table></div>
  <div class="acoes" style="margin-top:12px">${aberta && podeAplicar ? '<button class="btn pri" id="aplicar">✅ Revisar e aplicar no estoque</button>' : ''}<button class="btn" id="pdf">📄 Relatório (PDF)</button>${aberta ? '<button class="btn" id="recarregar">🔄 Atualizar</button><button class="btn perigo" id="cancelar">✖ Cancelar contagem</button>' : ''}</div>
  ${aberta && !podeAplicar ? '<p class="dica">Quem aplica o ajuste no estoque é o administrador ou quem edita produtos. Termine a contagem e avise.</p>' : ''}`;

  const desenhar = () => {
    const L = Object.values(itens).filter((i) => porId[i.product_id]);
    const comDif = L.filter((i) => dif(i) !== 0);
    const vF = comDif.filter((i) => dif(i) < 0).reduce((s, i) => s - dif(i) * Number(porId[i.product_id].cost || 0), 0);
    const vS = comDif.filter((i) => dif(i) > 0).reduce((s, i) => s + dif(i) * Number(porId[i.product_id].cost || 0), 0);
    $('#kpis').innerHTML = `<div class="kpi"><small>Produtos contados</small><strong>${L.length}</strong></div><div class="kpi"><small>Com diferença</small><strong${comDif.length ? ' style="color:var(--red)"' : ''}>${comDif.length}</strong></div>
      <div class="kpi"><small>Faltando (a custo)</small><strong${vF ? ' style="color:var(--red)"' : ''}>${brl(vF)}</strong></div><div class="kpi"><small>Sobrando (a custo)</small><strong>${brl(vS)}</strong></div>`;
    const ps = semAcento(limpaBusca($('#busca').value)).split(/\s+/).filter(Boolean);
    let V = $('#filtro').value === 'dif' ? comDif : L;
    if (ps.length) V = V.filter((i) => { const p = porId[i.product_id]; return ps.every((w) => semAcento(`${p.code} ${p.description} ${p.brand || ''}`).includes(w)); });
    V.sort((a, b) => Math.abs(dif(b)) - Math.abs(dif(a)) || String(porId[a.product_id].description).localeCompare(porId[b.product_id].description));
    $('#lista').innerHTML = V.map((i) => { const p = porId[i.product_id], d = dif(i); return `<tr><td><b>${esc(p.description)}</b><br><small style="color:var(--muted)">${esc(p.code)}${p.brand ? ' · ' + esc(p.brand) : ''}${i.contado_por ? ' · ' + esc(i.contado_por) : ''}</small></td>
      <td class="esconde-cel">${esc(local(p)) || '—'}</td><td class="num"><b>${fq(i.qtd)}</b> <small>${esc(p.unit || '')}</small></td><td class="num">${fq(sist(i))}</td>
      <td class="num"><span class="selo ${d < 0 ? 'vencido' : d > 0 ? 'aberto' : 'recebido'}">${d > 0 ? '+' : ''}${fq(d)}</span></td>
      ${aberta ? `<td class="cont-acoes"><button class="btn mini" data-ed="${p.id}" title="Corrigir a quantidade">✏️</button><button class="btn mini" data-rm="${p.id}" title="Tirar da contagem">🗑</button></td>` : ''}</tr>`; }).join('')
      || `<tr><td colspan="${aberta ? 6 : 5}" class="vazio">${L.length ? 'Nada com este filtro.' : 'Nenhum produto contado ainda.'}</td></tr>`;
    $$('#lista [data-ed]').forEach((b) => (b.onclick = async () => {
      const p = porId[b.dataset.ed], i = itens[p.id];
      const q = await dialogo(`<h2 style="margin-top:0">${esc(p.description)}</h2><label>Quantidade contada (total)</label><input id="dQ" inputmode="decimal" value="${String(i.qtd).replace('.', ',')}">`, 'Salvar', () => { const v = num($('#dQ').value); if (v < 0) return undefined; return v; }, () => $('#dQ').select());
      if (q === null) return;
      gravar(p, q, true);
    }));
    $$('#lista [data-rm]').forEach((b) => (b.onclick = async () => { const p = porId[b.dataset.rm]; if (await confirmar(`Tirar "${p.description}" da contagem?\nO estoque dele não muda.`, '🗑 Sim, tirar')) gravar(p, 0, true); }));
  };
  // Gravações em fila: leituras rápidas não se atropelam.
  let fila = Promise.resolve();
  const gravar = (p, q, substituir = false) => (fila = fila.then(async () => {
    try {
      const novo = await ok(sb.rpc('contagem_somar', { p_contagem: id, p_product: p.id, p_qtd: q, p_substituir: substituir }));
      if (Number(novo) <= 0 && substituir) delete itens[p.id]; else itens[p.id] = { ...(itens[p.id] || {}), product_id: p.id, qtd: Number(novo), contado_por: S.perfil?.full_name };
      desenhar();
      if (!substituir) mostrarUltimo(p, q, Number(novo));
    } catch (e) { falhou(e); }
  }));
  const mostrarUltimo = (p, q, total) => {
    const el = $('#ultimo'); if (!el) return;
    const d = total - Number(p.stock || 0);
    el.innerHTML = `<div class="cont-ult"><b>✓ ${esc(p.description)}</b> <span>+${fq(q)} → contado <b>${fq(total)}</b> · sistema ${fq(p.stock)}${d ? ` <span class="selo ${d < 0 ? 'vencido' : 'aberto'}">${d > 0 ? '+' : ''}${fq(d)}</span>` : ' <span class="selo recebido">bate</span>'}</span>${local(p) ? `<small>📍 ${esc(local(p))}</small>` : ''}<button class="btn mini" id="desfaz">↩ Desfazer</button></div>`;
    $('#desfaz').onclick = () => { gravar(p, -q); el.innerHTML = ''; };
    try { navigator.vibrate && navigator.vibrate(60); } catch { /* sem vibração */ }
  };
  // Acha o produto pelo código lido/digitado: código de barras, código interno ou nome (pergunta se tiver mais de um).
  const lido = async (t) => {
    t = String(t || '').trim(); if (!t) return;
    let achou = porBarra[t] || porBarra[soDig(t)] || (porCodigo[t] ? { p: porCodigo[t], f: 1 } : null);
    if (!achou) {
      const ps = semAcento(limpaBusca(t)).split(/\s+/).filter(Boolean);
      const cands = ps.length ? prods.filter((p) => ps.every((w) => semAcento(`${p.code} ${p.description} ${p.brand || ''} ${p.ean || ''}`).includes(w))).sort((a, b) => (a.active === false) - (b.active === false)).slice(0, 40) : [];
      if (!cands.length && /^\d{8,14}$/.test(t)) {
        // Código de barras que ainda não é de nenhum produto: pergunta de qual é e já grava no cadastro (pedido do dono, 15/12/2026).
        const pp = await escolherProdutoCodigo(t, prods); if (!pp) return;
        try { await ok(sb.rpc('produto_vincular_codigo', { p_product: pp.id, p_codigo: t })); if (!pp.ean) pp.ean = t; pp.barcodes = [...(Array.isArray(pp.barcodes) ? pp.barcodes : []), t]; poe(t, pp); aviso(`Código ${t} gravado em "${pp.description}".`); } catch (e) { falhou(e); return; }
        achou = { p: pp, f: 1 };
      } else if (!cands.length) { aviso(`Nenhum produto encontrado para "${t}".`, true); return; }
      if (achou) { /* já vinculado acima */ } else if (cands.length === 1) achou = { p: cands[0], f: 1 };
      else {
        let escolha = null;
        const pid = await dialogo(`<h2 style="margin-top:0">Qual produto?</h2><div class="cont-escolha">${cands.map((p) => `<button class="btn" data-pp="${p.id}"><b>${esc(p.description)}</b><small>${esc(p.code)}${p.brand ? ' · ' + esc(p.brand) : ''}${p.active === false ? ' · inativo' : ''}</small></button>`).join('')}</div>`, 'Escolher', () => escolha,
          () => { const f = $('.fundo-dialogo:last-child'); $('#dOk', f).hidden = true; $$('[data-pp]', f).forEach((b) => (b.onclick = () => { escolha = b.dataset.pp; $('#dOk', f).click(); })); });
        achou = pid ? { p: porId[pid], f: 1 } : null;
        if (!achou) return;
      }
    }
    const qEl = $('#qtd'), q = (num(qEl?.value) || 1) * achou.f;
    if (qEl) qEl.value = '1';
    gravar(achou.p, q);
  };

  // Câmera: BarcodeDetector (Chrome/Android) ou ZXing (iPhone e os demais).
  let fluxo = null, parar = true, leitorZ = null, ultCod = '', vistoEm = 0;
  const pegou = (cod) => {
    const agora = Date.now();
    if (cod === ultCod && agora - vistoEm < 1500) { vistoEm = agora; return; } // mesmo código ainda na frente da câmera
    ultCod = cod; vistoEm = agora; lido(cod);
  };
  const fecharCamera = () => {
    parar = true; try { fluxo && fluxo.getTracks().forEach((t) => t.stop()); } catch { /* já parada */ } fluxo = null;
    try { leitorZ && leitorZ.reset(); } catch { /* já parada */ } leitorZ = null;
    const b = $('#camBox'); if (b) b.hidden = true;
  };
  const abrirCamera = async () => {
    if (!parar) return; parar = false; $('#camBox').hidden = false; const v = $('#video');
    try {
      const formatos = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];
      const sup = 'BarcodeDetector' in window ? await BarcodeDetector.getSupportedFormats().catch(() => []) : [];
      const usar = formatos.filter((f) => sup.includes(f));
      if (usar.length) {
        fluxo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        v.srcObject = fluxo; await v.play();
        const det = new BarcodeDetector({ formats: usar });
        const volta = async () => {
          if (parar) return;
          try { const r = await det.detect(v); if (r[0]?.rawValue) pegou(r[0].rawValue.trim()); } catch { /* quadro ruim */ }
          setTimeout(volta, 200);
        };
        volta();
      } else {
        await carregarScript('https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js');
        leitorZ = new ZXing.BrowserMultiFormatReader();
        await leitorZ.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } } }, v, (r) => { if (r && !parar) pegou(r.getText().trim()); });
      }
    } catch (e) { fecharCamera(); aviso('Não consegui abrir a câmera: ' + (e?.message || e) + '. Libere a câmera para o site nas permissões do navegador.', true); }
  };
  window.addEventListener('hashchange', fecharCamera, { once: true });

  if (aberta) {
    $('#cod').onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); const t = ev.target.value; ev.target.value = ''; lido(t); } };
    $('#buscar').onclick = () => { const t = $('#cod').value; $('#cod').value = ''; lido(t); };
    $('#cam').onclick = abrirCamera; $('#camFecha').onclick = fecharCamera;
    $('#recarregar').onclick = () => telaUmaContagem(id).catch(falhou);
    $('#cancelar').onclick = async () => {
      if (!await confirmar('Cancelar esta contagem?\nNada muda no estoque e ela não poderá mais ser aplicada.')) return;
      try { await ok(sb.rpc('contagem_cancelar', { p_contagem: id })); aviso('Contagem cancelada.'); fecharCamera(); telaUmaContagem(id).catch(falhou); } catch (e) { falhou(e); }
    };
    if ($('#aplicar')) $('#aplicar').onclick = async () => {
      await fila;
      const L = Object.values(itens).filter((i) => porId[i.product_id]);
      if (!L.length) return aviso('Nenhum produto contado ainda.', true);
      const D = L.filter((i) => dif(i) !== 0).sort((a, b) => dif(a) - dif(b));
      const vF = D.filter((i) => dif(i) < 0).reduce((s, i) => s - dif(i) * Number(porId[i.product_id].cost || 0), 0);
      const vS = D.filter((i) => dif(i) > 0).reduce((s, i) => s + dif(i) * Number(porId[i.product_id].cost || 0), 0);
      const r = await dialogo(`<h2 style="margin-top:0">Aplicar a contagem no estoque?</h2>
        <p>${L.length} produto(s) contado(s): <b>${D.length}</b> com diferença. Faltando <b style="color:var(--red)">${brl(vF)}</b> · sobrando <b>${brl(vS)}</b> (a custo).</p>
        ${D.length ? `<div class="tabela" style="max-height:45vh;overflow:auto"><table><thead><tr><th>Produto</th><th class="num">Sistema</th><th class="num">Contado</th><th class="num">Diferença</th></tr></thead><tbody>${D.map((i) => { const p = porId[i.product_id], d = dif(i); return `<tr><td>${esc(p.description)}</td><td class="num">${fq(p.stock)}</td><td class="num"><b>${fq(i.qtd)}</b></td><td class="num" style="color:${d < 0 ? 'var(--red)' : 'var(--green-d)'}">${d > 0 ? '+' : ''}${fq(d)}</td></tr>`; }).join('')}</tbody></table></div>` : '<p>✅ Tudo bate com o sistema.</p>'}
        <p class="dica">O estoque de cada produto contado passa a ser a quantidade contada (com o estoque do momento de aplicar). Falta sai dos lotes que vencem primeiro; sobra entra no lote mais novo. Produtos não contados não mudam.</p>`, '✅ Aplicar no estoque', () => true, () => $('.fundo-dialogo:last-child .dialogo').classList.add('largo'));
      if (!r) return;
      try {
        const x = await ok(sb.rpc('contagem_aplicar', { p_contagem: id }));
        aviso(`Contagem aplicada: ${x.ajustados} produto(s) ajustado(s).`); fecharCamera(); telaUmaContagem(id).catch(falhou);
      } catch (e) { falhou(e); }
    };
  }
  $('#filtro').onchange = desenhar; let tb; $('#busca').oninput = () => { clearTimeout(tb); tb = setTimeout(desenhar, 200); };
  $('#pdf').onclick = () => {
    const L = Object.values(itens).filter((i) => porId[i.product_id]).sort((a, b) => String(porId[a.product_id].description).localeCompare(porId[b.product_id].description));
    const D = L.filter((i) => dif(i) !== 0);
    pdfTabela('CONTAGEM DE ESTOQUE', `${c.nome || 'Contagem ' + c.id} · ${rot}`, [['Contados', String(L.length)], ['Com diferença', String(D.length)], ['Faltando (custo)', brl(D.filter((i) => dif(i) < 0).reduce((s, i) => s - dif(i) * Number(porId[i.product_id].cost || 0), 0))], ['Sobrando (custo)', brl(D.filter((i) => dif(i) > 0).reduce((s, i) => s + dif(i) * Number(porId[i.product_id].cost || 0), 0))]],
      ['Código', 'Produto', 'Local', 'Contado', aplicada ? 'Sistema antes' : 'Sistema', 'Diferença'], L.map((i) => { const p = porId[i.product_id], d = dif(i); return [String(p.code), p.description, local(p) || '—', fq(i.qtd), fq(sist(i)), (d > 0 ? '+' : '') + fq(d)]; }),
      { 0: { cellWidth: 14 }, 2: { cellWidth: 26 }, 3: { cellWidth: 18, halign: 'right' }, 4: { cellWidth: 20, halign: 'right' }, 5: { cellWidth: 18, halign: 'right', fontStyle: 'bold' } }, 'Contagem-' + c.id).catch(falhou);
  };
  desenhar();
  if (aberta) $('#cod').focus();
}
// Relatório genérico em PDF (mesmo padrão visual): título, quadros de resumo, tabela e rodapé.
async function pdfTabela(titulo, subtitulo, quadros, cab, corpo, colunas, arquivo, opcoes = {}) {
  const c = S.empresa || {}; const { jsPDF } = window.jspdf; const pdf = new jsPDF({ unit: 'mm', format: 'a4' }); const logo = await carregarLogo();
  const M = 12, L = 186, NAVY = [3, 35, 68], TINTA = [13, 42, 74], CINZA = [96, 114, 138], LINHA = [223, 231, 240], FUNDO = [244, 247, 251];
  const agora = new Date().toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).slice(0, 17).replace(',', ' às');
  cabecalhoPdf(pdf, c, logo, titulo, subtitulo, 'Gerado em ' + agora);
  let y = 48; const w = (L - 3 * (quadros.length - 1)) / quadros.length;
  quadros.forEach(([r, v], k) => { const x = M + k * (w + 3); pdf.setFillColor(...FUNDO); pdf.setDrawColor(...LINHA); pdf.roundedRect(x, y, w, 17, 2, 2, 'FD'); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(6.5); pdf.setTextColor(...CINZA); pdf.text(r.toUpperCase(), x + 4, y + 6); pdf.setFontSize(12); pdf.setTextColor(...TINTA); pdf.text(v, x + 4, y + 13); });
  pdf.autoTable({ startY: y + 22, margin: { left: M, right: M, top: 20, bottom: 22 }, head: [cab], body: corpo, theme: 'plain',
    styles: { font: 'helvetica', fontSize: 7.8, cellPadding: { top: 1.8, bottom: 1.8, left: 1.6, right: 1.6 }, textColor: TINTA, lineColor: LINHA, lineWidth: { bottom: 0.2 }, valign: 'middle' },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.3, lineWidth: 0 }, alternateRowStyles: { fillColor: [248, 250, 253] }, columnStyles: colunas,
    didDrawPage: (d) => { if (d.pageNumber > 1) { pdf.setFillColor(...NAVY); pdf.rect(0, 0, 210, 14, 'F'); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9); pdf.setTextColor(255, 255, 255); pdf.text(`HIGIVARO  •  ${titulo}  •  ${agora}`, M, 9); } } });
  rodapePdf(pdf, c); if (opcoes.blob) return pdf.output('blob'); pdf.save(`${arquivo}-${hoje()}.pdf`);
}
async function telaProdutos(modo) {
  if ((modo === 'novo' || modo === 'importar') && !podeEditarProdutos()) { location.hash = '#/produtos'; return; }
  const topo = secao('produtos', '#/produtos/' + modo);
  if (modo === 'novo') { app.innerHTML = `${topo}<div id="form"></div>`; await formProduto(null, () => (location.hash = '#/produtos/lista')); $('#cancela').onclick = () => (location.hash = '#/produtos'); return; }
  if (modo === 'importar') {
    app.innerHTML = `${topo}<div class="card"><h2 style="margin-top:0">Importar planilha de produtos</h2>
      <p>Use um arquivo <b>CSV</b> (no Excel: <i>Salvar como › CSV</i>) com estas colunas na primeira linha:<br><code>codigo; descricao; marca; unidade; estoque; preco</code></p>
      <p style="color:var(--muted)">Produto com código que já existe é <b>atualizado</b> (preço, estoque, descrição); código novo é <b>cadastrado</b>.</p>
      <label class="btn azul" style="margin:0">Escolher arquivo CSV<input type="file" id="csv" accept=".csv,text/csv" hidden></label></div>`;
    $('#csv').onchange = (e) => importarCsv(e.target.files[0], () => (location.hash = '#/produtos/lista'));
    return;
  }
  const estoque = modo === 'estoque';
  app.innerHTML = `${topo}
  <div class="linha"><input id="busca" placeholder="Palavras-chave (ex.: agua 5l candeias) • do mais barato ao mais caro"></div>
  ${estoque ? '<p style="color:var(--muted);margin:8px 0 0">Produtos com estoque <b>até 5 unidades</b>, do menor estoque para o maior.</p>' : `<div class="linha filtros-prod">
    <div><label>Estoque</label><select id="fEst"><option value="">Todos</option><option value="zerado">Sem estoque (zerado ou negativo)</option><option value="baixo">Estoque baixo (até 5)</option><option value="com">Com estoque</option></select></div>
    <div><label>Marca</label><select id="fMarca"><option value="">Todas</option></select></div>
    <div><label>Grupo</label><select id="fGrupo"><option value="">Todos</option></select></div>
    <div><label>Validade</label><select id="fVal"><option value="">Qualquer</option><option value="0">Vencidos</option><option value="30">Vencem em até 30 dias</option><option value="60">Vencem em até 60 dias</option><option value="90">Vencem em até 90 dias</option></select></div>
    <div><label>Situação</label><select id="fAtivo"><option value="ativos">Ativos</option><option value="inativos">Inativos</option><option value="">Todos</option></select></div>
    <div><label>Preço de atacado</label><select id="fAtac"><option value="">Todos</option><option value="sem">Sem preço de atacado</option><option value="com">Com preço de atacado</option></select></div>
    <div style="flex:0 0 auto;align-self:flex-end"><button type="button" class="btn" id="fLimpar">Limpar filtros</button></div></div><p id="fCont" style="color:var(--muted);margin:6px 0 0;font-size:13px"></p>`}
  ${podeEditarProdutos() ? '<p style="color:var(--muted);margin:8px 0 0;font-size:13px">✏️ Dê <b>dois cliques</b> num produto para editar.</p>' : ''}
  <div id="form"></div><div class="tabela" style="margin-top:12px"><table><thead><tr><th>Código</th><th>Descrição</th><th class="esconde-cel">Marca</th><th>Un.</th><th class="num">Estoque</th><th class="num">Varejo</th><th class="num">Atacado</th></tr></thead><tbody id="lista"></tbody></table></div>`;
  const carregar = async () => {
    let ps;
    if (estoque) {
      let q = sb.from('products').select('*').lte('stock', 5).order('stock').order('description').limit(500);
      for (const p of semAcento(limpaBusca($('#busca').value)).split(/\s+/).filter(Boolean)) q = q.ilike('busca', `%${p}%`);
      ps = await ok(q);
    } else {
      // Com filtro, busca no banco inteiro (até 2000); sem filtro, os 200 mais baratos que batem com a busca.
      const est = $('#fEst').value, marca = $('#fMarca').value, grupo = $('#fGrupo').value, val = $('#fVal').value, ativo = $('#fAtivo').value, atac = $('#fAtac').value;
      let q = sb.from('products').select('*').order('price', { ascending: true }).order('description').limit(est || marca || grupo || val || atac ? 2000 : 200);
      for (const w of semAcento(limpaBusca($('#busca').value)).split(/\s+/).filter(Boolean)) q = q.ilike('busca', `%${w}%`);
      if (est === 'zerado') q = q.lte('stock', 0); else if (est === 'baixo') q = q.gt('stock', 0).lte('stock', 5); else if (est === 'com') q = q.gt('stock', 0);
      if (marca) q = q.eq('brand', marca); if (grupo) q = q.eq('group_name', grupo);
      if (ativo === 'ativos') q = q.neq('active', false); else if (ativo === 'inativos') q = q.eq('active', false);
      if (atac === 'sem') q = q.or('price_wholesale.is.null,price_wholesale.lte.0'); else if (atac === 'com') q = q.gt('price_wholesale', 0);
      if (val !== '') {
        const lim = new Date(Date.now() + Number(val) * 864e5).toLocaleDateString('sv-SE');
        let qv2 = sb.from('purchase_items').select('product_id,expiry').not('expiry', 'is', null).not('product_id', 'is', null).limit(5000);
        qv2 = val === '0' ? qv2.lt('expiry', hoje()) : qv2.gte('expiry', hoje()).lte('expiry', lim);
        const ids = [...new Set((await ok(qv2)).map((x) => x.product_id))];
        q = q.in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']).gt('stock', 0);
      }
      ps = await ok(q);
      $('#fCont').textContent = `${ps.length} produto(s)${ps.length >= 2000 ? ' (mostrando os 2000 primeiros)' : ''}`;
    }
    $('#lista').innerHTML = ps.map((p) => `<tr class="${podeEditarProdutos() ? 'clica' : ''}" data-id="${p.id}"><td>${esc(p.code)}</td><td>${esc(p.description)}${p.active === false ? ' <span class="selo devolvida">inativo</span>' : ''}<br>${caixaHtml(p)}</td><td class="esconde-cel">${esc(p.brand)}</td><td>${esc(p.unit)}</td><td class="num" style="${p.stock <= 0 ? 'color:var(--red)' : ''}">${p.stock}</td><td class="num">${brl(p.price)}</td><td class="num">${Number(p.price_wholesale) > 0 ? brl(p.price_wholesale) : '<small style="color:var(--muted)">—</small>'}</td></tr>`).join('') || '<tr><td colspan="7" class="vazio">Nenhum produto.</td></tr>';
    // Editar: dois cliques no produto (só administrador ou quem tem "Editar produtos e preços").
    if (podeEditarProdutos()) $$('#lista tr[data-id]').forEach((tr) => { tr.title = 'Dois cliques para editar'; tr.ondblclick = () => { window.getSelection()?.removeAllRanges(); formProduto(ps.find((p) => p.id === tr.dataset.id), carregar); }; });
  };
  let t; $('#busca').oninput = () => { clearTimeout(t); t = setTimeout(carregar, 300); };
  if (!estoque) {
    try {
      const op = await ok(sb.from('products').select('brand,group_name').limit(5000));
      const lista = (k) => [...new Set(op.map((x) => String(x[k] || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
      $('#fMarca').innerHTML += lista('brand').map((b) => `<option>${esc(b)}</option>`).join(''); $('#fGrupo').innerHTML += lista('group_name').map((b) => `<option>${esc(b)}</option>`).join('');
    } catch { /* sem listas */ }
    $$('.filtros-prod select').forEach((sel) => (sel.onchange = carregar));
    $('#fLimpar').onclick = () => { $$('.filtros-prod select').forEach((sel) => (sel.value = sel.id === 'fAtivo' ? 'ativos' : '')); carregar(); };
  }
  carregar(); $('#busca').focus();
}
// ---------- Cadastro de produto completo (estilo ERP), em abas ----------
// Formação de preço por mark-up: custo final = custo × (1 + acréscimos% − créditos%);
// preço = custo final ÷ (1 − (deduções de venda% + margem%)); PMZ = preço sem lucro.
const CAMPOS_PRECO = {
  cred_icms: 'Créd. ICMS', cred_pis: 'Créd. PIS', cred_cofins: 'Créd. Cofins', cred_ipi: 'Créd. IPI',
  ipi: 'IPI', st: 'Subst. Trib.', fcp: 'FCP', frete: 'Frete', outros_c: 'Outros C.',
  custo_op: 'Custo operac.', trib_fed: 'Trib. federais', pis: 'PIS', cofins: 'Cofins', ir: 'I.R.', csll: 'CSLL', icms: 'ICMS', comissao: 'Comissão', outros_v: 'Outros V.', enc_fin: 'Enc. financ.',
};
const P_CREDITOS = ['cred_icms', 'cred_pis', 'cred_cofins', 'cred_ipi'], P_ACRESC = ['ipi', 'st', 'fcp', 'frete', 'outros_c'];
const P_VENDA = ['custo_op', 'trib_fed', 'pis', 'cofins', 'ir', 'csll', 'icms', 'comissao', 'outros_v', 'enc_fin'];
// Coluna "Custo": valores do próprio produto (ou o padrão do Admin, se for novo).
// Coluna "Preço de venda": impostos automáticos (regime + NCM + CSOSN) e custos de venda do Admin › Formação de preços; só a margem é do produto.
function pricingPadrao(p) {
  const c = configPreco(), base = Object.fromEntries(Object.keys(CAMPOS_PRECO).map((k) => [k, 0]));
  const f = Object.assign(base, { frete: p?.freight_pct ?? c.frete, outros_c: p?.other_pct ?? c.outros_c, margem: p?.margin_pct ?? c.margem }, p?.pricing || {});
  if (!p?.pricing && Number(p?.tax_pct)) f.ipi = Number(p.tax_pct); // "imposto da compra" dos cadastros antigos
  Object.assign(f, { custo_op: c.custo_op, comissao: c.comissao, outros_v: c.outros_v, enc_fin: c.enc_fin }, impostosVenda(p || {}).valores);
  return f;
}
// Padrões da formação de preço definidos pelo administrador.
function configPreco(e = S.empresa || {}) {
  const d = e.pricing_defaults || {}, n = (v, pad) => (v === undefined || v === null || v === '' ? Number(pad) || 0 : Number(v));
  return { regime: e.tax_regime || 'MEI', simples: n(d.simples, 4), icms: n(d.icms, 20.5), frete: n(d.frete, e.default_freight_pct ?? 0), outros_c: n(d.outros_c, e.default_other_pct ?? 0),
    custo_op: n(d.custo_op, 0), comissao: n(d.comissao, 0), outros_v: n(d.outros_v, 0), enc_fin: n(d.enc_fin, 0), margem: n(d.margem, e.default_margin_pct ?? 30),
    // Atacado (a partir de ATACADO_MIN un.): reserva e margem próprias (decisão do dono em 14/12/2026: varejo 8% + 32%, atacado 6% + 19%).
    custo_op_atac: n(d.custo_op_atac, 6), margem_atac: n(d.margem_atac, 19) };
}
// Preço de atacado pela formação de preço: mesma conta do varejo, com a reserva e a margem do atacado do Admin.
const precoAtacadoFormado = (custo, f, c = configPreco()) => calcPreco(custo, { ...f, custo_op: c.custo_op_atac, margem: c.margem_atac });
// Itens com preço abaixo do custo (custo do cadastro ou do lote). Devolve a lista para avisar antes de salvar/vender.
const itensAbaixoDoCusto = (itens, pct = 0) => itens.map((i) => ({ i, c: precosDoItem(i).c, v: r2(Number(i.unit_price) * (1 - (Number(pct) || 0) / 100)) })).filter((x) => x.c > 0 && x.v < x.c - 0.005);
async function confirmarAbaixoDoCusto(itens, acao, pct = 0) {
  const ab = itensAbaixoDoCusto(itens, pct); if (!ab.length) return true;
  return !!(await dialogo(`<h2 style="margin-top:0">⚠️ Preço abaixo do custo</h2><p>${ab.length === 1 ? 'Este item está' : 'Estes itens estão'} com preço de venda <b>menor que o custo</b>: a venda dá prejuízo.</p>
    <div class="tabela"><table><thead><tr><th>Produto</th><th class="num">Preço${pct ? ' c/ desconto' : ''}</th><th class="num">Custo</th></tr></thead><tbody>${ab.map((x) => `<tr><td>${esc(x.i.description)}</td><td class="num" style="color:var(--red)"><b>${brl(x.v)}</b></td><td class="num">${brl(x.c)}</td></tr>`).join('')}</tbody></table></div>
    <p>Corrija o preço ou confirme que quer ${esc(acao)} assim mesmo.</p>`, `${acao[0].toUpperCase() + acao.slice(1)} mesmo assim`, null, () => { const b = $('#dCancela', [...document.querySelectorAll('.fundo-dialogo')].pop()); if (b) b.textContent = 'Voltar e corrigir'; }));
}
const REGIMES = [['MEI', 'MEI (imposto fixo no DAS mensal)'], ['SIMPLES', 'Simples Nacional'], ['PRESUMIDO', 'Lucro Presumido'], ['REAL', 'Lucro Real']];
// Revenda monofásica de PIS/Cofins (perfumaria, higiene pessoal, sabonete de toucador, escova de dentes).
const NCM_MONOFASICO = /^(3303|3304|3305|3306|3307|34011190|34012010|96032100)/;
const CSOSN_ST = ['201', '202', '203', '500', '60'];
// Impostos sobre a venda calculados pelo sistema, conforme o regime da empresa e o NCM/CSOSN do produto.
function impostosVenda(prod, c = configPreco()) {
  const st = CSOSN_ST.includes(String(prod?.cst ?? '')), mono = NCM_MONOFASICO.test(soDig(prod?.ncm));
  const v = { trib_fed: 0, pis: 0, cofins: 0, ir: 0, csll: 0, icms: 0 }, notas = [];
  if (c.regime === 'SIMPLES') {
    // Anexo I (comércio), faixa 1: ICMS = 34% do DAS; PIS + Cofins = 15,5% do DAS.
    let fr = 1; if (st) { fr -= 0.34; notas.push('ICMS já pago por substituição: sai a parte do ICMS do DAS'); } if (mono) { fr -= 0.155; notas.push('produto monofásico: sai a parte de PIS/Cofins'); }
    v.trib_fed = Math.round(c.simples * fr * 100) / 100; notas.unshift(`Simples ${String(c.simples).replace('.', ',')}% no campo Trib. federais`);
  } else if (c.regime === 'PRESUMIDO' || c.regime === 'REAL') {
    const pres = c.regime === 'PRESUMIDO';
    Object.assign(v, { pis: mono ? 0 : pres ? 0.65 : 1.65, cofins: mono ? 0 : pres ? 3 : 7.6, ir: pres ? 1.2 : 0, csll: pres ? 1.08 : 0, icms: st ? 0 : c.icms });
    if (mono) notas.push('produto monofásico: PIS/Cofins zerados na revenda'); if (st) notas.push('ICMS já pago por substituição');
    if (!pres) notas.push('no Lucro Real o IR e a CSLL são sobre o lucro do período (combine com o contador)');
  } else notas.push('no MEI os impostos são fixos no DAS mensal e não incidem sobre cada venda');
  return { valores: v, notas, regime: (REGIMES.find((r) => r[0] === c.regime) || [, c.regime])[1] };
}
// Sugestões para Grupo, Subgrupo e Classe (somadas às que já foram cadastradas).
const GRUPOS_SUGERIDOS = {
  'LIMPEZA': ['ÁGUA SANITÁRIA', 'ALVEJANTES', 'AMACIANTES', 'CERAS E LUSTRA-MÓVEIS', 'DESENGORDURANTES', 'DESINFETANTES', 'DETERGENTES', 'LIMPA VIDROS', 'LIMPADORES MULTIUSO', 'SABÃO EM BARRA', 'SABÃO EM PÓ', 'SABÃO LÍQUIDO', 'SAPONÁCEOS'],
  'HIGIENE': ['ÁLCOOL', 'ÁLCOOL EM GEL', 'PAPEL HIGIÊNICO', 'PAPEL TOALHA', 'SABONETES', 'GUARDANAPOS', 'LENÇOS'],
  'DESCARTÁVEIS': ['COPOS', 'PRATOS E TALHERES', 'SACOS DE LIXO', 'LUVAS', 'EMBALAGENS', 'TOUCAS E MÁSCARAS'],
  'UTENSÍLIOS': ['BALDES', 'DISPENSERS', 'ESPONJAS', 'PÁS E ESCOVAS', 'PANOS E FLANELAS', 'VASSOURAS E RODOS', 'LIXEIRAS'],
  'AROMATIZANTES': ['AROMATIZADORES', 'ODORIZADORES', 'PEDRAS SANITÁRIAS'],
  'PISCINA': ['CLORO', 'ALGICIDAS', 'CLARIFICANTES'],
};
const CLASSES_SUGERIDAS = ['LINHA DOMÉSTICA', 'LINHA PROFISSIONAL', 'LINHA INSTITUCIONAL', 'CONCENTRADO', 'PRONTO USO', 'REFIL'];
function calcPreco(custo, f) {
  const soma = (l) => l.reduce((s, k) => s + (Number(f[k]) || 0), 0);
  const custoFinal = (Number(custo) || 0) * (1 + (soma(P_ACRESC) - soma(P_CREDITOS)) / 100);
  const deducoes = soma(P_VENDA), fator = 1 - (deducoes + (Number(f.margem) || 0)) / 100;
  return { custoFinal: r2(custoFinal), deducoes, fator, preco: fator > 0 ? r2(custoFinal / fator) : 0, pmz: deducoes < 100 ? r2(custoFinal / (1 - deducoes / 100)) : 0 };
}
const ORIGENS = [['0', '0 - Nacional'], ['1', '1 - Estrangeira (importação direta)'], ['2', '2 - Estrangeira (mercado interno)'], ['3', '3 - Nacional, conteúdo importado 40% a 70%'], ['4', '4 - Nacional, processos básicos'], ['5', '5 - Nacional, importado até 40%'], ['6', '6 - Estrangeira sem similar (importação direta)'], ['7', '7 - Estrangeira sem similar (mercado interno)'], ['8', '8 - Nacional, importado acima de 70%']];
const CSOSNS = [['101', '101 - Tributada com crédito'], ['102', '102 - Tributada sem crédito (padrão MEI)'], ['103', '103 - Isenção por faixa de receita'], ['201', '201 - Com crédito e ST'], ['202', '202 - Sem crédito e com ST'], ['203', '203 - Isenção e ST'], ['300', '300 - Imune'], ['400', '400 - Não tributada'], ['500', '500 - ICMS cobrado antes por ST'], ['900', '900 - Outros']];
async function formProduto(p, depois) {
  p = p || {};
  const f = pricingPadrao(p);
  const codigos = [...(p.ean ? [p.ean] : []), ...(Array.isArray(p.barcodes) ? p.barcodes.filter((c) => c !== p.ean) : [])];
  const embalagens = Array.isArray(p.packages) ? p.packages.map((x) => ({ ...x })) : [];
  // Listas para sugerir fabricante, grupo, subgrupo e classe já usados.
  let listas = { brand: [], group_name: [], subgroup: [], class_name: [] }, pares = [], todos = [];
  try { const rs = await ok(sb.from('products').select('id,description,brand,group_name,subgroup,class_name,ncm,cest').limit(5000)); todos = rs.filter((r) => r.id !== p.id); pares = rs.filter((r) => r.group_name && r.subgroup); Object.keys(listas).forEach((k) => (listas[k] = [...new Set(rs.map((r) => r[k]).filter(Boolean))].sort())); } catch { /* segue sem sugestões */ }
  // Código interno: dado pelo sistema (o próximo número livre), o usuário não digita.
  let proxCodigo = 'automático';
  if (!p.id) try { const n = await ok(sb.rpc('proximo_codigo_produto')); if (n) proxCodigo = n + ' (automático)'; } catch { /* mostra só "automático" */ }
  const dl = (id, l) => `<datalist id="${id}">${l.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>`;
  const dec = (x) => (x == null || x === '' ? '' : String(x).replace('.', ','));
  const campo = (k) => P_VENDA.includes(k) ? `<div class="pc"><label>${CAMPOS_PRECO[k]} % 🔒</label><input data-pr="${k}" inputmode="decimal" value="${dec(f[k])}" readonly tabindex="-1" class="auto"></div>` : `<div class="pc"><label>${CAMPOS_PRECO[k]} %</label><input data-pr="${k}" inputmode="decimal" value="${dec(f[k])}"></div>`;
  // Grupo, subgrupo e classe: lista suspensa com sugestões + "Cadastrar novo".
  const uniq = (l) => [...new Set(l.filter(Boolean).map((x) => String(x).toUpperCase()))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const opGrupos = () => uniq([...Object.keys(GRUPOS_SUGERIDOS), ...listas.group_name]);
  const opSub = (g) => uniq([...(GRUPOS_SUGERIDOS[String(g || '').toUpperCase()] || []), ...pares.filter((r) => !g || String(r.group_name).toUpperCase() === String(g).toUpperCase()).map((r) => r.subgroup), ...(g ? [] : listas.subgroup)]);
  const opClasse = () => uniq([...CLASSES_SUGERIDAS, ...listas.class_name]);
  const combo = (nome, valor, ops) => { const v = String(valor || '').toUpperCase(); const l = v && !ops.includes(v) ? [v, ...ops] : ops; return `<select name="${nome}" data-combo="${nome}"><option value="">— escolha —</option>${l.map((o) => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}<option value="__novo">＋ Cadastrar novo…</option></select>`; };
  $('#form').innerHTML = `<div class="card ficha"><h2 style="margin-top:0">${p.id ? 'Editar produto ' + esc(p.code) : 'Novo produto'} <small style="color:var(--muted);font-weight:400">(campos com * são obrigatórios)</small></h2>
  <div class="abas-ficha"><button type="button" data-aba="dados" class="ativa">Dados do produto</button><button type="button" data-aba="preco">Formação de preço</button><button type="button" data-aba="trib">Tributos</button><button type="button" data-aba="emb">Códigos e embalagens</button>${p.id ? '<button type="button" data-aba="lotes">Lotes</button>' : ''}<button type="button" data-aba="docs">Fichas (FDS)</button>${p.id ? '<button type="button" data-aba="mov">Movimentação</button>' : ''}</div>
  <form id="fp" novalidate>
  <div data-painel="dados">
    <div class="linha"><div style="flex:0 1 160px"><label>Código interno</label><input name="code" value="${esc(p.code || '')}" readonly tabindex="-1" class="auto" placeholder="${esc(proxCodigo)}" title="Gerado pelo sistema"></div><div style="flex:0 1 170px"><label>Cód. fabricante</label><input name="mfr_code" value="${esc(p.mfr_code)}"></div><div><label>Fabricante / marca *</label><input name="brand" list="dlMarca" value="${esc(p.brand)}"></div></div>
    <div class="linha"><div style="flex:3 1 300px"><label>Descrição *</label><input name="description" value="${esc(p.description)}"></div><div style="flex:2 1 220px"><label>Descrição PDV (curta)</label><input name="pdv_description" maxlength="40" value="${esc(p.pdv_description)}"></div></div>
    <div class="linha"><div><label>Grupo</label>${combo('group_name', p.group_name, opGrupos())}</div><div><label>Subgrupo</label><span id="boxSub">${combo('subgroup', p.subgroup, opSub(p.group_name))}</span></div><div><label>Classe</label>${combo('class_name', p.class_name, opClasse())}</div></div>
    <div class="linha"><div style="flex:0 1 150px"><label>Un. comercial *</label><input name="unit" value="${esc(p.unit || 'UND')}"></div><div style="flex:0 1 150px"><label>Un. tributável</label><input name="unit_tax" value="${esc(p.unit_tax || '')}" placeholder="igual à comercial"></div><div style="flex:0 1 130px"><label>Múltiplo de venda</label><input name="unit_multiple" inputmode="decimal" value="${dec(p.unit_multiple)}"></div><div style="flex:0 1 130px"><label>Estoque</label><input name="stock" inputmode="decimal" value="${dec(p.stock ?? 0)}"></div>${p.id ? '<div style="flex:1 1 220px" id="motivoEst" hidden><label>Motivo da mudança no estoque</label><input name="motivo_estoque" placeholder="ex.: quebra, uso interno, acerto"></div>' : ''}</div>
    <div class="linha"><div><label>Localizador</label><input name="location" value="${esc(p.location)}"></div><div><label>Prateleira</label><input name="shelf" value="${esc(p.shelf)}"></div><div><label>Último fornecedor</label><input value="${esc(p.last_supplier || '')}" disabled></div><div style="flex:0 1 200px"><label>Vlr. últ. compra</label><div class="com-botao"><input value="${p.last_purchase_price != null ? brl(p.last_purchase_price) : ''}" disabled>${p.id ? '<button type="button" class="btn mini" id="histCompras" title="Histórico de compras deste produto">＋</button>' : ''}</div></div></div>
    <label style="display:flex;gap:8px;align-items:center;margin-top:12px;color:var(--ink)"><input type="checkbox" name="inativo" style="width:auto" ${p.active === false ? 'checked' : ''}> Inativar produto (não aparece mais nos orçamentos)</label>
  </div>
  <div data-painel="preco" hidden>
    <div class="grade-preco">
      <div class="card"><h3>Custo</h3><div class="pc"><label>Custo R$ *</label><input name="cost" inputmode="decimal" value="${dec(p.cost)}"></div>
        <div class="pcs">${P_CREDITOS.map(campo).join('')}</div><div class="pcs">${P_ACRESC.map(campo).join('')}</div>
        <div class="pc destaque"><label>Custo final R$</label><input id="custoFinal" disabled></div></div>
      <div class="card"><h3>Preço de venda</h3><div class="pcs">${P_VENDA.map(campo).join('')}</div>
        <div class="pcs"><div class="pc"><label>M. lucro % *</label><input data-pr="margem" inputmode="decimal" value="${dec(f.margem)}"></div><div class="pc"><label>Fator mark-up</label><input id="fator" disabled></div></div>
        <div class="pcs"><div class="pc destaque"><label>Sugestão vlr. venda</label><input id="sugerido" disabled></div><div class="pc"><label>PMZ (sem lucro)</label><input id="pmz" disabled></div></div>
        <button type="button" class="btn" id="usarSug">Usar a sugestão como preço</button><p class="dica" id="notaImp" style="margin:10px 0 0"></p></div>
    </div>
    <div class="linha"><div style="flex:0 1 200px"><label>Preço varejo R$ *</label><input name="price" inputmode="decimal" value="${dec(p.price)}"></div><div style="flex:0 1 200px"><label>Preço atacado R$</label><input name="price_wholesale" inputmode="decimal" value="${dec(p.price_wholesale)}" placeholder="automático pela margem de atacado"></div><div style="flex:2 1 300px;align-self:flex-end"><p class="dica" id="lucros" style="margin:0"></p></div></div>
  </div>
  <div data-painel="trib" hidden>
    <div class="linha"><div style="flex:0 1 160px"><label>NCM (8 números)</label><input name="ncm" inputmode="numeric" maxlength="10" value="${esc(p.ncm)}"></div><div style="flex:0 1 160px"><label>CEST</label><input name="cest" inputmode="numeric" maxlength="9" value="${esc(p.cest)}"></div><div style="flex:0 1 120px"><label>CFOP</label><input name="cfop" inputmode="numeric" maxlength="4" value="${esc(p.cfop || '5102')}"></div></div>
    <div class="linha"><div><label>Origem da mercadoria</label><select name="origin">${ORIGENS.map(([v, t]) => `<option value="${v}" ${String(p.origin ?? '0') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div><label>CSOSN (Simples Nacional / MEI)</label><select name="cst">${CSOSNS.map(([v, t]) => `<option value="${v}" ${String(p.cst ?? '102') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div></div>
    <p class="dica">Estes dados serão usados na emissão da NF-e. Na dúvida sobre NCM e CEST, copie da nota de compra do fornecedor ou confirme com o contador.</p>
  </div>
  <div data-painel="emb" hidden>
    <h3 style="margin:4px 0">Peso e volume (para o cálculo de frete)</h3>
    <div class="linha"><div style="flex:0 1 170px"><label>Peso bruto (kg)</label><input name="weight_kg" inputmode="decimal" value="${p.weight_kg != null ? String(p.weight_kg).replace('.', ',') : ''}" placeholder="estimado: ${String(estimarPesoVol(p).kg).replace('.', ',')}"></div><div style="flex:0 1 170px"><label>Volume (litros)</label><input name="volume_l" inputmode="decimal" value="${p.volume_l != null ? String(p.volume_l).replace('.', ',') : ''}" placeholder="estimado: ${String(estimarPesoVol(p).litros).replace('.', ',')}"></div></div>
    <p style="color:var(--muted);font-size:13px;margin:0 0 12px">Em branco = o sistema estima pela descrição (5L, 12X1L, 500ML, 2KG...). Preencha só se a estimativa estiver errada.</p>
    <h3 style="margin:4px 0">Unidades por caixa <small style="font-weight:normal;color:var(--muted)">(só aparece no sistema)</small></h3>
    <div class="linha"><div style="flex:0 1 150px"><label>Un. por caixa/fardo</label><input name="units_per_box" inputmode="numeric" value="${p.units_per_box ?? ''}" placeholder="${esc(caixaInfo({ description: p.description })?.txt.replace(/\D/g, '') || '')}"></div><div style="flex:1 1 220px"><label>Como vem</label><input name="box_info" value="${esc(p.box_info || '')}" placeholder="ex.: Caixa com 12 un. / Fardo com 6 un."></div><div style="flex:1 1 260px"><label>Fonte</label><input name="box_source" value="${esc(p.box_source || '')}" placeholder="ex.: nota do fornecedor, fabricante"></div></div>
    <p style="color:var(--muted);font-size:13px;margin:0 0 12px">Confira quando a mercadoria chegar e corrija aqui. Em branco = estimado pela descrição (12X1L, C/12...).</p>
    <h3 style="margin:4px 0">Códigos de barras (GTIN/EAN)</h3><div id="codigos"></div><div class="linha" style="margin-top:6px"><input id="novoCodigo" inputmode="numeric" placeholder="Digite ou leia o código de barras" style="flex:0 1 260px"><button type="button" class="btn" id="addCodigo" style="flex:0 0 auto">＋ Adicionar</button></div>
    <h3 style="margin:16px 0 4px">Embalagens de venda</h3><p style="color:var(--muted);font-size:13px;margin:0 0 6px">Ex.: CX com 12 unidades. O preço sugerido usa o custo × fator e a margem da embalagem.</p>
    <div class="tabela"><table><thead><tr><th>Código de barras</th><th>Un.</th><th class="num">Fator</th><th class="num">M.L. %</th><th class="num">Preço R$</th><th></th></tr></thead><tbody id="embs"></tbody></table></div>
    <button type="button" class="btn" id="addEmb" style="margin-top:6px">＋ Embalagem</button>
  </div>
  <div data-painel="docs" hidden><p class="dica" style="margin-top:4px">FDS (FISPQ), ficha técnica, registro ANVISA e laudos do produto. Ao salvar, o sistema procura sozinho a FDS e a ficha técnica na biblioteca do fabricante (Azulim, Start, Only, Tuff, Vorel e outras marcas da Start Química).</p>${p.id ? '<button type="button" class="btn azul" id="abrirDocs">📄 Ver e adicionar fichas</button>' : '<p class="vazio">Salve o produto primeiro.</p>'}</div>
  <p class="dica" id="autoNota" hidden></p>
  <div class="acoes"><button class="btn pri">Salvar</button><button type="button" class="btn" id="cancela">Cancelar</button>${p.id && ehAdmin() ? '<button type="button" class="btn perigo" id="apaga">Excluir</button>' : ''}</div>
  </form>${dl('dlMarca', listas.brand)}</div>`;
  $('#form').scrollIntoView({ behavior: 'smooth' });
  const fp = $('#fp');
  const abrir = (aba) => { $$('[data-aba]').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === aba)); $$('[data-painel]').forEach((d) => (d.hidden = d.dataset.painel !== aba)); };
  $$('[data-aba]').forEach((b) => (b.onclick = () => abrir(b.dataset.aba)));
  if (p.id) {
    const painel = document.createElement('div'); painel.dataset.painel = 'lotes'; painel.hidden = true; $('#fp').insertBefore(painel, $('#fp .acoes'));
    const desenharLotes = async () => {
      const ls = await ok(sb.from('lotes').select('*').eq('product_id', p.id).order('validade', { ascending: true, nullsFirst: false }).order('created_at').limit(200));
      const pode2 = podeEditarProdutos(), comSaldo = ls.filter((l) => Number(l.saldo) > 0);
      painel.innerHTML = `<p style="color:var(--muted);font-size:13px;margin:4px 0 8px">Cada nota de entrada cria um lote com custo e preço próprios. Na venda sai primeiro o lote que <b>vence primeiro</b>; se a quantidade pegar dois lotes, vale o preço do lote mais novo. O preço do produto (catálogo) é o <b>maior</b> entre os lotes com saldo.</p>
        <div class="tabela"><table><thead><tr><th>Lote</th><th>Validade</th><th class="num">Saldo</th><th class="num">Custo</th><th class="num">Varejo</th><th class="num">Atacado</th><th>Entrada</th></tr></thead><tbody>
        ${ls.map((l, k) => `<tr${Number(l.saldo) > 0 ? '' : ' style="color:var(--muted)"'}><td>${k === ls.indexOf(comSaldo[0]) ? '▶ ' : ''}${esc(l.lote || 's/ nº')}</td><td>${l.validade ? dataBR(l.validade) : '—'}</td><td class="num">${String(l.saldo).replace('.', ',')} / ${String(l.qtd_inicial).replace('.', ',')}</td><td class="num">${brl(l.custo)}</td>
          <td class="num">${pode2 && Number(l.saldo) > 0 ? `<input data-lote="${l.id}" data-campo="preco" inputmode="decimal" style="width:90px" value="${dec(l.preco)}">` : brl(l.preco)}</td>
          <td class="num">${pode2 && Number(l.saldo) > 0 ? `<input data-lote="${l.id}" data-campo="preco_atacado" inputmode="decimal" style="width:90px" value="${dec(l.preco_atacado)}">` : (l.preco_atacado != null ? brl(l.preco_atacado) : '—')}</td>
          <td><small>${dataBR(String(l.created_at).slice(0, 10))}</small></td></tr>`).join('') || '<tr><td colspan="7" class="vazio">Nenhum lote ainda. Os lotes nascem na entrada de nota fiscal.</td></tr>'}</tbody></table></div>
        ${comSaldo.length ? '<p class="dica">▶ = lote que sai primeiro na próxima venda.</p>' : ''}`;
      painel.querySelectorAll('[data-lote]').forEach((inp) => (inp.onchange = async () => { try { await ok(sb.from('lotes').update({ [inp.dataset.campo]: inp.value.trim() ? num(inp.value) : null }).eq('id', inp.dataset.lote)); aviso('Preço do lote salvo. O preço do produto passa a ser o maior entre os lotes com saldo.'); } catch (e) { falhou(e); } }));
    };
    desenharLotes().catch(() => {});
    // Movimentação (pedido do dono, 15/12/2026): entradas, vendas, devoluções, contagens e ajustes, com o saldo depois de cada uma.
    const pm = document.createElement('div'); pm.dataset.painel = 'mov'; pm.hidden = true; $('#fp').insertBefore(pm, $('#fp .acoes'));
    const TIPOS_MOV = { entrada: '📥 Entrada', venda: '🛒 Venda', bonificacao: '🎁 Bonificação', devolucao: '↩️ Devolução', contagem: '📋 Contagem', ajuste: '✏️ Ajuste' };
    const quando = (t) => t ? new Date(t).toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).slice(0, 17).replace(',', '') : '—';
    let movCarregado = false;
    const desenharMov = async () => {
      movCarregado = true; pm.innerHTML = '<p class="vazio">Carregando…</p>';
      try {
        const ms = (await ok(sb.rpc('produto_movimentacao', { p_product: p.id }))) || [];
        const qtd = (n) => (Number(n) > 0 ? '+' : '') + fq(n);
        pm.innerHTML = `<p style="color:var(--muted);font-size:13px;margin:4px 0 8px">Tudo o que mexeu no estoque deste produto, do mais novo para o mais antigo. <b>Saldo</b> é o estoque logo depois de cada movimento (estoque de hoje: <b>${fq(p.stock)}</b>).</p>
          <div class="tabela"><table class="mov"><thead><tr><th>Quando</th><th>Movimento</th><th class="num">Qtd.</th><th>Documento</th><th>Cliente / fornecedor</th><th>Por quem</th><th class="num">Saldo</th><th>Obs.</th></tr></thead><tbody>
          ${ms.map((m) => `<tr><td><small>${quando(m.em)}</small></td><td>${TIPOS_MOV[m.tipo] || esc(m.tipo)}</td><td class="num" style="font-weight:600;color:${Number(m.qtd) < 0 ? 'var(--red)' : 'var(--green-d)'}">${qtd(m.qtd)}</td><td>${esc(m.doc || '')}</td><td>${esc(m.quem || '—')}</td><td>${esc(m.por || '—')}</td><td class="num"><b>${fq(m.saldo)}</b></td><td><small>${esc(m.obs || '')}</small></td></tr>`).join('') || '<tr><td colspan="8" class="vazio">Nenhuma movimentação registrada ainda.</td></tr>'}</tbody></table></div>
          ${ms.length >= 1000 ? '<p class="dica">Mostrando os 1.000 movimentos mais recentes.</p>' : ''}<p class="dica">Ajustes feitos à mão no campo Estoque passam a aparecer aqui a partir de 15/12/2026. Antes disso, se o saldo mais antigo não bater, a diferença veio de mudança manual ou da importação inicial.</p>`;
      } catch (e) { movCarregado = false; pm.innerHTML = `<p class="vazio">Não deu para carregar a movimentação: ${esc(e.message || e)}</p>`; }
    };
    $('[data-aba="mov"]').addEventListener('click', () => { if (!movCarregado) desenharMov(); });
    const motEst = $('#motivoEst'); fp.stock.addEventListener('input', () => { motEst.hidden = num(fp.stock.value) === Number(p.stock || 0); });
  }
  const lerPr = () => { $$('[data-pr]').forEach((i) => (f[i.dataset.pr] = num(i.value))); return f; };
  const calc = () => {
    const c = calcPreco(num(fp.cost.value), lerPr());
    $('#custoFinal').value = brl(c.custoFinal); $('#fator').value = c.fator.toFixed(4).replace('.', ','); $('#sugerido').value = c.fator > 0 ? brl(c.preco) : 'margem + deduções ≥ 100%'; $('#pmz').value = brl(c.pmz);
    const ca = precoAtacadoFormado(num(fp.cost.value), f);
    // Atacado automático (pedido do dono, 05/12/2026): segue a formação de atacado (Admin › Formação de preços) enquanto não for digitado à mão.
    const wa = fp.price_wholesale; if (ca.fator > 0 && ca.preco > 0 && (!wa.value.trim() || wa.value === wa.dataset.auto)) { wa.value = Number(ca.preco).toFixed(2).replace(".", ","); wa.dataset.auto = wa.value; }
    const pv = num(fp.price.value), pa = num(wa.value);
    const sugA = ca.fator > 0 && ca.preco ? ` · Sugestão atacado (${ATACADO_MIN}+ un.): <b>${brl(ca.preco)}</b>` : '';
    const abaixo = c.custoFinal > 0 ? [pv && pv < c.custoFinal ? 'varejo' : '', pa && pa < c.custoFinal ? 'atacado' : ''].filter(Boolean) : [];
    const alerta = abaixo.length ? `<br><b style="color:var(--red)">⚠️ Preço de ${abaixo.join(' e ')} ABAIXO DO CUSTO (${brl(c.custoFinal)}): prejuízo.</b>` : '';
    if (pv) { const bruto = pv - c.custoFinal, liq = bruto - pv * c.deducoes / 100; $('#lucros').innerHTML = `Lucro bruto: <b>${brl(bruto)}</b> (${((bruto / pv) * 100).toFixed(1).replace('.', ',')}%) · Lucro líquido: <b>${brl(liq)}</b> (${((liq / pv) * 100).toFixed(1).replace('.', ',')}%)${pv < c.pmz ? ' · <b style="color:var(--red)">abaixo do PMZ (prejuízo)</b>' : ''}${sugA}${alerta}`; }
    else $('#lucros').textContent = 'Informe o preço de venda (ou use a sugestão).';
    desenharEmb();
    return c;
  };
  $('#usarSug').onclick = () => { const c = calc(); if (c.preco) { fp.price.value = dec(c.preco); const ca = precoAtacadoFormado(num(fp.cost.value), f); if (ca.preco > 0) fp.price_wholesale.value = dec(ca.preco); S.sujo = true; calc(); } };
  fp.price_wholesale.addEventListener('input', () => calc());
  // Impostos da venda: recalculados quando muda o NCM ou o CSOSN (aba Tributos).
  const atualizarImpostos = () => {
    const im = impostosVenda({ ncm: fp.ncm.value, cst: fp.cst.value });
    Object.entries(im.valores).forEach(([k, v]) => { f[k] = v; const i = $(`[data-pr="${k}"]`); if (i) i.value = dec(v); });
    $('#notaImp').innerHTML = `🔒 Calculado pelo sistema · regime <b>${esc(im.regime)}</b>${im.notas.length ? ' · ' + im.notas.map(esc).join(' · ') : ''}. Custo operac., comissão, outros e enc. financ. seguem o <b>Admin › Formação de preços</b>.`;
    calc();
  };
  fp.ncm.addEventListener('input', atualizarImpostos); fp.cst.addEventListener('change', atualizarImpostos);
  // Grupo / subgrupo / classe: "＋ Cadastrar novo…" pede o nome e já deixa escolhido.
  const ROT_COMBO = { group_name: 'grupo', subgroup: 'subgrupo', class_name: 'classe' };
  const ligarCombo = (sel) => {
    let ant = sel.value;
    sel.onchange = async () => {
      if (sel.value === '__novo') {
        const r = await dialogo(`<h2 style="margin-top:0">Cadastrar ${ROT_COMBO[sel.name]}</h2><label>Nome do ${ROT_COMBO[sel.name]}</label><input id="dNovo" maxlength="40">`, 'Adicionar', () => $('#dNovo').value.trim().toUpperCase(), () => setTimeout(() => $('#dNovo').focus(), 30));
        if (!r) { sel.value = ant; return; }
        if (![...sel.options].some((o) => o.value === r)) sel.add(new Option(r, r), sel.options[sel.options.length - 1]);
        sel.value = r;
      }
      ant = sel.value; S.sujo = true;
      if (sel.name === 'group_name') { $('#boxSub').innerHTML = combo('subgroup', '', opSub(sel.value)); ligarCombo(fp.subgroup); }
    };
  };
  $$('#fp [data-combo]').forEach(ligarCombo);
  if ($('#abrirDocs')) $('#abrirDocs').onclick = () => dialogoDocsProduto(p);
  // Preenchimento automático (pedido do dono, 15/12/2026): pela descrição e marca, copia do produto mais parecido o que estiver em branco
  // (NCM, CEST, grupo, subgrupo e classe). O usuário confere antes de salvar.
  const autoPreencher = () => {
    const desc = fp.description.value.trim(); if (desc.length < 4) return;
    const feitos = [];
    const sim = produtoParecido(desc, fp.brand.value, todos, 'ncm');
    if (sim && !soDig(fp.ncm.value)) { fp.ncm.value = sim.ncm; if (sim.cest && !soDig(fp.cest.value)) fp.cest.value = sim.cest; feitos.push(`NCM ${sim.ncm}`); atualizarImpostos(); }
    const simG = produtoParecido(desc, fp.brand.value, todos, 'group_name');
    if (simG) for (const k of ['group_name', 'subgroup', 'class_name']) {
      const sel = fp[k]; if (!sel || sel.value || !simG[k]) continue;
      const v = String(simG[k]).toUpperCase(); if (![...sel.options].some((o) => o.value === v)) sel.add(new Option(v, v), sel.options[sel.options.length - 1]);
      sel.value = v; feitos.push({ group_name: 'grupo', subgroup: 'subgrupo', class_name: 'classe' }[k] + ' ' + v);
      if (k === 'group_name') { $('#boxSub').innerHTML = combo('subgroup', '', opSub(v)); ligarCombo(fp.subgroup); }
    }
    if (feitos.length) { const n = $('#autoNota'); n.hidden = false; n.innerHTML = `✨ Preenchido pelo produto parecido <b>${esc((sim || simG).description)}</b>: ${feitos.map(esc).join(', ')}. Confira antes de salvar (NCM: na dúvida, o contador confirma).`; S.sujo = true; }
  };
  fp.description.addEventListener('change', autoPreencher); fp.brand.addEventListener('change', autoPreencher);
  if (p.id && !soDig(p.ncm)) autoPreencher();
  // (+) Histórico das compras anteriores do produto.
  if ($('#histCompras')) $('#histCompras').onclick = async () => {
    try {
      const h = await ok(sb.rpc('historico_compras', { p_product: p.id }));
      await dialogo(`<h2 style="margin-top:0">Histórico de compras</h2><p style="color:var(--muted);margin-top:0">${esc(p.code)} · ${esc(p.description)}</p>
        ${h.length ? `<div class="tabela"><table><thead><tr><th>Data</th><th>NF</th><th>Fornecedor</th><th class="num">Qtd</th><th class="num">Custo na nota</th><th class="num">Custo / un.</th><th>Lote · validade</th></tr></thead><tbody>
        ${h.map((x) => `<tr><td>${dataBR(x.data)}</td><td>${esc(x.nota || '')}</td><td>${esc(x.fornecedor || '')}</td><td class="num">${dec(x.quantidade)} ${esc(x.unidade || '')}${Number(x.fator) > 1 ? ' ×' + dec(x.fator) : ''}</td><td class="num">${brl(x.custo_nota)}</td><td class="num"><b>${brl(x.custo_unidade)}</b></td><td><small>${esc(x.lote || '—')}${x.validade ? ' · ' + dataBR(x.validade) : ''}</small></td></tr>`).join('')}</tbody></table></div>`
        : '<p class="vazio">Nenhuma compra registrada para este produto. As compras entram pela entrada de nota fiscal.</p>'}`, 'Fechar', null, () => $('.fundo-dialogo:last-child .dialogo').classList.add('largo'));
    } catch (e) { falhou(e); }
  };
  [...$$('[data-pr]'), fp.cost, fp.price].forEach((i) => i.addEventListener('input', calc));
  // Códigos de barras
  const desenharCodigos = () => { $('#codigos').innerHTML = codigos.map((c, k) => `<span class="chip">${esc(c)}${k === 0 ? ' <small>(principal)</small>' : ''} <a href="#" data-xc="${k}" style="color:var(--red);text-decoration:none">✕</a></span>`).join(' ') || '<p class="vazio" style="padding:4px">Nenhum código de barras.</p>'; $$('[data-xc]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); codigos.splice(a.dataset.xc, 1); S.sujo = true; desenharCodigos(); })); };
  $('#addCodigo').onclick = () => { const c = soDig($('#novoCodigo').value); if (c.length < 8) return aviso('Código de barras precisa ter de 8 a 14 números.', true); if (!codigos.includes(c)) codigos.push(c); $('#novoCodigo').value = ''; S.sujo = true; desenharCodigos(); };
  $('#novoCodigo').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#addCodigo').click(); } };
  // Embalagens de venda
  function desenharEmb() {
    const custo = num(fp.cost.value);
    $('#embs').innerHTML = embalagens.map((x, k) => { const sug = calcPreco(custo * (num(x.factor) || 1), { ...f, margem: x.margin ?? f.margem }).preco; return `<tr data-e="${k}"><td><input data-ec="ean" value="${esc(x.ean || '')}" inputmode="numeric" style="width:150px"></td><td><input data-ec="unit" value="${esc(x.unit || '')}" style="width:70px"></td><td class="num"><input data-ec="factor" value="${dec(x.factor)}" inputmode="decimal" style="width:70px"></td><td class="num"><input data-ec="margin" value="${dec(x.margin ?? f.margem)}" inputmode="decimal" style="width:70px"></td><td class="num"><input data-ec="price" value="${dec(x.price)}" inputmode="decimal" style="width:100px" placeholder="${dec(sug)}"><br><small style="color:var(--muted)">sug. ${brl(sug)}</small></td><td><button type="button" class="btn perigo" data-xe="${k}" style="padding:3px 8px">✕</button></td></tr>`; }).join('') || '<tr><td colspan="6" class="vazio">Nenhuma embalagem além da unidade.</td></tr>';
    $$('#embs [data-ec]').forEach((i) => (i.onchange = () => { const x = embalagens[i.closest('[data-e]').dataset.e]; x[i.dataset.ec] = ['factor', 'margin', 'price'].includes(i.dataset.ec) ? num(i.value) : i.value.trim().toUpperCase(); calc(); }));
    $$('#embs [data-xe]').forEach((b) => (b.onclick = () => { embalagens.splice(b.dataset.xe, 1); S.sujo = true; desenharEmb(); }));
  }
  $('#addEmb').onclick = () => { embalagens.push({ unit: 'CX', factor: 12, margin: f.margem, ean: '', price: null }); S.sujo = true; desenharEmb(); };
  desenharCodigos(); atualizarImpostos();
  $('#cancela').onclick = () => ($('#form').innerHTML = '');
  if ($('#apaga')) $('#apaga').onclick = async () => { if (!await confirmar('Excluir este produto?')) return; try { await ok(sb.from('products').delete().eq('id', p.id)); aviso('Produto excluído.'); $('#form').innerHTML = ''; depois(); } catch (e) { falhou(e); } };
  fp.onsubmit = async (e) => {
    e.preventDefault(); const d = Object.fromEntries(new FormData(fp)); lerPr();
    // Obrigatórios: mostra a aba onde falta e marca o campo em vermelho.
    const obrig = [['brand', 'dados', 'fabricante'], ['description', 'dados', 'descrição'], ['unit', 'dados', 'unidade'], ['cost', 'preco', 'custo'], ['price', 'preco', 'preço de venda']];
    $$('#fp .falta').forEach((i) => i.classList.remove('falta'));
    const faltam = obrig.filter(([n]) => !String(d[n] ?? '').trim() || (['cost', 'price'].includes(n) && !num(d[n])));
    if (faltam.length) { faltam.forEach(([n]) => fp[n].classList.add('falta')); abrir(faltam[0][1]); return aviso('Preencha: ' + faltam.map((x) => x[2]).join(', '), true); }
    const ncm = soDig(d.ncm); if (ncm && ncm.length !== 8) { abrir('trib'); fp.ncm.classList.add('falta'); return aviso('O NCM precisa ter 8 números.', true); }
    { const cf = calcPreco(num(d.cost), f).custoFinal, pa = String(d.price_wholesale || '').trim() ? num(d.price_wholesale) : 0;
      const ab = cf > 0 ? [num(d.price) < cf ? 'varejo ' + brl(num(d.price)) : '', pa && pa < cf ? 'atacado ' + brl(pa) : ''].filter(Boolean) : [];
      if (ab.length && !(await dialogo(`<h2 style="margin-top:0">⚠️ Preço abaixo do custo</h2><p>Preço de <b>${ab.join(' e ')}</b> está abaixo do custo final (${brl(cf)}): cada venda dá prejuízo.</p>`, 'Salvar mesmo assim'))) { abrir('preco'); return; } }
    const reg = {
      ...(p.id ? {} : { code: null }), mfr_code: d.mfr_code.trim() || null, description: d.description.trim().toUpperCase(), pdv_description: d.pdv_description.trim().toUpperCase() || null,
      brand: d.brand.trim().toUpperCase(), group_name: d.group_name.trim().toUpperCase() || null, subgroup: d.subgroup.trim().toUpperCase() || null, class_name: d.class_name.trim().toUpperCase() || null,
      unit: d.unit.trim().toUpperCase(), unit_tax: d.unit_tax.trim().toUpperCase() || null, unit_multiple: d.unit_multiple ? num(d.unit_multiple) : null, stock: num(d.stock),
      location: d.location.trim() || null, shelf: d.shelf.trim() || null, active: !d.inativo,
      cost: num(d.cost), price: num(d.price), price_wholesale: String(d.price_wholesale || '').trim() ? num(d.price_wholesale) : null, weight_kg: String(d.weight_kg || '').trim() ? num(d.weight_kg) : null, volume_l: String(d.volume_l || '').trim() ? num(d.volume_l) : null, units_per_box: String(d.units_per_box || '').trim() ? num(d.units_per_box) : null, box_info: String(d.box_info || '').trim() || null, box_source: String(d.box_source || '').trim() || null, pricing: { ...f }, freight_pct: f.frete, tax_pct: r2((Number(f.ipi) || 0) + (Number(f.st) || 0)), other_pct: f.outros_c, margin_pct: f.margem,
      ncm: ncm || null, cest: soDig(d.cest) || null, cfop: soDig(d.cfop) || null, origin: d.origin, cst: d.cst,
      ean: codigos[0] || null, barcodes: codigos.length ? codigos : null, packages: embalagens.length ? embalagens.map((x) => ({ ean: soDig(x.ean) || null, unit: x.unit || 'CX', factor: num(x.factor) || 1, margin: x.margin ?? f.margem, price: x.price || calcPreco(num(d.cost) * (num(x.factor) || 1), { ...f, margem: x.margin ?? f.margem }).preco })) : null,
      updated_at: new Date().toISOString(),
    };
    try {
      const salvo = await ok(p.id ? sb.from('products').update(reg).eq('id', p.id).select('id,code').single() : sb.from('products').insert(reg).select('id,code').single());
      // Ajuste manual de estoque: fica registrado na aba Movimentação.
      if (p.id && reg.stock !== Number(p.stock || 0)) { try { await ok(sb.from('estoque_ajustes').insert({ product_id: p.id, antes: Number(p.stock || 0), depois: reg.stock, motivo: String(d.motivo_estoque || '').trim() || null, feito_por: S.perfil?.full_name || null })); } catch (e3) { console.warn(e3); } }
      // Fichas do fabricante: liga sozinho a FDS e a ficha técnica que a biblioteca tiver.
      let nDocs = 0; try { nDocs = await fdsLigarAuto([{ id: salvo.id, description: reg.description, brand: reg.brand }]); } catch (e2) { console.warn(e2); }
      aviso((p.id ? 'Produto salvo.' : `Produto salvo com o código ${salvo.code}.`) + (nDocs ? ` ${nDocs === 2 ? 'FDS e ficha técnica ligadas' : 'Ficha do fabricante ligada'} automaticamente.` : '')); $('#form').innerHTML = ''; depois();
    }
    catch (err) { falhou(String(err.message || err).includes('products_code_key') ? 'já existe um produto com este código interno' : err); }
  };
}
// CSV com cabeçalho: codigo;descricao;marca;unidade;estoque;preco (aceita vírgula ou ponto e vírgula)
async function importarCsv(arq, depois) {
  if (!arq) return;
  const txt = (await arq.text()).replace(/^﻿/, '');
  const linhas = txt.split(/\r?\n/).filter((l) => l.trim());
  const sep = (linhas[0].match(/;/g) || []).length >= (linhas[0].match(/,/g) || []).length ? ';' : ',';
  const cab = linhas[0].toLowerCase().split(sep).map((c) => c.trim().normalize('NFD').replace(/[̀-ͯ]/g, ''));
  const col = (...nomes) => cab.findIndex((c) => nomes.some((n) => c.startsWith(n)));
  const ix = { code: col('cod'), description: col('desc', 'produto', 'nome'), brand: col('marca'), unit: col('un'), stock: col('estoque', 'qtd', 'quant'), price: col('preco', 'valor') };
  if (ix.code < 0 || ix.description < 0) return aviso('A planilha precisa das colunas "código" e "descrição".', true);
  const regs = linhas.slice(1).map((l) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''))).filter((c) => c[ix.code]).map((c) => ({
    code: c[ix.code], description: c[ix.description], brand: ix.brand >= 0 ? c[ix.brand] : null, unit: ix.unit >= 0 ? c[ix.unit] : null,
    stock: ix.stock >= 0 ? num(c[ix.stock]) : 0, price: ix.price >= 0 ? num(String(c[ix.price]).replace(/R\$\s*/, '')) : 0, updated_at: new Date().toISOString(),
  }));
  try {
    for (let i = 0; i < regs.length; i += 500) await ok(sb.from('products').upsert(regs.slice(i, i + 500), { onConflict: 'code' }));
    aviso(regs.length + ' produtos importados/atualizados.'); depois();
  } catch (e) { falhou(e); }
}

// ---------- clientes ----------
const formatarDoc = (c) => (c.length === 11 ? c.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : c.length === 14 ? c.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : c);
async function buscarClientes(t, limite = 50) {
  let q = sb.from('clients').select('*').order('name').limit(limite);
  t = limpaBusca(t);
  if (t) {
    const f = [`name.ilike.%${t}%`, `email.ilike.%${t}%`, `phone.ilike.%${t}%`, `doc.ilike.%${t}%`];
    const d = soDig(t);
    if (d && d.length <= 6) f.push(`code.eq.${Number(d)}`);
    if (d.length >= 3) f.push(`doc.ilike.%${formatarDoc(d)}%`);
    q = q.or(f.join(','));
  }
  return ok(q);
}
async function clientePorDoc(dig) {
  if (!dig) return null;
  const cs = await ok(sb.from('clients').select('*').or(`doc.eq.${dig},doc.eq.${formatarDoc(dig)}`).limit(1));
  return cs[0] || null;
}
// Dados públicos do CNPJ: BrasilAPI (nome e situação) + CNPJ.ws (e-mail e telefone, que a BrasilAPI quase nunca traz).
// Porte do CNPJ (script 66): MEI, ME (código 1), EPP (3) ou DEMAIS (5); natureza jurídica 1xxx = órgão público.
const porteCnpj = (mei, cod) => (mei ? 'MEI' : ({ 1: 'ME', 3: 'EPP', 5: 'DEMAIS' })[Number(cod)] || '');
async function buscarCnpj(c) {
  try {
    const r = await fetch('https://brasilapi.com.br/api/cnpj/v1/' + c).catch(() => null);
    if (!r || !r.ok) { // reserva: cnpj.ws (quando a BrasilAPI falha ou ainda não tem o CNPJ)
      const w = await fetch('https://publica.cnpj.ws/cnpj/' + c).catch(() => null); if (!w || !w.ok) return null;
      const d = await w.json(), e = d.estabelecimento || {};
      return { porte: porteCnpj(d.simples?.mei === 'Sim', d.porte?.id), natureza_cod: String(d.natureza_juridica?.id || '').replace(/\D/g, ''), natureza: d.natureza_juridica?.descricao || '', nome: d.razao_social || e.nome_fantasia || '', email: e.email ? String(e.email).toLowerCase() : '', fone: e.telefone1 ? String((e.ddd1 || '') + e.telefone1).replace(/\D/g, '').replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : '', situacao: String(e.situacao_cadastral || 'encontrado').toLowerCase(), abertura: e.data_inicio_atividade || '', endereco: [e.tipo_logradouro && e.logradouro ? e.tipo_logradouro + ' ' + e.logradouro : e.logradouro, e.numero, e.bairro, e.cidade?.nome && e.cidade.nome + '-' + (e.estado?.sigla || '')].filter(Boolean).join(', ') };
    }
    const d = await r.json();
    let email = d.email, fone = d.ddd_telefone_1;
    if (!email || !fone) {
      try { const e = (await (await fetch('https://publica.cnpj.ws/cnpj/' + c)).json()).estabelecimento || {}; email = email || e.email; fone = fone || (e.telefone1 ? (e.ddd1 || '') + e.telefone1 : ''); } catch { /* segue */ }
    }
    return { porte: porteCnpj(d.opcao_pelo_mei === true, d.codigo_porte), natureza_cod: String(d.codigo_natureza_juridica || ''), natureza: d.natureza_juridica || '', nome: d.razao_social || d.nome_fantasia || '', email: email ? String(email).toLowerCase() : '', fone: fone ? String(fone).replace(/\D/g, '').replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : '', situacao: (d.descricao_situacao_cadastral || 'encontrado').toLowerCase(), abertura: d.data_inicio_atividade || '', endereco: [d.logradouro, d.numero, d.bairro, d.municipio && d.municipio + '-' + d.uf].filter(Boolean).join(', ') };
  } catch { return null; }
}
// Cria o cliente (o banco gera o código) ou atualiza o cadastro existente. Se o CPF/CNPJ já existir, reaproveita.
async function salvarCliente(id, dados) {
  if (!id && dados.doc) { const ja = await clientePorDoc(soDig(dados.doc)); if (ja) id = ja.id; }
  if (id) return ok(sb.from('clients').update(dados).eq('id', id).select('id,code').single());
  return ok(sb.from('clients').insert(dados).select('id,code').single());
}
// Clientes: abre só com dois botões grandes; o formulário ou a lista aparecem depois do clique.
async function telaClientes(modo) {
  app.innerHTML = `${secao('clientes', '#/clientes/' + modo)}
  <div id="form"></div>
  ${modo === 'lista' ? `<div class="linha"><input id="busca" placeholder="Buscar por nome, código, CPF/CNPJ, telefone ou e-mail"></div>
  <div class="tabela" style="margin-top:12px"><table><thead><tr><th>Cód.</th><th>Nome / Razão social</th><th class="esconde-cel">CPF / CNPJ</th><th>Telefone</th><th class="esconde-cel">E-mail</th></tr></thead><tbody id="lista"></tbody></table></div>` : ''}`;
  if (modo === 'novo') { formCliente(null, () => (location.hash = '#/clientes/lista'), () => (location.hash = '#/clientes')); setTimeout(() => $('#cdoc') && $('#cdoc').focus(), 50); return; }
  if (modo !== 'lista') return;
  const carregar = async () => {
    const cs = await buscarClientes($('#busca').value, 300);
    $('#lista').innerHTML = cs.map((c) => `<tr class="clica" data-id="${c.id}"><td><b>${c.code}</b></td><td>${esc(c.name)}</td><td class="esconde-cel">${esc(c.doc || '')}</td><td>${esc(c.phone || '')}</td><td class="esconde-cel">${esc(c.email || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="vazio">Nenhum cliente.</td></tr>';
    $$('#lista tr[data-id]').forEach((tr) => (tr.onclick = () => formCliente(cs.find((c) => c.id === tr.dataset.id), carregar)));
  };
  let t; $('#busca').oninput = () => { clearTimeout(t); t = setTimeout(carregar, 300); };
  carregar(); $('#busca').focus();
}
// ---------- crédito: análise para venda a prazo (pedido do dono, 05/12/2026) ----------
// Venda a prazo = fica "a receber" (não paga na hora), em qualquer forma menos cartão (o risco do cartão é da operadora).
// Regras no banco (script 41): CPF/CNPJ no cadastro, sem bloqueio do administrador, sem venda vencida há mais de N dias,
// dentro do limite de crédito e, para CNPJ, situação ATIVA na Receita e empresa aberta há pelo menos N meses.
const FORMAS_CARTAO = ['Cartão de crédito', 'Cartão de débito'];
const FORMAS_PRAZO_ORC = ['Boleto', 'A prazo (fiado)']; // no orçamento, estas indicam que o cliente vai pagar depois
// Pix aguardando o pagamento (vencimento até hoje) não é venda a prazo: não passa pela análise de crédito (script 56).
const ehAPrazo = (forma, pago, venc) => !pago && !FORMAS_CARTAO.includes(forma) && !(forma === 'Pix' && (!venc || venc <= hoje()));
const LINKS_CREDITO = [['https://www.pesquisaprotesto.com.br/', 'Protestos em cartório (todo o Brasil)'], ['https://pje1g-consulta.tjba.jus.br/', 'Processos no TJBA (PJe 1º grau)'], ['https://portaldatransparencia.gov.br/sancoes/consulta', 'Empresas punidas pelo governo (CEIS/CNEP)'], ['https://solucoes.receita.fazenda.gov.br/Servicos/certidaointernet/PJ/Emitir', 'Certidão federal (Receita/PGFN)']];
// Justiça (script 42): API pública e gratuita do Diário de Justiça Eletrônico Nacional (CNJ), todos os tribunais.
// Conta os processos dos últimos 3 anos em que o cliente é RÉU (polo passivo), separando os de cobrança.
const CLASSE_COBRANCA = /EXECU|MONIT|CUMPRIMENTO DE SENTEN|COBRAN|FAL[EÊ]NCIA|INSOLV|RECUPERA[CÇ][AÃ]O JUDICIAL|BUSCA E APREENS|DESPEJO/i;
const normNome = (t) => ' ' + semAcento(t).toUpperCase().replace(/[^A-Z0-9 ]/g, ' ') + ' ';
const nomeChave = (t) => normNome(t).replace(/ (LTDA|ME|EPP|EIRELI|S ?A|MEI|SS|SOCIEDADE EMPRESARIA LIMITADA) /g, ' ').replace(/ (LTDA|ME|EPP|EIRELI|S ?A|MEI) /g, ' ').replace(/\s+/g, '');
async function consultaJudicial(nome) {
  const alvo = nomeChave(nome); if (alvo.length < 6) return null;
  const desde = new Date(Date.now() - 3 * 365 * 864e5).toISOString().slice(0, 10), procs = new Map();
  for (let pg = 1; pg <= 5; pg++) {
    const r = await fetch(`https://comunicaapi.pje.jus.br/api/v1/comunicacao?nomeParte=${encodeURIComponent(String(nome).trim())}&itensPorPagina=100&pagina=${pg}`);
    if (!r.ok) throw new Error('consulta da Justiça (CNJ) indisponível: ' + r.status);
    const its = (await r.json()).items || [];
    its.forEach((i) => {
      if (String(i.data_disponibilizacao || '') < desde) return;
      if (!(i.destinatarios || []).some((d) => d.polo === 'P' && nomeChave(d.nome) === alvo)) return;
      const k = i.numero_processo; if (!k || procs.has(k)) return;
      procs.set(k, { processo: i.numeroprocessocommascara || k, classe: i.nomeClasse || '', tribunal: i.siglaTribunal || '', orgao: i.nomeOrgao || '', data: i.data_disponibilizacao, link: i.link || '', cobranca: CLASSE_COBRANCA.test(i.nomeClasse || '') });
    });
    if (its.length < 100) break;
  }
  const lista = [...procs.values()].sort((a, b) => (a.cobranca === b.cobranca ? String(b.data).localeCompare(String(a.data)) : a.cobranca ? -1 : 1));
  return { cobrancas: lista.filter((p) => p.cobranca).length, outros: lista.filter((p) => !p.cobranca).length, processos: lista.slice(0, 30) };
}
// Sites do governo (SEFAZ-BA, Portal da Transparência, CNJ) recusam conexão de fora do Brasil: as funções que os consultam
// rodam na região de São Paulo (sem isso o Supabase escolhe a região, às vezes nos EUA, e a consulta fica pendurada).
const REGIAO_BR = '?forceFunctionRegion=sa-east-1';
// Certidão de débitos tributários da SEFAZ-BA (script 43), emitida pela função cnd-ba no servidor (o site da SEFAZ não aceita chamada direta do navegador).
async function consultaCndBA(doc) {
  const { data, error } = await sb.functions.invoke('cnd-ba' + REGIAO_BR, { body: { doc: soDig(doc) } });
  if (error || !data?.ok) throw new Error('certidão da SEFAZ-BA indisponível agora' + (data?.motivo ? ' (' + data.motivo + ')' : ''));
  return data;
}
const CND_TXT = { negativa: 'NEGATIVA (sem débitos)', positiva_efeito_negativa: 'POSITIVA COM EFEITO DE NEGATIVA (débito parcelado ou suspenso)', positiva: 'POSITIVA (tem débito)', nao_emitida: 'NÃO EMITIDA pela SEFAZ' };
// Análise de crédito: Receita (situação e abertura do CNPJ), Justiça (CNJ) e certidão estadual (SEFAZ-BA) consultadas automaticamente.
// "forcar" = consulta agora (cada orçamento/venda); sem forcar, reaproveita se a Receita tem menos de 30 dias e as outras menos de 1 dia.
// Cliente ainda sem cadastro (só o CPF/CNPJ digitado): consulta tudo e analisa aqui mesmo, sem gravar.
let CEIS_SEM_CHAVE = false; // a função credito avisa quando a chave do Portal da Transparência ainda não foi cadastrada
async function analiseCredito(cli, valor = 0, forcar = false) {
  const pedir = () => ok(sb.rpc('credito_analise', { p_client: cli.id || null, p_doc: cli.doc || null, p_valor: Number(valor) || 0 }));
  let a = await pedir(), nomeRF = '', mudou = false; const falhas = [];
  const doc = String(a.doc || ''), novo = !a.cliente_id, rg = a.regras || {}, dia = 864e5;
  if (doc.length !== 11 && doc.length !== 14) return a;
  const velho = (t, d) => forcar || novo || !t || Date.now() - new Date(t).getTime() > d * dia;
  if (doc.length === 14 && (velho(a.consultado_em, Number(rg.consulta_dias) || 30) || !a.porte)) {
    const r = await buscarCnpj(doc);
    if (r) {
      nomeRF = r.nome || ''; const sit = r.situacao === 'encontrado' ? '' : r.situacao;
      if (novo) Object.assign(a, { situacao: sit, abertura: r.abertura || null, consultado_em: new Date().toISOString(), porte: r.porte || null, natureza: r.natureza || null, publico: String(r.natureza_cod || '').startsWith('1') });
      else {
        await ok(sb.rpc('credito_registrar_cnpj', { p_client: a.cliente_id, p_situacao: sit, p_abertura: r.abertura || null }));
        if (r.porte || r.natureza_cod) await ok(sb.rpc('credito_registrar_porte', { p_client: a.cliente_id, p_porte: r.porte || null, p_natureza_cod: r.natureza_cod || null, p_natureza: r.natureza || null }));
        mudou = true;
      }
    } else falhas.push('Receita Federal: consulta do CNPJ indisponível agora');
  }
  // Justiça e SEFAZ ao mesmo tempo
  const nome = nomeRF || a.nome || cli.name || '';
  await Promise.all([
    velho(a.jud_consultado_em, 1) && (async () => {
      try {
        const j = await consultaJudicial(nome); if (!j) return;
        if (novo) Object.assign(a, { jud_cobrancas: j.cobrancas, jud_outros: j.outros, jud_processos: j.processos, jud_consultado_em: new Date().toISOString() });
        else { await ok(sb.rpc('credito_registrar_judicial', { p_client: a.cliente_id, p_cobrancas: j.cobrancas, p_outros: j.outros, p_processos: j.processos })); mudou = true; }
      } catch (e) { falhas.push('Justiça (CNJ): ' + e.message + '. Vale a última consulta' + (a.jud_consultado_em ? ' de ' + new Date(a.jud_consultado_em).toLocaleDateString('pt-BR') : ' (nenhuma)')); }
    })(),
    !CEIS_SEM_CHAVE && velho(a.ceis_consultado_em, 7) && (async () => {
      try {
        const { data, error } = await sb.functions.invoke('credito' + REGIAO_BR, { body: { acao: 'ceis', doc, client_id: novo ? null : a.cliente_id } });
        if (data?.motivo === 'sem_chave') { CEIS_SEM_CHAVE = true; return; }
        if (error || !data?.ok) throw new Error(data?.motivo || 'consulta indisponível agora');
        if (novo) Object.assign(a, { ceis_qtd: data.qtd, ceis_detalhes: data.detalhes, ceis_consultado_em: new Date().toISOString() });
        else mudou = true;
      } catch (e) { falhas.push('CEIS/CNEP (Portal da Transparência): ' + e.message); }
    })(),
    // Sócios (script 67): Justiça e CEIS/CNEP de cada sócio pessoa física, a cada 30 dias.
    doc.length === 14 && velho(a.socios_consultado_em, 30) && (async () => {
      try {
        const { data, error } = await sb.functions.invoke('credito' + REGIAO_BR, { body: { acao: 'socios', doc, client_id: novo ? null : a.cliente_id } });
        if (error || !data?.ok) throw new Error(data?.motivo || 'consulta indisponível agora');
        if (novo) Object.assign(a, { socios: data.socios, socios_consultado_em: new Date().toISOString() });
        else mudou = true;
      } catch (e) { falhas.push('Sócios: ' + e.message); }
    })(),
    // SEFAZ-BA: a certidão vale 60 dias; no orçamento e na venda reaproveita a de até 7 dias (negativa) ou 1 dia (as outras),
    // e só "Consultar agora" (forcar = 'tudo') emite de novo na hora. A tela espera no máximo 20 s: se a SEFAZ demorar,
    // segue com a última certidão e a emissão termina sozinha em segundo plano (vale na próxima análise).
    (forcar === 'tudo' || novo || !a.cnd_consultado_em || Date.now() - new Date(a.cnd_consultado_em).getTime() > (/negativa/.test(a.cnd_situacao || '') ? 7 : 1) * dia) && (async () => {
      const ultima = '. Vale a última certidão' + (a.cnd_consultado_em ? ' de ' + new Date(a.cnd_consultado_em).toLocaleDateString('pt-BR') : ' (nenhuma)');
      let pronto = false, terminou = false;
      const emitir = (async () => {
        try {
          const c = await consultaCndBA(doc);
          if (novo) { if (!pronto) Object.assign(a, { cnd_situacao: c.situacao, cnd_numero: c.numero || '', cnd_emissao: c.emissao || '', cnd_consultado_em: new Date().toISOString() }); }
          else { await ok(sb.rpc('credito_registrar_cnd', { p_client: a.cliente_id, p_situacao: c.situacao, p_numero: c.numero || '', p_emissao: c.emissao || '' })); if (!pronto) mudou = true; }
        } catch (e) { if (!pronto) falhas.push('SEFAZ-BA: ' + e.message + ultima); }
        terminou = true;
      })();
      await Promise.race([emitir, new Promise((r) => setTimeout(r, 20000))]);
      if (!terminou) falhas.push('SEFAZ-BA demorando para responder' + ultima + ' (a nova certidão chega sozinha em segundo plano)');
      pronto = true;
    })(),
  ]);
  if (mudou) a = await pedir();
  if (novo) { // mesmas regras do banco (script 43) para quem ainda não tem cadastro
    const mot = (a.motivos || []).filter((t) => !/^CNPJ não verificado/.test(t)), av = [...(a.avisos || [])], hoje = new Date();
    const quando = (t) => new Date(t).toLocaleDateString('pt-BR');
    if (doc.length === 14 && a.consultado_em) {
      if (String(a.situacao || '').toLowerCase() !== 'ativa') mot.push('CNPJ com situação ' + String(a.situacao || 'desconhecida').toUpperCase() + ' na Receita Federal');
      const m = Number(rg.meses_min) || 6, lim = new Date(hoje.getFullYear(), hoje.getMonth() - m, hoje.getDate());
      if (a.abertura && new Date(a.abertura + 'T12:00') > lim) mot.push('empresa aberta há menos de ' + m + ' meses (desde ' + dataBR(a.abertura) + ')');
    } else if (doc.length === 14) mot.push('CNPJ não verificado na Receita Federal (o sistema consulta sozinho; tente de novo)');
    if (a.jud_cobrancas > 0) (doc.length === 14 ? mot : av).push(doc.length === 14 ? a.jud_cobrancas + ' processo(s) de cobrança/execução contra a empresa na Justiça (consulta CNJ de ' + quando(a.jud_consultado_em) + ')' : a.jud_cobrancas + ' possível(is) processo(s) de cobrança com o mesmo nome na Justiça (pode ser homônimo: confira)');
    if (a.jud_outros > 0) av.push(a.jud_outros + ' outro(s) processo(s) em que é ré (trabalhista, consumidor etc.)');
    const ct = ' (consulta de ' + (a.cnd_emissao || quando(a.cnd_consultado_em || hoje)) + ')';
    if (a.cnd_situacao === 'positiva') mot.push('certidão de débitos estaduais POSITIVA: há débito com a SEFAZ-BA' + ct);
    else if (a.cnd_situacao === 'nao_emitida') (doc.length === 14 ? mot : av).push(doc.length === 14 ? 'a SEFAZ-BA não emitiu a certidão negativa da empresa (indica débito ou cadastro irregular no Estado)' + ct : 'a SEFAZ-BA não emitiu a certidão negativa deste CPF' + ct);
    else if (a.cnd_situacao === 'positiva_efeito_negativa') av.push('certidão estadual positiva com efeito de negativa: tem débito parcelado ou suspenso' + ct);
    if (a.ceis_qtd > 0) (doc.length === 14 ? mot : av).push(doc.length === 14 ? 'empresa punida pelo governo (CEIS/CNEP): ' + a.ceis_qtd + ' registro(s) em vigor' : a.ceis_qtd + ' registro(s) no CEIS/CNEP com este CPF');
    (Array.isArray(a.socios) ? a.socios : []).forEach((x) => {
      if (x.ceis_qtd > 0) av.push(`sócio ${x.nome} punido pelo governo (CEIS/CNEP): ${x.ceis_qtd} registro(s) em vigor (pelo nome e parte do CPF)`);
      if (x.jud_cobrancas > 0) av.push(`sócio ${x.nome}: ${x.jud_cobrancas} processo(s) de cobrança na Justiça pelo nome (pode ser homônimo: confira)`);
    });
    if (a.publico) { av.unshift('órgão público: venda por empenho, sem trava de crédito (os pontos abaixo são só informação)', ...mot); mot.length = 0; }
    Object.assign(a, { motivos: mot, avisos: av, ok: !mot.length });
  }
  if (falhas.length) a.avisos = [...(a.avisos || []), ...falhas];
  a.ceis_sem_chave = CEIS_SEM_CHAVE;
  return a;
}
// avista = a forma escolhida não é a prazo: mostra a situação do cliente como alerta, sem barrar.
function caixaCredito(a, titulo = 'Venda a prazo', avista = false) {
  // valores do banco (R$ 1920,84) no formato brasileiro; no cadastro (sem venda) não mostra "+ esta venda R$ 0,00"
  const fmt = (t) => String(t).replace(/ \+ esta venda R\$ 0,00 = R\$ \d+,\d{2}/, '').replace(/R\$ (\d+),(\d{2})/g, (m, i, d) => brl(Number(i + '.' + d)));
  const li = (t, c = '') => `<li${c}>${esc(fmt(t))}</li>`;
  const nums = `Em aberto <b>${brl(a.em_aberto)}</b> · limite <b>${brl(a.limite)}</b>${a.limite_proprio == null ? ' (padrão)' : ''} · disponível <b>${brl(a.disponivel)}</b>`;
  let rec = String(a.doc || '').length === 14 ? `<br><small>Receita Federal: <b>${esc((a.situacao || 'não verificado').toUpperCase())}</b>${a.abertura ? ' · aberta em ' + dataBR(a.abertura) : ''}${a.consultado_em ? ' · consultado em ' + new Date(a.consultado_em).toLocaleDateString('pt-BR') : ''}</small>` : '';
  const ps = Array.isArray(a.jud_processos) ? a.jud_processos : [];
  const jud = (a.jud_consultado_em ? `<br><small>Justiça (CNJ, todos os tribunais): <b>${a.jud_cobrancas || 0}</b> processo(s) de cobrança · ${a.jud_outros || 0} outro(s) como réu · consultado em ${new Date(a.jud_consultado_em).toLocaleDateString('pt-BR')}</small>` : '<br><small>Justiça (CNJ): ainda não consultada.</small>')
    + (ps.length ? `<details><summary><small>Ver processos (${ps.length})</small></summary><ul>${ps.map((p) => `<li${p.cobranca ? '' : ' class="av"'}><small>${p.cobranca ? '<b>cobrança</b> · ' : ''}${esc(String(p.classe || '').toUpperCase())} · ${esc(p.tribunal)} · ${esc(p.orgao)} · ${p.data ? dataBR(String(p.data).slice(0, 10)) : ''} · ${/^https?:\/\//i.test(p.link || '') ? `<a href="${esc(p.link)}" target="_blank" rel="noopener">${esc(p.processo)}</a>` : esc(p.processo)}</small></li>`).join('')}</ul></details>` : '');
  rec += jud;
  rec += a.cnd_consultado_em ? '<br><small>Certidão estadual (SEFAZ-BA): <b>' + esc(CND_TXT[a.cnd_situacao] || a.cnd_situacao || '') + '</b>' + (a.cnd_numero ? ' · nº ' + esc(a.cnd_numero) : '') + ' · ' + esc(a.cnd_emissao || new Date(a.cnd_consultado_em).toLocaleDateString('pt-BR')) + '</small>' : '<br><small>Certidão estadual (SEFAZ-BA): ainda não emitida.</small>';
  rec += linhasCredito63(a);
  if (a.nota) rec = '<br>' + notaCredito(a.nota) + rec;
  // Só a frase principal aparece; a setinha à direita abre o resto (pedido do dono, 14/12/2026).
  const avs = a.avisos || [];
  const caixa = (cl, ic, titulo, corpo) => `<div class="credito ${cl}"><details class="cr-dob"><summary><span class="credito-ic">${ic}</span><b class="cr-tit">${titulo}</b><span class="cr-seta" aria-hidden="true">▾</span></summary>
    <div class="cr-corpo"><small>${nums}</small>${corpo}</div></details></div>`;
  // Limite logo na frase (pedido do dono, 14/12/2026); com compra em aberto, mostra também quanto ainda cabe.
  const lim = ` Limite ${brl(a.limite)}${Number(a.em_aberto) > 0 ? ` <span class="cr-disp">(disponível ${brl(a.disponivel)})</span>` : ''}`;
  if (a.ok) return caixa('ok', '✓', (avista ? 'Cliente sem restrições: venda a prazo também liberada.' : titulo + ': crédito liberado.') + lim,
    `${rec}${avs.length ? `<ul>${avs.map((t) => li(t)).join('')}</ul>` : ''}`);
  return caixa('ruim', '!', avista ? 'ATENÇÃO: este cliente está BLOQUEADO para venda a prazo.' : titulo + ': BLOQUEADA pela análise de crédito.',
    `<ul>${a.motivos.map((t) => li(t)).join('')}</ul>${rec}${avs.length ? `<ul>${avs.map((t) => li(t, ' class="av"')).join('')}</ul>` : ''}
    <small>${avista ? 'À vista (Pix, dinheiro ou cartão) pode vender normalmente. Não aceite boleto nem fiado sem a liberação do administrador.' : ehAdmin() ? 'Você é administrador: pode liberar mesmo assim (a liberação fica registrada).' : 'Receba à vista (Pix, dinheiro ou cartão) ou peça a liberação ao administrador.'}</small>`);
}
// Cliente novo (ainda sem código): ao digitar o CPF/CNPJ já mostra a análise (Receita, Justiça e SEFAZ-BA), sem gravar.
async function analiseNovoCliente(d) {
  const box = $('#credNovo'); if (!box) return; box.dataset.doc = d;
  box.innerHTML = '<p class="dica" style="margin:8px 0">🔎 Analisando o cliente: Receita Federal, Justiça (CNJ) e certidão da SEFAZ-BA…</p>';
  try { const a = await analiseCredito({ doc: d, name: $('#cnome')?.value || '' }, 0, true); if (box.dataset.doc === d) box.innerHTML = '<div style="margin:8px 0">' + caixaCredito(a, 'Venda a prazo', true) + '</div>'; }
  catch (e) { if (box.dataset.doc === d) box.innerHTML = '<p class="dica">Não consegui analisar o crédito: ' + esc(e.message) + '</p>'; }
}
// Quadro "Crédito" no cadastro do cliente.
async function quadroCredito(c) {
  const box = $('#credCli'); if (!box) return;
  const desenhar = async (forcar) => {
    box.innerHTML = '<p class="dica" style="margin:0">Analisando o crédito…</p>';
    let a; try { a = await analiseCredito(c, 0, forcar); } catch (e) { box.innerHTML = `<p class="dica">Não consegui analisar o crédito: ${esc(e.message)}</p>`; return; }
    const adm = ehAdmin(), rg = a.regras || {};
    box.innerHTML = `${caixaCredito(a, 'Venda a prazo para este cliente')}
      ${adm ? `<div class="linha" style="margin-top:10px"><div style="flex:0 1 200px"><label>Limite de crédito R$</label><input id="crLim" inputmode="decimal" value="${a.limite_proprio != null ? String(a.limite_proprio).replace('.', ',') : ''}" placeholder="padrão: ${brl(rg.limite_padrao)}"></div>
        <div style="flex:0 1 auto;align-self:flex-end"><label style="display:flex;gap:8px;align-items:center;color:var(--ink);margin:0 0 10px"><input type="checkbox" id="crFixo" style="width:auto" ${a.limite_fixo ? 'checked' : ''}> 🔒 Fixar o limite (não ajustar sozinho)</label><label style="display:flex;gap:8px;align-items:center;color:var(--ink);margin:0 0 10px"><input type="checkbox" id="crBloq" style="width:auto" ${a.bloqueado ? 'checked' : ''}> Bloquear venda a prazo</label></div>
        <div style="flex:2 1 240px"><label>Motivo do bloqueio</label><input id="crMot" value="${esc(a.motivo_bloqueio || '')}" placeholder="ex.: nome no SPC, cheque devolvido…"></div></div>
        <div class="acoes"><button type="button" class="btn azul" id="crSalvar">💾 Salvar crédito</button><button type="button" class="btn" id="crCnpj">🔄 Consultar agora (Receita, Justiça e SEFAZ)</button><button type="button" class="btn" id="crRegras">⚙ Regras gerais</button></div>` : `<div class="acoes"><button type="button" class="btn" id="crCnpj">🔄 Consultar agora (Receita, Justiça e SEFAZ)</button></div>`}
      <div id="crFichaBox"></div>
      <p class="dica" style="margin-top:10px">🤖 Consultados sozinhos: Receita Federal, Justiça (CNJ) e certidão estadual (SEFAZ-BA) quando o cliente entra no orçamento ou na venda; CEIS/CNEP (com a chave do Portal da Transparência) a cada 7 dias; dívida ativa da União (PGFN) toda segunda; e, para quem compra a prazo, uma conferência por semana com aviso no celular se algo piorar. 🔎 <b>Protesto, SPC/Serasa e as certidões federal e municipal não têm consulta gratuita automática</b>; para cliente novo, confira à mão: ${LINKS_CREDITO.map(([u, t]) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`).join(' · ')}. Achou restrição? Bloqueie acima e escreva o motivo.</p>`;
    fichaDoCliente(c, $('#crFichaBox'), () => desenhar());

    $('#crCnpj').onclick = () => desenhar('tudo');
    if ($('#crSalvar')) $('#crSalvar').onclick = async () => {
      const lim = $('#crLim').value.trim();
      if ($('#crBloq').checked && !$('#crMot').value.trim()) return aviso('Escreva o motivo do bloqueio.', true);
      try { await ok(sb.rpc('credito_definir', { p_client: c.id, p_limite: lim ? num(lim) : null, p_bloqueado: $('#crBloq').checked, p_motivo: $('#crMot').value })); await ok(sb.rpc('credito_fixar_limite', { p_client: c.id, p_fixo: $('#crFixo').checked })); aviso('Crédito do cliente salvo.' + ($('#crFixo').checked ? '' : ' O limite continua automático: amanhã às 10h50 ele volta para o sugerido pela nota.')); desenhar(); } catch (e) { falhou(e); }
    };
    if ($('#crRegras')) $('#crRegras').onclick = async () => {
      const r = await dialogo(`<h2 style="margin-top:0">⚙ Regras de crédito (todos os clientes)</h2>
        <label>Limite padrão R$ (cliente sem limite próprio)</label><input id="rgLim" inputmode="decimal" value="${String(rg.limite_padrao ?? 500).replace('.', ',')}">
        <label>Bloquear quem tem venda vencida há mais de (dias)</label><input id="rgDias" inputmode="numeric" value="${rg.dias_atraso ?? 5}">
        <label>CNPJ aberto há menos de (meses) não compra a prazo</label><input id="rgMeses" inputmode="numeric" value="${rg.meses_min ?? 6}">
        <div class="linha"><div><label>Limite automático: no máximo R$</label><input id="rgTeto" inputmode="decimal" value="${String(rg.teto_sugerido ?? 5000).replace('.', ',')}"></div><div><label>Fator (× maior compra paga em dia)</label><input id="rgFator" inputmode="decimal" value="${String(rg.fator_sugerido ?? 1.5).replace('.', ',')}"></div></div>
        <div class="linha"><div><label>Limite automático de MEI: no máximo R$</label><input id="rgMei" inputmode="decimal" value="${String(rg.teto_mei ?? 2000).replace('.', ',')}"></div><div><label>De ME (microempresa): no máximo R$</label><input id="rgMe" inputmode="decimal" value="${String(rg.teto_me ?? 10000).replace('.', ',')}"></div></div>
        <p class="dica">Valem para orçamentos e vendas. O CNPJ é reconsultado na Receita a cada 30 dias. O limite de quem compra a prazo é ajustado sozinho todo dia às 10h50: sobe com as compras pagas em dia (no máximo o dobro por vez, até o teto) e cai com atraso ou quando o cliente passa a pagar cada vez mais tarde. MEI e ME têm teto próprio (o porte vem da Receita); órgão público não passa pela trava (o empenho é a garantia). Para manter um limite seu, marque 🔒 Fixar o limite no cliente.</p>`, 'Salvar regras', () => ({ limite_padrao: num($('#rgLim').value), dias_atraso: Math.round(num($('#rgDias').value)), meses_min: Math.round(num($('#rgMeses').value)), teto_sugerido: num($('#rgTeto').value), fator_sugerido: num($('#rgFator').value) || 1.5, teto_mei: num($('#rgMei').value), teto_me: num($('#rgMe').value) }));
      if (!r) return; try { await ok(sb.rpc('credito_definir_regras', { p: r })); aviso('Regras de crédito salvas.'); desenhar(); } catch (e) { falhou(e); }
    };
  };
  desenhar();
}
// ---------- crédito, parte 2 (script 63): nota interna, PGFN, CEIS/CNEP, ficha cadastral e painel ----------
const FAIXA_TXT = { bom: 'bom pagador', regular: 'regular', arriscado: 'arriscado' };
function notaCredito(n) {
  const fs = Array.isArray(n.fatores) ? n.fatores : [];
  return `<small>Nota interna: <b class="cr-nota cr-${esc(n.faixa)}">${n.nota}/1000 · ${FAIXA_TXT[n.faixa] || esc(n.faixa)}</b>${n.sem_historico ? ' · ainda sem compra a prazo paga' : ''} · limite pela nota <b>${brl(n.sugerido)}</b>${n.limite_fixo ? ' (limite fixado pelo administrador)' : Number(n.sugerido) !== Number(n.limite) ? ' (ajusta sozinho às 10h50)' : ''}</small>`
    + (fs.length ? `<details><summary><small>Por que essa nota</small></summary><ul>${fs.map((f) => `<li${f.p < 0 ? ' class="av"' : ''}><small>${f.p > 0 ? '+' : ''}${f.p} · ${esc(f.t)}</small></li>`).join('')}</ul><small style="color:var(--muted)">Começa em 500. 700 ou mais = bom; 400 a 699 = regular; abaixo de 400 = arriscado.</small></details>` : '');
}
function linhasCredito63(a) {
  let h = '';
  const pd = Array.isArray(a.pgfn_detalhes) ? a.pgfn_detalhes : [];
  if (a.pgfn_consultado_em) {
    const txt = Number(a.pgfn_cobranca) > 0 ? `${brl(a.pgfn_cobranca)} em cobrança${a.pgfn_ajuizadas > 0 ? ' (' + a.pgfn_ajuizadas + ' ajuizada' + (a.pgfn_ajuizadas > 1 ? 's' : '') + ')' : ''}` : Number(a.pgfn_valor) > 0 ? `${brl(a.pgfn_valor)} parcelado ou suspenso` : 'nada consta';
    h += `<br><small>Dívida ativa da União (PGFN, lista ${esc(String(a.pgfn_referencia || '').replace('_trimestre_', ' · trimestre '))}): <b>${txt}</b></small>`;
    if (pd.length) h += `<details><summary><small>Ver inscrições (${pd.length})</small></summary><ul>${pd.map((d) => `<li${d.tipo_situacao === 'Em cobrança' ? '' : ' class="av"'}><small>${esc(d.tipo)} · ${esc(d.receita)} · ${esc(d.situacao)}${d.ajuizado ? ' · ajuizada' : ''} · inscrita em ${esc(d.data)} · <b>${brl(d.valor)}</b> · nº ${esc(d.numero)}</small></li>`).join('')}</ul></details>`;
  } else h += '<br><small>Dívida ativa da União (PGFN): conferida toda segunda-feira.</small>';
  const cd = Array.isArray(a.ceis_detalhes) ? a.ceis_detalhes : [];
  if (a.ceis_consultado_em) {
    h += `<br><small>Empresas punidas pelo governo (CEIS/CNEP): <b>${a.ceis_qtd > 0 ? a.ceis_qtd + ' punição(ões) em vigor' : 'nada consta'}</b> · consultado em ${new Date(a.ceis_consultado_em).toLocaleDateString('pt-BR')}</small>`;
    if (cd.length) h += `<details><summary><small>Ver punições (${cd.length})</small></summary><ul>${cd.map((d) => `<li><small>${esc(d.cadastro)} · ${esc(d.tipo)} · ${esc(d.orgao)}${d.uf ? '-' + esc(d.uf) : ''} · desde ${dataBR(d.inicio)}${d.fim ? ' até ' + dataBR(d.fim) : ''}</small></li>`).join('')}</ul></details>`;
  } else h += a.ceis_sem_chave ? '<br><small>CEIS/CNEP: consulta automática desligada (falta a chave do Portal da Transparência; veja Clientes › Crédito dos clientes).</small>' : '<br><small>CEIS/CNEP: ainda não consultado.</small>';
  const so = Array.isArray(a.socios) ? a.socios : [];
  if (a.socios_consultado_em) {
    const ruins = so.filter((x) => x.jud_cobrancas > 0 || x.ceis_qtd > 0).length;
    h += `<br><small>Sócios (Justiça e CEIS/CNEP): <b>${!so.length ? 'nenhum sócio pessoa física na Receita' : ruins ? ruins + ' de ' + so.length + ' com apontamento' : so.length + ' conferido(s), nada consta'}</b> · consultado em ${new Date(a.socios_consultado_em).toLocaleDateString('pt-BR')}</small>`;
    if (so.length) h += `<details><summary><small>Ver sócios (${so.length})</small></summary><ul>${so.map((x) => `<li${x.jud_cobrancas > 0 || x.ceis_qtd > 0 ? '' : ' class="av"'}><small><b>${esc(x.nome)}</b>${x.qualificacao ? ' · ' + esc(x.qualificacao) : ''} · Justiça: ${x.jud_erro ? 'indisponível' : x.jud_cobrancas > 0 ? x.jud_cobrancas + ' cobrança(s) (pode ser homônimo)' : 'nada de cobrança'}${x.jud_outros > 0 ? ', ' + x.jud_outros + ' outro(s)' : ''} · CEIS/CNEP: ${x.ceis_erro ? 'indisponível' : x.ceis_qtd == null ? 'sem chave' : x.ceis_qtd > 0 ? x.ceis_qtd + ' punição(ões)' : 'nada consta'}${(x.processos || []).length ? '<br>' + x.processos.map((pr) => esc(pr.classe) + (pr.link ? ` <a href="${esc(pr.link)}" target="_blank" rel="noopener">${esc(pr.processo)}</a>` : ' ' + esc(pr.processo))).join(' · ') : ''}</small></li>`).join('')}</ul></details>`;
  } else if (String(a.doc || '').length === 14) h += '<br><small>Sócios: ainda não consultados.</small>';
  if (a.ficha_em) h += `<br><small>📝 Ficha cadastral com autorização de consulta enviada em ${new Date(a.ficha_em).toLocaleDateString('pt-BR')}.</small>`;
  return h;
}
// Ficha cadastral no cadastro do cliente: o que ele mandou e o link.
let FICHA_ABERTA = false;
const REF_ST = { em_dia: ['✅', 'Paga em dia'], atrasa: ['⚠️', 'Atrasa'], nao_confirmou: ['❔', 'Não confirmou'] };
async function fichaDoCliente(c, box, redesenhar) {
  if (!box) return;
  let f = null;
  try { f = (await ok(sb.from('credito_fichas').select('id,dados,aceite_em,enviada_em,navegador,conferencia,conferida_em,referencias_check').eq('client_id', c.id).not('enviada_em', 'is', null).order('enviada_em', { ascending: false }).limit(1)))[0]; } catch { f = null; }
  const d = f?.dados || {}, refs = Array.isArray(d.referencias) ? d.referencias : [], chk = Array.isArray(f?.referencias_check) ? f.referencias_check : [];
  const cf = f?.conferencia || {}, rc = cf.receita || {}, rp = cf.responsavel || {}, pg = cf.pgfn_resp;
  let pr = null;
  try { pr = (await ok(sb.from('credito_clientes').select('protesto_status,protesto_valor,protesto_obs,protesto_em,protesto_por').eq('client_id', c.id).limit(1)))[0] || null; } catch { pr = null; }
  const docC = String(c.doc || '').replace(/\D/g, ''), cpfR = String(d.cpf_responsavel || '').replace(/\D/g, '');
  const diasPr = pr?.protesto_em ? Math.floor((Date.now() - new Date(pr.protesto_em)) / 864e5) : null;
  const protesto = `<div class="cr-prot"><b>🔎 Protesto em cartório</b> <small>(pesquisa grátis com captcha, feita à mão)</small>
      <div class="cr-prot-st">${!pr?.protesto_status ? '❔ Ainda não pesquisado.' : pr.protesto_status === 'tem' ? `❌ <b>Tem protesto</b>${pr.protesto_valor ? ': ' + brl(pr.protesto_valor) : ''}` : '✅ Sem protesto'}${pr?.protesto_status ? ` <small>· ${esc(pr.protesto_por || '')} · ${new Date(pr.protesto_em).toLocaleDateString('pt-BR')}${pr.protesto_obs ? ' · ' + esc(pr.protesto_obs) : ''}</small>${diasPr > 90 ? ' <b class="cr-prot-velho">⏳ há ' + diasPr + ' dias: pesquise de novo</b>' : ''}` : ''}</div>
      <div class="cr-ref-b">${docC ? `<button type="button" class="btn" data-pp="${docC}">🔎 Pesquisar ${docC.length === 14 ? 'o CNPJ' : 'o CPF'}</button>` : ''}${cpfR.length === 11 && cpfR !== docC ? `<button type="button" class="btn" data-pp="${cpfR}">🔎 Pesquisar o CPF do responsável</button>` : ''}
        <button type="button" class="btn${pr?.protesto_status === 'nada' ? ' azul' : ''}" data-pr="nada">✅ Sem protesto</button><button type="button" class="btn${pr?.protesto_status === 'tem' ? ' azul' : ''}" data-pr="tem">⚠️ Tem protesto</button>${pr?.protesto_status ? '<button type="button" class="btn" data-pr="" title="Desmarcar">✖</button>' : ''}</div>
      <small class="dica">O botão copia o número e abre o pesquisaprotesto.com.br: cole, resolva o "não sou robô" e marque o resultado aqui. Entra na nota.</small></div>`;
  const campos = [['responsavel', 'Responsável'], ['cargo', 'Cargo'], ['cpf_responsavel', 'CPF do responsável'], ['fone', 'Telefone'], ['email', 'E-mail'], ['endereco', 'Endereço de entrega'], ['atividade', 'Atividade'], ['desde', 'Funciona desde'], ['compra_mensal', 'Compra por mês (estimada)'], ['pagamento', 'Como quer pagar'], ['banco', 'Banco'], ['agencia', 'Agência'], ['observacao', 'Observação']];
  const li = (ic, t) => `<li>${ic} ${esc(t)}</li>`;
  let conf = '';
  if (f) {
    const itens = [...(rc.divergencias || []).map((t) => li('❌', t)), ...(rc.avisos || []).map((t) => li('⚠️', t)), ...(rc.conferidos || []).map((t) => li('✅', t))];
    if (d.responsavel) {
      if (rp.jud_erro) itens.push(li('⏳', rp.jud_erro));
      else if (rp.jud_cobrancas != null) itens.push(rp.jud_cobrancas > 0 ? li('❌', `responsável com ${rp.jud_cobrancas} processo(s) de cobrança na Justiça, pelo nome (pode ser homônimo: confira)`) : li('✅', `responsável sem processo de cobrança na Justiça${rp.jud_outros ? ` (${rp.jud_outros} outro(s) processo(s))` : ''}`));
    }
    if (rp.ceis_qtd != null) itens.push(rp.ceis_qtd > 0 ? li('❌', `responsável punido pelo governo (CEIS/CNEP): ${rp.ceis_qtd} sanção(ões)`) : li('✅', 'responsável sem punição no CEIS/CNEP'));
    if (pg) itens.push(Number(pg.cobranca) > 0 ? li('❌', `responsável na dívida ativa da União: ${brl(pg.cobranca)} em cobrança (pelo nome e parte do CPF)`) : li('✅', 'responsável fora da dívida ativa da União (PGFN)'));
    else if (String(d.cpf_responsavel || '').replace(/\D/g, '').length === 11) itens.push(li('⏳', 'dívida ativa do responsável (PGFN): confere na próxima segunda'));
    conf = `<div class="cr-conf"><b>🔎 Conferência automática</b>${f.conferida_em ? ` <small>${new Date(f.conferida_em).toLocaleString('pt-BR').slice(0, 17)}</small>` : ' <small>(ainda não conferida)</small>'}
      ${itens.length ? `<ul>${itens.join('')}</ul>` : '<p class="dica" style="margin:4px 0">Nada para conferir ainda.</p>'}</div>
      ${refs.length ? `<div class="cr-refs"><b>📞 Referências: ligue e marque</b><small> (entra na nota)</small>${refs.map((r, i) => {
        const k = chk[i] || {}, st = REF_ST[k.status];
        return `<div class="cr-ref" data-i="${i}"><div><b>${esc(r.empresa || 'Referência ' + (i + 1))}</b>${r.contato ? ' · ' + esc(r.contato) : ''}${r.fone ? ` · <a href="tel:${esc(String(r.fone).replace(/[^\d+]/g, ''))}">${esc(r.fone)}</a>` : ''}
          ${st ? `<small class="cr-ref-st">${st[0]} ${st[1]}${k.por ? ' · ' + esc(k.por) : ''}${k.em ? ' · ' + new Date(k.em).toLocaleDateString('pt-BR') : ''}${k.obs ? ' · ' + esc(k.obs) : ''}</small>` : ''}</div>
          <div class="cr-ref-b">${Object.entries(REF_ST).map(([v, [ic, t]]) => `<button type="button" class="btn${k.status === v ? ' azul' : ''}" data-st="${v}">${ic} ${t}</button>`).join('')}${st ? '<button type="button" class="btn" data-st="" title="Desmarcar">✖</button>' : ''}</div></div>`;
      }).join('')}</div>` : ''}`;
  }
  box.innerHTML = `${f ? `<details class="cr-ficha"${FICHA_ABERTA ? ' open' : ''}><summary>📝 Ficha cadastral enviada em ${new Date(f.enviada_em).toLocaleString('pt-BR').slice(0, 17)} (com autorização de consulta)</summary>
      ${conf}
      <table class="cr-ficha-t">${campos.filter(([k]) => d[k]).map(([k, t]) => `<tr><th>${t}</th><td>${esc(d[k])}</td></tr>`).join('')}</table></details>` : ''}
    ${protesto}
    <div class="acoes"><button type="button" class="btn" id="crFicha">📝 ${f ? 'Link da ficha cadastral' : 'Pedir a ficha cadastral (link para o cliente)'}</button>${f ? '<button type="button" class="btn" id="crFichaConf">🔄 Conferir a ficha de novo</button>' : ''}</div>`;
  $('#crFicha', box).onclick = () => dialogoFichaLink(c).catch(falhou);
  const recarregar = () => { if (redesenhar) redesenhar(); else fichaDoCliente(c, box); };
  $$('[data-pp]', box).forEach((b) => b.onclick = () => {
    const n = b.dataset.pp;
    navigator.clipboard?.writeText(n).then(() => aviso('Número copiado: cole no site e resolva o "não sou robô".'), () => aviso('Número: ' + n));
    window.open('https://www.pesquisaprotesto.com.br/', '_blank', 'noopener');
  });
  $$('[data-pr]', box).forEach((b) => b.onclick = async () => {
    const st = b.dataset.pr || null;
    let valor = null, obs = null;
    if (st === 'tem') {
      const v = prompt('Valor total dos protestos (R$), se aparecer:', ''); if (v === null) return;
      valor = v.trim() ? numBR(v.replace(/[^\d.,]/g, '')) : null;
      obs = prompt('Cartório / observação (opcional):', ''); if (obs === null) return;
    }
    try { await ok(sb.rpc('credito_protesto_marcar', { p_client: c.id, p_status: st, p_valor: valor, p_obs: obs })); aviso(st ? 'Protesto marcado. A nota já considera.' : 'Marcação desfeita.'); recarregar(); } catch (e) { falhou(e); }
  });
  if (!f) return;
  const det = $('details', box); det.ontoggle = () => { FICHA_ABERTA = det.open; };
  const depois = () => { FICHA_ABERTA = true; recarregar(); };
  $('#crFichaConf', box).onclick = async (ev) => {
    const b = ev.currentTarget; b.disabled = true; b.textContent = '⏳ Conferindo (até 1 minuto)…';
    try {
      const { data, error } = await sb.functions.invoke('credito' + REGIAO_BR, { body: { acao: 'ficha', id: f.id, forcar: true } });
      if (error || !data?.ok) throw new Error(data?.motivo || 'conferência indisponível agora');
      aviso(data.divergencias ? `Ficha conferida: ${data.divergencias} divergência(s) com a Receita.` : 'Ficha conferida.'); depois();
    } catch (e) { b.disabled = false; b.textContent = '🔄 Conferir a ficha de novo'; falhou(e); }
  };
  $$('.cr-ref', box).forEach((el) => $$('button[data-st]', el).forEach((b) => b.onclick = async () => {
    const st = b.dataset.st || null;
    let obs = null;
    if (st === 'atrasa' || st === 'nao_confirmou') { obs = prompt(st === 'atrasa' ? 'Quanto atrasa? Algo mais? (opcional)' : 'O que aconteceu? (opcional)', ''); if (obs === null) return; }
    try { await ok(sb.rpc('credito_ficha_referencia', { p_ficha: f.id, p_idx: Number(el.dataset.i), p_status: st, p_obs: obs })); aviso(st ? 'Referência marcada. A nota já considera.' : 'Marcação desfeita.'); depois(); } catch (e) { falhou(e); }
  }));
}
async function dialogoFichaLink(c) {
  let t = await ok(sb.rpc('credito_ficha_link', { p_client: c.id }));
  const url = () => location.origin + location.pathname + '#/f/' + t;
  await dialogo(`<h2 style="margin-top:0">📝 Ficha cadastral de crédito</h2>
    <p style="margin-top:0">Mande este link para <b>${esc(c.name)}</b>. O cliente preenche o responsável, o contato, as referências comerciais e o banco, e marca a <b>autorização para a consulta de crédito</b> (LGPD). Quando ele enviar, chega um aviso no celular do administrador e a ficha aparece aqui no cadastro.</p>
    <input id="fiUrl" value="${esc(url())}" readonly onfocus="this.select()" style="width:100%">
    <div class="acoes"><button type="button" class="btn azul" id="fiCopia">📋 Copiar link</button><a class="btn" id="fiAbre" href="${esc(url())}" target="_blank" rel="noopener">Abrir</a><button type="button" class="btn" id="fiNovo" title="O link antigo para de funcionar">🔄 Trocar link</button></div>`, 'Fechar', null, () => {
    $('#dCancela')?.remove();
    $('#fiCopia').onclick = () => navigator.clipboard.writeText(url()).then(() => aviso('Link copiado.'), () => aviso('Selecione o link e copie.', true));
    $('#fiNovo').onclick = async () => { try { t = await ok(sb.rpc('credito_ficha_link', { p_client: c.id, p_novo: true })); $('#fiUrl').value = url(); $('#fiAbre').href = url(); aviso('Link trocado: o anterior não funciona mais.'); } catch (e) { falhou(e); } };
  });
}
// Página pública da ficha (#/f/<token>).
async function telaFichaCredito(token) {
  document.title = 'Ficha cadastral · HIGIVARO';
  app.innerHTML = '<p class="vazio">Carregando…</p>';
  let d; try { d = await ok(sb.rpc('ficha_ver', { p_token: token })); } catch { d = null; }
  if (!d) { app.innerHTML = '<div class="card pc-fim"><img src="logo.png" alt="HIGIVARO" style="width:120px"><h2>Link inválido ou desativado</h2><p>Peça um novo link para a HIGIVARO.</p></div>'; return; }
  const v = d.dados || {}, refs = Array.isArray(v.referencias) ? v.referencias : [], emp = d.empresa?.nome || 'HIGIVARO';
  const ACEITE = `Autorizo a ${emp} a consultar, para análise de crédito, os dados da empresa ou pessoa desta ficha na Receita Federal, na Justiça, na Secretaria da Fazenda, na Procuradoria-Geral da Fazenda Nacional, no Portal da Transparência e em birôs de crédito (como SPC e Serasa), com base na Lei Geral de Proteção de Dados (Lei 13.709/2018, art. 7º, X: proteção do crédito). Declaro que as informações desta ficha são verdadeiras.`;
  const campo = (k, rot, extra = '') => `<div><label>${rot}</label><input id="fi_${k}" value="${esc(v[k] || '')}" ${extra}></div>`;
  app.innerHTML = `<div class="pc-topo"><img src="logo.png" alt="HIGIVARO"><div><b>Ficha cadastral para compra a prazo</b><small>${esc(d.cliente)}${d.doc ? ' · ' + esc(d.doc) : ''}</small></div></div>
    <div class="card fi-form">${d.enviada_em ? `<p class="dica" style="margin-top:0">✅ Ficha já enviada em ${new Date(d.enviada_em).toLocaleDateString('pt-BR')}. Se algo mudou, corrija e envie de novo.</p>` : `<p class="dica" style="margin-top:0">Preencha para comprar a prazo (boleto ou fiado) na ${esc(emp)}. Leva uns 3 minutos.</p>`}
      <h3>Responsável pelas compras</h3>
      <div class="linha">${campo('responsavel', 'Nome *', 'maxlength="120" autocomplete="name"')}${campo('cargo', 'Cargo', 'maxlength="120"')}</div>
      <div class="linha">${campo('fone', 'Telefone / WhatsApp *', 'maxlength="40" inputmode="tel" autocomplete="tel"')}${campo('email', 'E-mail', 'maxlength="120" type="email" autocomplete="email"')}</div>
      <div class="linha">${campo('cpf_responsavel', 'CPF do responsável', 'maxlength="20" inputmode="numeric"')}</div>
      <h3>Empresa</h3>
      <label>Endereço de entrega</label><textarea id="fi_endereco" rows="2" maxlength="400">${esc(v.endereco || '')}</textarea>
      <div class="linha">${campo('atividade', 'Atividade (ex.: escola, mercado, clínica)', 'maxlength="120"')}${campo('desde', 'Funciona desde (ano)', 'maxlength="20" inputmode="numeric"')}</div>
      <div class="linha">${campo('compra_mensal', 'Quanto compra de limpeza por mês (R$, estimado)', 'maxlength="40" inputmode="decimal"')}<div><label>Como prefere pagar</label><select id="fi_pagamento">${['', 'Boleto 7 dias', 'Boleto 14 dias', 'Boleto 21 dias', 'Boleto 28 dias', 'Boleto 30/60 dias', 'Pix na entrega', 'Outra'].map((o) => `<option${o === (v.pagamento || '') ? ' selected' : ''}>${o}</option>`).join('')}</select></div></div>
      <h3>Referências comerciais <small style="font-weight:400;color:var(--muted)">(fornecedores de quem já compra a prazo)</small></h3>
      ${[0, 1, 2].map((i) => `<div class="linha fi-ref"><div><label>Empresa ${i + 1}</label><input id="fi_ref_e${i}" maxlength="120" value="${esc(refs[i]?.empresa || '')}"></div><div><label>Contato</label><input id="fi_ref_c${i}" maxlength="80" value="${esc(refs[i]?.contato || '')}"></div><div><label>Telefone</label><input id="fi_ref_f${i}" maxlength="40" inputmode="tel" value="${esc(refs[i]?.fone || '')}"></div></div>`).join('')}
      <h3>Banco</h3>
      <div class="linha">${campo('banco', 'Banco', 'maxlength="120"')}${campo('agencia', 'Agência', 'maxlength="120"')}</div>
      <label>Observação</label><textarea id="fi_observacao" rows="2" maxlength="400">${esc(v.observacao || '')}</textarea>
      <label class="fi-aceite"><input type="checkbox" id="fiAceite"> <span>${esc(ACEITE)}</span></label>
      <div class="acoes"><button class="btn pri" id="fiEnviar">Enviar ficha</button></div></div>`;
  $('#fiEnviar').onclick = async () => {
    const dados = {}; ['responsavel', 'cargo', 'cpf_responsavel', 'fone', 'email', 'endereco', 'atividade', 'desde', 'compra_mensal', 'pagamento', 'banco', 'agencia', 'observacao'].forEach((k) => { dados[k] = $('#fi_' + k).value.trim(); });
    dados.referencias = [0, 1, 2].map((i) => ({ empresa: $('#fi_ref_e' + i).value.trim(), contato: $('#fi_ref_c' + i).value.trim(), fone: $('#fi_ref_f' + i).value.trim() })).filter((r) => r.empresa);
    if (!dados.responsavel || !dados.fone) return aviso('Preencha o nome do responsável e o telefone.', true);
    if (!$('#fiAceite').checked) return aviso('Marque a autorização da consulta de crédito para enviar.', true);
    const b = $('#fiEnviar'); b.disabled = true;
    try {
      await ok(sb.rpc('ficha_enviar', { p_token: token, p_dados: dados, p_aceite: ACEITE, p_navegador: navigator.userAgent.slice(0, 300) }));
      app.innerHTML = `<div class="card pc-fim"><img src="logo.png" alt="HIGIVARO" style="width:120px"><h2>✅ Ficha enviada!</h2><p>Obrigado. A ${esc(emp)} vai analisar e avisar o limite para compra a prazo.</p></div>`; window.scrollTo(0, 0);
    } catch (e) { b.disabled = false; aviso('Não foi possível enviar: ' + (e.message || e), true); }
  };
}
// Clientes › Crédito dos clientes (só administrador): nota, limite sugerido, alertas da vigilância e situação das consultas.
async function telaCreditoClientes() {
  if (!ehAdmin()) { app.innerHTML = '<p class="vazio">Acesso restrito ao administrador.</p>'; return; }
  app.innerHTML = `${secao('clientes', '#/clientes/credito')}<div id="crPainel"><p class="vazio">Calculando as notas…</p></div>`;
  const [ls, alertas, rg, st] = await Promise.all([
    ok(sb.rpc('credito_painel')),
    ok(sb.from('credito_alertas').select('id,tipo,texto,criado_em,clients(id,code,name,doc)').order('id', { ascending: false }).limit(30)).catch(() => []),
    ok(sb.rpc('credito_regras')).catch(() => ({})),
    sb.functions.invoke('credito' + REGIAO_BR, { body: { acao: 'status' } }).then((r) => r.data).catch(() => null)]);
  const semChave = st && st.ok && !st.ceis_chave;
  const sinais = (x) => [x.cnpj_situacao && x.cnpj_situacao !== 'ativa' ? `<span class="cr-sinal">CNPJ ${esc(String(x.cnpj_situacao).toUpperCase())}</span>` : '', x.jud_cobrancas > 0 ? `<span class="cr-sinal">${x.jud_cobrancas} cobrança(s) na Justiça</span>` : '', Number(x.pgfn_cobranca) > 0 ? `<span class="cr-sinal">PGFN ${brl(x.pgfn_cobranca)}</span>` : '', x.ceis_qtd > 0 ? '<span class="cr-sinal">CEIS/CNEP</span>' : '', x.cnd === 'positiva' ? '<span class="cr-sinal">SEFAZ-BA</span>' : '', x.vencidas > 0 ? `<span class="cr-sinal">${x.vencidas} vencida(s)</span>` : ''].filter(Boolean).join(' ') || '<small style="color:var(--muted)">—</small>';
  $('#crPainel').innerHTML = `<div class="ct-resumo cr-resumo"><div class="card"><small>Clientes acompanhados</small><strong>${ls.length}</strong><small>compram a prazo, têm venda em aberto, limite próprio ou ficha</small></div>
      <div class="card"><small>Bons · regulares · arriscados</small><strong><span class="cr-nota cr-bom">${ls.filter((x) => x.faixa === 'bom').length}</span> · <span class="cr-nota cr-regular">${ls.filter((x) => x.faixa === 'regular').length}</span> · <span class="cr-nota cr-arriscado">${ls.filter((x) => x.faixa === 'arriscado').length}</span></strong><small>pela nota interna</small></div>
      <div class="card"><small>Dívida ativa da União (PGFN)</small><strong style="font-size:16px">${rg.pgfn_referencia ? esc(String(rg.pgfn_referencia).replace('_trimestre_', ' · tri ')) : 'ainda não conferida'}</strong><small>${rg.pgfn_em ? 'conferida em ' + new Date(rg.pgfn_em).toLocaleDateString('pt-BR') + ' · ' : ''}toda segunda-feira</small></div>
      <div class="card"><small>CEIS/CNEP</small><strong style="font-size:16px">${!st ? '—' : semChave ? '⚠️ falta a chave' : '✅ ligado'}</strong><small>vigilância: 25 clientes por dia, cada um 1 vez por semana</small></div></div>
    ${semChave ? `<div class="card cr-chave"><b>Para ligar a consulta automática de CEIS/CNEP (empresas punidas pelo governo):</b><ol><li>Peça a chave grátis em <a href="https://portaldatransparencia.gov.br/api-de-dados/cadastrar-email" target="_blank" rel="noopener">portaldatransparencia.gov.br/api-de-dados/cadastrar-email</a> (entra com a conta gov.br; a chave chega por e-mail).</li><li>No Supabase, abra <a href="https://supabase.com/dashboard/project/mhwilrexiplamaziufmm/functions/secrets" target="_blank" rel="noopener">Edge Functions › Secrets</a> e adicione o nome <code>PORTAL_TRANSPARENCIA_CHAVE</code> com a chave como valor.</li></ol><small>A chave fica só no Supabase: não mande para ninguém nem cole no chat.</small></div>` : ''}
    ${alertas.length ? `<h3>Alertas recentes</h3><div class="tabela"><table><tbody>${alertas.map((x) => `<tr><td style="white-space:nowrap"><small>${new Date(x.criado_em).toLocaleDateString('pt-BR')}</small></td><td><b>${esc(x.clients?.name || '')}</b><br><small>${esc(x.texto)}</small></td></tr>`).join('')}</tbody></table></div>` : ''}
    <h3>Notas e limites</h3>
    <p class="dica">A nota começa em 500 e sobe com as compras a prazo pagas em dia e o tempo de cliente; cai com atraso, venda vencida, processo de cobrança, dívida ativa, débito na SEFAZ-BA ou punição do governo. <b>O limite é automático:</b> todo dia às 10h50 vira o limite da nota (sobe no máximo o dobro por vez, até ${brl(rg.teto_sugerido ?? 5000)}; cai ou zera para quem atrasa) e cada mudança chega no seu celular. Para manter um limite seu, abra o cliente e marque 🔒 Fixar o limite.</p>
    <div class="tabela"><table class="cr-tab"><thead><tr><th>Cliente</th><th class="esconde-cel">Nota</th><th class="num esconde-cel">Em aberto</th><th class="num">Limite</th><th class="esconde-cel">Sinais</th><th class="esconde-cel">Ficha</th></tr></thead><tbody>
    ${ls.map((x, i) => { const d = x.limite_fixo ? 0 : Number(x.sugerido) - Number(x.limite); return `<tr class="clica" data-i="${i}"><td><b>${esc(x.nome)}</b> <span class="so-cel cr-nota cr-${esc(x.faixa)}">${x.nota}</span><br><small style="color:var(--muted)">${x.codigo} · ${x.prazo} compra(s) a prazo · ${x.em_dia} em dia${x.atrasadas ? ' · ' + x.atrasadas + ' com atraso' : ''}</small>${sinais(x).startsWith('<span') ? `<div class="so-cel">${sinais(x)}</div>` : ''}</td><td class="esconde-cel"><span class="cr-nota cr-${esc(x.faixa)}">${x.nota}</span></td><td class="num esconde-cel">${brl(x.em_aberto)}</td><td class="num"><b>${brl(x.limite)}</b><br><small style="color:var(--muted)">${x.limite_fixo ? '🔒 fixo' : x.limite_proprio == null ? 'padrão' : 'automático'}${x.ajustado_em && !x.limite_fixo ? '<br>ajustado ' + new Date(x.ajustado_em).toLocaleDateString('pt-BR').slice(0, 5) : ''}</small>${d ? `<br><small style="color:${d > 0 ? 'var(--green-d)' : 'var(--red)'};white-space:nowrap">${d > 0 ? '▲' : '▼'} amanhã ${brl(x.sugerido)}</small>` : ''}</td><td class="esconde-cel">${sinais(x)}</td><td class="esconde-cel">${x.ficha_em ? '✅ ' + new Date(x.ficha_em).toLocaleDateString('pt-BR') : '<small style="color:var(--muted)">—</small>'}</td></tr>`; }).join('') || '<tr><td colspan="6" class="vazio">Nenhum cliente com compra a prazo ainda.</td></tr>'}
    </tbody></table></div>`;
  $$('.cr-tab tr[data-i]').forEach((tr) => (tr.onclick = async () => {
    const x = ls[Number(tr.dataset.i)];
    try { const a = await analiseCredito({ id: x.client_id, doc: x.doc, name: x.nome }); await dialogo(`<h2 style="margin-top:0">${esc(x.nome)}</h2>${caixaCredito(a, 'Venda a prazo para este cliente')}<p><a href="#/clientes/lista" onclick="setTimeout(()=>{const b=document.querySelector('#busca');if(b){b.value='${esc(String(x.codigo))}';b.oninput();}},300)">Abrir o cadastro do cliente</a></p>`, 'Fechar', null, () => $('#dCancela')?.remove()); } catch (e) { falhou(e); }
  }));
}
// Sugestões de limpeza para o cliente (PDF de cortesia, sem logo, sem marcas e sem citar a HIGIVARO): regras gerais, passo a passo por área com os produtos que o cliente compra da
// HIGIVARO (vendas e orçamentos) e folha de registro. Diluição e tempo de ação nunca são inventados: sempre "conforme o rótulo/FDS".
const POP_PROD = [
  ['detergente', /detergente/, 'Detergente neutro', 'Remover sujeira e gordura leve de louças, bancadas, pias e pisos.', 'Não serve para desinfetar: depois de limpar, use o desinfetante onde for preciso.'],
  ['desengordurante', /desengordur|limpa forno|limpa coifa/, 'Desengordurante', 'Gordura pesada em fogão, coifa, chapa e azulejo de cozinha.', 'Use luvas; não aplique em superfície quente nem em alumínio, se o rótulo não permitir.'],
  ['desinfetante', /desinfet|pinho|bactericida|quaternario|germicida|eucalipto/, 'Desinfetante', 'Desinfetar pisos, ralos, vasos sanitários, lixeiras e áreas comuns.', 'Não use em superfície que toca alimento, a não ser que o rótulo diga que pode.'],
  ['cloro', /agua sanitaria|hipoclorito|cloro/, 'Água sanitária', 'Desinfecção de banheiros, pisos, lixeiras e, se o rótulo permitir, de superfícies de alimentos.', 'Nunca misture com outros produtos (amônia, ácidos, desinfetantes): solta gás tóxico. Prepare só o que vai usar no dia.'],
  ['alcool', /^(?!.*\bgel\b).*(alcool.*\b70\b|\b70\b.*alcool)/, 'Álcool 70%', 'Pontos de toque: maçanetas, interruptores, corrimãos, telefones, teclados e bancadas.', 'Inflamável: longe de fogo e de tomadas. Aplique no pano, não direto no equipamento.'],
  ['multiuso', /^(?!.*(esponja|pano|flanela|fibra)).*(multiuso|multi uso|limpador)/, 'Limpador multiuso', 'Mesas, móveis, azulejos, portas e superfícies laváveis em geral.', 'Teste antes em superfície delicada.'],
  ['vidro', /vidro/, 'Limpa-vidros', 'Vidros, espelhos e janelas.', 'Pano seco e macio para não manchar.'],
  ['saponaceo', /saponaceo|sapolio|pasta (de )?brilho|limpa (inox|aluminio)/, 'Saponáceo', 'Encardido em pias, azulejos, vasos e panelas.', 'É abrasivo: não use em acrílico, vidro ou superfície pintada.'],
  ['sabao', /sabao|lava roupa/, 'Sabão', 'Lavar panos, roupas e utensílios de limpeza.', 'Enxágue bem antes de secar.'],
  ['lustra', /lustra|cera|polidor|brilho moveis/, 'Lustra-móveis ou cera', 'Proteger e dar brilho a móveis de madeira e pisos que aceitam cera.', 'Pouca quantidade, com flanela seca. Cera só em piso indicado pelo fabricante.'],
  ['sabonete', /sabonete|alcool (em )?gel/, 'Sabonete líquido e álcool em gel', 'Higiene das mãos nas pias e entradas.', 'Reponha antes de acabar; não complete refil usado sem lavar o recipiente.'],
  ['papel', /papel higienico|papel toalha|toalha (de )?papel|toalha (interfolha|bobina)|guardanapo|lenco/, 'Papel higiênico e papel toalha', 'Reposição nos banheiros, cozinha e pias.', 'Guarde em local seco e longe do piso.'],
  ['saco', /saco (de |para |p\/ ?)?lixo|saco lixo|saco preto|saco azul/, 'Saco de lixo', 'Forrar lixeiras e retirar o lixo.', 'Use o tamanho certo para a lixeira; não encha além de 2/3.'],
  ['luva', /luva/, 'Luvas', 'Proteção das mãos em toda limpeza.', 'Use uma cor só para banheiro e outra para cozinha e demais áreas.'],
  ['pano', /pano|flanela|perfex|esponja|fibra|mop|refil|rodo|vassoura|balde|escova|pa de lixo|(la|palha) de aco/, 'Panos, esponjas e utensílios', 'Aplicar produtos, esfregar, puxar e secar.', 'Lave e deixe secar depois do uso. Separe por área (cores).'],
  ['odor', /odorizador|aromatizante|bom ar|purificador|neutralizador/, 'Odorizador', 'Perfumar ambientes depois da limpeza.', 'Não substitui a limpeza nem a ventilação.'],
];
const POP_AREAS = [
  ['banheiro', 'Banheiros e vestiários', 'Todos os dias; nos de muito uso, revisar a cada turno.', 'Luvas de borracha (cor só do banheiro), calçado fechado antiderrapante e óculos ao usar água sanitária.',
    ['desinfetante', 'cloro', 'saponaceo', 'multiuso', 'vidro', 'alcool', 'sabonete', 'papel', 'saco', 'luva', 'pano'],
    ['Coloque a placa de piso molhado e abra janelas ou ligue o exaustor.', 'Recolha o lixo: amarre o saco, retire e coloque um saco novo.', 'Aplique o desinfetante (ou a água sanitária diluída) dentro do vaso e do mictório e deixe agir pelo tempo do rótulo.', 'Limpe espelhos com limpa-vidros e pano seco.', 'Limpe pias, torneiras, saboneteiras e suportes de papel com multiuso ou detergente e pano; enxágue e seque.', 'Esfregue o vaso com escova: por fora, assento, tampa e base; por dentro por último. Dê descarga.', 'Passe pano com desinfetante ou álcool 70% em portas, maçanetas, trincos, interruptores, divisórias e descargas.', 'Lave ou passe pano no piso do fundo para a porta, com desinfetante ou água sanitária diluída conforme o rótulo; puxe com rodo e seque.', 'Reponha papel higiênico, papel toalha e sabonete.', 'Lave os panos, a escova e as luvas do banheiro e guarde separados dos de outras áreas.'],
    'Nunca misture água sanitária com desinfetante, amônia, removedores ou outros produtos. Panos, baldes e luvas do banheiro não entram na cozinha.'],
  ['cozinha', 'Cozinha, copa e refeitório', 'Depois de cada uso ou turno; limpeza pesada (geladeira por dentro, azulejos, coifa) uma vez por semana.', 'Luvas (cor só da cozinha), avental impermeável e touca ou cabelo preso.',
    ['detergente', 'desengordurante', 'cloro', 'alcool', 'saponaceo', 'multiuso', 'papel', 'saco', 'luva', 'pano'],
    ['Retire alimentos e utensílios da área que vai limpar; o que não puder sair, cubra.', 'Recolha o lixo e troque o saco. A lixeira da cozinha deve ter tampa e pedal.', 'Tire restos e gordura de bancadas, fogão e pias com detergente (gordura pesada: desengordurante) e esponja.', 'Enxágue com água limpa.', 'Desinfete bancadas, tábuas e superfícies que tocam alimento só com produto que o rótulo libere para isso (água sanitária sem perfume diluída conforme o rótulo, ou álcool 70%). Respeite o tempo de ação e enxágue se o rótulo pedir.', 'Louça: tire os restos, lave com detergente, enxágue e deixe secar no escorredor (evite secar com pano).', 'Limpe por fora fogão, micro-ondas, geladeira e armários; por dentro, uma vez por semana.', 'Lave o piso do fundo para a saída com detergente ou desinfetante; puxe e seque.', 'Guarde os produtos de limpeza fechados, longe dos alimentos.'],
    'Em superfície que toca alimento, não use desinfetante perfumado de piso. Restaurantes, cantinas e cozinhas industriais seguem também as regras da vigilância sanitária (RDC 216/2004).'],
  ['salas', 'Salas, escritórios e salas de aula', 'Todos os dias; vidros, paredes e cortinas uma vez por semana.', 'Luvas.',
    ['multiuso', 'alcool', 'lustra', 'vidro', 'desinfetante', 'saco', 'luva', 'pano'],
    ['Abra janelas e recolha o lixo.', 'Tire o pó de cima para baixo: prateleiras, armários, mesas e cadeiras, com pano úmido e multiuso.', 'Passe álcool 70% no pano e limpe maçanetas, interruptores, telefones, teclados, mouses e braços de cadeira (nunca borrife direto no aparelho).', 'Móveis de madeira: lustra-móveis em pouca quantidade, com flanela.', 'Vidros e janelas: limpa-vidros e pano seco.', 'Varra ou aspire o piso e passe pano úmido com desinfetante ou multiuso, do fundo para a porta.'],
    'Desligue aparelhos da tomada antes de limpar. Não molhe tomadas e fios.'],
  ['comuns', 'Recepção, corredores e áreas comuns', 'Todos os dias, com repasse nos horários de mais movimento.', 'Luvas e calçado fechado antiderrapante.',
    ['multiuso', 'alcool', 'desinfetante', 'vidro', 'odor', 'saco', 'luva', 'pano'],
    ['Esvazie as lixeiras e troque os sacos.', 'Tire o pó de balcões, bancos e móveis com pano úmido e multiuso.', 'Limpe pontos de toque com álcool 70%: corrimãos, maçanetas, botões de elevador, balcões e máquinas de cartão.', 'Bebedouro: limpe por fora com pano e multiuso e os bicos e o botão com álcool 70%.', 'Vidros e portas de vidro: limpa-vidros.', 'Piso: sinalize e limpe metade do corredor por vez, para as pessoas passarem pelo lado seco.', 'Sacuda ou aspire os capachos.'],
    'Piso molhado sempre com placa até secar.'],
  ['lixo', 'Lixo e reposição de materiais', 'Lixo pelo menos uma vez por dia e sempre que a lixeira chegar a 2/3; lavar as lixeiras uma vez por semana.', 'Luvas grossas e calçado fechado.',
    ['saco', 'detergente', 'desinfetante', 'cloro', 'papel', 'sabonete', 'luva'],
    ['Feche o saco com nó, sem apertar o lixo com as mãos.', 'Carregue o saco afastado do corpo, sem arrastar no chão.', 'Leve ao local de lixo externo, fechado e longe de alimentos.', 'Uma vez por semana, lave as lixeiras com detergente, enxágue e desinfete com desinfetante ou água sanitária diluída conforme o rótulo.', 'Confira papel higiênico, papel toalha, sabonete e álcool em gel em todos os pontos e reponha.', 'Anote o que está acabando e avise o responsável pelas compras com antecedência.'],
    'Vidro quebrado e objetos cortantes vão embrulhados em papelão, com aviso escrito. Lixo de serviço de saúde segue regra própria (RDC 222/2018).'],
];
const POP_GERAIS = [
  'Use sempre os EPIs indicados: luvas, calçado fechado antiderrapante e, quando o rótulo pedir, óculos e avental.',
  'Nunca misture produtos de limpeza. Água sanitária com amônia, ácidos ou outros produtos solta gás tóxico.',
  'Diluição e tempo de ação: sempre conforme o rótulo e a FDS (Ficha de Dados de Segurança) de cada produto. Meça a quantidade; mais produto não limpa mais.',
  'Prepare a diluição só para o dia, em recipiente limpo e com etiqueta (nome do produto e data). Nunca use garrafa de bebida.',
  'Guarde os produtos fechados, na embalagem original, em local ventilado, longe de alimentos, do sol e do alcance de crianças.',
  'Ordem da limpeza: de cima para baixo, do mais limpo para o mais sujo e de dentro para fora (do fundo para a porta).',
  'Primeiro limpe (tirar a sujeira), depois desinfete. Desinfetante não funciona bem sobre superfície suja.',
  'Separe panos e luvas por cor, por exemplo: azul para salas, verde para cozinha, vermelho ou amarelo para banheiro.',
  'Sinalize o piso molhado e ventile o ambiente durante e depois da limpeza.',
  'Em caso de contato com os olhos ou a pele, ingestão ou mal-estar, siga as orientações de primeiros socorros do rótulo/FDS e procure atendimento levando a embalagem.',
];
// Produtos que o cliente compra (vendas confirmadas e orçamentos), agrupados por categoria do POP.
async function produtosDoCliente(c) {
  const desc = new Set();
  try { const q = await ok(sb.from('quotes').select('id').eq('client_id', c.id).limit(200)); if (q.length) (await ok(sb.from('quote_items').select('description,brand').in('quote_id', q.map((x) => x.id)).limit(3000))).forEach((i) => desc.add(JSON.stringify([i.description, i.brand || '']))); } catch { /* sem acesso aos orçamentos */ }
  try { let s = sb.from('sales').select('id').neq('status', 'cancelada').limit(300); s = c.doc ? s.eq('client_doc', c.doc) : s.eq('client_name', c.name); const v = await ok(s);
    if (v.length) (await ok(sb.from('sale_items').select('description,brand').in('sale_id', v.map((x) => x.id)).limit(3000))).forEach((i) => desc.add(JSON.stringify([i.description, i.brand || '']))); } catch { /* sem acesso às vendas */ }
  const porCat = {};
  for (const j of desc) { const [d, b] = JSON.parse(j), n = semAcento(String(d || '')).toLowerCase(); const cat = POP_PROD.find(([, re]) => re.test(n)); if (!cat) continue; (porCat[cat[0]] = porCat[cat[0]] || new Set()).add(nomeProdutoPop(d)); }
  return popOrdenar(porCat);
}
// Ordem dentro da categoria: o mais típico primeiro (é o que aparece na linha "Produtos" de cada área).
const popOrdenar = (porCat) => { const pri = (t) => { const n = semAcento(t); return /papel higienico/.test(n) ? 0 : /toalha/.test(n) ? 1 : /guardanapo/.test(n) ? 3 : 2; }; return Object.fromEntries(Object.entries(porCat).map(([k, s]) => [k, [...s].sort((a, b) => pri(a) - pri(b) || a.localeCompare(b)).slice(0, 4)])); };
const nomeProdutoPop = (d) => { const s = String(d || '').trim().toLowerCase().replace(/(\d)\s?ml\b/g, '$1 mL').replace(/(\d)\s?l\b/g, '$1 L').replace(/(\d)\s?kg\b/g, '$1 kg'); return s.charAt(0).toUpperCase() + s.slice(1); };
async function dialogoPop(c) {
  const areas = await dialogo(`<h2 style="margin-top:0">🎁 Sugestões de limpeza · ${esc(c.name)}</h2>
    <p class="dica" style="margin-top:0">Um agrado para o cliente: PDF com dicas de rotina de limpeza por área, usando os produtos que ele compra da gente (sem logo, sem marcas e sem o nome da HIGIVARO). Diluição e tempo de ação ficam sempre "conforme o rótulo/FDS".</p>
    <label>Áreas do cliente</label>${POP_AREAS.map(([k, nome]) => `<label class="chk"><input type="checkbox" name="popA" value="${k}" checked> ${esc(nome)}</label>`).join('')}
    <label class="chk" style="margin-top:8px"><input type="checkbox" id="popReg"> Incluir folha de controle da limpeza</label>`, 'Gerar PDF', () => {
    const a = [...document.querySelectorAll('input[name=popA]:checked')].map((x) => x.value); if (!a.length) { aviso('Marque ao menos uma área.'); return; } return { a, reg: $('#popReg').checked }; });
  if (!areas) return;
  aviso('Montando as sugestões…');
  await pdfPop(c, areas.a, areas.reg, await produtosDoCliente(c));
}
// Cabeçalho simples (todas as páginas): título e nome do cliente; rodapé só com a página. Sem logo e sem citar a HIGIVARO.
function popMoldura(pdf, c, data) {
  const M = 12, NAVY = [3, 35, 68], CINZA = [96, 114, 138], VERDE = [108, 197, 49], n = pdf.internal.getNumberOfPages();
  for (let p = 1; p <= n; p++) {
    pdf.setPage(p); pdf.setFillColor(...NAVY); pdf.rect(0, 0, 210, 26, 'F'); pdf.setFillColor(...VERDE); pdf.rect(0, 26, 210, 1.2, 'F');
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(14); pdf.setTextColor(255, 255, 255); pdf.text('Sugestões de limpeza e higienização', M, 12.5);
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9.5); pdf.setTextColor(200, 215, 232); pdf.text(pdf.splitTextToSize('Preparado para ' + c.name, 150)[0], M, 19.5);
    pdf.setFontSize(8.5); pdf.text(data, 198, 12.5, { align: 'right' });
    pdf.setFontSize(7.5); pdf.setTextColor(...CINZA); pdf.text(`Página ${p} de ${n}`, 198, 291, { align: 'right' });
  }
}
async function pdfPop(c, areasSel, comRegistro, prods, opcoes = {}) {
  const { jsPDF } = window.jspdf, pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const M = 12, NAVY = [3, 35, 68], TINTA = [13, 42, 74], LINHA = [223, 231, 240], VERDE = [108, 197, 49], CINZA = [96, 114, 138];
  const data = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Bahia' });
  const TOPO = 36; let y = TOPO + 2;
  const txt = (t, o = {}) => { pdf.setFont('helvetica', o.b ? 'bold' : 'normal'); pdf.setFontSize(o.s || 9.5); pdf.setTextColor(...(o.c || TINTA)); const ls = pdf.splitTextToSize(String(t), o.w || 186); if (y + ls.length * (o.lh || 4.4) > 278) { pdf.addPage(); y = TOPO; } pdf.text(ls, o.x || M, y); y += ls.length * (o.lh || 4.4) + (o.depois ?? 1.5); };
  const titulo = (t) => { if (y > 255) { pdf.addPage(); y = TOPO; } pdf.setFillColor(...NAVY); pdf.roundedRect(M, y - 5, 186, 8, 1.5, 1.5, 'F'); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(10.5); pdf.setTextColor(255, 255, 255); pdf.text(t, M + 3, y + 0.5); y += 8; };
  const usados = new Set(POP_AREAS.filter(([k]) => areasSel.includes(k)).flatMap((a) => a[4]));
  txt('Separamos algumas dicas de rotina de limpeza para ajudar a sua equipe no dia a dia. São sugestões: adapte ao que a empresa já faz e aos procedimentos que já usa.', { s: 9.8, depois: 4 });
  titulo('1. Regras gerais (valem para todas as áreas)');
  POP_GERAIS.forEach((g, k) => txt(`${k + 1}. ${g}`, { x: M + 2, w: 182 }));
  y += 3;
  titulo('2. Produtos e para que servem');
  const linhasProd = POP_PROD.filter(([k]) => usados.has(k)).map(([k, , nome, uso, cuid]) => [{ content: (prods[k] ? prods[k].join('\n') : nome + '\n(sugestão)'), styles: { fontStyle: prods[k] ? 'bold' : 'italic' } }, uso, cuid]);
  pdf.autoTable({ startY: y, margin: { left: M, right: M, top: TOPO, bottom: 18 }, head: [['Produto', 'Para que serve', 'Cuidados']], body: linhasProd, theme: 'grid', rowPageBreak: 'avoid',
    styles: { font: 'helvetica', fontSize: 8.3, cellPadding: 2, textColor: TINTA, lineColor: LINHA, lineWidth: 0.2, valign: 'top' }, headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold' }, columnStyles: { 0: { cellWidth: 52 }, 1: { cellWidth: 64 } } });
  y = pdf.lastAutoTable.finalY + 4;
  txt(Object.keys(prods).length ? 'Em negrito, os produtos em uso pela empresa; em itálico, sugestões para completar. Diluição e tempo de ação: conforme o rótulo/FDS de cada produto.' : 'Produtos sugeridos para cada uso. Diluição e tempo de ação: conforme o rótulo/FDS de cada produto.', { s: 8, c: CINZA, depois: 4 });
  let n = 3;
  for (const [k, nome, freq, epi, cats, passos, atencao] of POP_AREAS.filter(([k]) => areasSel.includes(k))) {
    if (y > 200) { pdf.addPage(); y = TOPO; }
    titulo(`${n++}. ${nome}`);
    txt('Frequência: ', { b: true, depois: -4.4 }); txt(freq, { x: M + 20, w: 166 });
    txt('EPI: ', { b: true, depois: -4.4 }); txt(epi, { x: M + 20, w: 166 });
    const ps = cats.filter((x) => x !== 'luva' && x !== 'pano').map((x) => prods[x] ? prods[x][0] : POP_PROD.find((p) => p[0] === x)[2]);
    txt('Produtos: ', { b: true, depois: -4.4 }); txt(ps.join('; ') + '.', { x: M + 20, w: 166, depois: 2.5 });
    txt('Passo a passo', { b: true, s: 10, depois: 1 });
    passos.forEach((p, i) => txt(`${i + 1}. ${p}`, { x: M + 3, w: 181, depois: 1.2 }));
    y += 1;
    const ls = pdf.splitTextToSize('Atenção: ' + atencao, 178); if (y + ls.length * 4.3 + 4 > 278) { pdf.addPage(); y = TOPO; }
    pdf.setFillColor(255, 248, 230); pdf.setDrawColor(243, 220, 163); pdf.roundedRect(M, y - 3.5, 186, ls.length * 4.3 + 3.5, 1.5, 1.5, 'FD');
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9); pdf.setTextColor(122, 90, 0); pdf.text(ls, M + 4, y + 0.8); y += ls.length * 4.3 + 6;
  }
  y += 2; txt('Importante: estas são sugestões gerais. Diluições, tempos de ação e cuidados seguem sempre o rótulo e a FDS de cada produto. Serviços de saúde e de alimentação seguem também as normas da vigilância sanitária e os procedimentos próprios da empresa.', { s: 8.6, c: CINZA });
  if (comRegistro) {
    pdf.addPage(); y = TOPO + 4; titulo('Controle da limpeza');
    txt(`Cliente: ${c.name}        Mês/ano: ______ / ______`, { s: 9.5, depois: 2 });
    const nomes = POP_AREAS.filter(([k]) => areasSel.includes(k)).map((a) => a[1]).join(' · ');
    txt('Áreas: ' + nomes, { s: 8, c: CINZA, depois: 2 });
    pdf.autoTable({ startY: y, margin: { left: M, right: M, top: TOPO, bottom: 18 }, head: [['Data', 'Área', 'Horário', 'Responsável', 'Visto do supervisor']], body: Array.from({ length: 24 }, () => ['', '', '', '', '']), theme: 'grid',
      styles: { font: 'helvetica', fontSize: 9, minCellHeight: 8.4, lineColor: [190, 200, 214], lineWidth: 0.2, textColor: TINTA }, headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold', minCellHeight: 7 },
      columnStyles: { 0: { cellWidth: 22 }, 1: { cellWidth: 56 }, 2: { cellWidth: 22 }, 3: { cellWidth: 46 } } });
  }
  popMoldura(pdf, c, data);
  if (opcoes.blob) return pdf.output('blob');
  pdf.save(`Sugestoes-de-limpeza-${semAcento(c.name).replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40)}.pdf`);
}
function formCliente(c, depois, aoCancelar) {
  c = c || {};
  $('#form').innerHTML = `<div class="card"><h2 style="margin-top:0">${c.id ? 'Cliente ' + c.code : 'Novo cliente'} <small style="color:var(--muted);font-weight:400">${c.id ? '' : '(o código é gerado ao salvar)'}</small></h2><form id="fc">
    <div class="linha"><div><label>CPF ou CNPJ <small id="docst"></small></label><input name="doc" id="cdoc" value="${esc(c.doc)}" inputmode="numeric"></div><div style="flex:2 1 260px"><label>Nome / Razão social</label><input name="name" id="cnome" required value="${esc(c.name)}"></div></div>
    <div class="linha"><div><label>Telefone / WhatsApp</label><input name="phone" id="cfone" value="${esc(c.phone)}" inputmode="tel"></div><div><label>E-mail</label><input name="email" id="cemail" type="email" value="${esc(c.email)}"></div></div>
    <div id="credNovo"></div>
    <label>Endereço</label><input name="address" id="cend" value="${esc(c.address)}">
    <label>Observações</label><textarea name="notes">${esc(c.notes)}</textarea>
    <div class="acoes"><button class="btn pri">Salvar</button>${c.id ? `<a class="btn" href="#/orcamento/novo?cliente=${c.code}">Novo orçamento para este cliente</a>` : ''}${c.id && pode('orcamentos') ? '<button type="button" class="btn" id="linkPed">🔗 Link de pedido</button>' : ''}${c.id ? '<button type="button" class="btn" id="popLimp">🎁 Sugestões de limpeza</button>' : ''}<button type="button" class="btn" id="cancela">Cancelar</button>${c.id && ehAdmin() ? '<button type="button" class="btn perigo" id="apaga">Excluir</button>' : ''}</div></form></div>${c.id ? '<div class="card"><h2 style="margin-top:0">💳 Crédito (venda a prazo)</h2><div id="credCli"></div></div>' : ''}`;
  $('#form').scrollIntoView({ behavior: 'smooth' });
  if (c.id) quadroCredito(c);
  if ($('#linkPed')) $('#linkPed').onclick = () => dialogoLinkPedido(c).catch(falhou);
  if ($('#popLimp')) $('#popLimp').onclick = () => dialogoPop(c).catch(falhou);
  $('#cancela').onclick = () => (aoCancelar ? aoCancelar() : ($('#form').innerHTML = ''));
  $('#cdoc').oninput = async () => {
    const d = soDig($('#cdoc').value); if (d.length !== 11 && d.length !== 14) return;
    $('#cdoc').value = formatarDoc(d);
    const ja = await clientePorDoc(d); if (ja && ja.id !== c.id) { $('#docst').textContent = '· já cadastrado: código ' + ja.code; return; }
    if (d.length === 14 && !c.id) { $('#docst').textContent = '· buscando…'; const r = await buscarCnpj(d); if (!r) { $('#docst').textContent = '· não encontrado'; return; } $('#cnome').value = r.nome.toUpperCase(); if (r.fone) $('#cfone').value = r.fone; if (r.email) $('#cemail').value = r.email; if (r.endereco) $('#cend').value = r.endereco; $('#docst').textContent = '· ' + r.situacao; }
    if (!c.id) analiseNovoCliente(d);
  };
  if ($('#apaga')) $('#apaga').onclick = async () => { if (!await confirmar('Excluir o cliente ' + c.code + '? Os orçamentos dele continuam.')) return; try { await ok(sb.from('clients').delete().eq('id', c.id)); $('#form').innerHTML = ''; depois(); } catch (e) { falhou(e); } };
  $('#fc').onsubmit = async (e) => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
    Object.keys(f).forEach((k) => (f[k] = f[k].trim() || null)); if (f.email) f.email = f.email.toLowerCase(); if (f.name) f.name = f.name.toUpperCase();
    try { const r = await salvarCliente(c.id, f); aviso('Cliente ' + r.code + ' salvo.'); $('#form').innerHTML = ''; depois(); } catch (err) { falhou(String(err.message || err).includes('clients_doc_unico') ? 'esse CPF/CNPJ já está cadastrado' : err); }
  };
}

// Preço automático por item: até 5 unidades = varejo; a partir de 6 unidades = atacado (se o produto tiver preço de atacado).
const ATACADO_MIN = 6;
// Lotes com saldo do produto, na ordem em que saem (o que vence primeiro sai primeiro; sem validade por último).
async function lotesDosProdutos(ids) {
  ids = [...new Set(ids.filter(Boolean))]; if (!ids.length) return {};
  const ls = await ok(sb.from('lotes').select('id,product_id,lote,validade,saldo,custo,preco,preco_atacado,created_at').in('product_id', ids).gt('saldo', 0).order('validade', { ascending: true, nullsFirst: false }).order('created_at'));
  const m = {}; ls.forEach((l) => (m[l.product_id] = m[l.product_id] || []).push(l)); return m;
}
// Lote que dá o preço: a quantidade vai consumindo os lotes na ordem de saída; se passar para outro lote,
// vale o preço do lote mais novo que ela alcança (regra do dono: dois lotes = tudo pelo preço do lote novo).
const lotesAtingidos = (i) => { const ls = i._lotes || [], out = []; let falta = Number(i.quantity) || 0; for (const l of ls) { if (falta <= 0 && out.length) break; const tira = Math.min(Number(l.saldo), Math.max(falta, 0)); out.push({ l, tira }); falta -= Number(l.saldo); } return out; };
const loteDoPreco = (i) => { const at = lotesAtingidos(i); if (!at.length) return null; return at.reduce((m, x) => (String(x.l.created_at) > String(m.created_at) ? x.l : m), at[0].l); }; // entre os lotes atingidos, o de entrada mais recente
const lotesUsados = (i) => lotesAtingidos(i).filter((x) => x.tira > 0).length;
const precosDoItem = (i) => { const l = loteDoPreco(i), at = lotesAtingidos(i).filter((x) => x.tira > 0), q = at.reduce((s2, x) => s2 + x.tira, 0); const cm = q ? at.reduce((s2, x) => s2 + x.tira * Number(x.l.custo || 0), 0) / q : null; return { v: l && l.preco != null ? Number(l.preco) : Number(i._varejo ?? i.unit_price), a: l ? Number(l.preco_atacado) || 0 : Number(i._atacado) || 0, c: cm != null ? cm : l && l.custo != null ? Number(l.custo) : Number(i._custo) || 0 }; };
const precoAutomatico = (i) => { const p = precosDoItem(i); return Number(i.quantity) >= ATACADO_MIN && p.a > 0 ? p.a : p.v; };
const ehAtacado = (i) => { const p = precosDoItem(i); return Number(i.quantity) >= ATACADO_MIN && p.a > 0 && Math.abs(Number(i.unit_price) - p.a) < 0.005; };
// Custo interno (só na tela do sistema; nunca vai para PDF): custo do cadastro × quantidade, lucro e margem.
// Unidades por caixa: só para a equipe (nunca vai para PDF, orçamento ou venda impressos).
const caixaInfo = (p) => {
  if (!p) return null;
  const n = Number(p.units_per_box);
  if (n > 0) return { txt: p.box_info || `Caixa com ${n} un.`, fonte: p.box_source || 'cadastro', certo: true };
  const d = String(p.description || ''), m = d.match(/\b(\d{1,3})\s*[xX]\s*\d/) || d.match(/\bC\/\s*(\d{1,3})\b/i);
  if (m && Number(m[1]) > 1) return { txt: `Caixa com ${m[1]} un.`, fonte: 'estimado pela descrição do produto (confirmar)', certo: false };
  return null;
};
const caixaHtml = (p) => { const c = caixaInfo(p); return c ? `<small class="caixa-info" title="Fonte: ${esc(c.fonte)} • só aparece no sistema">🗃️ ${esc(c.txt)}${c.certo ? '' : ' <i>(pela descrição)</i>'}</small>` : '<small class="caixa-info sem" title="Informe em Produtos › editar › Códigos e embalagens">🗃️ caixa: não informada</small>'; };
async function custosDosItens(itens, saleId) {
  const ids = [...new Set(itens.map((i) => i.product_id).filter(Boolean))];
  const ps = ids.length ? await ok(sb.from('products').select('id,cost,price,price_wholesale,description,units_per_box,box_info,box_source,stock').in('id', ids)) : [];
  const pm = Object.fromEntries(ps.map((p) => [p.id, { ...p }]));
  if (saleId) { // custo médio dos lotes que realmente saíram nesta venda
    try { const vl = await ok(sb.from('venda_lotes').select('product_id,quantidade,lotes(custo)').eq('sale_id', saleId)); const ag = {};
      vl.forEach((x) => { if (x.lotes?.custo == null) return; const a = (ag[x.product_id] = ag[x.product_id] || { q: 0, v: 0 }); a.q += Number(x.quantidade); a.v += Number(x.quantidade) * Number(x.lotes.custo); });
      Object.entries(ag).forEach(([pid, a]) => { if (pm[pid] && a.q) pm[pid].cost = a.v / a.q; }); } catch { /* usa o custo do cadastro */ }
  } else { // orçamento: custo do lote que dá o preço
    try { const lm = await lotesDosProdutos(ids); itens.forEach((i) => { if (pm[i.product_id] && lm[i.product_id]) { const l = loteDoPreco({ ...i, _lotes: lm[i.product_id] }); if (l?.custo != null) pm[i.product_id].cost = Number(l.custo); } }); } catch { /* usa o custo do cadastro */ }
  }
  return pm;
}
function quadroCustoInterno(itens, pct, pm) {
  const linhas = itens.map((i) => { const c = Number(pm[i.product_id]?.cost) || 0, venda = Number(i.quantity) * Number(i.unit_price) * (1 - (Number(pct) || 0) / 100); return { i, c, ct: c * Number(i.quantity), venda }; });
  const custo = linhas.reduce((s, l) => s + l.ct, 0), venda = linhas.reduce((s, l) => s + l.venda, 0), semCusto = linhas.filter((l) => !l.c).length;
  return `<div class="card custo-interno"><h2 style="margin-top:0">🔒 Custo e lucro <small style="font-weight:400;color:var(--muted)">(só aparece aqui no sistema; não sai no PDF)</small></h2>
    <div class="tabela"><table><thead><tr><th>Produto</th><th class="num">Qtd</th><th class="num">Custo un.</th><th class="num">Custo total</th><th class="num">Venda</th><th class="num">Lucro</th></tr></thead><tbody>
    ${linhas.map((l) => `<tr><td>${esc(l.i.description)}</td><td class="num">${String(l.i.quantity).replace('.', ',')}</td><td class="num">${l.c ? brl(l.c) : '<span style="color:#b07800">sem custo</span>'}</td><td class="num">${brl(l.ct)}</td><td class="num">${brl(l.venda)}</td><td class="num" style="color:${l.venda - l.ct >= 0 ? 'var(--green-d)' : 'var(--red)'}">${brl(l.venda - l.ct)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><th>Total</th><th></th><th></th><th class="num">${brl(custo)}</th><th class="num">${brl(venda)}</th><th class="num" style="color:${venda - custo >= 0 ? 'var(--green-d)' : 'var(--red)'}">${brl(venda - custo)} ${venda ? '(' + (((venda - custo) / venda) * 100).toFixed(1).replace('.', ',') + '%)' : ''}</th></tr></tfoot></table></div>
    ${semCusto ? `<p class="dica">⚠️ ${semCusto} item(ns) sem custo no cadastro: o lucro desses itens está superestimado.</p>` : ''}</div>`;
}
// ---------- orçamento: editor ----------
async function telaEditorOrcamento(id, codCliente) {
  let q = { client_name: '', client_doc: '', client_phone: '', client_email: '', observations: '', discount_percent: 0 }, itens = [];
  if (id) {
    q = await ok(sb.from('quotes').select('*').eq('id', id).single());
    if (q.status === 'vendido') { aviso('Orçamento já vendido não pode ser editado.', true); location.hash = '#/orcamento/' + id; return; }
    itens = await ok(sb.from('quote_items').select('*').eq('quote_id', id).order('description'));
  } else if (S.clonar) {
    itens = S.clonar.itens; q.discount_percent = S.clonar.desconto || 0; q.freight_type = S.clonar.frete || null; q.payment_method = S.clonar.pagto || null; q.observations = S.clonar.obs || ''; q._clonadoDe = S.clonar.origem; S.clonar = null;
  }
  app.innerHTML = `${barraVoltar(id ? 'Editar orçamento nº ' + esc(q.number) : 'Novo orçamento', '#/orcamentos')}${q._clonadoDe ? `<p class="dica">📋 Itens copiados da venda nº ${esc(q._clonadoDe)}. Escolha o cliente, confira as quantidades e salve; depois confirme a venda.</p>` : ''}
  <div class="card"><h2 style="margin-top:0">Cliente</h2>
    <div class="linha"><div style="flex:0 1 150px"><label>Cód. cliente <small id="codst"></small></label><input id="ccod" value="${q.client_code || ''}" inputmode="numeric" placeholder="Ex.: 101"></div>
    <div style="flex:3 1 300px;position:relative"><label>Buscar cliente cadastrado</label><input id="bcli" placeholder="Digite nome, código, CPF/CNPJ ou telefone"><div id="sugcli"></div></div></div>
    <div class="linha">
    <div><label>CPF ou CNPJ <small id="docst"></small></label><input id="doc" value="${esc(q.client_doc)}" inputmode="numeric" placeholder="Só números"></div>
    <div style="flex:2 1 260px"><label>Nome / Razão social</label><input id="nome" value="${esc(q.client_name)}"></div></div>
    <div class="linha"><div><label>Telefone / WhatsApp</label><input id="fone" value="${esc(q.client_phone)}" inputmode="tel"></div><div><label>E-mail</label><input id="email" value="${esc(q.client_email)}" type="email"></div></div>
    <div id="credOrc"></div>
    <div style="margin-top:10px"><button type="button" class="btn" id="obsBtn" title="Informação adicional que sai no PDF">📝 Informação adicional</button></div>
    <div id="obsBox" ${q.observations ? '' : 'hidden'}><label>📝 Informação adicional (sai no PDF)</label><textarea id="obs" placeholder="Ex.: entrega na sexta pela manhã, pagamento em 2x, falar com Maria…">${esc(q.observations)}</textarea></div></div>
  <p class="vazio card" id="avisoCli">👆 Preencha o cliente (código, busca ou nome) para adicionar os produtos.</p>
  <div id="etapaProd" hidden>
  <div class="card"><h2 style="margin-top:0">Produtos</h2>
    <div class="linha" style="margin-bottom:8px"><div style="flex:0 1 300px"><label>Tabela de preço</label><div class="dica" style="margin:0">💲 <b>Automática</b>: até ${ATACADO_MIN - 1} un. = varejo · a partir de ${ATACADO_MIN} un. = atacado</div></div>
      <div style="flex:0 1 340px"><label>Frete *</label><select id="frete"><option value="">— escolha CIF ou FOB —</option>${Object.entries(FRETES).map(([k, r]) => `<option value="${k}" ${q.freight_type === k ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
      <div style="flex:0 1 260px"><label>Forma de pagamento *</label><select id="pagto"><option value="">— escolha com o cliente —</option>${FORMAS.map((f) => `<option ${q.payment_method === f ? 'selected' : ''}>${f}</option>`).join('')}</select></div></div>
    <div id="credPag"></div>
    <input id="bp" placeholder="Palavras-chave do produto (ex.: detergente 5l) • do mais barato ao mais caro"><div id="sug"></div>
    <div class="tabela" style="margin-top:12px"><table><thead><tr><th>Produto</th><th>Qtd</th><th>Preço un.</th><th class="num">Total</th><th class="num" title="Só no sistema, não sai no PDF">🔒 Custo</th><th></th></tr></thead><tbody id="carrinho"></tbody></table></div>
    <div class="linha" style="margin-top:12px"><div><label>Desconto (%)</label><input id="desc" inputmode="decimal" value="${String(q.discount_percent || 0).replace('.', ',')}"></div><div class="total" id="tot"></div></div></div>
  <div class="card"><h2 style="margin-top:0">🚚 Frete</h2>
    <div class="linha"><div style="flex:0 1 180px"><label>CEP de entrega</label><input id="cepEnt" inputmode="numeric" placeholder="00000-000" value="${esc(q.delivery_cep || '')}"></div><div style="flex:0 0 auto;align-self:flex-end"><button type="button" class="btn azul" id="calcFrete">Calcular frete</button></div></div>
    <small style="color:var(--muted)">Sem CEP, o sistema usa o do CNPJ do cliente. O peso e o volume são estimados pelos produtos.</small>
    <div id="resFrete">${q.freight_carrier ? `<p class="dica">Frete escolhido: <b>${esc(q.freight_carrier)}</b> · ${brl(q.freight_value)}${q.freight_days ? ' · prazo ' + diasUteis(q.freight_days) : ''}</p>` : ''}</div></div>
  <div class="acoes"><button class="btn pri grande" id="salvar">Salvar orçamento</button></div></div>`;
  // Os produtos só aparecem depois que o cliente estiver preenchido (nome com pelo menos 3 letras).
  const etapa = () => { const okCli = $('#nome').value.trim().length >= 3; const antes = $('#etapaProd').hidden; $('#etapaProd').hidden = !okCli; $('#avisoCli').hidden = okCli; if (antes && okCli && !id) setTimeout(() => $('#bp').focus(), 50); };
  $('#nome').addEventListener('input', etapa);
  $('#obsBtn').onclick = () => { $('#obsBox').hidden = !$('#obsBox').hidden; if (!$('#obsBox').hidden) $('#obs').focus(); };

  // Preço de varejo/atacado e custo de cada item (para o preço automático e o lucro na tela).
  const pmIni = await custosDosItens(itens);
  const lmIni = await lotesDosProdutos(itens.map((i) => i.product_id)).catch(() => ({}));
  if (id) await conferirPrecosOrcamento(q, itens); // preço do sistema mudou? pergunta antes de editar
  itens.forEach((i) => { const p = pmIni[i.product_id]; if (p) { i._varejo = Number(p.price); i._atacado = Number(p.price_wholesale) || 0; i._custo = Number(p.cost) || 0; i._lotes = lmIni[i.product_id] || []; i._cx = p; if ((q.origem === 'cliente' || q.origem === 'offline') && q.status === 'rascunho') { i.unit_price = r2(precoAutomatico(i)); i._manual = false; } else i._manual = Math.abs(Number(i.unit_price) - precoAutomatico(i)) > 0.005; } }); // pedido do link: o vendedor confere com o preço automático (lote)
  const desenhar = () => {
    $('#carrinho').innerHTML = itens.map((i, n) => `<tr><td>${esc(i.description)}<br><small style="color:var(--muted)">${esc(i.code)} · ${esc(i.brand || '')} · ${esc(i.unit || '')}</small>${i._cx ? '<br>' + caixaHtml(i._cx) : ''}
        <br><small class="so-tela" style="color:var(--muted)">📊 estoque <b>${i._cx && i._cx.stock != null ? String(i._cx.stock).replace('.', ',') : '—'}</b> · custo un. <b>${precosDoItem(i).c ? brl(precosDoItem(i).c) : '—'}</b></small>
        ${i._manual ? '<br><small class="selo" title="Preço digitado à mão: não muda com a quantidade">preço manual</small>' : ehAtacado(i) ? '<br><small class="selo aberto">atacado</small>' : i._varejo != null ? `<br><small class="selo recebido">varejo</small>${precosDoItem({ ...i, quantity: ATACADO_MIN }).a > 0 ? ` <small style="color:var(--muted)">atacado ${brl(precosDoItem({ ...i, quantity: ATACADO_MIN }).a)} a partir de ${ATACADO_MIN} un.</small>` : ''}` : ''}</td>
      <td><input class="qtd" data-n="${n}" data-c="quantity" inputmode="decimal" value="${String(i.quantity).replace('.', ',')}"></td>
      <td><input class="preco" data-n="${n}" data-c="unit_price" inputmode="decimal" value="${String(i.unit_price).replace('.', ',')}"></td>
      <td class="num">${brl(i.quantity * i.unit_price)}</td><td class="num custo-col">${precosDoItem(i).c ? brl(precosDoItem(i).c * i.quantity) : '—'}</td><td><button class="btn perigo" data-x="${n}" title="Remover">✕</button></td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Nenhum produto no orçamento.</td></tr>';
    $$('#carrinho tr').forEach((tr, n) => { const i = itens[n]; if (!i || !(i._lotes || []).length) return; const td = tr.querySelector('td'); const usados = lotesUsados(i), l = loteDoPreco(i);
      td.insertAdjacentHTML('beforeend', `<br><small style="color:var(--muted)">📦 ${i._lotes.length} lote(s) em estoque · sai primeiro ${esc(i._lotes[0].lote || 's/ nº')}${i._lotes[0].validade ? ' (val. ' + dataBR(i._lotes[0].validade) + ')' : ''}${usados > 1 ? ` · <b style="color:#b07800">esta quantidade pega ${usados} lotes: preço do lote mais novo (${esc(l.lote || 's/ nº')})</b>` : ''}</small>`); });
    $$('#carrinho input').forEach((inp) => (inp.onchange = () => {
      const i = itens[inp.dataset.n]; i[inp.dataset.c] = num(inp.value);
      if (inp.dataset.c === 'unit_price') i._manual = Math.abs(i.unit_price - precoAutomatico(i)) > 0.005;
      else if (!i._manual && i._varejo != null) i.unit_price = precoAutomatico(i); // quantidade mudou: varejo ↔ atacado
      desenhar();
    }));
    $$('#carrinho [data-x]').forEach((b) => (b.onclick = () => { itens.splice(b.dataset.x, 1); desenhar(); }));
    const bruto = itens.reduce((s, i) => s + i.quantity * i.unit_price, 0), pct = num($('#desc').value), liq = bruto * (1 - pct / 100);
    const custo = itens.reduce((s, i) => s + (precosDoItem(i).c || 0) * i.quantity, 0);
    S.credValor = liq; clearTimeout(S.credT); S.credT = setTimeout(() => S.credOrc && S.credOrc(), 700); // análise de crédito acompanha o total
    $('#tot').innerHTML = `<small style="font-weight:400;color:var(--muted)">${itens.length} itens · bruto ${brl(bruto)}${pct ? ' · desconto ' + pct + '%' : ''}</small><br>Total ${brl(liq)}
      <br><small class="custo-interno-linha" title="Só no sistema, não sai no PDF">🔒 Custo ${brl(custo)} · lucro <b style="color:${liq - custo >= 0 ? 'var(--green-d)' : 'var(--red)'}">${brl(liq - custo)}</b>${liq ? ' (' + (((liq - custo) / liq) * 100).toFixed(1).replace('.', ',') + '%)' : ''}</small>`;
  };
  $('#desc').oninput = desenhar;
  let freteEsc = q.freight_carrier ? { nome: q.freight_carrier, valor: Number(q.freight_value) || 0, dias: q.freight_days } : null;
  $('#calcFrete').onclick = async (ev) => {
    if (!itens.length) return aviso('Adicione os produtos antes de calcular o frete.', true);
    let cep = soDig($('#cepEnt').value);
    if (cep.length !== 8 && soDig($('#doc').value).length === 14) { try { const j = await (await fetch('https://brasilapi.com.br/api/cnpj/v1/' + soDig($('#doc').value))).json(); cep = soDig(j.cep); if (cep) $('#cepEnt').value = cep; } catch { /* sem CEP */ } }
    if (cep.length !== 8) { $('#cepEnt').focus(); return aviso('Informe o CEP de entrega (8 números).', true); }
    const b = ev.target; b.disabled = true; $('#resFrete').innerHTML = '<p class="dica">Calculando o frete…</p>';
    try {
      const pct = num($('#desc').value), valor = r2(itens.reduce((s, i) => s + i.quantity * i.unit_price, 0) * (1 - pct / 100));
      const r = await cotarFrete({ cep, itens, valor }), boas = r.opcoes.filter((o) => !o.indisponivel).sort((a, x) => a.valor - x.valor);
      $('#resFrete').innerHTML = `<p class="dica" style="margin-bottom:6px">📦 Carga: <b>${r.carga.kg.toLocaleString('pt-BR')} kg</b> · ${r.carga.m3.toLocaleString('pt-BR', { minimumFractionDigits: 3 })} m³ · ${r.carga.volumes} volume(s)${r.carga.destino ? ' · destino ' + esc(r.carga.destino) : ''}${r.carga.estimado ? '<br><small>Peso e volume estimados pela descrição dos produtos.</small>' : ''}</p>
        <div class="tabela"><table><thead><tr><th>Opção</th><th class="num">Valor</th><th class="num">Prazo</th><th></th></tr></thead><tbody>
        ${boas.map((o, k) => `<tr><td><b>${esc(o.nome)}</b>${o.detalhe ? '<br><small style="color:var(--muted)">' + esc(o.detalhe) + '</small>' : ''}</td><td class="num">${brl(o.valor)}</td><td class="num">${o.dias ? diasUteis(o.dias) : '—'}</td><td><button type="button" class="btn mini" data-of="${k}">Escolher</button></td></tr>`).join('')}
        ${r.opcoes.filter((o) => o.indisponivel).map((o) => `<tr><td colspan="4" style="color:var(--muted)">${esc(o.nome)}: ${esc(o.indisponivel)}</td></tr>`).join('')}</tbody></table></div>
        <p class="dica" id="freteEsc"></p>`;
      const mostra = () => { $('#freteEsc').innerHTML = freteEsc ? `✅ Frete escolhido: <b>${esc(freteEsc.nome)}</b> · ${brl(freteEsc.valor)}${freteEsc.dias ? ' · prazo ' + diasUteis(freteEsc.dias) : ''} ${$('#frete').value === 'CIF' ? ' — CIF: fica só como custo interno; o PDF mostra apenas que a entrega é pela HIGIVARO' : ' (sai no PDF do orçamento)'}` : 'Escolha uma opção para gravar no orçamento.'; };
      $$('#resFrete [data-of]').forEach((bt) => (bt.onclick = () => { const o = boas[bt.dataset.of]; freteEsc = { nome: o.nome, valor: o.valor, dias: o.dias || null }; S.sujo = true; mostra(); }));
      mostra();
    } catch (e) { $('#resFrete').innerHTML = ''; falhou(e); }
    b.disabled = false;
  };
  const precoTab = (p) => Number(p.price);
  let t;
  $('#bp').oninput = () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      const termo = $('#bp').value; if (termo.trim().length < 2) return ($('#sug').innerHTML = '');
      const ps = await buscarProdutos(termo, 25, false, true), atac = false;
      $('#sug').innerHTML = ps.length ? `<div class="sugestoes">${ps.map((p) => `<div data-id="${p.id}"><b>${esc(p.description)}</b><br><small>${esc(p.code)} · ${esc(p.brand || '')} · estoque ${p.stock} · varejo <b>${brl(p.price)}</b>${Number(p.price_wholesale) > 0 ? ` · atacado <b>${brl(p.price_wholesale)}</b> (${ATACADO_MIN}+ un.)` : ''} · ${caixaHtml(p)}</small></div>`).join('')}</div>` : '<p class="vazio">Nada encontrado.</p>';
      $$('#sug [data-id]').forEach((d) => (d.onclick = () => {
        const p = ps.find((x) => x.id === d.dataset.id);
        const ja = itens.find((i) => i.product_id === p.id);
        if (ja) { ja.quantity += 1; if (!ja._manual) ja.unit_price = precoAutomatico(ja); } else { const novo = { product_id: p.id, code: p.code, description: p.description, brand: p.brand, unit: p.unit, quantity: 1, _varejo: Number(p.price), _atacado: Number(p.price_wholesale) || 0, _custo: Number(p.cost) || 0, _lotes: [], _cx: p, unit_price: Number(p.price) }; itens.push(novo); lotesDosProdutos([p.id]).then((lm) => { novo._lotes = lm[p.id] || []; if (!novo._manual) novo.unit_price = precoAutomatico(novo); desenhar(); }).catch(() => {}); }
        $('#bp').value = ''; $('#sug').innerHTML = ''; desenhar();
        // A tela acompanha o item adicionado: rola até ele, destaca a linha e deixa a quantidade pronta para digitar.
        const k = itens.indexOf(ja || itens[itens.length - 1]), q = $(`#carrinho input[data-n="${k}"][data-c="quantity"]`);
        if (q) { const tr = q.closest('tr'); tr.classList.add('item-novo'); setTimeout(() => tr.classList.remove('item-novo'), 1800); tr.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => { q.focus(); q.select(); }, 350); }
      }));
    }, 250);
  };
  // Cliente: pelo código, pela busca (nome, código, CPF/CNPJ, telefone) ou pelo CNPJ (cadastro ou Receita).
  let clienteId = q.client_id || null;
  // Crédito (pedido do dono, 05/12/2026): assim que o cliente é escolhido ou o CPF/CNPJ é digitado, consulta Receita, Justiça
  // e SEFAZ-BA e mostra o resultado embaixo da forma de pagamento. Com boleto/fiado barra; com à vista só alerta.
  S.credForcado = null; S.credPend = null; S.credSeq = 0;
  S.credOrc = async () => {
    const box = $('#credOrc'); if (!box) return;
    const prazo = () => FORMAS_PRAZO_ORC.includes($('#pagto')?.value), d = soDig($('#doc').value);
    const pag = $('#credPag'), marca = (bloq) => $$('#pagto option').forEach((o) => { const v = o.getAttribute('value') ?? o.textContent; if (FORMAS_PRAZO_ORC.includes(v)) { o.value = v; o.textContent = v + (bloq ? ' (bloqueado p/ este cliente)' : ''); } });
    const linha = (a) => { if (pag) pag.innerHTML = !prazo() ? '' : a && a.ok ? '<p class="dica" style="margin:4px 0;color:#2d5a12">✓ Venda a prazo liberada para este cliente.</p>' : '<p class="dica" style="margin:4px 0;color:#8a1f1f">⛔ ' + (a ? 'Venda a prazo bloqueada para este cliente: veja os motivos no quadro do cliente, acima.' : 'Venda a prazo exige o cliente cadastrado com CPF/CNPJ.') + '</p>'; };
    if (!clienteId && d.length !== 11 && d.length !== 14) { box.innerHTML = ''; marca(false); linha(null); return; }
    // consulta tudo na primeira análise de cada cliente neste orçamento; os recálculos do total reaproveitam
    const chave = clienteId || d, forcar = S.credForcado !== chave; S.credForcado = chave; const n = ++S.credSeq;
    if (S.credPend) await S.credPend.catch(() => {}); // espera a consulta completa em andamento
    if (forcar) box.innerHTML = '<p class="dica" style="margin:0">🔎 Analisando o cliente: Receita Federal, Justiça (CNJ) e certidão da SEFAZ-BA…</p>';
    const pr = analiseCredito({ id: clienteId, doc: $('#doc').value, name: $('#nome').value }, prazo() ? S.credValor || 0 : 0, forcar);
    if (forcar) S.credPend = pr;
    try { const a = await pr; if (n !== S.credSeq) return; const f = $('#pagto')?.value; box.innerHTML = caixaCredito(a, f === 'Boleto' ? 'Pagamento no boleto' : 'Venda a prazo (fiado)', !prazo()); marca(!a.ok); linha(a); }
    catch (e) { if (n === S.credSeq) box.innerHTML = '<p class="dica">Não consegui analisar o crédito: ' + esc(e.message) + '</p>'; }
    finally { if (S.credPend === pr) S.credPend = null; }
  };
  setTimeout(() => { if ($('#pagto')) { $('#pagto').addEventListener('change', () => S.credOrc()); S.credOrc(); } }, 0);
  const preencher = (c) => {
    clienteId = c.id; $('#ccod').value = c.code; $('#nome').value = c.name || ''; $('#doc').value = c.doc || '';
    $('#fone').value = c.phone || ''; $('#email').value = c.email || ''; $('#codst').textContent = '· ok'; $('#bcli').value = ''; $('#sugcli').innerHTML = '';
    etapa(); S.credOrc(); // trocou o cliente: consulta o crédito dele (Receita + Justiça) se a forma for a prazo
  };
  let tc;
  $('#ccod').oninput = () => {
    clearTimeout(tc); const cod = soDig($('#ccod').value); $('#codst').textContent = '';
    if (!cod) { clienteId = null; S.credOrc(); return; }
    tc = setTimeout(async () => {
      const c = await ok(sb.from('clients').select('*').eq('code', Number(cod)).maybeSingle());
      if (c) preencher(c); else { clienteId = null; $('#codst').textContent = '· não encontrado'; S.credOrc(); }
    }, 350);
  };
  let tb;
  $('#bcli').oninput = () => {
    clearTimeout(tb);
    tb = setTimeout(async () => {
      const cs = await buscarClientes($('#bcli').value, 10);
      if (!$('#bcli').value.trim()) return ($('#sugcli').innerHTML = '');
      $('#sugcli').innerHTML = cs.length ? `<div class="sugestoes">${cs.map((c) => `<div data-id="${c.id}"><b>${c.code} · ${esc(c.name)}</b><br><small>${esc(c.doc || 'sem CPF/CNPJ')} · ${esc(c.phone || '')}</small></div>`).join('')}</div>` : '<p class="vazio" style="padding:8px">Nenhum cliente encontrado. Preencha os dados abaixo que ele é cadastrado ao salvar.</p>';
      $$('#sugcli [data-id]').forEach((d) => (d.onclick = () => preencher(cs.find((x) => x.id === d.dataset.id))));
    }, 250);
  };
  // CNPJ/CPF: se já for cliente, puxa o cadastro; se for CNPJ novo, busca na Receita.
  let ultimoDoc = soDig(q.client_doc);
  $('#doc').oninput = async () => {
    const c = soDig($('#doc').value), st = $('#docst');
    if (c.length !== 11 && c.length !== 14) { st.textContent = ''; return; }
    $('#doc').value = formatarDoc(c);
    if (c === ultimoDoc) return; ultimoDoc = c;
    const ja = await clientePorDoc(c);
    if (ja) { preencher(ja); st.textContent = '· cliente já cadastrado'; return; }
    clienteId = null; $('#ccod').value = '';
    if (c.length === 11) { st.textContent = '· CPF'; S.credOrc(); return; }
    st.textContent = '· buscando…';
    const d = await buscarCnpj(c);
    if (!d) { st.textContent = '· CNPJ não encontrado'; S.credOrc(); return; }
    $('#nome').value = d.nome.toUpperCase(); if (d.email) $('#email').value = d.email; if (d.fone) $('#fone').value = d.fone;
    st.textContent = '· ' + d.situacao; etapa(); S.credOrc();
  };
  etapa();
  if (codCliente) { const c = await ok(sb.from('clients').select('*').eq('code', Number(codCliente)).maybeSingle()); if (c) preencher(c); }
  $('#salvar').onclick = async () => {
    if (!$('#nome').value.trim()) return aviso('Informe o nome do cliente.', true);
    if (!$('#frete').value) { $('#frete').focus(); return aviso('Escolha o frete: CIF (por conta da HIGIVARO) ou FOB (por conta do cliente).', true); }
    if (!$('#pagto').value) { $('#pagto').focus(); return aviso('Escolha a forma de pagamento combinada com o cliente.', true); }
    if (!itens.length) return aviso('Adicione pelo menos um produto.', true);
    if (!(await confirmarAbaixoDoCusto(itens, 'salvar', num($('#desc').value)))) return;
    const b = $('#salvar'); b.disabled = true;
    const pct = num($('#desc').value), bruto = itens.reduce((s, i) => s + i.quantity * i.unit_price, 0);
    const reg = { client_name: $('#nome').value.trim().toUpperCase(), client_doc: $('#doc').value.trim(), client_phone: $('#fone').value.trim(), client_email: $('#email').value.trim(), observations: $('#obs').value.trim(), discount_percent: pct, total: r2(bruto * (1 - pct / 100)), items_count: itens.length, status: 'finalizado', price_table: itens.length && itens.every(ehAtacado) ? 'atacado' : itens.some(ehAtacado) ? null : 'varejo', freight_type: $('#frete').value, payment_method: $('#pagto').value, delivery_cep: soDig($('#cepEnt').value) || null, freight_value: freteEsc ? freteEsc.valor : null, freight_carrier: freteEsc ? freteEsc.nome : null, freight_days: freteEsc ? freteEsc.dias : null };
    try {
      // Garante o cadastro do cliente (cria com código novo ou atualiza os dados) antes de gravar o orçamento.
      const cli = await salvarCliente(clienteId, { name: reg.client_name, doc: reg.client_doc || null, phone: reg.client_phone || null, email: reg.client_email || null });
      reg.client_id = cli.id; reg.client_code = cli.code;
      let qid = id;
      if (id) { await ok(sb.from('quotes').update({ ...reg, date: hoje(), time: new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Bahia', hour: '2-digit', minute: '2-digit' }) }).eq('id', id)); await ok(sb.from('quote_items').delete().eq('quote_id', id)); }
      else { const n = await ok(sb.from('quotes').insert({ ...reg, employee_name: S.perfil.full_name, employee_id: S.perfil.id }).select('id').single()); qid = n.id; }
      await ok(sb.from('quote_items').insert(itens.map((i) => ({ quote_id: qid, product_id: i.product_id, code: i.code, description: i.description, brand: i.brand, unit: i.unit, quantity: i.quantity, unit_price: i.unit_price, total: r2(i.quantity * i.unit_price), ref_price: i._varejo != null ? r2(precoAutomatico(i)) : i.unit_price }))));
      if (id) await ok(sb.from('quote_edit_logs').insert({ quote_id: id, quote_number: q.number, editor_name: S.perfil.full_name, editor_id: S.perfil.id, total: reg.total, items_count: reg.items_count }));
      aviso('Orçamento salvo.'); location.hash = '#/orcamento/' + qid;
    } catch (e) { falhou(e); b.disabled = false; }
  };
  desenhar();
}

// ---------- orçamento: detalhe, lista ----------
async function telaOrcamento(id) {
  const [q, itens, logs] = await Promise.all([
    ok(sb.from('quotes').select('*').eq('id', id).single()),
    ok(sb.from('quote_items').select('*').eq('quote_id', id).order('description')),
    ok(sb.from('quote_edit_logs').select('*').eq('quote_id', id).order('created_at', { ascending: false })),
  ]);
  const venda = q.status === 'vendido' ? await ok(sb.from('sales').select('id,number').eq('quote_id', id).eq('status', 'confirmada').maybeSingle()) : null;
  const link = location.origin + location.pathname + '#/o/' + id;
  app.innerHTML = `${barraVoltar('Orçamento nº ' + esc(q.number) + ' ' + seloOrc(q), '#/orcamentos')}
  ${q.origem === 'offline' && q.status === 'rascunho' ? '<p class="dica pc-aviso">📴 <b>Pedido feito sem internet.</b> Os preços foram os guardados no aparelho: clique em <b>Editar</b> para conferir estoque, preço do lote, frete e pagamento, salve e depois confirme a venda.</p>' : ''}
  ${q.origem === 'cliente' && q.status === 'rascunho' ? '<p class="dica pc-aviso">🛒 <b>Pedido feito pelo cliente no link.</b> Confira o estoque, o frete e a forma de pagamento: clique em <b>Editar</b>, ajuste o que precisar e salve. Depois é só confirmar a venda.</p>' : ''}
  ${q.origem === 'recorrente' && q.status === 'rascunho' ? '<p class="dica pc-aviso">🔁 <b>Pedido recorrente gerado pelo sistema</b> com o preço de hoje. Confira estoque e quantidades (clique em <b>Editar</b> se mudar algo) e confirme a venda. <a href="#/orcamentos/recorrentes">Ver pedidos recorrentes</a></p>' : ''}
  ${q.status !== 'vendido' ? `<p class="dica" style="margin:0 0 8px;${orcVencido(q) ? 'color:var(--red);font-weight:600' : ''}">⏳ ${textoValidadeOrc(q)}${orcVencido(q) ? ' · edite o orçamento para renovar a validade por mais ' + VALIDADE_ORC_DIAS + ' dias' : ''}</p>` : ''}
  <div class="acoes topo">
    <button class="btn azul" id="pdf">PDF do orçamento</button>
    <button class="btn" id="proposta" title="PDF de apresentação: quem somos, produtos com foto, condições e fichas">📑 Proposta comercial</button>
    <a class="btn" target="_blank" href="https://wa.me/${soDig(q.client_phone).length >= 10 ? '55' + soDig(q.client_phone).replace(/^55/, '') : ''}?text=${encodeURIComponent('Olá! Segue o orçamento nº ' + q.number + ' da HIGIVARO: ' + link)}">Enviar no WhatsApp</a>
    <button class="btn" id="copiar">Copiar link</button>
    ${q.status !== 'vendido' ? '<a class="btn" href="#/orcamento/' + id + '/editar">Editar</a><button class="btn pri" id="vender">Confirmar venda</button><button class="btn" id="bonificar" title="Produto sai para o cliente sem cobrança (estoque baixa e a NF-e sai como remessa em bonificação)">🎁 Bonificação</button>' : venda ? `<a class="btn" href="#/venda/${venda.id}">Ver venda nº ${esc(venda.number)}</a>` : ''}
    <button class="btn" id="obsBtn" title="Informação adicional que sai no PDF">📝 Informação adicional</button>
    <button class="btn" id="recorrente" title="O sistema gera este pedido sozinho de tempos em tempos">🔁 Tornar recorrente</button>
    ${ehAdmin() && q.status !== 'vendido' ? '<button class="btn perigo" id="apagar">Excluir</button>' : ''}
  </div>
  <div class="card">${q.price_table ? `<span class="selo ${q.price_table === 'atacado' ? 'aberto' : 'recebido'}">${q.price_table}</span> ` : ""}${q.freight_type ? `<span class="selo" title="${esc(FRETES[q.freight_type] || '')}">frete ${q.freight_type}</span> ` : ''}${q.freight_type === 'CIF' ? `<span class="selo">🚚 entrega pela HIGIVARO</span>${q.freight_carrier ? ` <small style="color:var(--muted)" title="Só no sistema: não sai no PDF">🔒 custo estimado ${brl(q.freight_value)} (${esc(q.freight_carrier)})</small>` : ''} ` : q.freight_carrier ? `<span class="selo">🚚 ${esc(q.freight_carrier)} · ${brl(q.freight_value)}${q.freight_days ? ' · ' + diasUteis(q.freight_days) : ''} (pago pelo cliente)</span> ` : ''}${q.payment_method ? `<span class="selo">💳 ${esc(q.payment_method)}</span> ` : q.status !== 'vendido' ? '<span class="selo devolvida" title="Edite o orçamento e escolha a forma de pagamento">pagamento a combinar</span> ' : ''}${q.client_code ? `<span class="selo">cliente ${q.client_code}</span> ` : ""}<b>${esc(q.client_name)}</b> ${q.client_doc ? '· ' + esc(q.client_doc) : ''}<br>${esc(q.client_phone || '')} ${esc(q.client_email || '')}<br><small style="color:var(--muted)">${dataBR(q.date)} ${esc(q.time)} · por ${esc(q.employee_name || '')}</small></div>
  ${q.observations ? `<div class="card obs-doc"><b>📝 Informação adicional</b> <small>(sai no PDF)</small><p>${esc(q.observations)}</p></div>` : ''}
  ${tabelaItens(itens, q.discount_percent)}<div id="custoInterno"></div>
  ${logs.length ? `<h2>Histórico de edições</h2><div class="card">${logs.map((l) => `${new Date(l.created_at).toLocaleString('pt-BR')} · ${esc(l.editor_name)} · ${brl(l.total)}`).join('<br>')}</div>` : ''}`;
  $('#pdf').onclick = () => pdfDocumento('ORÇAMENTO', q, itens).catch(falhou);
  $('#proposta').onclick = () => pdfProposta(q, itens).catch(falhou);
  $('#recorrente').onclick = () => tornarRecorrente(q, itens).catch(falhou);
  custosDosItens(itens).then((pm) => { if ($('#custoInterno')) $('#custoInterno').innerHTML = quadroCustoInterno(itens, q.discount_percent, pm); }).catch(() => {});
  $('#copiar').onclick = () => navigator.clipboard.writeText(link).then(() => aviso('Link copiado.'), () => dialogo(`<h2 style="margin-top:0">Copie o link</h2><input value="${esc(link)}" readonly onfocus="this.select()" style="width:100%">`, 'Fechar', null, () => { const f = $('.fundo-dialogo:last-child'); $('#dCancela', f)?.remove(); $('input', f).select(); }));
  if ($('#vender')) $('#vender').onclick = async () => {
    if (orcVencido(q) && !(await dialogo(`<h2 style="margin-top:0">⏳ Orçamento vencido</h2><p>O orçamento nº ${esc(q.number)} venceu em <b>${dataBR(validadeOrc(q))}</b>. Confirme com o cliente os preços e as condições antes de vender.</p>`, 'Vender mesmo assim'))) return;
    await conferirPrecosOrcamento(q, itens); confirmarVenda(q, itens); };
  if ($('#bonificar')) $('#bonificar').onclick = () => confirmarBonificacao(q, itens);
  // Preço do sistema mudou desde o orçamento? Pergunta se atualiza no orçamento (e redesenha se mudou).
  if (q.status !== 'vendido') conferirPrecosOrcamento(q, itens).then((m) => { if (m && location.hash === '#/orcamento/' + id) telaOrcamento(id); }).catch(() => {});
  $('#obsBtn').onclick = async () => {
    const r = await editarObs(q.observations, 'orçamento'); if (r === null) return;
    try { await ok(sb.from('quotes').update({ observations: r || null }).eq('id', id)); aviso('Informação salva.'); telaOrcamento(id); } catch (e) { falhou(e); }
  };
  if ($('#apagar')) $('#apagar').onclick = async () => { if (!await confirmar('Excluir o orçamento nº ' + q.number + '?')) return; try { await ok(sb.from('quotes').delete().eq('id', id)); location.hash = '#/orcamentos'; } catch (e) { falhou(e); } };
}
function tabelaItens(itens, pct, comDesc = false) {
  const bruto = itens.reduce((s, i) => s + Number(i.quantity) * Number(i.unit_price), 0);
  return `<div class="tabela"><table><thead><tr><th class="esconde-cel">Código</th><th>Produto</th><th class="num">Qtd</th><th class="num">Preço</th><th class="num">Total</th></tr></thead><tbody>
  ${itens.map((i) => `<tr><td class="esconde-cel">${esc(i.code)}</td><td>${esc(i.description)}<br><small style="color:var(--muted)">${esc(i.brand || '')} ${esc(i.unit || '')}</small></td><td class="num">${i.quantity}</td><td class="num">${brl(i.unit_price)}</td><td class="num">${brl(Number(i.quantity) * Number(i.unit_price))}</td></tr>`).join('')}
  </tbody></table></div><p class="total">${pct ? `<small style="font-weight:400">Bruto ${brl(bruto)} · desconto ${pct}% (−${brl(bruto * pct / 100)})</small><br>` : ''}Total ${brl(bruto * (1 - (pct || 0) / 100))}</p>`;
}
// Preço do sistema x preço do orçamento (SQL 35, pedido do dono em 03/12/2026): quote_items.ref_price guarda o preço
// do sistema quando o item foi orçado (ou quando o usuário respondeu a esta pergunta). Se o preço do sistema mudou desde
// então (ex.: entrada de nota), pergunta item a item se quer atualizar NO ORÇAMENTO. O preço passado ao cliente só muda
// nos itens marcados; nos outros, a pergunta não volta até o preço do sistema mudar de novo. Venda nunca muda.
// Devolve true se algum preço do orçamento mudou (os objetos de `q` e `itens` já ficam atualizados).
async function conferirPrecosOrcamento(q, itens) {
  if (!q?.id || q.status === 'vendido' || !pode('orcamentos') || !itens.length) return false;
  const ids = [...new Set(itens.map((i) => i.product_id).filter(Boolean))]; if (!ids.length) return false;
  const [ps, lm] = await Promise.all([ok(sb.from('products').select('id,price,price_wholesale,cost').in('id', ids)), lotesDosProdutos(ids).catch(() => ({}))]);
  const pm = Object.fromEntries(ps.map((p) => [p.id, p]));
  const mudou = [];
  itens.forEach((i) => {
    const p = pm[i.product_id]; if (!p || !i.id) return;
    const atual = r2(precoAutomatico({ ...i, _varejo: Number(p.price), _atacado: Number(p.price_wholesale) || 0, _custo: Number(p.cost) || 0, _lotes: lm[i.product_id] || [] }));
    const ref = Number(i.ref_price ?? i.unit_price);
    if (atual > 0 && Math.abs(atual - ref) > 0.005) mudou.push({ i, atual });
  });
  if (!mudou.length) return false;
  let manter = false;
  const r = await dialogo(`<h2 style="margin-top:0">💲 Preço de venda alterado no sistema</h2>
    <p>${mudou.length === 1 ? 'Este item teve' : 'Estes itens tiveram'} o preço de venda alterado no sistema depois que o orçamento nº ${esc(q.number)} foi feito. Marque o que deve mudar <b>no orçamento</b>; o que não for marcado continua com o preço passado ao cliente.</p>
    <div class="tabela"><table><thead><tr><th></th><th>Produto</th><th class="num">No orçamento</th><th class="num">Preço atual</th></tr></thead><tbody>
    ${mudou.map((m, k) => `<tr><td><input type="checkbox" data-k="${k}" style="width:auto"></td><td>${esc(m.i.description)}<br><small style="color:var(--muted)">${esc(m.i.code)} · ${String(m.i.quantity).replace('.', ',')} un.</small></td><td class="num">${brl(m.i.unit_price)}</td><td class="num"><b>${brl(m.atual)}</b></td></tr>`).join('')}
    </tbody></table></div>`, 'Atualizar marcados no orçamento',
    () => [...[...document.querySelectorAll('.fundo-dialogo')].pop().querySelectorAll('[data-k]:checked')].map((c) => Number(c.dataset.k)),
    () => { const b = $('#dCancela', [...document.querySelectorAll('.fundo-dialogo')].pop()); if (b) { b.textContent = 'Manter preços do orçamento'; b.addEventListener('click', () => { manter = true; }); } });
  if (r === null && !manter) return false; // fechou (Esc / clique fora) sem responder: não grava nada e pergunta de novo da próxima vez
  const marcados = new Set(r || []); // "Manter preços" = nenhum marcado
  try {
    for (const [k, m] of mudou.entries()) {
      const novo = marcados.has(k) ? { ref_price: m.atual, unit_price: m.atual, total: r2(Number(m.i.quantity) * m.atual) } : { ref_price: m.atual };
      await ok(sb.from('quote_items').update(novo).eq('id', m.i.id));
      Object.assign(m.i, novo);
    }
    if (!marcados.size) { aviso('Preços do orçamento mantidos.'); return false; }
    const pct = Number(q.discount_percent) || 0, bruto = itens.reduce((s, i) => s + Number(i.quantity) * Number(i.unit_price), 0), total = r2(bruto * (1 - pct / 100));
    await ok(sb.from('quotes').update({ total }).eq('id', q.id)); q.total = total;
    await ok(sb.from('quote_edit_logs').insert({ quote_id: q.id, quote_number: q.number, editor_name: S.perfil.full_name, editor_id: S.perfil.id, total, items_count: itens.length }));
    aviso(`${marcados.size} preço(s) atualizado(s) no orçamento.`);
    return true;
  } catch (e) { falhou(e); return false; }
}
async function confirmarVenda(q, itens) {
  const ids = itens.map((i) => i.product_id).filter(Boolean);
  // Preço abaixo do custo? (custo do cadastro e dos lotes)
  try { const [cm, lm] = await Promise.all([custosDosItens(itens), lotesDosProdutos(ids).catch(() => ({}))]); const comCusto = itens.map((i) => ({ ...i, _custo: Number(cm[i.product_id]?.cost) || 0, _lotes: lm[i.product_id] || [] }));
    if (!(await confirmarAbaixoDoCusto(comCusto, 'vender', q.discount_percent))) return; } catch { /* sem custo: segue */ }
  const ps = ids.length ? await ok(sb.from('products').select('id,stock,description').in('id', ids)) : [];
  const falta = itens.filter((i) => { const p = ps.find((x) => x.id === i.product_id); return p && Number(i.quantity) > Number(p.stock); });
  // Janela de confirmação: forma de pagamento, se já foi recebido e vencimento (para o "a receber").
  const venc30 = new Date(Date.now() + 30 * 864e5).toLocaleDateString('sv-SE');
  let cred = null; // análise de crédito (só para venda a prazo)
  const r = await dialogo(`<h2 style="margin-top:0">Confirmar venda do orçamento nº ${esc(q.number)}</h2>
    <p><b>${esc(q.client_name)}</b> · total <b>${brl(q.total)}</b><br><small style="color:var(--muted)">O estoque será baixado.</small></p>
    ${falta.length ? `<p style="color:var(--red)"><b>Atenção, estoque insuficiente:</b><br>${falta.map((i) => '• ' + esc(i.description)).join('<br>')}</p>` : ''}
    <label>Forma de pagamento</label><select id="dForma">${FORMAS.map((f) => `<option ${f === q.payment_method ? 'selected' : ''}>${f}</option>`).join('')}</select>
    <label style="display:flex;gap:8px;align-items:center;margin-top:12px;color:var(--ink)"><input type="checkbox" id="dPago" style="width:auto"> Já foi recebido (pago agora)</label>
    <div id="dVencBox"><label>Vencimento (fica em "a receber" até ser pago)</label><input type="date" id="dVenc" value="${venc30}"></div>
    <p class="dica" id="dPixDica" hidden style="margin:8px 0 0">💠 <b>Pix:</b> a venda fica em "a receber" até alguém confirmar que o Pix caiu no Cora (botão <b>✅ Já recebi</b> na venda). O QR Code do Pix sai no PDF da venda. Se o Pix já caiu, marque "Já foi recebido".</p><div id="dCred"></div>`,
    'Confirmar venda', () => {
      const v = { forma: $('#dForma').value, pago: $('#dPago').checked, venc: $('#dVenc').value };
      if (ehAPrazo(v.forma, v.pago, v.venc)) { if (!cred) { aviso('Aguarde a análise de crédito…', true); return; } if (!cred.ok && !ehAdmin()) { aviso('Venda a prazo bloqueada pela análise de crédito. Receba à vista ou peça ao administrador.', true); return; } }
      return v;
    },
    () => {
      const verCred = async () => { const box = $('#dCred'); if (!box) return; if (!ehAPrazo($('#dForma').value, $('#dPago').checked, $('#dVenc').value)) { box.innerHTML = ''; return; } if (!cred) { box.innerHTML = '<p class="dica">Analisando o crédito do cliente…</p>'; try { cred = await analiseCredito({ id: q.client_id, doc: q.client_doc, name: q.client_name }, q.total, true); } catch (e) { box.innerHTML = '<p class="dica">Não consegui analisar o crédito: ' + esc(e.message) + '</p>'; return; } } if ($('#dCred') && ehAPrazo($('#dForma').value, $('#dPago').checked)) $('#dCred').innerHTML = caixaCredito(cred); };
      const sinc = () => { const f = $('#dForma').value, avista = ['Dinheiro', 'Cartão de débito'].includes(f); $('#dPago').checked = avista; $('#dVenc').value = f === 'Pix' ? hoje() : venc30; $('#dPixDica').hidden = f !== 'Pix'; $('#dVencBox').hidden = $('#dPago').checked; verCred(); }; $('#dForma').onchange = sinc; $('#dPago').onchange = () => { $('#dVencBox').hidden = $('#dPago').checked; verCred(); }; $('#dVenc').onchange = verCred; sinc(); });
  if (!r) return;
  if (ehAPrazo(r.forma, r.pago, r.venc) && cred && !cred.ok && !await confirmar(`Liberar a venda a prazo mesmo com o crédito bloqueado?\n\n${cred.motivos.join('\n')}\n\nA liberação fica registrada com o seu nome.`, '✅ Sim, liberar')) return;
  try { const vid = await ok(sb.rpc('registrar_venda', { p_quote: q.id, p_forma: r.forma, p_pago: r.pago, p_vencimento: r.pago ? hoje() : r.venc || hoje() })); aviso('Venda registrada.'); location.hash = '#/venda/' + vid; } catch (e) { falhou(e); }
}
// Bonificação (pedido do dono, 09/12/2026): produto sai sem cobrança. Baixa o estoque como a venda, fica fora do
// faturamento e do a receber, e a NF-e sai como remessa em bonificação (CFOP 5910, tPag 90). Script 47.
async function confirmarBonificacao(q, itens) {
  const ids = itens.map((i) => i.product_id).filter(Boolean);
  const ps = ids.length ? await ok(sb.from('products').select('id,stock,description').in('id', ids)) : [];
  const falta = itens.filter((i) => { const p = ps.find((x) => x.id === i.product_id); return p && Number(i.quantity) > Number(p.stock); });
  const r = await dialogo(`<h2 style="margin-top:0">🎁 Bonificação do orçamento nº ${esc(q.number)}</h2>
    <p><b>${esc(q.client_name)}</b> · ${itens.length} ${itens.length === 1 ? 'item' : 'itens'} · valor dos produtos <b>${brl(q.total)}</b></p>
    <p class="dica">Os produtos saem <b>sem cobrança</b>: o estoque é baixado, mas não entra no faturamento nem no "a receber".<br>A NF-e sai como <b>remessa em bonificação</b> (CFOP 5910), com o valor dos produtos e "sem pagamento".</p>
    ${falta.length ? `<p style="color:var(--red)"><b>Atenção, estoque insuficiente:</b><br>${falta.map((i) => '• ' + esc(i.description)).join('<br>')}</p>` : ''}`,
    '🎁 Confirmar bonificação', () => true);
  if (!r) return;
  try { const vid = await ok(sb.rpc('registrar_bonificacao', { p_quote: q.id })); aviso('Bonificação registrada.'); location.hash = '#/venda/' + vid; } catch (e) { falhou(e); }
}
const FORMAS = ['Pix', 'Dinheiro', 'Cartão de débito', 'Cartão de crédito', 'Boleto', 'A prazo (fiado)', 'Transferência'];
// Janela simples sobre a tela; devolve o que `ler()` retornar, ou null se cancelar.
// Confirmação no próprio site (pedido do dono, 05/12/2026): substitui a janela confirm() do navegador.
// Devolve true só se clicar no botão de confirmar; Cancelar, Esc ou clique fora = false. Excluir/apagar/cancelar sai em vermelho.
async function confirmar(msg, rotulo) {
  const perigo = /^(Excluir|Apagar|Cancelar)\b/i.test(msg), verbo = msg.split(/\s/)[0].toLowerCase();
  const linhas = esc(msg).split('\n');
  const titulo = linhas[0], resto = linhas.slice(1).join('\n').trim();
  const r = await dialogo(`<div class="conf"><div class="conf-ic${perigo ? ' perigo' : ''}">${perigo ? '!' : '?'}</div><div><h2>${titulo}</h2>${resto ? `<p>${resto}</p>` : ''}</div></div>`,
    rotulo || (perigo ? `${verbo === 'cancelar' ? '✖' : '🗑'} Sim, ${verbo}` : '✅ Sim, continuar'), null,
    () => { const f = $('.fundo-dialogo:last-child'); f.classList.add('fundo-conf'); if (perigo) $('#dOk', f).className = 'btn perigo'; $('#dCancela', f).textContent = 'Não'; $('#dOk', f).focus(); });
  return r === true;
}
function dialogo(html, rotuloOk, ler, aoAbrir) {
  return new Promise((fim) => {
    const fundo = document.createElement('div'); fundo.className = 'fundo-dialogo';
    fundo.innerHTML = `<div class="card dialogo">${html}<div class="acoes"><button class="btn pri" id="dOk">${rotuloOk}</button><button class="btn" id="dCancela">Cancelar</button></div></div>`;
    document.body.appendChild(fundo); if (aoAbrir) aoAbrir();
    const fechar = (v) => { fundo.remove(); fim(v); };
    fundo._fechar = () => fechar(null); // usado pela tecla Esc
    // Os botões são buscados só dentro desta janela (o aoAbrir pode ter removido o "Cancelar" e pode haver outra janela aberta por baixo).
    const bCancela = $('#dCancela', fundo); if (bCancela) bCancela.onclick = () => fechar(null);
    fundo.onclick = (e) => { if (e.target === fundo) fechar(null); };
    $('#dOk', fundo).onclick = () => { const v = ler ? ler() : true; if (v !== undefined) fechar(v); }; // undefined = algo faltando, a janela fica aberta
  });
}
// Esc fecha a janela que está por cima (diálogos, avisos do dia, "alterações não salvas").
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const jan = [...document.querySelectorAll('.fundo-dialogo, .fundo-avisos')].pop(); if (!jan) return;
  e.preventDefault(); e.stopPropagation();
  if (jan._fechar) return jan._fechar();
  const b = jan.querySelector('[data-r="continuar"], #fecharAvisos, #dCancela'); if (b) return b.click();
  jan.remove();
});
// Frete: CIF = por conta da HIGIVARO (remetente); FOB = por conta do cliente (destinatário). Na NF-e: modFrete 0 (CIF) / 1 (FOB).
const FRETES = { CIF: 'CIF - frete por conta da HIGIVARO (entrega inclusa)', FOB: 'FOB - frete por conta do cliente' };
const diasUteis = (n) => { n = Number(n) || 0; return `${n} ${n === 1 ? 'dia útil' : 'dias úteis'}`; };
const freteCurto = (f) => (f === 'CIF' ? 'CIF (por conta do vendedor)' : f === 'FOB' ? 'FOB (por conta do cliente)' : '');
const diasAtraso = (venc) => Math.floor((new Date(hoje()) - new Date(String(venc).slice(0, 10))) / 864e5);
// Texto claro do prazo: "Vencida há 3 dias", "Vence hoje" ou "Faltam 34 dias".
const textoPrazo = (venc) => { const d = diasAtraso(venc); return d > 0 ? `Vencida há ${d} ${d === 1 ? 'dia' : 'dias'}` : d === 0 ? 'Vence hoje' : `Faltam ${-d} ${d === -1 ? 'dia' : 'dias'}`; };
const seloPagamento = (v) => v.status !== 'confirmada' ? '' : v.bonificacao ? '<span class="selo">🎁 bonificação</span>' : v.payment_status === 'recebido' ? '<span class="selo recebido">recebido</span>' : diasAtraso(v.due_date) > 0 ? `<span class="selo vencido">${textoPrazo(v.due_date).toLowerCase()}</span>` : `<span class="selo aberto">a receber · ${textoPrazo(v.due_date).toLowerCase()}</span>`;
async function telaOrcamentos(modo) {
  app.innerHTML = `${secao('orcamentos', '#/orcamentos/' + modo)}<div class="linha"><input id="busca" placeholder="Buscar cliente ou número"><select id="st" style="flex:0 1 180px"><option value="">Todos</option><option>finalizado</option><option value="vencido">vencido</option><option>vendido</option><option>rascunho</option></select></div>
  <div class="tabela" style="margin-top:12px"><table><thead><tr><th>Nº</th><th>Cliente</th><th class="esconde-cel">Data</th><th class="esconde-cel">Vendedor</th><th class="num">Total</th><th>Status</th></tr></thead><tbody id="lista"></tbody></table></div>`;
  const carregar = async () => {
    let qy = sb.from('quotes').select('*').order('created_at', { ascending: false }).limit(200);
    const t = limpaBusca($('#busca').value); if (t) qy = qy.or(`client_name.ilike.%${t}%,number.ilike.%${t}%` + (/^[0-9]{1,4}$/.test(t) ? `,client_code.eq.${t}` : ""));
    const limVal = somaDias(hoje(), -VALIDADE_ORC_DIAS); // emitido antes disso = vencido
    if ($('#st').value === 'vencido') qy = qy.neq('status', 'vendido').lt('date', limVal);
    else if ($('#st').value) { qy = qy.eq('status', $('#st').value); if ($('#st').value !== 'vendido') qy = qy.gte('date', limVal); }
    else if (modo === 'abertos') qy = qy.neq('status', 'vendido');
    const qs = await ok(qy);
    $('#lista').innerHTML = qs.map((q) => `<tr class="clica" onclick="location.hash='#/orcamento/${q.id}'"><td>${esc(q.number)}${q.origem === 'cliente' ? ' <span title="Pedido feito pelo cliente no link">🛒</span>' : q.origem === 'recorrente' ? ' <span title="Pedido recorrente gerado pelo sistema">🔁</span>' : q.origem === 'offline' ? ' <span title="Pedido feito sem internet">📴</span>' : ''}</td><td>${q.client_code ? `<small style="color:var(--muted)">${q.client_code}</small> ` : ""}${esc(q.client_name)}</td><td class="esconde-cel">${dataBR(q.date)}</td><td class="esconde-cel">${esc(q.employee_name || '')}</td><td class="num">${brl(q.total)}</td><td>${seloOrc(q)}${q.status !== 'vendido' ? `<br><small style="color:var(--muted)">até ${dataBR(validadeOrc(q))}</small>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Nenhum orçamento.</td></tr>';
  };
  let t; $('#busca').oninput = () => { clearTimeout(t); t = setTimeout(carregar, 300); }; $('#st').onchange = carregar; carregar();
}

// ---------- Frete: peso/volume estimados pela descrição, entrega própria (distância) e cotação online ----------
const FRETE_PADRAO = { cep_origem: '47802170', consumo: 10, combustivel: 6.5, fixo: 15, raio: 150, prazo: 1, acrescimo: 0 };
const cfgFrete = () => ({ ...FRETE_PADRAO, ...(S.empresa?.frete_config || {}) });
// Peso (kg) e volume (litros) de 1 unidade: o cadastrado no produto ou uma estimativa pela descrição (5L, 12X1L, 500ML, 2KG, CX C/ 12...).
function estimarPesoVol(p, desc) {
  const kgCad = Number(p?.weight_kg), lCad = Number(p?.volume_l);
  if (kgCad > 0) return { kg: kgCad, litros: lCad > 0 ? lCad : r2(kgCad * 1.4), estimado: !(lCad > 0) };
  const t = semAcento(`${desc || p?.description || ''} ${p?.unit || ''}`).toUpperCase().replace(/(\d),(\d)/g, '$1.$2');
  const conv = (n, u) => { n = Number(n); if (u === 'ML') return (n / 1000) * 1.05; if (/^(L|LT|LTS|LITRO|LITROS)$/.test(u)) return n * 1.05; if (u === 'KG') return n * 1.03; if (/^(G|GR|GRS)$/.test(u)) return (n / 1000) * 1.03; return 0; };
  let kg = 0, m;
  const recipiente = /\b(SACO|SACOS|LIXEIRA|BALDE|CESTO|CONTAINER|CONTENTOR|PULVERIZADOR|BORRIFADOR|VAZIO|VAZIA)\b/.test(t); // o "L" é capacidade, não conteúdo
  if (recipiente) kg = /\bSACOS?\b/.test(t) ? 0.5 : 1.5;
  else if ((m = t.match(/(\d+)\s*X\s*(\d+(?:\.\d+)?)\s*(ML|LITROS|LITRO|LTS|LT|L|KG|GRS|GR|G)\b/))) kg = Number(m[1]) * conv(m[2], m[3]);
  else if ((m = t.match(/(\d+(?:\.\d+)?)\s*(ML|LITROS|LITRO|LTS|LT|L|KG|GRS|GR|G)\b/))) {
    kg = conv(m[1], m[2]);
    const c = t.match(/(?:C\/|COM|CX|FD|FARDO|CAIXA|PCT|PACOTE)\s*(\d{1,3})\b/); if (c && Number(c[1]) > 1) kg *= Number(c[1]);
  }
  if (!(kg > 0) || kg > 60) kg = 1; // sem medida na descrição (ou leitura absurda): 1 kg
  return { kg: r2(kg), litros: r2(kg * 1.4), estimado: true };
}
const geoCache = {};
async function coordCep(cep) {
  cep = soDig(cep); if (cep.length !== 8) throw new Error('CEP inválido (precisa de 8 números)');
  if (geoCache[cep]) return geoCache[cep];
  let info = null; try { const r = await fetch('https://brasilapi.com.br/api/cep/v2/' + cep); if (r.ok) info = await r.json(); } catch { /* sem dados */ }
  if (!info) throw new Error('CEP ' + cep + ' não encontrado');
  let lat = Number(info.location?.coordinates?.latitude), lon = Number(info.location?.coordinates?.longitude);
  if (!lat || !lon) { // sem coordenada do CEP: usa o centro da cidade
    try { const j = await (await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(info.city + ', ' + info.state)}`)).json(); if (j[0]) { lat = Number(j[0].lat); lon = Number(j[0].lon); } } catch { /* sem mapa */ }
  }
  if (!lat || !lon) throw new Error('não achei a localização do CEP ' + cep);
  return (geoCache[cep] = { lat, lon, cidade: info.city, uf: info.state });
}
async function distanciaKm(a, b) {
  try { const j = await (await fetch(`https://router.project-osrm.org/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=false`)).json(); if (j.routes?.[0]) return { km: j.routes[0].distance / 1000, estimada: false }; } catch { /* usa a linha reta */ }
  const rad = (x) => (x * Math.PI) / 180, h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return { km: 2 * 6371 * Math.asin(Math.sqrt(h)) * 1.3, estimada: true };
}
// Duas frentes: entrega própria (custo do carro pela distância) e transportadoras (cotação online pela função "frete").
async function cotarFrete({ cep, itens, valor }) {
  const cfg = cfgFrete(), ids = [...new Set(itens.map((i) => i.product_id).filter(Boolean))];
  const prods = ids.length ? await ok(sb.from('products').select('id,description,unit,weight_kg,volume_l').in('id', ids)) : [];
  const pm = Object.fromEntries(prods.map((p) => [p.id, p]));
  let kg = 0, litros = 0, estimado = false;
  itens.forEach((i) => { const e = estimarPesoVol(pm[i.product_id] || i, i.description); kg += e.kg * Number(i.quantity || 0); litros += e.litros * Number(i.quantity || 0); estimado = estimado || e.estimado; });
  const carga = { kg: r2(kg), m3: Math.round(litros) / 1000, estimado, volumes: Math.max(1, Math.ceil(kg / 25)) };
  const opcoes = [];
  try {
    const [o, d] = await Promise.all([coordCep(cfg.cep_origem), coordCep(cep)]);
    const dist = await distanciaKm(o, d); carga.destino = `${d.cidade}/${d.uf}`;
    const ida = dist.km, total = ida * 2, custo = r2(((total * Number(cfg.combustivel)) / Number(cfg.consumo) + Number(cfg.fixo)) * (1 + Number(cfg.acrescimo || 0) / 100));
    if (ida <= Number(cfg.raio)) opcoes.push({ tipo: 'propria', nome: 'Entrega própria HIGIVARO', valor: custo, dias: Number(cfg.prazo) || 1, detalhe: `${ida.toFixed(0)} km até ${d.cidade}/${d.uf} · ida e volta ${total.toFixed(0)} km${dist.estimada ? ' (distância aproximada)' : ''}` });
    else opcoes.push({ tipo: 'propria', nome: 'Entrega própria HIGIVARO', indisponivel: `fora do raio de entrega própria (${cfg.raio} km): ${ida.toFixed(0)} km até ${d.cidade}/${d.uf}` });
  } catch (e) { opcoes.push({ tipo: 'propria', nome: 'Entrega própria HIGIVARO', indisponivel: e.message }); }
  try {
    const { data, error } = await sb.functions.invoke('frete', { body: { cep_origem: soDig(cfg.cep_origem), cep_destino: soDig(cep), kg: carga.kg, m3: carga.m3, volumes: carga.volumes, valor } });
    if (error) throw error; if (!data?.ok) throw new Error(data?.motivo || 'sem resposta da cotação online');
    (data.opcoes || []).forEach((x) => opcoes.push({ tipo: 'online', ...x }));
    if (!(data.opcoes || []).length) opcoes.push({ tipo: 'online', nome: 'Transportadoras (cotação online)', indisponivel: 'nenhuma transportadora atendeu este destino e peso' });
  } catch (e) {
    const m = String(e?.message || e);
    opcoes.push({ tipo: 'online', nome: 'Transportadoras (cotação online)', indisponivel: /404|not found|Failed to send|FunctionsHttpError|FunctionsFetchError|non-2xx/i.test(m) ? 'ainda não ligada: falta conectar a conta da cotação online' : /cep_destino|postal_code/i.test(m) ? 'a cotação online não aceitou este CEP (CEP geral da cidade). Use o CEP da rua do cliente.' : m });
  }
  return { carga, opcoes };
}
// Admin › Frete e entregas: parâmetros da entrega própria.
async function telaAdminFrete() {
  if (!ehAdmin()) { app.innerHTML = '<p class="vazio">Acesso restrito ao administrador.</p>'; return; }
  const emp = await ok(sb.from('company_settings').select('*').eq('id', 1).single()); S.empresa = { ...S.empresa, ...emp };
  const c = cfgFrete(), v = (k) => esc(String(c[k] ?? '').replace('.', ','));
  app.innerHTML = `${secao('admin', '#/admin/frete')}
  <form id="ffr" class="card"><h2 style="margin-top:0">Entrega própria (carro da HIGIVARO)</h2>
    <p class="dica" style="margin-top:0">O custo é calculado pela distância até o CEP do cliente (ida e volta): <b>km × preço do combustível ÷ consumo + custo fixo por saída</b>, com o acréscimo em %. Fora do raio, a entrega própria não é oferecida.</p>
    <div class="linha"><div><label>CEP de saída (HIGIVARO)</label><input name="cep_origem" inputmode="numeric" value="${esc(c.cep_origem)}"></div><div><label>Consumo do veículo (km/l)</label><input name="consumo" inputmode="decimal" value="${v('consumo')}"></div><div><label>Combustível (R$/litro)</label><input name="combustivel" inputmode="decimal" value="${v('combustivel')}"></div></div>
    <div class="linha"><div><label>Custo fixo por saída (R$)</label><input name="fixo" inputmode="decimal" value="${v('fixo')}" title="Tempo do entregador, desgaste, etc."></div><div><label>Raio máximo (km)</label><input name="raio" inputmode="numeric" value="${v('raio')}"></div><div><label>Prazo de entrega (dias úteis)</label><input name="prazo" inputmode="numeric" value="${v('prazo')}"></div><div><label>Acréscimo (%)</label><input name="acrescimo" inputmode="decimal" value="${v('acrescimo')}"></div></div>
    <h2>Cotação online (transportadoras)</h2><p class="dica" style="margin-top:0">As transportadoras são cotadas pela internet com o peso e o volume estimados dos produtos. Para ligar, é preciso conectar uma conta de cotação (veja com o suporte do sistema).</p>
    <h2>Peso e volume dos produtos</h2><p class="dica" style="margin-top:0">Ninguém precisa informar o peso no orçamento: o sistema estima pela descrição (5L, 12X1L, 500ML, 2KG...). Se um produto sair com peso errado, corrija em Produtos › editar › aba "Códigos e embalagens".</p>
    <div class="acoes"><button class="btn pri">Salvar</button></div></form>`;
  $('#ffr').onsubmit = async (ev) => {
    ev.preventDefault(); const d = Object.fromEntries(new FormData(ev.target)); const fr = { cep_origem: soDig(d.cep_origem) };
    ['consumo', 'combustivel', 'fixo', 'raio', 'prazo', 'acrescimo'].forEach((k) => (fr[k] = num(d[k])));
    if (fr.cep_origem.length !== 8 || !(fr.consumo > 0) || !(fr.combustivel > 0)) return aviso('Informe o CEP de saída, o consumo e o preço do combustível.', true);
    try { await ok(sb.from('company_settings').update({ frete_config: fr }).eq('id', 1)); S.empresa = { ...S.empresa, frete_config: fr }; S.sujo = false; aviso('Parâmetros de frete salvos.'); } catch (e) { falhou(e); }
  };
}

// CEP → endereço automático: ao completar 8 números (ou ao sair do campo), busca na BrasilAPI e preenche rua, bairro, cidade e UF.
function autoCep(cepInput, campos, depois) {
  if (!cepInput) return;
  let ultimo = '';
  const buscar = async () => {
    const c = soDig(cepInput.value).slice(0, 8); if (c.length !== 8 || c === ultimo) return; ultimo = c;
    cepInput.value = c.replace(/(\d{5})(\d{3})/, '$1-$2'); cepInput.style.opacity = '.6';
    try {
      let j = null;
      for (const v of ['v2', 'v1']) { try { const r = await fetch(`https://brasilapi.com.br/api/cep/${v}/${c}`); if (r.ok) { j = await r.json(); break; } } catch { /* tenta a outra versão */ } }
      if (!j) return aviso('CEP não encontrado. Confira os números ou preencha o endereço à mão.', true);
      const por = (el, val) => { if (el && val) el.value = val; };
      por(campos.rua, j.street); por(campos.bairro, j.neighborhood); por(campos.cidade, j.city); por(campos.uf, j.state);
      if (!j.street) aviso('Este é o CEP geral da cidade: preencha a rua e o bairro (e, se possível, use o CEP da rua).');
      if (campos.numero && !campos.numero.value) campos.numero.focus();
      depois && depois(j);
    } finally { cepInput.style.opacity = ''; }
  };
  cepInput.addEventListener('input', () => { if (soDig(cepInput.value).length >= 8) buscar(); });
  cepInput.addEventListener('change', buscar);
}
// ---------- Envios pelo Melhor Envio (etiqueta, impressão, rastreio) ----------
// A função "envio" (Supabase) fala com o Melhor Envio. Ambiente de TESTE por padrão; PRODUÇÃO paga com o saldo real da conta.
async function chamarEnvio(corpo) {
  const { data, error } = await sb.functions.invoke('envio', { body: corpo });
  if (error) { let m = error.message; try { const j = await error.context?.json?.(); if (j?.motivo) m = j.motivo; } catch { /* mantém */ } throw new Error(m); }
  if (!data?.ok) throw new Error(data?.motivo || 'sem resposta do Melhor Envio');
  return data;
}
const SITUACAO_ENVIO = { pending: 'pendente', released: 'etiqueta pronta (aguardando postagem)', posted: 'postado / em transporte', delivered: 'entregue', canceled: 'cancelado', undelivered: 'não entregue', expired: 'expirada', paid: 'paga', generated: 'etiqueta gerada' };
// Data do Melhor Envio ("2026-12-01 02:53:44", em UTC) ou ISO do sistema → horário da Bahia.
const dataEnvio = (s) => { if (!s) return ''; const d = /T|Z|[+-]\d\d:?\d\d$/.test(s) ? new Date(s) : new Date(String(s).replace(' ', 'T') + 'Z'); return isNaN(d) ? '' : d.toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).replace(',', ' ·').slice(0, 18); };
function linhaDoTempoEnvio(e) {
  const t = e.dados?.rastreio || {}, fim = t.canceled_at ? 'cancelado' : t.expired_at ? 'expirado' : null;
  const marcos = [['created_at', '🧾', 'Pedido criado no Melhor Envio'], ['paid_at', '💳', 'Etiqueta paga'], ['generated_at', '🏷️', 'Etiqueta gerada'], ['posted_at', '🚚', 'Postado / coletado pela transportadora'], ['delivered_at', '📬', 'Entregue ao destinatário']];
  const itens = marcos.filter(([k]) => !fim || t[k]).map(([k, ic, txt]) => ({ feito: !!t[k], ic, txt, quando: dataEnvio(t[k]) }));
  if (t.canceled_at) itens.push({ feito: true, ic: '❌', txt: 'Etiqueta cancelada', quando: dataEnvio(t.canceled_at), ruim: true });
  if (t.expired_at) itens.push({ feito: true, ic: '⌛', txt: 'Etiqueta expirada (não foi postada no prazo)', quando: dataEnvio(t.expired_at), ruim: true });
  if (!itens.some((i) => i.feito)) return '';
  return `<ol class="tempo-envio">${itens.map((i) => `<li class="${i.feito ? (i.ruim ? 'ruim' : 'feito') : 'falta'}"><span>${i.feito ? i.ic : '⏳'}</span><div><b>${i.txt}</b><small>${i.quando || (i.feito ? '' : 'aguardando')}</small></div></li>`).join('')}</ol>`;
}
async function enviosDaVenda(v, itens, jaAtualizou) {
  const box = $('#enviosVenda'); if (!box) return;
  let es = []; try { es = await ok(sb.from('envios').select('*').eq('sale_id', v.id).order('created_at', { ascending: false })); } catch { return; }
  if (!es.length) { box.innerHTML = ''; return; }
  const ativo = (e) => !['cancelado', 'erro', 'removido do carrinho', 'delivered', 'canceled', 'expired'].includes(e.status) && !String(e.status).startsWith('carrinho');
  box.innerHTML = `<div class="card"><b>📦 Envios (Melhor Envio)</b>${es.map((e) => `<div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--line)">
    ${e.ambiente === 'teste' ? '<span class="selo devolvida">teste</span> ' : ''}<b>${esc(e.servico || '')}</b> · ${brl(e.valor)} · <span class="selo ${['cancelado', 'canceled', 'erro', 'expired'].includes(e.status) ? 'vencido' : 'recebido'}">${esc(SITUACAO_ENVIO[e.status] || e.status || '')}</span>
    ${e.rastreio ? ` · rastreio <b>${esc(e.rastreio)}</b>` : ''}<br><small style="color:var(--muted)">${dataEnvio(e.created_at)} · ${esc(e.criado_por || '')}${e.atualizado_em ? ' · atualizado ' + dataEnvio(e.atualizado_em) : ''}${e.erro ? ' · ' + esc(e.erro) : ''}</small>
    ${linhaDoTempoEnvio(e)}
    ${String(e.status).startsWith('carrinho') ? `<div class="acoes" style="margin-top:6px"><button class="btn mini perigo" data-rem="${e.id}">Remover do carrinho</button></div>` : ''}
    ${!['cancelado', 'erro', 'removido do carrinho'].includes(e.status) && !String(e.status).startsWith('carrinho') ? `<div class="acoes" style="margin-top:6px">${ativo(e) ? `<button class="btn mini azul" data-imp="${e.id}">🖨 Etiqueta</button>` : ''}<button class="btn mini" data-ras="${e.id}">🔄 Atualizar rastreio</button>${e.rastreio && e.ambiente !== 'teste' ? `<a class="btn mini" href="https://www.melhorrastreio.com.br/rastreio/${encodeURIComponent(e.rastreio)}" target="_blank" rel="noopener">🔎 Ver rastreio completo</a>` : ''}${ativo(e) && pode('emitir_nfe') ? `<button class="btn mini perigo" data-can="${e.id}">Cancelar etiqueta</button>` : ''}</div>` : ''}</div>`).join('')}</div>`;
  const teste = (id) => es.find((e) => e.id === id)?.ambiente === 'teste';
  $$('#enviosVenda [data-imp]').forEach((b) => (b.onclick = async () => { b.disabled = true; try { const r = await chamarEnvio({ acao: 'imprimir', envio_id: b.dataset.imp, teste: teste(b.dataset.imp) }); window.open(r.url, '_blank', 'noopener'); } catch (e) { falhou(e); } b.disabled = false; }));
  $$('#enviosVenda [data-ras]').forEach((b) => (b.onclick = async () => { b.disabled = true; try { await chamarEnvio({ acao: 'rastrear', envio_id: b.dataset.ras, teste: teste(b.dataset.ras) }); aviso('Rastreio atualizado.'); enviosDaVenda(v, itens, true); } catch (e) { falhou(e); b.disabled = false; } }));
  $$('#enviosVenda [data-rem]').forEach((b) => (b.onclick = async () => { b.disabled = true; try { await chamarEnvio({ acao: 'remover', envio_id: b.dataset.rem, teste: teste(b.dataset.rem) }); aviso('Removido do carrinho do Melhor Envio.'); enviosDaVenda(v, itens, true); } catch (e) { falhou(e); b.disabled = false; } }));
  $$('#enviosVenda [data-can]').forEach((b) => (b.onclick = async () => { if (!await confirmar('Cancelar esta etiqueta no Melhor Envio? O valor volta para o saldo da conta (dentro do prazo deles).')) return; b.disabled = true; try { await chamarEnvio({ acao: 'cancelar', envio_id: b.dataset.can, teste: teste(b.dataset.can), motivo: 'Cancelado pelo sistema HIGIVARO' }); aviso('Etiqueta cancelada.'); enviosDaVenda(v, itens, true); } catch (e) { falhou(e); b.disabled = false; } }));
  // Atualização automática: ao abrir a venda, consulta sozinho os envios em andamento que não foram atualizados nos últimos 30 minutos.
  if (!jaAtualizou) {
    const velhos = es.filter((e) => ativo(e) && (!e.atualizado_em || Date.now() - new Date(e.atualizado_em).getTime() > 30 * 60e3));
    if (velhos.length) { for (const e of velhos) { try { await chamarEnvio({ acao: 'rastrear', envio_id: e.id, teste: e.ambiente === 'teste' }); } catch { /* tenta na próxima */ } } enviosDaVenda(v, itens, true); }
  }
}
async function prepararEnvio(v, itens, depois) {
  try {
    const emp = await ok(sb.from('company_settings').select('*').eq('id', 1).single()), cfg = emp.nfe_config || {}, cf = { ...FRETE_PADRAO, ...(emp.frete_config || {}) };
    if (!cfg.razao || !cfg.logradouro || !cfg.cep) return aviso('Preencha os dados fiscais da HIGIVARO em Admin › NF-e (são o remetente do envio).', true);
    // Destinatário: endereço da NF-e autorizada desta venda; senão, dados do cliente + CEP do orçamento.
    const nfe = (await ok(sb.from('nfe').select('chave,xml,ambiente').or(filtroNFeVendas([v.id])).eq('status', 'autorizada').eq('modelo', '55').order('emitida_em', { ascending: false }).limit(1)))[0];
    const d = { nome: v.client_name || '', doc: soDig(v.client_doc), fone: soDig(v.client_phone), email: v.client_email || '', cep: soDig(v.delivery_cep), rua: '', numero: '', compl: '', bairro: '', cidade: '', uf: 'BA' };
    if (nfe?.xml) { const x = new DOMParser().parseFromString(nfe.xml, 'text/xml'), de = x.getElementsByTagNameNS('*', 'dest')[0], t = (k) => de?.getElementsByTagNameNS('*', k)[0]?.textContent || ''; if (de && (!d.doc || soDig(t('CNPJ') || t('CPF')) === d.doc)) Object.assign(d, { nome: t('xNome') || d.nome, cep: t('CEP') || d.cep, rua: t('xLgr'), numero: t('nro'), compl: t('xCpl'), bairro: t('xBairro'), cidade: t('xMun'), uf: t('UF') || 'BA', fone: t('fone') || d.fone, email: t('email') || d.email }); }
    const chave = nfe && nfe.ambiente === '1' ? nfe.chave : '';
    // Volumes sugeridos pelo peso estimado (caixas de até ~25 kg).
    const ids = [...new Set(itens.map((i) => i.product_id).filter(Boolean))];
    const prods = ids.length ? await ok(sb.from('products').select('id,description,unit,weight_kg,volume_l').in('id', ids)) : [];
    const pm = Object.fromEntries(prods.map((p) => [p.id, p]));
    let kg = 0, litros = 0; itens.forEach((i) => { const e = estimarPesoVol(pm[i.product_id] || i, i.description); kg += e.kg * Number(i.quantity); litros += e.litros * Number(i.quantity); });
    const n = Math.max(1, Math.ceil(kg / 25)), lado = Math.max(11, Math.round(Math.cbrt((litros / n) * 1000)));
    let volumes = [...Array(n)].map(() => ({ weight: r2(kg / n), height: lado, width: lado, length: lado }));
    const campo = (k, r, w = 1) => `<div style="flex:${w} 1 ${w * 90}px"><label>${r}</label><input id="en_${k}" value="${esc(d[k] ?? '')}"></div>`;
    let opcoes = [], escolha = null;
    const ok2 = await dialogo(`<h2 style="margin-top:0">📦 Enviar venda nº ${esc(v.number)} pelo Melhor Envio</h2>
      <div class="linha"><div style="flex:0 1 330px"><label>Ambiente</label><select id="en_amb"><option value="teste">TESTE (não cobra nada)</option><option value="carrinho">CONTA REAL — só testar: coloca no carrinho, NÃO paga</option><option value="producao">PRODUÇÃO (paga com o saldo da conta)</option></select></div></div>
      <h3 style="margin:10px 0 4px">Destinatário</h3>
      <div class="linha">${campo('nome', 'Nome / Razão social *', 3)}${campo('doc', 'CPF ou CNPJ *', 1)}</div>
      <div class="linha">${campo('cep', 'CEP *', 1)}${campo('rua', 'Rua *', 3)}${campo('numero', 'Número *', 1)}</div>
      <div class="linha">${campo('compl', 'Complemento', 1)}${campo('bairro', 'Bairro *', 2)}${campo('cidade', 'Cidade *', 2)}${campo('uf', 'UF *', 1)}</div>
      <div class="linha">${campo('fone', 'Telefone', 1)}${campo('email', 'E-mail', 2)}</div>
      <p class="dica" style="margin:4px 0">${chave ? `🧾 NF-e da venda: <b>${chave}</b> (vai junto no envio).` : '⚠️ Esta venda não tem NF-e de produção autorizada: o envio vai como <b>declaração de conteúdo</b>. Para empresas, emita a NF-e antes.'}</p>
      <h3 style="margin:10px 0 4px">Volumes (caixas) <small style="font-weight:400;color:var(--muted)">— sugeridos pelo peso estimado (${kg.toFixed(1).replace('.', ',')} kg). Confira com as caixas reais.</small></h3>
      <div class="tabela"><table><thead><tr><th>#</th><th>Peso (kg)</th><th>Altura (cm)</th><th>Largura (cm)</th><th>Compr. (cm)</th><th></th></tr></thead><tbody id="en_vols"></tbody></table></div>
      <button type="button" class="btn mini" id="en_maisVol" style="margin-top:6px">＋ Caixa</button>
      <div class="acoes"><button type="button" class="btn azul" id="en_cotar">💲 Cotar transportadoras</button></div>
      <div id="en_res"></div>`, '🛒 Comprar etiqueta',
      () => {
        if (!escolha) { aviso('Cote e escolha uma transportadora.', true); return undefined; }
        const f = {}; ['nome', 'doc', 'cep', 'rua', 'numero', 'compl', 'bairro', 'cidade', 'uf', 'fone', 'email'].forEach((k) => (f[k] = $('#en_' + k).value.trim()));
        f.doc = soDig(f.doc); f.cep = soDig(f.cep); f.fone = soDig(f.fone); f.uf = f.uf.toUpperCase();
        const falta = [['nome', 'nome'], ['cep', 'CEP'], ['rua', 'rua'], ['numero', 'número'], ['bairro', 'bairro'], ['cidade', 'cidade'], ['uf', 'UF']].filter(([k]) => !f[k]).map((x) => x[1]);
        if (![11, 14].includes(f.doc.length)) falta.push('CPF/CNPJ');
        if (falta.length) { aviso('Falta: ' + falta.join(', '), true); return undefined; }
        return { amb: $('#en_amb').value, dest: f, agencia: $('#en_agencia')?.value || '' };
      },
      () => {
        $('.fundo-dialogo:last-child .dialogo').classList.add('largo');
        const desenhaVols = () => {
          $('#en_vols').innerHTML = volumes.map((vo, k) => `<tr><td>${k + 1}</td>${['weight', 'height', 'width', 'length'].map((c) => `<td><input data-vk="${k}" data-vc="${c}" inputmode="decimal" value="${String(vo[c]).replace('.', ',')}" style="width:80px"></td>`).join('')}<td>${volumes.length > 1 ? `<button type="button" class="btn mini perigo" data-vx="${k}">✕</button>` : ''}</td></tr>`).join('');
          $$('#en_vols [data-vk]').forEach((i) => (i.onchange = () => { volumes[i.dataset.vk][i.dataset.vc] = num(i.value); escolha = null; $('#en_res').innerHTML = '<p class="dica">Volumes mudaram: cote de novo.</p>'; }));
          $$('#en_vols [data-vx]').forEach((b) => (b.onclick = () => { volumes.splice(b.dataset.vx, 1); desenhaVols(); }));
        };
        desenhaVols();
        $('#en_maisVol').onclick = () => { volumes.push({ ...volumes[volumes.length - 1] }); desenhaVols(); };
        autoCep($('#en_cep'), { rua: $('#en_rua'), bairro: $('#en_bairro'), cidade: $('#en_cidade'), uf: $('#en_uf'), numero: $('#en_numero') });
        $('#en_cotar').onclick = async (ev) => {
          const b = ev.target, cep = soDig($('#en_cep').value); if (cep.length !== 8) return aviso('Informe o CEP do destinatário.', true);
          b.disabled = true; $('#en_res').innerHTML = '<p class="dica">Cotando…</p>';
          try {
            const r = await chamarEnvio({ acao: 'cotar', teste: $('#en_amb').value === 'teste', de: soDig(cfg.cep || cf.cep_origem), para: cep, volumes, valor: Number(v.total) });
            opcoes = r.opcoes.sort((a, x) => a.valor - x.valor); escolha = null;
            $('#en_res').innerHTML = opcoes.length ? `<div class="tabela"><table><tbody>${opcoes.map((o, k) => `<tr class="clica" data-op="${k}"><td><input type="radio" name="en_op" style="width:auto"> <b>${esc(o.nome)}</b></td><td class="num">${brl(o.valor)}</td><td class="num">${o.dias ? diasUteis(o.dias) : ''}</td></tr>`).join('')}</tbody></table></div><div id="en_ag"></div>` : '<p class="dica">Nenhuma transportadora atendeu (veja peso e medidas das caixas).</p>';
            $$('#en_res [data-op]').forEach((tr) => (tr.onclick = async () => {
              tr.querySelector('input').checked = true; escolha = opcoes[tr.dataset.op]; $('#en_ag').innerHTML = '';
              try { const a = await chamarEnvio({ acao: 'agencias', teste: $('#en_amb').value === 'teste', empresa_id: escolha.empresa_id, cidade: cfg.municipio || 'Barreiras', uf: 'BA' }); if (a.agencias.length) $('#en_ag').innerHTML = `<label>Agência de postagem / coleta ${esc(escolha.nome)} (se a transportadora exigir)</label><select id="en_agencia"><option value="">— nenhuma —</option>${a.agencias.map((g) => `<option value="${g.id}">${esc(g.nome)} · ${esc(g.endereco)}</option>`).join('')}</select>`; } catch { /* sem agências */ }
            }));
          } catch (e) { $('#en_res').innerHTML = '<p class="dica" style="color:var(--red)">❌ ' + esc(e.message) + '</p>'; }
          b.disabled = false;
        };
      });
    if (!ok2) return;
    const teste = ok2.amb === 'teste', soCarrinho = ok2.amb === 'carrinho', f = ok2.dest;
    if (!await confirmar(soCarrinho ? `Colocar o envio ${escolha.nome} (${brl(escolha.valor)}) no CARRINHO da conta real do Melhor Envio?\n\nNÃO paga nada: serve só para conferir se os dados são aceitos.` : `${teste ? '[TESTE] ' : ''}Comprar a etiqueta ${escolha.nome} por ${brl(escolha.valor)}?\n\n${teste ? 'Ambiente de teste: nada é cobrado.' : 'O valor sai do SALDO da conta do Melhor Envio.'}`)) return;
    const pessoa = (x) => ({ ...(soDig(x.doc).length === 14 ? { company_document: soDig(x.doc) } : { document: soDig(x.doc) }) });
    const pct = Number(v.discount_percent) || 0;
    const pedido = {
      service: escolha.id, ...(ok2.agencia ? { agency: Number(ok2.agencia) } : {}),
      from: { name: cfg.razao, phone: soDig(cfg.fone), email: emp.email || '', company_document: '69959700000104', state_register: cfg.ie || '', address: cfg.logradouro, complement: cfg.complemento || '', number: cfg.numero || 'S/N', district: cfg.bairro || '', city: cfg.municipio || 'Barreiras', state_abbr: 'BA', country_id: 'BR', postal_code: soDig(cfg.cep) },
      to: { name: f.nome, phone: f.fone, email: f.email, ...pessoa(f), address: f.rua, complement: f.compl, number: f.numero, district: f.bairro, city: f.cidade, state_abbr: f.uf, country_id: 'BR', postal_code: f.cep, note: 'Venda ' + v.number },
      products: itens.map((i) => ({ name: String(i.description).slice(0, 100), quantity: Number(i.quantity), unitary_value: r2(Number(i.unit_price) * (1 - pct / 100)) })),
      volumes: volumes.map((vo) => ({ height: Math.round(vo.height), width: Math.round(vo.width), length: Math.round(vo.length), weight: r2(vo.weight) })),
      options: { insurance_value: r2(v.total), receipt: false, own_hand: false, reverse: false, non_commercial: !chave, ...(chave ? { invoice: { key: chave } } : {}), platform: 'Sistema HIGIVARO', tags: [{ tag: 'Venda ' + v.number, url: null }] },
    };
    if (soCarrinho) { const c = await chamarEnvio({ acao: 'carrinho', teste: false, sale_id: v.id, servico_nome: escolha.nome, pedido }); await dialogo(`<h2 style="margin-top:0">✅ O Melhor Envio aceitou o envio</h2><p>Ficou no <b>carrinho</b> da sua conta (protocolo ${esc(c.protocolo || '')}, valor ${brl(c.valor)}). <b>Nada foi pago.</b></p><p class="dica">Para tirar do carrinho, use o botão "Remover do carrinho" na venda.</p>`, 'Entendi'); depois && depois(); return; }
    aviso('Comprando a etiqueta no Melhor Envio…');
    const r = await chamarEnvio({ acao: 'comprar', teste, sale_id: v.id, servico_nome: escolha.nome, pedido });
    aviso(`Etiqueta gerada${teste ? ' (TESTE)' : ''}. Abrindo para imprimir…`);
    try { const p = await chamarEnvio({ acao: 'imprimir', teste, envio_id: r.envio_id }); window.open(p.url, '_blank', 'noopener'); } catch (e) { aviso('Etiqueta gerada, mas não abriu a impressão agora: use o botão "Etiqueta" na venda. (' + e.message + ')', true); }
    depois && depois();
  } catch (e) { falhou(e); }
}

// ---------- Logística: painel, entregas e saídas do carro ----------
// Entrega = uma por venda com frete (criada pelo banco). Própria: o custo vem das saídas do carro (rateado entre as entregas da saída).
// Transportadora: o custo é a etiqueta do Melhor Envio (ou o frete escolhido) e a situação vem do rastreio.
const SIT_ENTREGA = { 'a entregar': ['aberto', 'a entregar'], 'em rota': ['aberto', 'em rota'], entregue: ['recebido', 'entregue'], 'nao entregue': ['vencido', 'não entregue'], cancelada: ['devolvida', 'cancelada'] };
const custoSaida = (s) => r2(Number(s.combustivel || 0) + Number(s.pedagio || 0) + Number(s.outras || 0));
const agoraLocal = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 16);
async function dadosLogistica(mes) {
  const [a, b] = mesRange(mes);
  const ents = await ok(sb.from('entregas').select('*, sales(id,number,client_name,total,date,status,freight_type,freight_value,freight_carrier,freight_days,delivery_cep)').order('prevista', { ascending: true }).limit(2000));
  const ids = ents.map((e) => e.sale_id);
  const envs = ids.length ? await ok(sb.from('envios').select('sale_id,status,valor,rastreio,dados,ambiente,created_at').in('sale_id', ids).eq('ambiente', 'producao')) : [];
  const said = await ok(sb.from('saidas_entrega').select('*').order('data', { ascending: false }).limit(500));
  const porSaida = {}; ents.forEach((e) => { if (e.saida_id) porSaida[e.saida_id] = (porSaida[e.saida_id] || 0) + 1; });
  const saidaMap = Object.fromEntries(said.map((s) => [s.id, s]));
  // custo de cada entrega e sincronização com o rastreio do Melhor Envio
  for (const e of ents) {
    const env = envs.filter((x) => x.sale_id === e.sale_id && !['cancelado', 'erro', 'removido do carrinho'].includes(x.status) && !String(x.status).startsWith('carrinho')).sort((x, y) => (x.created_at < y.created_at ? 1 : -1))[0];
    e.envio = env || null;
    e.custo = e.modo === 'propria' ? (e.saida_id && saidaMap[e.saida_id] ? r2(custoSaida(saidaMap[e.saida_id]) / (porSaida[e.saida_id] || 1)) : null) : env ? Number(env.valor) : e.sales?.freight_value != null ? Number(e.sales.freight_value) : null;
    const t = env?.dados?.rastreio || {};
    const muda = t.delivered_at && e.status !== 'entregue' ? { status: 'entregue', entregue_em: dataUtc(t.delivered_at), recebido_por: e.recebido_por || 'transportadora (rastreio)' } : t.posted_at && e.status === 'a entregar' ? { status: 'em rota', saiu_em: dataUtc(t.posted_at) } : null;
    if (muda && e.status !== 'cancelada') { try { await ok(sb.from('entregas').update({ ...muda, updated_at: new Date().toISOString(), atualizado_por: 'rastreio Melhor Envio' }).eq('id', e.id)); Object.assign(e, muda); } catch { /* segue */ } }
    e.atrasada = !['entregue', 'cancelada'].includes(e.status) && e.prevista && e.prevista < hoje();
    e.noPrazo = e.status === 'entregue' && e.prevista && e.entregue_em ? String(e.entregue_em).slice(0, 10) <= e.prevista : null;
  }
  const doMes = ents.filter((e) => (e.prevista && e.prevista >= a && e.prevista <= b) || (e.entregue_em && String(e.entregue_em).slice(0, 10) >= a && String(e.entregue_em).slice(0, 10) <= b));
  return { ents, doMes, saidas: said, saidasMes: said.filter((s) => s.data >= a && s.data <= b), saidaMap, porSaida, a, b };
}
const dataUtc = (s) => { const d = /T|Z/.test(s) ? new Date(s) : new Date(String(s).replace(' ', 'T') + 'Z'); return isNaN(d) ? null : d.toISOString(); };
const quandoBR = (s) => (s ? new Date(s).toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).replace(',', '').slice(0, 16) : '');

async function telaLogistica(modo) {
  if (!pode('vendas')) { app.innerHTML = '<p class="vazio">Sem acesso à logística.</p>'; return; }
  const mesAtual = hoje().slice(0, 7);
  app.innerHTML = `${secao('logistica', '#/logistica/' + modo)}<div class="linha"><div style="flex:0 1 200px"><label>Mês</label><input id="mes" type="month" value="${mesAtual}"></div>${modo === 'entregas' ? '<div style="flex:0 1 220px"><label>Situação</label><select id="sit"><option value="">Em aberto (a entregar e em rota)</option><option value="atrasadas">Só atrasadas</option><option value="entregue">Entregues</option><option value="todas">Todas</option></select></div>' : ''}</div>
    <div id="log"></div>`;
  const carregar = async () => {
    const m = $('#mes').value || mesAtual, d = await dadosLogistica(m);
    if (modo === 'painel') return painelLogistica(d, m, carregar);
    if (modo === 'saidas') return saidasLogistica(d, carregar);
    return entregasLogistica(d, carregar);
  };
  $('#mes').onchange = () => carregar().catch(falhou); if ($('#sit')) $('#sit').onchange = () => carregar().catch(falhou);
  carregar().catch(falhou);
}

// ---------- Separação do dia (pedido do dono, 14/12/2026) ----------
// Entregas "a entregar" com previsão até o dia escolhido: total por produto para separar no estoque e uma folha por entrega
// (itens com caixinha para conferir antes de carregar), agrupadas por bairro. "Separado" grava quem e quando.
const bairroDe = (end) => {
  const ps = String(end || '').split(',').map((x) => x.trim()).filter(Boolean);
  const i = ps.findIndex((x) => /-\s*[A-Z]{2}$/.test(x));
  const b = i > 0 ? ps[i - 1] : ps.length >= 3 ? ps[ps.length - 1] : '';
  return b && !/^\d+\w?$|^s\/?n$/i.test(b) ? b : '';
};
async function telaSeparacao() {
  if (!pode('vendas')) { app.innerHTML = '<p class="vazio">Sem acesso à logística.</p>'; return; }
  app.innerHTML = `${secao('logistica', '#/logistica/separacao')}
  <div class="linha"><div style="flex:0 1 200px"><label>Entregas até o dia</label><input id="dia" data-nao-suja type="date" value="${hoje()}"></div>
    <div style="flex:0 1 220px"><label>Mostrar</label><select id="mostrar" data-nao-suja><option value="">Todas a entregar</option><option value="falta">Só as que faltam separar</option></select></div></div>
  <div class="acoes"><button class="btn azul" id="pdf">🖨 Folhas de separação (PDF)</button></div>
  <div id="sep" data-nao-suja><p class="carregando"></p></div>`;
  let D = null;
  const carregar = async () => {
    const dia = $('#dia').value || hoje();
    const ents = (await ok(sb.from('entregas').select('id,sale_id,modo,status,prevista,separado_em,separado_por,sales(id,number,client_name,client_phone,client_code,total,observations,status,freight_carrier)')
      .eq('status', 'a entregar').or(`prevista.is.null,prevista.lte.${dia}`).order('prevista', { ascending: true }).limit(500)))
      .filter((e) => e.sales && !['cancelada', 'devolvida'].includes(e.sales.status));
    const ids = ents.map((e) => e.sale_id), cods = [...new Set(ents.map((e) => e.sales.client_code).filter((x) => x != null))];
    const [its, clis] = await Promise.all([
      ids.length ? ok(sb.from('sale_items').select('sale_id,product_id,code,description,brand,unit,quantity').in('sale_id', ids)) : [],
      cods.length ? ok(sb.from('clients').select('code,phone,address').in('code', cods)) : [],
    ]);
    const pids = [...new Set(its.map((i) => i.product_id).filter(Boolean))];
    const prods = pids.length ? await ok(sb.from('products').select('id,location,shelf').in('id', pids)) : [];
    const pmap = Object.fromEntries(prods.map((p) => [p.id, p])), cmap = Object.fromEntries(clis.map((c) => [String(c.code), c]));
    ents.forEach((e) => {
      const cl = cmap[String(e.sales.client_code)] || {};
      e.itens = its.filter((i) => i.sale_id === e.sale_id); e.endereco = cl.address || ''; e.fone = e.sales.client_phone || cl.phone || '';
      e.bairro = bairroDe(e.endereco);
      e.grupo = e.modo === 'propria' ? '🚐 ' + (e.bairro || 'Bairro não informado') : e.modo === 'retirada' ? '🏪 Cliente retira na loja' : '🚛 Transportadora';
      e.atrasada = e.prevista && e.prevista < hoje();
    });
    // total por produto (para separar no estoque de uma vez)
    const tot = {};
    ents.filter((e) => !e.separado_em).forEach((e) => e.itens.forEach((i) => {
      const k = i.product_id || i.code; const p = pmap[i.product_id] || {};
      const t = (tot[k] = tot[k] || { code: i.code, description: i.description, brand: i.brand, unit: i.unit, local: [p.location, p.shelf].filter(Boolean).join(' · '), qtd: 0, vendas: new Set() });
      t.qtd += Number(i.quantity) || 0; t.vendas.add(e.sales.number);
    }));
    D = { dia, ents, tot: Object.values(tot).sort((a, b) => (a.local || 'zzz').localeCompare(b.local || 'zzz') || String(a.description).localeCompare(b.description)) };
    desenhar();
  };
  const desenhar = () => {
    const so = $('#mostrar').value === 'falta', E = D.ents.filter((e) => !so || !e.separado_em);
    const feitas = D.ents.filter((e) => e.separado_em).length;
    const grupos = {}; E.forEach((e) => (grupos[e.grupo] = grupos[e.grupo] || []).push(e));
    const ordem = Object.keys(grupos).sort((a, b) => (a[0] === b[0] ? a.localeCompare(b) : a.startsWith('🚐') ? -1 : b.startsWith('🚐') ? 1 : a.localeCompare(b)));
    const folha = (e) => `<div class="card sep-folha${e.separado_em ? ' feita' : ''}" data-e="${e.id}">
      <div class="sep-topo"><b>Venda #${esc(e.sales.number)}</b>${e.atrasada ? ' <span class="selo vencido">atrasada</span>' : ''}${e.prevista ? ` <small>prevista ${dataBR(e.prevista)}</small>` : ''}
        ${e.separado_em ? `<span class="selo recebido">✅ separado · ${esc(e.separado_por || '')} ${quandoBR(e.separado_em).slice(0, 16)}</span>` : '<span class="selo aberto">a separar</span>'}</div>
      <div><b>${esc(e.sales.client_name || '')}</b>${e.fone ? ` · 📞 ${esc(e.fone)}` : ''}</div>
      ${e.endereco ? `<small style="color:var(--muted)">📍 ${esc(e.endereco)}</small>` : e.modo === 'propria' ? '<small style="color:var(--red)">📍 sem endereço no cadastro do cliente</small>' : ''}
      <table class="sep-itens"><tbody>${e.itens.map((i) => `<tr><td style="width:28px"><input type="checkbox" ${e.separado_em ? 'checked' : ''}></td><td class="num" style="width:70px"><b>${fq(i.quantity)}</b> <small>${esc(i.unit || '')}</small></td><td>${esc(i.description)}${i.brand ? ` <small style="color:var(--muted)">${esc(i.brand)}</small>` : ''}</td></tr>`).join('') || '<tr><td class="vazio">Venda sem itens.</td></tr>'}</tbody></table>
      ${e.sales.observations ? `<small>📝 ${esc(e.sales.observations)}</small>` : ''}
      <div class="acoes">${e.separado_em ? `<button class="btn mini" data-desfaz="${e.id}">↩ Desfazer separado</button>` : `<button class="btn mini pri" data-sep="${e.id}">✅ Separado</button>`}<button class="btn mini" data-rota="${e.id}">🚚 Saiu</button><button class="btn mini" data-venda="${e.sale_id}">Abrir venda</button></div></div>`;
    $('#sep').innerHTML = `<div class="grade" style="margin-top:12px"><div class="kpi"><small>Entregas a entregar</small><strong>${D.ents.length}</strong></div><div class="kpi"><small>Já separadas</small><strong style="color:var(--green-d)">${feitas}</strong></div><div class="kpi"><small>Faltam separar</small><strong${D.ents.length - feitas ? ' style="color:var(--red)"' : ''}>${D.ents.length - feitas}</strong></div><div class="kpi"><small>Produtos diferentes a separar</small><strong>${D.tot.length}</strong></div></div>
      ${D.ents.length ? '' : '<p class="dica" style="margin-top:12px">✅ Nenhuma entrega a separar até este dia.</p>'}
      ${D.tot.length ? `<h2 style="margin:16px 0 4px">1. Separar no estoque</h2><small style="color:var(--muted)">Total de cada produto das entregas que ainda faltam separar, na ordem do local no estoque.</small>
      <div class="tabela" style="margin-top:6px"><table><thead><tr><th style="width:28px"></th><th class="num">Qtd</th><th>Produto</th><th class="esconde-cel">Local</th><th class="esconde-cel">Vendas</th></tr></thead><tbody>
      ${D.tot.map((t) => `<tr><td><input type="checkbox"></td><td class="num"><b>${fq(t.qtd)}</b> <small>${esc(t.unit || '')}</small></td><td>${esc(t.description)}<br><small style="color:var(--muted)">${esc(t.code || '')}${t.brand ? ' · ' + esc(t.brand) : ''}</small></td><td class="esconde-cel">${esc(t.local) || '—'}</td><td class="esconde-cel"><small>${[...t.vendas].map((n) => '#' + esc(n)).join(' ')}</small></td></tr>`).join('')}</tbody></table></div>` : ''}
      ${E.length ? `<h2 style="margin:16px 0 4px">2. Conferir cada entrega antes de carregar</h2>${ordem.map((g) => `<h3 class="sep-grupo">${esc(g)} <small>(${grupos[g].length})</small></h3><div class="sep-folhas">${grupos[g].map(folha).join('')}</div>`).join('')}` : ''}`;
    const marcar = async (id, sim) => {
      try { await ok(sb.from('entregas').update(sim ? { separado_em: new Date().toISOString(), separado_por: S.perfil?.full_name || null } : { separado_em: null, separado_por: null }).eq('id', id)); aviso(sim ? 'Marcado como separado.' : 'Separação desfeita.'); } catch (e) { falhou(e); }
      carregar().catch(falhou);
    };
    $$('#sep [data-sep]').forEach((b) => (b.onclick = () => {
      const f = b.closest('.sep-folha'), falta = $$('.sep-itens input', f).filter((x) => !x.checked).length;
      if (falta) return confirmar(`Marcar como separado?\n${falta} item(ns) desta entrega ainda sem ✓.`, '✅ Sim, separado').then((s) => s && marcar(b.dataset.sep, true));
      marcar(b.dataset.sep, true);
    }));
    $$('#sep [data-desfaz]').forEach((b) => (b.onclick = () => marcar(b.dataset.desfaz, false)));
    $$('#sep [data-rota]').forEach((b) => (b.onclick = () => mudarEntrega(b.dataset.rota, 'em rota', () => carregar().catch(falhou))));
    $$('#sep [data-venda]').forEach((b) => (b.onclick = () => { location.hash = '#/venda/' + b.dataset.venda; }));
  };
  const pdf = async () => {
    if (!D || !D.ents.length) return aviso('Nenhuma entrega a separar.', true);
    const c = S.empresa || {}; const { jsPDF } = window.jspdf; const doc = new jsPDF({ unit: 'mm', format: 'a4' }); const logo = await carregarLogo();
    const M = 12, NAVY = [3, 35, 68], TINTA = [13, 42, 74], LINHA = [223, 231, 240];
    const agora = new Date().toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).slice(0, 17).replace(',', ' às');
    const est = { theme: 'plain', margin: { left: M, right: M, top: 20, bottom: 22 }, styles: { font: 'helvetica', fontSize: 9, cellPadding: 2, textColor: TINTA, lineColor: LINHA, lineWidth: { bottom: 0.2 }, valign: 'middle' }, headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8, lineWidth: 0 } };
    const caixa = { 0: { cellWidth: 9, halign: 'center' } };
    const pend = D.ents.filter((e) => !e.separado_em), lista = pend.length ? pend : D.ents;
    cabecalhoPdf(doc, c, logo, 'SEPARAÇÃO DO DIA', `Entregas até ${dataBR(D.dia)} · ${lista.length} entrega(s)`, 'Gerado em ' + agora);
    if (D.tot.length) doc.autoTable({ ...est, startY: 48, head: [['OK', 'Qtd', 'Produto', 'Local', 'Vendas']], body: D.tot.map((t) => ['[  ]', `${fq(t.qtd)} ${t.unit || ''}`, `${t.description}${t.brand ? ' · ' + t.brand : ''}`, t.local || '—', [...t.vendas].map((n) => '#' + n).join(' ')]), columnStyles: { ...caixa, 1: { cellWidth: 20, halign: 'right', fontStyle: 'bold' }, 3: { cellWidth: 32 }, 4: { cellWidth: 30 } } });
    const grupos = [...new Set(lista.map((e) => e.grupo))].sort((a, b) => (a[0] === b[0] ? a.localeCompare(b) : a.startsWith('🚐') ? -1 : 1));
    const semEmoji = (t) => t.replace(/^\S+\s/, '').trim();
    for (const g of grupos) for (const e of lista.filter((x) => x.grupo === g)) {
      doc.addPage(); doc.setFillColor(...NAVY); doc.rect(0, 0, 210, 14, 'F'); doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(255, 255, 255); doc.text(`HIGIVARO  •  SEPARAÇÃO  •  ${semEmoji(g)}`, M, 9);
      doc.setTextColor(...TINTA); doc.setFontSize(15); doc.text(`Venda #${e.sales.number}`, M, 24);
      doc.setFontSize(11); doc.text(String(e.sales.client_name || ''), M, 31);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); let y = 37;
      const linha = (t) => { const ls = doc.splitTextToSize(t, 186); doc.text(ls, M, y); y += ls.length * 4.6; };
      if (e.fone) linha('Telefone: ' + e.fone);
      if (e.endereco) linha('Endereço: ' + e.endereco);
      linha(`${semEmoji(g)}${e.prevista ? ' · prevista ' + dataBR(e.prevista) : ''}`);
      if (e.sales.observations) linha('Obs.: ' + e.sales.observations);
      doc.autoTable({ ...est, startY: y + 2, head: [['OK', 'Qtd', 'Produto', 'Código']], body: e.itens.map((i) => ['[  ]', `${fq(i.quantity)} ${i.unit || ''}`, `${i.description}${i.brand ? ' · ' + i.brand : ''}`, String(i.code || '')]), columnStyles: { ...caixa, 1: { cellWidth: 22, halign: 'right', fontStyle: 'bold' }, 3: { cellWidth: 22 } } });
      y = doc.lastAutoTable.finalY + 14; doc.setFontSize(9.5);
      doc.text('Separado por: ______________________________', M, y); doc.text('Conferido por: ____________________________', 110, y);
      doc.text('Volumes: ________', M, y + 9);
    }
    rodapePdf(doc, c); doc.save(`Separacao-${D.dia}.pdf`);
  };
  $('#dia').onchange = () => carregar().catch(falhou); $('#mostrar').onchange = () => D && desenhar();
  $('#pdf').onclick = () => pdf().catch(falhou);
  carregar().catch(falhou);
}

function painelLogistica(d, m, recarregar) {
  const L = d.doMes.filter((e) => e.status !== 'cancelada'), ent = L.filter((e) => e.status === 'entregue'), abertas = L.filter((e) => ['a entregar', 'em rota'].includes(e.status));
  const atras = d.ents.filter((e) => e.atrasada), noPrazo = ent.filter((e) => e.noPrazo).length;
  const custoProp = d.saidasMes.reduce((s, x) => s + custoSaida(x), 0), custoTransp = L.filter((e) => e.modo === 'transportadora').reduce((s, e) => s + (Number(e.custo) || 0), 0);
  const custo = r2(custoProp + custoTransp), vendas = L.reduce((s, e) => s + Number(e.sales?.total || 0), 0);
  const km = d.saidasMes.reduce((s, x) => s + Math.max(0, Number(x.km_final || 0) - Number(x.km_inicial || 0)), 0);
  const kpi = (rot, val, det, cor) => `<div class="kpi clica" data-det="${det}"><small>${rot}</small><strong${cor ? ` style="color:${cor}"` : ''}>${val}</strong><small class="origem">ver origem ›</small></div>`;
  $('#log').innerHTML = `<div class="grade" style="margin-top:12px">${kpi('Entregas do mês', L.length, 'todas')}${kpi('Entregues', `${ent.length}${ent.length ? ` <small style="font-size:13px;color:var(--muted)">(${Math.round((noPrazo / ent.length) * 100)}% no prazo)</small>` : ''}`, 'entregues', 'var(--green-d)')}
      ${kpi('Em andamento', abertas.length, 'abertas')}${kpi('Atrasadas (todas)', atras.length, 'atrasadas', atras.length ? 'var(--red)' : '')}</div>
    <div class="grade" style="margin-top:12px">${kpi('Custo de frete do mês', brl(custo), 'custo')}${kpi('Custo médio por entrega', brl(L.length ? custo / L.length : 0), 'custo')}
      ${kpi('Frete sobre as vendas', vendas ? ((custo / vendas) * 100).toFixed(1).replace('.', ',') + '%' : '—', 'custo')}${kpi('Km rodados (entrega própria)', `${km.toLocaleString('pt-BR')} km${km ? ` <small style="font-size:13px;color:var(--muted)">(${brl(custoProp / km)}/km)</small>` : ''}`, 'saidas')}</div>
    ${atras.length ? `<p class="dica" style="margin-top:14px;background:#fdecea;color:var(--red)">⚠️ <b>${atras.length} entrega(s) atrasada(s)</b>: estão marcadas em vermelho no quadro abaixo.</p>` : '<p class="dica" style="margin-top:14px">✅ Nenhuma entrega atrasada.</p>'}
    ${quadroEntregas(d)}`;
  const det = {
    todas: ['Entregas do mês', 'Entregas com previsão ou entrega neste mês (canceladas não entram).', L],
    entregues: ['Entregues no mês', `"No prazo" = entregue até a data prevista (prazo em dias úteis). ${noPrazo} de ${ent.length} no prazo.`, ent],
    abertas: ['Em andamento', 'A entregar ou em rota, com previsão neste mês.', abertas],
    atrasadas: ['Atrasadas', 'Ainda não entregues e com a data prevista já vencida (de qualquer mês).', atras],
    custo: ['Custo de frete do mês', `Entrega própria: soma das saídas do carro no mês (${brl(custoProp)}). Transportadora: valor das etiquetas/frete das entregas do mês (${brl(custoTransp)}). Vendas dessas entregas: ${brl(vendas)}.`, L],
  };
  $$('#log [data-det]').forEach((k) => (k.onclick = () => {
    if (k.dataset.det === 'saidas') { location.hash = '#/logistica/saidas'; return; }
    const [t, ex, lista] = det[k.dataset.det];
    dialogo(`<h2 style="margin-top:0">${t}</h2><p class="dica" style="margin-top:0">${ex}</p>${tabelaEntregas(lista)}`, 'Fechar', null, () => { const f = $('.fundo-dialogo:last-child'); f.querySelector('.dialogo').classList.add('largo'); f.querySelector('#dCancela')?.remove(); f.querySelectorAll('tr[data-venda]').forEach((tr) => (tr.onclick = () => { f._fechar(); location.hash = '#/venda/' + tr.dataset.venda; })); });
  }));
  ligarLinhasEntrega(recarregar);
  $$('#log .kcard[data-venda]').forEach((c) => (c.onclick = () => { location.hash = '#/venda/' + c.dataset.venda; }));
}

function tabelaEntregas(lista, comAcoes) {
  return `<div class="tabela"><table><thead><tr><th>Venda</th><th>Cliente</th><th class="esconde-cel">Modo</th><th>Prevista</th><th>Situação</th><th class="num esconde-cel">Custo</th>${comAcoes ? '<th></th>' : ''}</tr></thead><tbody>
    ${lista.map((e) => { const [cls, rot] = SIT_ENTREGA[e.status] || ['', e.status]; return `<tr class="clica" data-venda="${e.sale_id}"${e.atrasada ? ' style="background:#fdecea"' : ''}><td>${esc(e.sales?.number || '')}</td><td>${esc(e.sales?.client_name || '')}</td>
      <td class="esconde-cel">${e.modo === 'propria' ? '🚐 Própria' : e.modo === 'retirada' ? '🏪 Retirada' : '🚛 ' + esc(e.sales?.freight_carrier || 'Transportadora')}${e.envio?.rastreio ? `<br><small style="color:var(--muted)">${esc(e.envio.rastreio)}</small>` : ''}</td>
      <td>${dataBR(e.prevista) || '—'}${e.atrasada ? ' <span class="selo vencido">atrasada</span>' : ''}</td>
      <td><span class="selo ${cls}">${rot}</span>${e.entregue_em ? `<br><small style="color:var(--muted)">${quandoBR(e.entregue_em)}${e.recebido_por ? ' · ' + esc(e.recebido_por) : ''}</small>` : e.saiu_em ? `<br><small style="color:var(--muted)">saiu ${quandoBR(e.saiu_em)}</small>` : ''}</td>
      <td class="num esconde-cel">${e.custo != null ? brl(e.custo) : '—'}</td>
      ${comAcoes ? `<td style="white-space:nowrap">${e.status === 'a entregar' ? `<button class="btn mini" data-rota="${e.id}">🚚 Saiu</button>` : ''}${['a entregar', 'em rota'].includes(e.status) ? `<button class="btn mini pri" data-entregue="${e.id}">✅ Entregue</button><button class="btn mini perigo" data-falhou="${e.id}">Não entregue</button>` : ''}${e.status === 'nao entregue' ? `<button class="btn mini" data-reabre="${e.id}">Tentar de novo</button>` : ''}</td>` : ''}</tr>`; }).join('') || `<tr><td colspan="${comAcoes ? 7 : 6}" class="vazio">Nenhuma entrega.</td></tr>`}</tbody></table></div>`;
}
// Mudança de situação da entrega (usada pelos botões da lista e pelo arrastar do quadro).
async function mudarEntrega(id, novo, recarregar) {
  const upd = async (dados, msg) => { try { await ok(sb.from('entregas').update({ ...dados, updated_at: new Date().toISOString(), atualizado_por: S.perfil.full_name }).eq('id', id)); aviso(msg); } catch (e) { falhou(e); } recarregar(); };
  if (novo === 'em rota') return upd({ status: 'em rota', saiu_em: new Date().toISOString() }, 'Saiu para entrega.');
  if (novo === 'a entregar') return upd({ status: 'a entregar' }, 'Entrega voltou para "a entregar".');
  if (novo === 'entregue') {
    const r = await dialogo(`<h2 style="margin-top:0">Confirmar entrega</h2><label>Data e hora da entrega</label><input type="datetime-local" id="dQuando" value="${agoraLocal()}"><label>Recebido por</label><input id="dQuem" placeholder="Nome de quem recebeu"><label>Observação</label><input id="dObsE">`, 'Confirmar entregue',
      () => ({ quando: $('#dQuando').value, quem: $('#dQuem').value.trim(), obs: $('#dObsE').value.trim() }));
    if (!r) return recarregar();
    return upd({ status: 'entregue', entregue_em: r.quando ? new Date(r.quando + ':00-03:00').toISOString() : new Date().toISOString(), recebido_por: r.quem || null, obs: r.obs || null }, 'Entrega confirmada.');
  }
  if (novo === 'nao entregue') {
    const r = await dialogo('<h2 style="margin-top:0">Entrega não realizada</h2><label>Motivo *</label><input id="dMot" placeholder="Ex.: cliente ausente, endereço não encontrado">', 'Registrar', () => { const m = $('#dMot').value.trim(); if (m.length < 3) { aviso('Informe o motivo.', true); return undefined; } return m; });
    if (!r) return recarregar();
    return upd({ status: 'nao entregue', obs: r }, 'Registrado: não entregue.');
  }
}
function ligarLinhasEntrega(recarregar) {
  $$('#log tr[data-venda]').forEach((tr) => (tr.onclick = (ev) => { if (ev.target.closest('button')) return; location.hash = '#/venda/' + tr.dataset.venda; }));
  $$('#log [data-rota]').forEach((b) => (b.onclick = () => mudarEntrega(b.dataset.rota, 'em rota', recarregar)));
  $$('#log [data-reabre]').forEach((b) => (b.onclick = () => mudarEntrega(b.dataset.reabre, 'a entregar', recarregar)));
  $$('#log [data-entregue]').forEach((b) => (b.onclick = () => mudarEntrega(b.dataset.entregue, 'entregue', recarregar)));
  $$('#log [data-falhou]').forEach((b) => (b.onclick = () => mudarEntrega(b.dataset.falhou, 'nao entregue', recarregar)));
}

// Quadro em colunas (como um CRM): arraste o cartão para mudar a situação. Também dá para ver em lista.
const COLUNAS_ENTREGA = [['a entregar', '📦 A entregar', '#2f86de'], ['em rota', '🚚 Em rota', '#e3a008'], ['entregue', '✅ Entregue (no mês)', '#4f9a1f'], ['nao entregue', '⚠️ Não entregue', '#d64545']];
// Resumo dos pedidos em colunas (só para ver: não arrasta). Clicar no cartão abre a venda.
function quadroEntregas(d) {
  const abertas = d.ents.filter((e) => ['a entregar', 'em rota', 'nao entregue'].includes(e.status)), entreguesMes = d.doMes.filter((e) => e.status === 'entregue');
  const porColuna = { 'a entregar': [], 'em rota': [], entregue: entreguesMes, 'nao entregue': [] };
  abertas.forEach((e) => porColuna[e.status].push(e));
  const valorAberto = abertas.reduce((s, e) => s + Number(e.sales?.total || 0), 0);
  const cartao = (e) => `<div class="kcard${e.atrasada ? ' atrasada' : ''}" data-venda="${e.sale_id}" title="Abrir a venda">
      <div class="kcard-topo"><span class="selo">#${esc(e.sales?.number || '')}</span>${e.atrasada ? '<span class="selo vencido">atrasada</span>' : ''}</div>
      <b>${esc(e.sales?.client_name || '')}</b>
      <small>${e.modo === 'propria' ? '🚐 Entrega própria' : e.modo === 'retirada' ? '🏪 Cliente retira' : '🚛 ' + esc(e.sales?.freight_carrier || 'Transportadora')}${e.envio?.rastreio ? ' · ' + esc(e.envio.rastreio) : ''}</small>
      <div class="kcard-rodape"><span>💲 ${brl(e.sales?.total)}</span><span>📅 ${e.status === 'entregue' ? quandoBR(e.entregue_em).slice(0, 5) : dataBR(e.prevista).slice(0, 5) || '—'}</span>${e.custo != null ? `<span title="custo do frete">🚚 ${brl(e.custo)}</span>` : ''}</div>
      ${e.status === 'nao entregue' && e.obs ? `<small style="color:var(--red)">${esc(e.obs)}</small>` : ''}</div>`;
  return `<h2 style="margin-bottom:2px">Pedidos por situação</h2><small style="color:var(--muted)">${abertas.length} em aberto · ${entreguesMes.length} entregues no mês · ${brl(valorAberto)} em mercadoria a entregar. Para mudar a situação, use Logística › Entregas.</small>
    <div class="kanban">${COLUNAS_ENTREGA.map(([k, rot, cor]) => `<div class="kcol" data-col="${k}"><div class="kcol-topo"><span style="background:${cor}"></span><b>${rot}</b><em>${porColuna[k].length}</em></div>
      <div class="kcol-corpo">${porColuna[k].map(cartao).join('') || '<p class="kvazio">Nenhum pedido</p>'}</div></div>`).join('')}</div>`;
}
function entregasLogistica(d, recarregar) {
  const sit = $('#sit').value;
  const L = sit === 'todas' ? d.doMes : sit === 'entregue' ? d.doMes.filter((e) => e.status === 'entregue') : sit === 'atrasadas' ? d.ents.filter((e) => e.atrasada) : d.ents.filter((e) => ['a entregar', 'em rota', 'nao entregue'].includes(e.status));
  $('#log').innerHTML = `<div class="acoes" style="margin-top:8px"><button class="btn azul" id="incluirVenda">＋ Incluir venda na logística</button></div>
    <p class="dica" style="margin-top:4px">As vendas com frete CIF ou frete escolhido no orçamento entram sozinhas. Prazo previsto em <b>dias úteis</b>. Envios pelo Melhor Envio atualizam a situação pelo rastreio.</p>${tabelaEntregas(L, true)}`;
  ligarLinhasEntrega(recarregar);
  $('#incluirVenda').onclick = async () => {
    const r = await dialogo(`<h2 style="margin-top:0">Incluir venda na logística</h2><label>Nº da venda *</label><input id="dNum" inputmode="numeric"><label>Modo</label><select id="dModo"><option value="propria">Entrega própria (carro da HIGIVARO)</option><option value="transportadora">Transportadora</option><option value="retirada">Cliente retira</option></select><label>Prazo (dias úteis)</label><input id="dPrazo" inputmode="numeric" value="1">`, 'Incluir',
      () => ({ num: soDig($('#dNum').value), modo: $('#dModo').value, prazo: Number(soDig($('#dPrazo').value)) || 0 }));
    if (!r || !r.num) return;
    try {
      const v = (await ok(sb.from('sales').select('id,date,status').eq('number', r.num.padStart(6, '0'))))[0];
      if (!v) return aviso('Venda não encontrada.', true); if (v.status !== 'confirmada') return aviso('Só vendas confirmadas.', true);
      let prev = new Date(String(v.date).slice(0, 10) + 'T12:00:00'), n = 0; while (n < r.prazo) { prev.setDate(prev.getDate() + 1); if (prev.getDay() % 6) n++; }
      await ok(sb.from('entregas').insert({ sale_id: v.id, modo: r.modo, prevista: prev.toLocaleDateString('sv-SE'), atualizado_por: S.perfil.full_name }));
      aviso('Venda incluída na logística.'); recarregar();
    } catch (e) { falhou(/duplicate|unique/i.test(e.message) ? new Error('Esta venda já está na logística.') : e); }
  };
}

function saidasLogistica(d, recarregar) {
  const sm = d.saidasMes;
  $('#log').innerHTML = `<div class="acoes" style="margin-top:8px"><button class="btn pri" id="novaSaida">＋ Registrar saída do carro</button></div>
    <p class="dica" style="margin-top:4px">Cada saída guarda km, combustível, pedágio e outras despesas, e as entregas feitas nela. O custo da saída é dividido entre essas entregas.</p>
    <div class="tabela"><table><thead><tr><th>Data</th><th>Motorista</th><th class="num">Km</th><th class="num">Custo</th><th class="num">Entregas</th><th class="num">Custo/entrega</th></tr></thead><tbody>
    ${sm.map((s) => { const km = Math.max(0, Number(s.km_final || 0) - Number(s.km_inicial || 0)), n = d.porSaida[s.id] || 0; return `<tr class="clica" data-saida="${s.id}"><td>${dataBR(s.data)}</td><td>${esc(s.motorista || '')}${s.veiculo ? ' · ' + esc(s.veiculo) : ''}</td><td class="num">${km || '—'}</td><td class="num">${brl(custoSaida(s))}</td><td class="num">${n}</td><td class="num">${n ? brl(custoSaida(s) / n) : '—'}</td></tr>`; }).join('') || '<tr><td colspan="6" class="vazio">Nenhuma saída no mês.</td></tr>'}</tbody></table></div>`;
  $$('#log tr[data-saida]').forEach((tr) => (tr.onclick = () => {
    const s = d.saidaMap[tr.dataset.saida], ents = d.ents.filter((e) => e.saida_id === s.id);
    dialogo(`<h2 style="margin-top:0">Saída de ${dataBR(s.data)}</h2><p>${esc(s.motorista || '')}${s.veiculo ? ' · ' + esc(s.veiculo) : ''} · km ${s.km_inicial ?? '—'} → ${s.km_final ?? '—'}<br>Combustível ${brl(s.combustivel)} · pedágio ${brl(s.pedagio)} · outras ${brl(s.outras)} · <b>total ${brl(custoSaida(s))}</b>${s.obs ? '<br>' + esc(s.obs) : ''}</p>${tabelaEntregas(ents)}`, 'Fechar', null, () => { const f = $('.fundo-dialogo:last-child'); f.querySelector('.dialogo').classList.add('largo'); f.querySelector('#dCancela')?.remove(); });
  }));
  $('#novaSaida').onclick = async () => {
    const pend = d.ents.filter((e) => e.modo === 'propria' && ['a entregar', 'em rota', 'nao entregue'].includes(e.status));
    const r = await dialogo(`<h2 style="margin-top:0">Registrar saída do carro</h2>
      <div class="linha"><div><label>Data</label><input type="date" id="sData" value="${hoje()}"></div><div><label>Motorista</label><input id="sMot" value="${esc(S.perfil?.full_name || '')}"></div><div><label>Veículo</label><input id="sVei" placeholder="Ex.: Strada"></div></div>
      <div class="linha"><div><label>Km inicial</label><input id="sKi" inputmode="numeric"></div><div><label>Km final</label><input id="sKf" inputmode="numeric"></div><div><label>Combustível (R$)</label><input id="sCo" inputmode="decimal"></div><div><label>Pedágio (R$)</label><input id="sPe" inputmode="decimal"></div><div><label>Outras (R$)</label><input id="sOu" inputmode="decimal"></div></div>
      <label>Observação</label><input id="sObs">
      <h3 style="margin:12px 0 4px">Entregas feitas nesta saída</h3>
      ${pend.length ? pend.map((e) => `<label style="display:flex;gap:8px;align-items:center;color:var(--ink);margin:4px 0"><input type="checkbox" class="sEnt" value="${e.id}" style="width:auto"> Venda ${esc(e.sales?.number || '')} · ${esc(e.sales?.client_name || '')} · prevista ${dataBR(e.prevista)}</label>`).join('') : '<p class="dica">Nenhuma entrega própria em aberto.</p>'}
      <p class="dica">As entregas marcadas ficam "em rota" e ligadas a esta saída. Depois, confirme cada uma como entregue em Logística › Entregas.</p>`, 'Salvar saída',
      () => ({ data: $('#sData').value || hoje(), motorista: $('#sMot').value.trim() || null, veiculo: $('#sVei').value.trim() || null, km_inicial: $('#sKi').value ? num($('#sKi').value) : null, km_final: $('#sKf').value ? num($('#sKf').value) : null, combustivel: num($('#sCo').value), pedagio: num($('#sPe').value), outras: num($('#sOu').value), obs: $('#sObs').value.trim() || null, ents: $$('.sEnt').filter((c) => c.checked).map((c) => c.value) }),
      () => $('.fundo-dialogo:last-child .dialogo').classList.add('largo'));
    if (!r) return;
    try {
      const { ents, ...dados } = r;
      const s = await ok(sb.from('saidas_entrega').insert({ ...dados, criado_por: S.perfil.full_name, criado_por_id: S.perfil.id }).select('id').single());
      if (ents.length) await ok(sb.from('entregas').update({ saida_id: s.id, status: 'em rota', saiu_em: new Date(dados.data + 'T08:00:00-03:00').toISOString(), updated_at: new Date().toISOString(), atualizado_por: S.perfil.full_name }).in('id', ents));
      aviso('Saída registrada.'); recarregar();
    } catch (e) { falhou(e); }
  };
}

// ---------- vendas ----------
async function telaVendas(modo) {
  app.innerHTML = `${secao('vendas', '#/vendas/' + modo)}<div class="linha"><input id="busca" placeholder="Buscar cliente ou número"><input id="mes" type="month" value="${modo === 'devolvidas' ? '' : hoje().slice(0, 7)}" style="flex:0 1 180px"></div>
  <div class="tabela" style="margin-top:12px"><table><thead><tr><th>Nº</th><th>Cliente</th><th class="esconde-cel">Data</th><th class="esconde-cel">Vendedor</th><th class="num">Total</th><th>Status</th></tr></thead><tbody id="lista"></tbody></table></div><p class="total" id="soma"></p>`;
  const carregar = async () => {
    const m = $('#mes').value; let qy = sb.from('sales').select('*').order('created_at', { ascending: false }).limit(500);
    if (modo === 'devolvidas') qy = qy.eq('status', 'devolvida');
    if (m) { const [y, mm] = m.split('-').map(Number); qy = qy.gte('date', m + '-01').lte('date', m + '-' + new Date(y, mm, 0).getDate()); }
    const t = limpaBusca($('#busca').value); if (t) qy = qy.or(`client_name.ilike.%${t}%,number.ilike.%${t}%` + (/^[0-9]{1,4}$/.test(t) ? `,client_code.eq.${t}` : ""));
    const vs = await ok(qy);
    $('#lista').innerHTML = vs.map((v) => `<tr class="clica" onclick="location.hash='#/venda/${v.id}'"><td>${esc(v.number)}</td><td>${v.client_code ? `<small style="color:var(--muted)">${v.client_code}</small> ` : ""}${esc(v.client_name)}</td><td class="esconde-cel">${dataBR(v.date)}</td><td class="esconde-cel">${esc(v.employee_name || '')}</td><td class="num">${brl(v.total)}</td><td>${statusSelo(v.status)} ${seloPagamento(v)}</td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Nenhuma venda.</td></tr>';
    $('#soma').textContent = 'Total confirmado (sem bonificações): ' + brl(vs.filter((v) => v.status === 'confirmada' && !v.bonificacao).reduce((s, v) => s + Number(v.total), 0));
  };
  let t; $('#busca').oninput = () => { clearTimeout(t); t = setTimeout(carregar, 300); }; $('#mes').onchange = carregar; carregar();
}
async function telaVenda(id) {
  const [v, itens] = await Promise.all([ok(sb.from('sales').select('*').eq('id', id).single()), ok(sb.from('sale_items').select('*').eq('sale_id', id).order('description'))]);
  app.innerHTML = `${barraVoltar('Venda nº ' + esc(v.number) + ' ' + statusSelo(v.status), '#/vendas')}
  <div class="acoes topo"><button class="btn azul" id="pdf">PDF da venda</button><button class="btn" id="obsBtn" title="Informação adicional que sai no PDF">📝 Informação adicional</button><button class="btn" id="clonarVenda" title="Cria um orçamento novo com os mesmos itens, para outro cliente">📋 Clonar para outro cliente</button>${v.status === 'confirmada' && pode('emitir_nfe') ? '<button class="btn azul" id="emitirNfe">🧾 Emitir NF-e</button><button class="btn azul" id="enviarME">📦 Enviar pelo Melhor Envio</button>' : ''}${v.status === 'confirmada' ? '<button class="btn perigo" id="devolver">Registrar devolução</button>' : ''}</div>
  <div id="nfesVenda"></div><div id="enviosVenda"></div>
  <div class="card">${v.client_code ? `<span class="selo">cliente ${v.client_code}</span> ` : ""}${v.freight_type ? `<span class="selo" title="${esc(FRETES[v.freight_type] || '')}">frete ${v.freight_type}</span> ` : ''}<b>${esc(v.client_name)}</b> ${v.client_doc ? '· ' + esc(v.client_doc) : ''}<br>${esc(v.client_phone || '')} ${esc(v.client_email || '')}<br><small style="color:var(--muted)">${dataBR(v.date)} ${esc(v.time)} · por ${esc(v.employee_name || '')} · orçamento nº <a href="#/orcamento/${v.quote_id}">${esc(v.quote_number)}</a></small>
  ${v.status === 'devolvida' ? `<p style="color:#9a6700">Devolvida em ${dataBR(v.returned_date)} por ${esc(v.returned_by_name || '')}${v.return_reason ? `<br>Motivo: <b>${esc(v.return_reason)}</b>` : ''}<br>💸 ${v.received_at ? `Recebimento de <b>${brl(v.total)}</b> (recebido em ${dataBR(v.received_at)}) <b>devolvido ao cliente</b> automaticamente.` : 'A venda não tinha sido recebida: o valor saiu do "a receber" automaticamente.'}</p>` : ''}</div>
  ${v.observations ? `<div class="card obs-doc"><b>📝 Informação adicional</b> <small>(sai no PDF)</small><p>${esc(v.observations)}</p></div>` : ''}
  ${v.status === 'confirmada' && v.bonificacao ? `<div class="card"><b>Pagamento</b> ${seloPagamento(v)}<br>Sem cobrança: os produtos saíram como bonificação (fora do faturamento e do "a receber"). A NF-e sai como remessa em bonificação.</div>` : ''}
  ${v.status === 'confirmada' && !v.bonificacao ? `<div class="card"><b>Pagamento</b> ${seloPagamento(v)}<br>
    ${esc(v.payment_method || 'forma não informada')} · vencimento ${dataBR(v.due_date) || '—'}${v.payment_status === 'recebido' ? ` · recebido em ${dataBR(v.received_at)}${v.received_by ? ' por ' + esc(v.received_by) : ''}` : ''}
    <div class="acoes">${v.payment_status === 'aberto' && v.payment_method === 'Pix' ? '<button class="btn azul" id="pixVenda">💠 Pix (QR Code)</button>' : ''}${v.payment_status === 'aberto' ? '<button class="btn pri" id="receber">Marcar como recebido</button><button class="btn" id="vencimento">Mudar vencimento</button>' : ''}</div></div>` : ''}
  ${tabelaItens(itens, v.discount_percent)}<div id="custoInterno"></div>`;
  $('#pdf').onclick = () => pdfDocumento('PEDIDO DE VENDA', v, itens).catch(falhou);
  custosDosItens(itens, v.id).then((pm) => { if ($('#custoInterno')) $('#custoInterno').innerHTML = quadroCustoInterno(itens, v.discount_percent, pm); }).catch(() => {});
  if ($('#clonarVenda')) $('#clonarVenda').onclick = () => { S.clonar = { itens: itens.map((i) => ({ product_id: i.product_id, code: i.code, description: i.description, brand: i.brand, unit: i.unit, quantity: Number(i.quantity), unit_price: Number(i.unit_price) })), origem: v.number, desconto: v.discount_percent, frete: v.freight_type, pagto: v.payment_method, obs: v.observations }; location.hash = '#/orcamento/novo'; };
  enviosDaVenda(v, itens);
  if ($('#enviarME')) $('#enviarME').onclick = () => prepararEnvio(v, itens, () => enviosDaVenda(v, itens));
  const atualizar = async (dados, msg) => { try { await ok(sb.from('sales').update(dados).eq('id', id)); aviso(msg); telaVenda(id); } catch (e) { falhou(e); } };
  if ($('#pixVenda')) $('#pixVenda').onclick = () => dialogoPix(v, () => atualizar({ payment_status: 'recebido', payment_method: 'Pix', received_at: hoje(), received_by: S.perfil.full_name }, 'Pix recebido: venda quitada.')).catch(falhou);
  if ($('#receber')) $('#receber').onclick = async () => {
    const r = await dialogo(`<h2 style="margin-top:0">Receber venda nº ${esc(v.number)}</h2><p>${esc(v.client_name)} · <b>${brl(v.total)}</b></p>
      <label>Forma de pagamento</label><select id="dForma">${FORMAS.map((f) => `<option ${f === v.payment_method ? 'selected' : ''}>${f}</option>`).join('')}</select>
      <label>Data do recebimento</label><input type="date" id="dData" value="${hoje()}">`, 'Confirmar recebimento', () => ({ forma: $('#dForma').value, data: $('#dData').value }));
    if (r) atualizar({ payment_status: 'recebido', payment_method: r.forma, received_at: r.data || hoje(), received_by: S.perfil.full_name }, 'Recebimento registrado.');
  };
  if ($('#vencimento')) $('#vencimento').onclick = async () => {
    const r = await dialogo(`<h2 style="margin-top:0">Novo vencimento</h2><input type="date" id="dVenc" value="${String(v.due_date || hoje()).slice(0, 10)}">`, 'Salvar', () => $('#dVenc').value);
    if (r) atualizar({ due_date: r }, 'Vencimento alterado.');
  };
  $('#obsBtn').onclick = async () => { const r = await editarObs(v.observations, 'venda'); if (r !== null) atualizar({ observations: r || null }, 'Informação salva.'); };
  // NF-e desta venda (emitir, ver, DANFE)
  if ($('#emitirNfe')) $('#emitirNfe').onclick = () => emitirNFe(v, () => telaVenda(id));
  sb.from('nfe').select('id,numero,serie,status,ambiente,cstat,motivo,emitida_em').or(filtroNFeVendas([id])).order('emitida_em', { ascending: false }).then(({ data }) => {
    if (!data || !data.length || !$('#nfesVenda')) return;
    $('#nfesVenda').innerHTML = `<div class="card"><b>🧾 NF-e desta venda</b>${data.map((n) => `<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid var(--line)"><span>nº ${n.numero} ${seloNFe(n)} <small style="color:var(--muted)">${new Date(n.emitida_em).toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).slice(0, 17)}${n.status === 'rejeitada' ? ' · ' + esc(n.cstat + ' ' + n.motivo) : ''}</small></span>${n.status !== 'rejeitada' ? `<button class="btn" data-danfe="${n.id}" style="padding:4px 10px">📄 DANFE</button>` : ''}</div>`).join('')}</div>`;
    $$('[data-danfe]').forEach((b) => (b.onclick = async () => { try { const x = await ok(sb.from('nfe').select('xml').eq('id', b.dataset.danfe).single()); await danfePDF(x.xml); } catch (e) { falhou(e); } }));
  });
  // Devolução: o motivo é obrigatório (aparece na venda e em Financeiro › Devoluções).
  if ($('#devolver')) $('#devolver').onclick = async () => {
    const motivo = await dialogo(`<h2 style="margin-top:0">Devolução da venda nº ${esc(v.number)}</h2><p>${esc(v.client_name)} · <b>${brl(v.total)}</b><br><small style="color:var(--muted)">O estoque volta e o recebimento é devolvido automaticamente (sai do "a receber" e das quitadas).</small></p>
      <label>Motivo da devolução *</label><textarea id="dMotivo" rows="3" placeholder="Ex.: produto com defeito, item trocado, cliente desistiu…"></textarea>`, 'Registrar devolução',
      () => { const m = $('#dMotivo').value.trim(); if (m.length < 5) { $('#dMotivo').classList.add('falta'); aviso('Explique o motivo da devolução.', true); return undefined; } return m; },
      () => setTimeout(() => $('#dMotivo').focus(), 30));
    if (!motivo) return;
    try { await ok(sb.rpc('devolver_venda', { p_sale: id, p_motivo: motivo })); aviso('Devolução registrada.'); telaVenda(id); } catch (e) { falhou(e); }
  };
}
// Janela para escrever a informação adicional do orçamento/venda (sai no PDF). Devolve o texto, ou null se cancelar.
function editarObs(atual, doc) {
  return dialogo(`<h2 style="margin-top:0">📝 Informação adicional</h2><p style="color:var(--muted);margin-top:0">Sai no PDF do ${doc}, no quadro "Observações".</p><textarea id="dObs" rows="5" placeholder="Ex.: entrega na sexta, pagamento em 2x, falar com Maria…">${esc(atual || '')}</textarea>`,
    'Salvar', () => $('#dObs').value.trim(), () => setTimeout(() => $('#dObs').focus(), 30));
}

// ---------- financeiro: quitadas e devoluções ----------
// Quitadas: vendas já recebidas e (para o administrador) despesas já pagas, pela data da quitação.
async function telaQuitadas() {
  const adm = ehAdmin();
  app.innerHTML = `${abasFinanceiro('quitadas')}
  <div class="linha"><div style="flex:0 1 200px"><label>Mês da quitação</label><input id="mes" type="month" value="${hoje().slice(0, 7)}" title="Vazio = todos os meses"></div>
    ${adm ? '<div style="flex:0 1 230px"><label>Mostrar</label><select id="tipo"><option value="">Recebidas e pagas</option><option value="r">Só recebidas (vendas)</option><option value="p">Só pagas (despesas)</option></select></div>' : ''}
    <div><label>Buscar</label><input id="busca" placeholder="Cliente, fornecedor, descrição ou nº"></div></div>
  <p style="color:var(--muted);margin:6px 0 0;font-size:13px">Mês vazio = todos os meses. Clique numa linha para abrir.</p>
  <div class="acoes"><button class="btn azul" id="relatorio">📄 Gerar relatório (PDF)</button></div>
  <div id="kpis" class="grade" style="margin-top:12px"></div>
  <div class="tabela" style="margin-top:12px"><table><thead><tr><th>Quitada em</th><th>Tipo</th><th>Documento</th><th>Cliente / fornecedor</th><th class="esconde-cel">Forma</th><th class="num">Valor</th></tr></thead><tbody id="lista"></tbody></table></div>`;
  let linhas = [];
  const soma = (tp) => linhas.filter((l) => l.tipo === tp).reduce((s, l) => s + l.valor, 0);
  const carregar = async () => {
    const m = $('#mes').value, tipo = adm ? $('#tipo').value : 'r', t = limpaBusca($('#busca').value);
    const [a, b] = m ? mesRange(m) : [null, null]; const tarefas = [];
    if (tipo !== 'p') {
      let q = sb.from('sales').select('id,number,client_name,client_code,total,payment_method,received_at').eq('status', 'confirmada').eq('payment_status', 'recebido').order('received_at', { ascending: false }).limit(2000);
      if (a) q = q.gte('received_at', a).lte('received_at', b); if (t) q = q.or(`client_name.ilike.%${t}%,number.ilike.%${t}%`);
      tarefas.push(ok(q).then((l) => l.map((v) => ({ tipo: 'r', id: v.id, data: v.received_at, doc: 'Venda nº ' + v.number, quem: (v.client_code ? v.client_code + ' · ' : '') + v.client_name, forma: v.payment_method || '', valor: Number(v.total) }))));
    }
    if (adm && tipo !== 'r') {
      let q = sb.from('expenses').select('id,description,supplier,category,amount,paid_at').eq('status', 'pago').order('paid_at', { ascending: false }).limit(2000);
      if (a) q = q.gte('paid_at', a).lte('paid_at', b); if (t) q = q.or(`description.ilike.%${t}%,supplier.ilike.%${t}%`);
      tarefas.push(ok(q).then((l) => l.map((d) => ({ tipo: 'p', id: d.id, data: d.paid_at, doc: d.description, quem: d.supplier || d.category || '', forma: '', valor: Number(d.amount) }))));
    }
    linhas = (await Promise.all(tarefas)).flat().sort((x, y) => String(y.data).localeCompare(String(x.data)));
    $('#kpis').innerHTML = `<div class="kpi"><small>Recebido</small><strong style="color:var(--green-d)">${brl(soma('r'))}</strong></div>${adm ? `<div class="kpi"><small>Pago</small><strong style="color:var(--red)">${brl(soma('p'))}</strong></div><div class="kpi"><small>Saldo (recebido − pago)</small><strong>${brl(soma('r') - soma('p'))}</strong></div>` : ''}<div class="kpi"><small>Lançamentos</small><strong>${linhas.length}</strong></div>`;
    $('#lista').innerHTML = linhas.map((l, k) => `<tr class="clica" data-k="${k}"><td>${dataBR(l.data)}</td><td>${l.tipo === 'r' ? '<span class="selo recebido">recebida</span>' : '<span class="selo saida">paga</span>'}</td><td>${esc(l.doc)}</td><td>${esc(l.quem)}</td><td class="esconde-cel">${esc(l.forma)}</td><td class="num"><b style="color:${l.tipo === 'r' ? 'var(--green-d)' : 'var(--red)'}">${l.tipo === 'p' ? '− ' : ''}${brl(l.valor)}</b></td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Nada quitado neste filtro.</td></tr>';
    $$('#lista tr[data-k]').forEach((tr) => (tr.onclick = () => { const l = linhas[tr.dataset.k]; location.hash = l.tipo === 'r' ? '#/venda/' + l.id : '#/financeiro/despesas'; }));
  };
  let tt; $('#busca').oninput = () => { clearTimeout(tt); tt = setTimeout(carregar, 300); }; $('#mes').onchange = carregar; if ($('#tipo')) $('#tipo').onchange = carregar;
  $('#relatorio').onclick = () => pdfTabela('CONTAS QUITADAS', [$('#mes').value ? 'Mês: ' + $('#mes').value.split('-').reverse().join('/') : 'Todos os meses', $('#busca').value.trim() && 'Filtro: ' + $('#busca').value.trim()].filter(Boolean).join(' • '),
    adm ? [['Recebido', brl(soma('r'))], ['Pago', brl(soma('p'))], ['Saldo', brl(soma('r') - soma('p'))]] : [['Recebido', brl(soma('r'))], ['Lançamentos', String(linhas.length)]],
    ['Quitada em', 'Tipo', 'Documento', 'Cliente / fornecedor', 'Forma', 'Valor'], linhas.map((l) => [dataBR(l.data), l.tipo === 'r' ? 'Recebida' : 'Paga', l.doc, l.quem, l.forma, (l.tipo === 'p' ? '- ' : '') + brl(l.valor)]),
    { 0: { cellWidth: 20 }, 1: { cellWidth: 18 }, 4: { cellWidth: 26 }, 5: { cellWidth: 26, halign: 'right', fontStyle: 'bold' } }, 'Quitadas').catch(falhou);
  carregar();
}
// Devoluções: vendas devolvidas, com o motivo informado por quem registrou.
async function telaDevolucoes(origem) {
  const topo = origem === 'vendas' ? secao('vendas', '#/vendas/devolvidas') : abasFinanceiro('devolucoes');
  app.innerHTML = `${topo}<div class="linha"><div style="flex:0 1 200px"><label>Mês da devolução</label><input id="mes" type="month" value="" title="Vazio = todos os meses"></div><div><label>Buscar</label><input id="busca" placeholder="Cliente, nº da venda ou motivo"></div></div>
  <div class="acoes"><button class="btn azul" id="relatorio">📄 Gerar relatório (PDF)</button></div><div id="kpis" class="grade" style="margin-top:12px"></div>
  <div class="tabela" style="margin-top:12px"><table><thead><tr><th>Devolvida em</th><th>Venda</th><th>Cliente</th><th class="num">Valor</th><th>Motivo</th><th class="esconde-cel">Registrada por</th></tr></thead><tbody id="lista"></tbody></table></div>`;
  let vs = [];
  const soma = () => vs.reduce((s, v) => s + Number(v.total), 0);
  const carregar = async () => {
    let q = sb.from('sales').select('id,number,client_name,client_code,total,date,returned_date,returned_by_name,return_reason').eq('status', 'devolvida').order('returned_date', { ascending: false }).limit(1000);
    const m = $('#mes').value; if (m) { const [a, b] = mesRange(m); q = q.gte('returned_date', a).lte('returned_date', b); }
    const t = limpaBusca($('#busca').value); if (t) q = q.or(`client_name.ilike.%${t}%,number.ilike.%${t}%,return_reason.ilike.%${t}%`);
    vs = await ok(q);
    $('#kpis').innerHTML = `<div class="kpi"><small>Devoluções</small><strong>${vs.length}</strong></div><div class="kpi"><small>Valor devolvido</small><strong style="color:var(--red)">${brl(soma())}</strong></div>`;
    $('#lista').innerHTML = vs.map((v) => `<tr class="clica" onclick="location.hash='#/venda/${v.id}'"><td>${dataBR(v.returned_date)}</td><td>${esc(v.number)}<br><small style="color:var(--muted)">de ${dataBR(v.date)}</small></td><td>${v.client_code ? `<small style="color:var(--muted)">${v.client_code}</small> ` : ''}${esc(v.client_name)}</td><td class="num">${brl(v.total)}</td><td>${v.return_reason ? esc(v.return_reason) : '<small style="color:var(--muted)">não informado</small>'}</td><td class="esconde-cel">${esc(v.returned_by_name || '')}</td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Nenhuma devolução.</td></tr>';
  };
  let tt; $('#busca').oninput = () => { clearTimeout(tt); tt = setTimeout(carregar, 300); }; $('#mes').onchange = carregar;
  $('#relatorio').onclick = () => pdfTabela('DEVOLUÇÕES', $('#mes').value ? 'Mês: ' + $('#mes').value.split('-').reverse().join('/') : 'Todos os meses', [['Devoluções', String(vs.length)], ['Valor devolvido', brl(soma())]],
    ['Devolvida em', 'Venda', 'Cliente', 'Valor', 'Motivo', 'Por'], vs.map((v) => [dataBR(v.returned_date), v.number, v.client_name, brl(v.total), v.return_reason || 'não informado', v.returned_by_name || '']),
    { 0: { cellWidth: 20 }, 1: { cellWidth: 14 }, 3: { cellWidth: 22, halign: 'right' }, 5: { cellWidth: 24 } }, 'Devolucoes').catch(falhou);
  carregar();
}

// ---------- financeiro ----------
const abasFinanceiro = (atual) => secao('financeiro', '#/financeiro/' + atual);
async function telaFinanceiro() {
  const mesAtual = hoje().slice(0, 7);
  app.innerHTML = `${abasFinanceiro('resumo')}<div class="linha"><input id="mes" type="month" value="${mesAtual}" style="flex:0 1 200px"></div><p class="dica" style="margin-top:6px">👆 Clique em qualquer número, barra do gráfico ou vendedor para ver <b>de onde veio</b> o valor.</p><div id="fin"></div>`;
  const carregar = async () => {
    const m = $('#mes').value || mesAtual; const [y, mm] = m.split('-').map(Number);
    const ini6 = new Date(y, mm - 6, 1).toLocaleDateString('sv-SE'); const fim = m + '-' + new Date(y, mm, 0).getDate();
    const vs = await ok(sb.from('sales').select('id,number,client_name,date,total,gross_total,discount_total,employee_name,payment_method,payment_status').eq('status', 'confirmada').eq('bonificacao', false).gte('date', ini6).lte('date', fim).order('date').limit(10000));
    const doMes = vs.filter((v) => v.date.startsWith(m));
    const fat = doMes.reduce((s, v) => s + Number(v.total), 0), desc = doMes.reduce((s, v) => s + Number(v.discount_total), 0);
    const metaV = Number(S.empresa?.monthly_goal || 0), pctMeta = metaV ? Math.min(100, (fat / metaV) * 100) : 0;
    const meses = [...Array(6)].map((_, i) => { const d = new Date(y, mm - 6 + i, 1); const k = d.toLocaleDateString('sv-SE').slice(0, 7); const l = vs.filter((x) => x.date.startsWith(k)); return { k, rot: d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', ''), nome: d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }), l, v: l.reduce((s, x) => s + Number(x.total), 0) }; });
    const maior = Math.max(1, ...meses.map((x) => x.v));
    const porFunc = {}; doMes.forEach((v) => { const k = v.employee_name || '—'; porFunc[k] = porFunc[k] || { n: 0, t: 0 }; porFunc[k].n++; porFunc[k].t += Number(v.total); });
    const nomeMes = new Date(y, mm - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    // Despesas do mês (só administrador): pagas no mês, a pagar com vencimento no mês e resultado.
    let blocoDesp = '', pagas = [], abertas = [], pagasMes = 0, aPagar = 0, compras = [], comprasMes = 0, pagasSemNF = [], pagasSemNFMes = 0, liquido = 0, retiradasMes = 0;
    if (ehAdmin()) {
      const [a, b] = mesRange(m);
      const ds = await ok(sb.from('expenses').select('id,description,supplier,category,amount,status,due_date,paid_at,notes').or(`and(due_date.gte.${a},due_date.lte.${b}),and(paid_at.gte.${a},paid_at.lte.${b})`).order('due_date').limit(5000));
      // Retirada do dono (pessoal) não é despesa da empresa: fica fora do resultado e aparece à parte (14/12/2026).
      const ret = ds.filter((d) => d.category === 'Retirada do dono (pessoal)' && d.status === 'pago' && d.paid_at >= a && d.paid_at <= b); retiradasMes = ret.reduce((s2, d) => s2 + Number(d.amount), 0);
      const dsEmp = ds.filter((d) => d.category !== 'Retirada do dono (pessoal)');
      pagas = dsEmp.filter((d) => d.status === 'pago' && d.paid_at >= a && d.paid_at <= b); abertas = dsEmp.filter((d) => d.status === 'aberto' && d.due_date >= a && d.due_date <= b);
      pagasMes = pagas.reduce((s, d) => s + Number(d.amount), 0); aPagar = abertas.reduce((s, d) => s + Number(d.amount), 0);
      // Compras = notas fiscais de entrada lançadas com emissão no mês. Para não contar duas vezes, as parcelas que a
      // própria entrada da nota lançou em Despesas ficam fora das despesas no cálculo do valor líquido.
      compras = await ok(sb.from('purchase_invoices').select('id,number,supplier_name,issue_date,total,created_by').gte('issue_date', a).lte('issue_date', b).order('issue_date').limit(2000));
      comprasMes = r2(compras.reduce((s2, x) => s2 + Number(x.total || 0), 0));
      pagasSemNF = pagas.filter((d) => d.notes !== 'Lançada pela entrada da nota fiscal'); pagasSemNFMes = r2(pagasSemNF.reduce((s2, d) => s2 + Number(d.amount), 0));
      liquido = r2(fat - comprasMes - pagasSemNFMes);
      const res = fat - pagasMes;
      blocoDesp = `<div class="grade" style="margin-top:12px">
        <div class="kpi clica" data-det="compras"><small>Compras do mês (NF de entrada)</small><strong style="color:var(--red)">${brl(comprasMes)}</strong><small class="origem">ver origem ›</small></div>
        <div class="kpi clica destaque-liquido" data-det="liquido" style="grid-column:span 3"><small>💰 Valor líquido do mês (faturamento − compras − despesas pagas)</small><strong style="color:${liquido >= 0 ? 'var(--green-d)' : 'var(--red)'}">${brl(liquido)}</strong><small class="origem">ver origem ›</small></div></div>
        <div class="grade" style="margin-top:12px">
        <div class="kpi clica" data-det="pagas"><small>Despesas pagas no mês</small><strong style="color:var(--red)">${brl(pagasMes)}</strong><small class="origem">ver origem ›</small></div>
        <div class="kpi clica" data-det="apagar"><small>Despesas a pagar no mês</small><strong>${brl(aPagar)}</strong><small class="origem">ver origem ›</small></div>
        <div class="kpi clica" data-det="res" style="grid-column:span 2"><small>Resultado do mês (faturamento − despesas pagas)</small><strong style="color:${res >= 0 ? 'var(--green-d)' : 'var(--red)'}">${brl(res)}</strong><small class="origem">ver origem ›</small></div></div>${retiradasMes ? `<p class="dica" style="margin-top:8px">👤 Retiradas do dono no mês: <b>${brl(retiradasMes)}</b> (não entram como despesa da empresa).</p>` : ''}`;
    }
    $('#fin').innerHTML = `<div class="grade" style="margin-top:12px">
      <div class="kpi clica" data-det="fat"><small>Faturamento</small><strong>${brl(fat)}</strong><small class="origem">ver origem ›</small></div><div class="kpi clica" data-det="vendas"><small>Vendas</small><strong>${doMes.length}</strong><small class="origem">ver origem ›</small></div>
      <div class="kpi clica" data-det="ticket"><small>Ticket médio</small><strong>${brl(doMes.length ? fat / doMes.length : 0)}</strong><small class="origem">ver origem ›</small></div><div class="kpi clica" data-det="desc"><small>Descontos dados</small><strong>${brl(desc)}</strong><small class="origem">ver origem ›</small></div></div>${blocoDesp}
      <div class="card" style="margin-top:12px"><b>Meta do mês:</b> ${metaV ? brl(metaV) + ' · ' + pctMeta.toFixed(0) + '% atingido' : 'não definida (Admin › Empresa)'}<div class="meta" style="margin-top:8px"><i style="width:${pctMeta}%"></i></div></div>
      <div class="card"><b>Últimos 6 meses</b> <small style="color:var(--muted)">(clique numa barra para ver as vendas do mês)</small><div class="barras">${meses.map((x, k) => `<div class="clica" data-barra="${k}" title="Ver as vendas de ${x.nome}"><small>${x.v ? brl(x.v).replace(',00', '') : ''}</small><i style="height:${(x.v / maior) * 130}px"></i>${x.rot}</div>`).join('')}</div></div>
      <h2>Desempenho por vendedor</h2><div class="tabela"><table><thead><tr><th>Vendedor</th><th class="num">Vendas</th><th class="num">Total</th></tr></thead><tbody>
      ${Object.entries(porFunc).sort((a, b) => b[1].t - a[1].t).map(([k, x]) => `<tr class="clica" data-func="${esc(k)}"><td>${esc(k)}</td><td class="num">${x.n}</td><td class="num">${brl(x.t)}</td></tr>`).join('') || '<tr><td colspan="3" class="vazio">Sem vendas no mês.</td></tr>'}</tbody></table></div>`;

    // Janelas "de onde veio": lista das vendas ou despesas que formam o número, com soma e acesso ao detalhe.
    const tabVendas = (l, foco) => `<div class="tabela"><table><thead><tr><th>Data</th><th>Venda</th><th>Cliente</th><th class="esconde-cel">Vendedor</th><th class="esconde-cel">Forma</th>${foco === 'desc' ? '<th class="num">Bruto</th><th class="num">Desconto</th>' : ''}<th class="num">Total</th></tr></thead><tbody>
      ${l.map((v) => `<tr class="clica" data-venda="${v.id}"><td>${dataBR(v.date)}</td><td>${esc(v.number)}</td><td>${esc(v.client_name || '')}</td><td class="esconde-cel">${esc(v.employee_name || '')}</td><td class="esconde-cel">${esc(v.payment_method || '')}${v.payment_status === 'recebido' ? '' : ' <small style="color:var(--muted)">(a receber)</small>'}</td>${foco === 'desc' ? `<td class="num">${brl(v.gross_total)}</td><td class="num">${brl(v.discount_total)}</td>` : ''}<td class="num">${brl(v.total)}</td></tr>`).join('') || '<tr><td colspan="8" class="vazio">Nenhuma venda.</td></tr>'}</tbody></table></div>`;
    const tabDesp = (l, campoData) => `<div class="tabela"><table><thead><tr><th>${campoData === 'paid_at' ? 'Paga em' : 'Vence em'}</th><th>Descrição</th><th class="esconde-cel">Fornecedor</th><th class="esconde-cel">Categoria</th><th class="num">Valor</th></tr></thead><tbody>
      ${l.map((d) => `<tr><td>${dataBR(d[campoData])}</td><td>${esc(d.description || '')}</td><td class="esconde-cel">${esc(d.supplier || '')}</td><td class="esconde-cel">${esc(d.category || '')}</td><td class="num">${brl(d.amount)}</td></tr>`).join('') || '<tr><td colspan="5" class="vazio">Nenhuma despesa.</td></tr>'}</tbody></table></div>`;
    const janela = (titulo, explica, corpo, link) => dialogo(`<h2 style="margin-top:0">${titulo}</h2><p class="dica" style="margin-top:0">${explica}</p>${corpo}${link ? `<div class="acoes"><a class="btn" href="${link[0]}">${link[1]}</a></div>` : ''}`, 'Fechar', null, () => {
      const f = $('.fundo-dialogo:last-child'); f.querySelector('.dialogo').classList.add('largo'); f.querySelector('#dCancela')?.remove();
      f.querySelectorAll('tr[data-venda]').forEach((tr) => (tr.onclick = () => { f._fechar(); location.hash = '#/venda/' + tr.dataset.venda; }));
      f.querySelectorAll('tr[data-nota]').forEach((tr) => (tr.onclick = () => { f._fechar(); location.hash = '#/nota/' + tr.dataset.nota; }));
      f.querySelectorAll('a[href^="#"]').forEach((a) => a.addEventListener('click', () => f._fechar()));
    });
    const qv = (n) => `${n} ${n === 1 ? 'venda' : 'vendas'}`;
    const soma = (l, k = 'total') => brl(l.reduce((s, x) => s + Number(x[k] || 0), 0));
    const det = {
      fat: () => janela(`Faturamento de ${nomeMes}: ${brl(fat)}`, `Soma do <b>total</b> de ${qv(doMes.length)} <b>${doMes.length === 1 ? 'confirmada' : 'confirmadas'}</b> com data em ${nomeMes} (vendas devolvidas ou canceladas não entram). Clique numa venda para abrir.`, tabVendas(doMes), ['#/vendas/lista', 'Abrir Vendas do mês']),
      vendas: () => janela(`Vendas de ${nomeMes}: ${doMes.length}`, `Quantidade de vendas <b>confirmadas</b> com data em ${nomeMes}. Clique numa venda para abrir.`, tabVendas(doMes), ['#/vendas/lista', 'Abrir Vendas do mês']),
      ticket: () => janela(`Ticket médio de ${nomeMes}: ${brl(doMes.length ? fat / doMes.length : 0)}`, `Faturamento (${brl(fat)}) ÷ número de vendas (${doMes.length}). Vendas usadas no cálculo:`, tabVendas(doMes)),
      desc: () => { const l = doMes.filter((v) => Number(v.discount_total) > 0); return janela(`Descontos dados em ${nomeMes}: ${brl(desc)}`, `Soma dos descontos das vendas confirmadas do mês. ${l.length} ${l.length === 1 ? 'venda teve' : 'vendas tiveram'} desconto:`, tabVendas(l, 'desc')); },
      pagas: () => janela(`Despesas pagas em ${nomeMes}: ${brl(pagasMes)}`, `Despesas com situação <b>paga</b> e data de pagamento em ${nomeMes} (${pagas.length}).`, tabDesp(pagas, 'paid_at'), ['#/financeiro/quitadas', 'Abrir Quitadas']),
      apagar: () => janela(`Despesas a pagar em ${nomeMes}: ${brl(aPagar)}`, `Despesas <b>em aberto</b> com vencimento em ${nomeMes} (${abertas.length}).`, tabDesp(abertas, 'due_date'), ['#/financeiro/despesas', 'Abrir Despesas (a pagar)']),
      compras: () => janela(`Compras de ${nomeMes}: ${brl(comprasMes)}`, `Notas fiscais de entrada com emissão em ${nomeMes} (${compras.length}). Cada nota conta como gasto da empresa no mês.`,
        `<div class="tabela"><table><thead><tr><th>Emissão</th><th>NF</th><th>Fornecedor</th><th class="num">Total</th></tr></thead><tbody>${compras.map((x) => `<tr class="clica" data-nota="${x.id}"><td>${dataBR(x.issue_date)}</td><td>${esc(x.number || '')}</td><td>${esc(x.supplier_name || '')}</td><td class="num">${brl(x.total)}</td></tr>`).join('') || '<tr><td colspan="4" class="vazio">Nenhuma nota de entrada no mês.</td></tr>'}</tbody></table></div>`, ['#/notas/lista', 'Abrir notas de entrada']),
      liquido: () => janela(`Valor líquido de ${nomeMes}: ${brl(liquido)}`, 'Faturamento do mês menos as compras (notas de entrada) e as despesas pagas no mês. As parcelas que a própria entrada da nota lançou em Despesas não entram de novo, para não contar duas vezes.',
        `<div class="tabela"><table><tbody><tr><td>➕ Faturamento (${qv(doMes.length)})</td><td class="num"><b>${brl(fat)}</b></td></tr><tr><td>➖ Compras: notas fiscais de entrada (${compras.length})</td><td class="num" style="color:var(--red)"><b>${brl(comprasMes)}</b></td></tr><tr><td>➖ Despesas pagas, sem as parcelas de notas de entrada (${pagasSemNF.length})</td><td class="num" style="color:var(--red)"><b>${brl(pagasSemNFMes)}</b></td></tr><tr><td><b>= Valor líquido</b></td><td class="num"><b style="color:${liquido >= 0 ? 'var(--green-d)' : 'var(--red)'}">${brl(liquido)}</b></td></tr></tbody></table></div>
         <h3>Compras (notas de entrada)</h3><div class="tabela"><table><tbody>${compras.map((x) => `<tr class="clica" data-nota="${x.id}"><td>${dataBR(x.issue_date)}</td><td>NF ${esc(x.number || '')}</td><td>${esc(x.supplier_name || '')}</td><td class="num">${brl(x.total)}</td></tr>`).join('') || '<tr><td class="vazio">Nenhuma.</td></tr>'}</tbody></table></div><h3>Despesas pagas</h3>${tabDesp(pagasSemNF, 'paid_at')}`),
      res: () => janela(`Resultado de ${nomeMes}: ${brl(fat - pagasMes)}`, 'Faturamento do mês menos as despesas pagas no mês (despesas ainda em aberto não entram).',
        `<div class="tabela"><table><tbody><tr><td>➕ Faturamento (${qv(doMes.length)})</td><td class="num"><b>${brl(fat)}</b></td></tr><tr><td>➖ Despesas pagas (${pagas.length})</td><td class="num" style="color:var(--red)"><b>${brl(pagasMes)}</b></td></tr><tr><td><b>= Resultado</b></td><td class="num"><b>${brl(fat - pagasMes)}</b></td></tr></tbody></table></div>
         <h3>Vendas</h3>${tabVendas(doMes)}<h3>Despesas pagas</h3>${tabDesp(pagas, 'paid_at')}`),
    };
    $$('#fin [data-det]').forEach((k) => (k.onclick = () => det[k.dataset.det]()));
    $$('#fin [data-barra]').forEach((b) => (b.onclick = () => { const x = meses[b.dataset.barra]; janela(`Vendas de ${x.nome}: ${brl(x.v)}`, `${qv(x.l.length)} ${x.l.length === 1 ? 'confirmada' : 'confirmadas'} em ${x.nome}. Clique numa venda para abrir.`, tabVendas(x.l)); }));
    $$('#fin tr[data-func]').forEach((tr) => (tr.onclick = () => { const l = doMes.filter((v) => (v.employee_name || '—') === tr.dataset.func); janela(`${esc(tr.dataset.func)} · ${nomeMes}: ${soma(l)}`, `${qv(l.length)} ${l.length === 1 ? 'confirmada' : 'confirmadas'} deste vendedor no mês.`, tabVendas(l)); }));
  };
  $('#mes').onchange = carregar; carregar().catch(falhou);
}

// Contas a receber: vendas confirmadas ainda não pagas, por vencimento, com relatório em PDF.
async function telaAReceber() {
  app.innerHTML = `${abasFinanceiro('receber')}
  <div class="linha"><input id="busca" placeholder="Filtrar por cliente, código ou nº da venda"><select id="sit" style="flex:0 1 200px"><option value="">Todas em aberto</option><option value="vencidas">Só vencidas</option><option value="avencer">Só a vencer</option></select></div>
  <div class="acoes"><button class="btn azul" id="relatorio">📄 Gerar relatório (PDF)</button></div>
  <div id="kpis" class="grade" style="margin-top:12px"></div>
  <div class="tabela" style="margin-top:12px"><table><thead><tr><th>Venda</th><th>Cliente</th><th class="esconde-cel">Emissão</th><th>Vencimento</th><th class="esconde-cel">Forma</th><th class="num">Valor</th><th>Situação</th></tr></thead><tbody id="lista"></tbody></table></div>`;
  let atual = [];
  const carregar = async () => {
    let qy = sb.from('sales').select('*').eq('status', 'confirmada').eq('payment_status', 'aberto').order('due_date').order('number').limit(2000);
    const t = limpaBusca($('#busca').value); if (t) qy = qy.or(`client_name.ilike.%${t}%,number.ilike.%${t}%` + (/^[0-9]{1,4}$/.test(t) ? `,client_code.eq.${t}` : ''));
    let vs = await ok(qy);
    if ($('#sit').value === 'vencidas') vs = vs.filter((v) => diasAtraso(v.due_date) > 0);
    if ($('#sit').value === 'avencer') vs = vs.filter((v) => diasAtraso(v.due_date) <= 0);
    atual = vs;
    const soma = (l) => l.reduce((s, v) => s + Number(v.total), 0);
    const venc = vs.filter((v) => diasAtraso(v.due_date) > 0);
    const clientes = new Set(vs.map((v) => v.client_code || v.client_name)).size;
    $('#kpis').innerHTML = `<div class="kpi"><small>Total em aberto</small><strong>${brl(soma(vs))}</strong></div>
      <div class="kpi"><small>Vencido</small><strong style="color:var(--red)">${brl(soma(venc))}</strong></div>
      <div class="kpi"><small>A vencer</small><strong>${brl(soma(vs) - soma(venc))}</strong></div>
      <div class="kpi"><small>Vendas / clientes</small><strong>${vs.length} / ${clientes}</strong></div>`;
    $('#lista').innerHTML = vs.map((v) => `<tr class="clica" onclick="location.hash='#/venda/${v.id}'"><td>${esc(v.number)}</td><td>${v.client_code ? `<small style="color:var(--muted)">${v.client_code}</small> ` : ''}${esc(v.client_name)}</td><td class="esconde-cel">${dataBR(v.date)}</td><td>${dataBR(v.due_date)}</td><td class="esconde-cel">${esc(v.payment_method || '')}</td><td class="num"><b>${brl(v.total)}</b></td><td>${seloPagamento(v)}${v.payment_method === 'Pix' ? ` <button class="btn pix-mini" data-pix="${v.id}" title="QR Code e copia e cola do Pix">💠 Pix</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="vazio">Nada em aberto. 🎉</td></tr>';
    $$('[data-pix]').forEach((b) => (b.onclick = (ev) => { ev.stopPropagation(); const v = vs.find((x) => x.id === b.dataset.pix);
      dialogoPix(v, async () => { try { await ok(sb.from('sales').update({ payment_status: 'recebido', payment_method: 'Pix', received_at: hoje(), received_by: S.perfil.full_name }).eq('id', v.id)); aviso('Pix recebido: venda quitada.'); carregar(); } catch (e) { falhou(e); } }).catch(falhou); }));
  };
  let tt; $('#busca').oninput = () => { clearTimeout(tt); tt = setTimeout(carregar, 300); }; $('#sit').onchange = carregar;
  $('#relatorio').onclick = () => pdfReceber(atual, [$('#busca').value.trim() && 'Filtro: ' + $('#busca').value.trim(), $('#sit').selectedOptions[0].text].filter(Boolean).join(' • ')).catch(falhou);
  carregar();
}

// ---------- despesas (contas a pagar) — só administrador ----------
const CATEGORIAS = ['Compra de mercadoria', 'Aluguel', 'Energia', 'Água', 'Internet e telefone', 'Combustível e frete', 'Salários e comissões', 'Impostos (DAS/MEI)', 'Marketing', 'Manutenção', 'Embalagens e material', 'Taxas bancárias e cartão', 'Outros', 'Retirada do dono (pessoal)'];
const seloDespesa = (d) => d.status === 'pago' ? '<span class="selo recebido">paga</span>' : diasAtraso(d.due_date) > 0 ? `<span class="selo vencido">${textoPrazo(d.due_date).toLowerCase()}</span>` : `<span class="selo aberto">a pagar · ${textoPrazo(d.due_date).toLowerCase()}</span>`;
const mesRange = (m) => { const [y, mm] = m.split('-').map(Number); return [m + '-01', m + '-' + String(new Date(y, mm, 0).getDate()).padStart(2, '0')]; };
// ---------- Comissões dos vendedores (só administrador) ----------
// Base: vendas confirmadas do mês, sem bonificação. Percentual em Admin › Usuários e acessos.
// "Lançar" cria uma despesa em aberto (Salários e comissões) por vendedor e mês; a mesma comissão não é lançada duas vezes.
// Teto do MEI (14/12/2026, pedido do dono): faturamento do ano contra o teto (proporcional no ano da abertura), projeção,
// relatório mensal das receitas brutas e o resumo para a declaração anual (DASN-SIMEI). Cálculo no banco: mei_faturamento (script 55).
const MESES_BR = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
// Relatório mensal das receitas brutas do MEI (PDF). d = mei_faturamento do ano; opcoes.blob devolve o arquivo (pacote do contador).
async function pdfReceitasMes(d, mes, opcoes = {}) {
  const m = d.meses[mes - 1], ano = d.ano, ref = `${String(mes).padStart(2, '0')}/${ano}`;
  const com = Number(m.com_nf), sem = Number(m.sem_nf), sv = Number(m.servicos), tot = com + sem + sv;
  return pdfTabela('Receitas brutas', `Período de apuração: ${ref}`, [['CNPJ', (S.empresa || {}).cnpj || '69.959.700/0001-04'], ['Total geral do mês', brl(tot)]],
    ['RELATÓRIO MENSAL DAS RECEITAS BRUTAS (MEI)', 'Valor'], [
      [{ content: 'I. REVENDA DE MERCADORIAS (COMÉRCIO)', styles: { fontStyle: 'bold' } }, ''],
      ['1. Revenda de mercadorias com dispensa de emissão de documento fiscal', brl(sem)], ['2. Revenda de mercadorias com documento fiscal emitido', brl(com)],
      [{ content: '3. Total das receitas com revenda de mercadorias (1 + 2)', styles: { fontStyle: 'bold' } }, brl(com + sem)],
      [{ content: 'II. VENDA DE PRODUTOS INDUSTRIALIZADOS (INDÚSTRIA)', styles: { fontStyle: 'bold' } }, ''],
      ['4. Venda de produtos industrializados com dispensa de emissão de documento fiscal', brl(0)], ['5. Venda de produtos industrializados com documento fiscal emitido', brl(0)],
      [{ content: '6. Total das receitas com venda de produtos industrializados (4 + 5)', styles: { fontStyle: 'bold' } }, brl(0)],
      [{ content: 'III. PRESTAÇÃO DE SERVIÇOS', styles: { fontStyle: 'bold' } }, ''],
      ['7. Receita com prestação de serviços com dispensa de emissão de documento fiscal', brl(0)], ['8. Receita com prestação de serviços com documento fiscal emitido', brl(sv)],
      [{ content: '9. Total das receitas com prestação de serviços (7 + 8)', styles: { fontStyle: 'bold' } }, brl(sv)],
      [{ content: '10. TOTAL GERAL DAS RECEITAS BRUTAS NO MÊS (3 + 6 + 9)', styles: { fontStyle: 'bold' } }, { content: brl(tot), styles: { fontStyle: 'bold' } }],
      ['', ''], ['Local e data: Barreiras-BA, ____/____/________', ''], ['Assinatura do empresário: ________________________________________', ''],
      [{ content: 'Anexar a este relatório os documentos fiscais de compras de mercadorias e de entradas, e as notas fiscais emitidas no mês.', styles: { fontSize: 6.8, textColor: [96, 114, 138] } }, ''],
    ], { 1: { halign: 'right', cellWidth: 38 } }, `receitas-brutas-${ano}-${String(mes).padStart(2, '0')}`, opcoes);
}
async function telaMei() {
  if (!pode('financeiro')) { app.innerHTML = '<p class="vazio">Acesso restrito ao Financeiro.</p>'; return; }
  const anoAtual = Number(hoje().slice(0, 4));
  app.innerHTML = `${abasFinanceiro('mei')}<div class="linha" style="align-items:flex-end"><div style="flex:0 1 160px"><label>Ano</label><select id="mAno"></select></div>
    ${ehAdmin() ? '<div style="flex:0 0 auto"><button class="btn" id="mCfg">✎ Teto e abertura</button></div>' : ''}</div><div id="mei"></div>`;
  let d;
  const carregar = async () => {
    const ano = Number($('#mAno').value || anoAtual);
    $('#mei').innerHTML = '<p class="vazio">Calculando…</p>';
    try { d = await ok(sb.rpc('mei_faturamento', { p_ano: ano })); } catch (err) { $('#mei').innerHTML = `<p class="vazio">${esc(err.message || err)}</p>`; return; }
    const teto = Number(d.teto), total = Number(d.total), pct = teto ? total / teto * 100 : 0, tol = r2(teto * 1.2);
    const ini = d.inicio, fim = `${ano}-12-31`, h = hoje(), corrente = ano === anoAtual;
    const dias = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;
    const decorridos = corrente ? Math.max(1, dias(ini, h)) : dias(ini, fim), totais = dias(ini, fim);
    const projecao = corrente && h >= ini ? total / decorridos * totais : null;
    const mesHoje = Number(h.slice(5, 7)), restantes = corrente ? 13 - mesHoje : 0;
    const falta = r2(teto - total);
    const cor = pct >= 100 ? '#7a1fa2' : pct >= 90 ? 'var(--red)' : pct >= 70 ? '#d98a00' : 'var(--green-d)';
    const abertura = d.abertura ? d.abertura.split('-').reverse().join('/') : null;
    const anoAbertura = d.abertura && Number(d.abertura.slice(0, 4)) === ano;
    const situacao = pct > 120 ? `<b>Passou mais de 20% do teto.</b> O desenquadramento do MEI vale desde ${anoAbertura ? 'a abertura' : 'o início do ano'}, com imposto do Simples sobre todo o faturamento do período. Fale com o contador já.`
      : pct > 100 ? `<b>Passou do teto, mas dentro da tolerância de 20% (até ${brl(tol)}).</b> O MEI segue até 31/12; paga-se o DAS complementar sobre o que passou e, a partir de 1º de janeiro, a empresa vira ME no Simples Nacional. Fale com o contador.`
      : pct >= 90 ? `<b>Muito perto do teto.</b> Falta ${brl(falta)}. Acima de ${brl(teto)} a empresa sai do MEI; acima de ${brl(tol)} (20% a mais), sai desde ${anoAbertura ? 'a abertura' : 'o início do ano'}.`
      : pct >= 70 ? `<b>Atenção:</b> já usou ${pct.toFixed(0)}% do teto. Acompanhe as vendas grandes e as licitações antes de fechar.`
      : `Dentro do teto.`;
    const linhas = d.meses.filter((m) => `${ano}-${String(m.mes).padStart(2, '0')}-31` >= ini.slice(0, 8) + '01' && (!corrente || m.mes <= mesHoje));
    let acum = 0;
    $('#mei').innerHTML = `<div class="card mei-card">
        <div class="mei-topo"><div><small>Faturado em ${ano}</small><strong style="color:${cor}">${brl(total)}</strong><small>de ${brl(teto)} (${pct.toFixed(1).replace('.', ',')}% do teto)</small></div>
          <div class="mei-falta"><small>${falta >= 0 ? 'Ainda pode faturar' : 'Passou do teto'}</small><strong>${brl(Math.abs(falta))}</strong>${corrente && falta > 0 && restantes ? `<small>≈ ${brl(falta / restantes)} por mês até dezembro</small>` : ''}</div></div>
        <div class="mei-barra"><span style="width:${Math.min(100, pct)}%;background:${cor}"></span></div>
        <p class="dica" style="margin:10px 0 0">${situacao}${projecao != null ? ` No ritmo atual, ${ano} fecha em <b>${brl(projecao)}</b> (${(projecao / teto * 100).toFixed(0)}% do teto)${projecao > teto && pct < 100 ? ': <b>⚠️ nesse ritmo passa do teto antes de 31/12</b>' : ''}.` : ''}</p>
        <p style="color:var(--muted);font-size:13px;margin:8px 0 0">${anoAbertura ? `${ano} é o ano da abertura do CNPJ (${abertura}): o teto é ${brl(d.teto_anual / 12)} por mês desde ${MESES_BR[Number(d.abertura.slice(5, 7)) - 1]}, ${brl(teto)} no ano. A partir de ${ano + 1}, ${brl(d.teto_anual)} por ano.` : `Teto do MEI: ${brl(d.teto_anual)} por ano.`}
          Contam as vendas confirmadas (sem bonificação e sem devolvidas) pela data da venda${abertura ? `, a partir de ${abertura}` : ''}, e as NFS-e de serviço.</p></div>
      <div class="tabela"><table><thead><tr><th>Mês</th><th class="esconde-cel">Vendas</th><th class="num esconde-cel">Revenda com NF-e</th><th class="num esconde-cel">Revenda sem NF</th><th class="num esconde-cel">Serviços (NFS-e)</th><th class="num">Total</th><th class="num esconde-cel">Acumulado</th><th></th></tr></thead><tbody>
        ${linhas.map((m) => { const t = Number(m.com_nf) + Number(m.sem_nf) + Number(m.servicos); acum += t;
          return `<tr><td>${MESES_BR[m.mes - 1]}</td><td class="esconde-cel">${m.vendas}</td><td class="num esconde-cel">${brl(m.com_nf)}</td><td class="num esconde-cel">${brl(m.sem_nf)}</td><td class="num esconde-cel">${brl(m.servicos)}</td><td class="num"><b>${brl(t)}</b></td><td class="num esconde-cel">${brl(acum)}</td>
            <td><button class="btn" data-rel="${m.mes}" title="Relatório mensal das receitas brutas (PDF)">📄 Relatório</button></td></tr>`; }).join('') || '<tr><td colspan="8" class="vazio">Sem meses neste ano (antes da abertura do CNPJ).</td></tr>'}
      </tbody></table></div>
      <div class="card"><b>📋 Declaração anual do MEI (DASN-SIMEI) de ${ano}</b> <small style="color:var(--muted)">· entregar até 31/05/${ano + 1}</small>
        <div class="mei-dasn"><span>Receita bruta total<strong>${brl(total)}</strong></span><span>Comércio e indústria (revenda)<strong>${brl(d.meses.reduce((s, m) => s + Number(m.com_nf) + Number(m.sem_nf), 0))}</strong></span><span>Prestação de serviços<strong>${brl(d.meses.reduce((s, m) => s + Number(m.servicos), 0))}</strong></span></div>
        <button class="btn" id="mAnual">📄 Resumo do ano (PDF)</button>
        <p class="dica" style="margin:8px 0 0">O <b>relatório mensal das receitas brutas</b> é obrigatório para o MEI: preencha até o dia 20 do mês seguinte e guarde junto com as notas de compra e de venda. Os valores são os do sistema; confira com o contador antes de declarar.</p></div>`;
    $$('[data-rel]').forEach((b) => (b.onclick = () => relatorioMensal(Number(b.dataset.rel)).catch(falhou)));
    $('#mAnual').onclick = () => resumoAnual().catch(falhou);
  };
  const relatorioMensal = (mes) => pdfReceitasMes(d, mes);
  const resumoAnual = async () => {
    const ano = d.ano; let acum = 0;
    const corpo = d.meses.filter((m) => Number(m.com_nf) + Number(m.sem_nf) + Number(m.servicos) > 0).map((m) => { const t = Number(m.com_nf) + Number(m.sem_nf) + Number(m.servicos); acum += t;
      return [MESES_BR[m.mes - 1], brl(m.com_nf), brl(m.sem_nf), brl(m.servicos), brl(t), brl(acum)]; });
    const rev = d.meses.reduce((s, m) => s + Number(m.com_nf) + Number(m.sem_nf), 0), sv = d.meses.reduce((s, m) => s + Number(m.servicos), 0);
    await pdfTabela('Faturamento do MEI', `Ano ${ano}`, [['Receita bruta total', brl(d.total)], ['Comércio e indústria', brl(rev)], ['Serviços', brl(sv)], ['Teto do ano', brl(d.teto)]],
      ['Mês', 'Revenda com NF-e', 'Revenda sem NF', 'Serviços (NFS-e)', 'Total do mês', 'Acumulado'], corpo,
      { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right', fontStyle: 'bold' }, 5: { halign: 'right' } }, `faturamento-mei-${ano}`);
  };
  const anos = async () => {
    const c = await ok(sb.from('company_settings').select('mei_config').eq('id', 1).single());
    const ab = c.mei_config?.abertura ? Number(c.mei_config.abertura.slice(0, 4)) : anoAtual;
    const lista = []; for (let a = anoAtual; a >= Math.min(ab, anoAtual); a--) lista.push(a);
    $('#mAno').innerHTML = lista.map((a) => `<option>${a}</option>`).join('');
    return c.mei_config || {};
  };
  let cfg = await anos();
  $('#mAno').onchange = carregar;
  if ($('#mCfg')) $('#mCfg').onclick = async () => {
    const r = await dialogo(`<h2 style="margin-top:0">Teto do MEI</h2>
      <label>Teto anual (R$)</label><input id="cTeto" type="number" step="0.01" value="${Number(cfg.teto_anual || 81000)}">
      <label>Data de abertura do CNPJ</label><input id="cAb" type="date" value="${esc(cfg.abertura || '')}">
      <p class="dica" style="margin:8px 0 0">No ano da abertura, o teto é proporcional: teto anual ÷ 12 × meses desde o mês da abertura (o mês da abertura conta inteiro). Só mude o teto se a lei mudar.</p>`,
      'Salvar', () => ({ teto_anual: Number($('#cTeto').value), abertura: $('#cAb').value || null }));
    if (!r) return;
    if (!(r.teto_anual > 0)) return aviso('Informe o teto anual.', true);
    try { await ok(sb.from('company_settings').update({ mei_config: { ...cfg, ...r } }).eq('id', 1)); cfg = await anos(); aviso('Teto do MEI salvo.'); carregar(); } catch (err) { falhou(err); }
  };
  carregar();
}
async function telaComissoes() {
  if (!ehAdmin()) { app.innerHTML = '<p class="vazio">Acesso restrito ao administrador.</p>'; return; }
  const mesAtual = hoje().slice(0, 7);
  const venc0 = (m) => { const [y, mm] = m.split('-').map(Number); return new Date(y, mm, 5).toLocaleDateString('sv-SE'); };
  app.innerHTML = `${abasFinanceiro('comissoes')}<div class="linha"><div style="flex:0 1 200px"><label>Mês</label><input id="mes" type="month" value="${mesAtual}"></div>
    <div style="flex:0 1 200px"><label>Vencimento das comissões</label><input id="venc" type="date" value="${venc0(mesAtual)}"></div></div>
    <p class="dica" style="margin-top:6px">Comissão = total das vendas <b>pagas</b> no mês (data do recebimento) × percentual do vendedor (definido em <a href="#/admin/usuarios">Admin › Usuários e acessos</a>). Vendas a receber e de bonificação não entram. <b>Lançar em despesas</b> cria uma conta em aberto em <a href="#/financeiro/despesas">Despesas (a pagar)</a>.</p>
    <div id="com"></div>`;
  const carregar = async () => {
    const m = $('#mes').value || mesAtual; const [a, b] = mesRange(m);
    const nomeMes = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    $('#venc').value = venc0(m);
    const [vs, ps, lanc] = await Promise.all([
      ok(sb.from('sales').select('id,total,employee_id,employee_name').eq('status', 'confirmada').eq('bonificacao', false).eq('payment_status', 'recebido').gte('received_at', a).lte('received_at', b).limit(10000)),
      ok(sb.from('profiles').select('id,full_name,comissao_pct,role').order('created_at')),
      ok(sb.from('expenses').select('id,comissao_ref,status,amount').like('comissao_ref', m + ':%')),
    ]);
    // Agrupa por vendedor (employee_id). Venda antiga sem vendedor cadastrado fica numa linha à parte, sem lançamento.
    const grupos = {};
    vs.forEach((v) => {
      const k = v.employee_id || 'sem:' + (v.employee_name || '—');
      grupos[k] = grupos[k] || { id: v.employee_id, nome: v.employee_name || '—', n: 0, t: 0 };
      grupos[k].n++; grupos[k].t += Number(v.total);
    });
    const linhas = Object.entries(grupos).map(([k, g]) => {
      const p = ps.find((x) => x.id === g.id);
      const nome = p ? p.full_name : g.nome;
      const pct = p && p.comissao_pct != null ? Number(p.comissao_pct) : null;
      const valor = pct == null ? 0 : r2(g.t * pct / 100);
      const jaLancada = g.id ? lanc.find((e) => e.comissao_ref === `${m}:${g.id}`) : null;
      return { k, id: g.id, nome, n: g.n, t: r2(g.t), pct, valor, jaLancada };
    }).sort((x, y) => y.t - x.t);
    const totalComissao = r2(linhas.reduce((s, l) => s + l.valor, 0));
    const porId = Object.fromEntries(linhas.map((l) => [l.k, l]));
    $('#com').innerHTML = `<div class="grade" style="margin-top:12px"><div class="kpi"><small>Comissões do mês (${nomeMes})</small><strong>${brl(totalComissao)}</strong></div></div>
      <div class="tabela" style="margin-top:12px"><table><thead><tr><th>Vendedor</th><th class="num">Vendas</th><th class="num">Vendido</th><th class="num">%</th><th class="num">Comissão</th><th>Situação</th></tr></thead><tbody>
      ${linhas.map((l) => `<tr><td>${esc(l.nome)}</td><td class="num">${l.n}</td><td class="num">${brl(l.t)}</td><td class="num">${l.pct == null ? '—' : l.pct.toLocaleString('pt-BR') + '%'}</td><td class="num"><b>${brl(l.valor)}</b></td><td>${
        !l.id ? '<small style="color:var(--muted)">venda sem vendedor cadastrado: não lança</small>'
        : l.pct == null ? '<small style="color:var(--muted)">sem percentual: defina em Usuários e acessos</small>'
        : l.jaLancada ? `<span class="selo ${l.jaLancada.status === 'pago' ? 'recebido' : 'aberto'}">${l.jaLancada.status === 'pago' ? 'paga' : 'lançada em despesas'}</span>`
        : l.valor <= 0 ? '<small style="color:var(--muted)">nada a lançar</small>'
        : `<button class="btn pri" data-lancar="${esc(l.k)}" style="padding:5px 10px;font-size:13px">Lançar em despesas</button>`}</td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Sem vendas confirmadas no mês.</td></tr>'}</tbody></table></div>`;
    $$('[data-lancar]').forEach((btn) => (btn.onclick = async () => {
      const l = porId[btn.dataset.lancar]; const venc = $('#venc').value;
      if (!venc) return aviso('Informe o vencimento.', true);
      if (!await confirmar(`Lançar ${brl(l.valor)} de comissão de ${l.nome} em Despesas (a pagar), com vencimento em ${dataBR(venc)}?`)) return;
      try {
        await ok(sb.from('expenses').insert({ description: `Comissão ${l.nome} · ${nomeMes}`, category: 'Salários e comissões', supplier: null, amount: l.valor,
          original_due_date: venc, due_date: venc, business_day: false, status: 'aberto', paid_at: null, payment_method: null,
          notes: `Comissão de ${nomeMes}: ${l.n} ${l.n === 1 ? 'venda' : 'vendas'}, ${brl(l.t)} vendidos a ${l.pct}%`, created_by: S.perfil.full_name, comissao_ref: `${m}:${l.id}` }));
        aviso('Comissão lançada em despesas.'); await carregar();
      } catch (err) { falhou(err); }
    }));
  };
  $('#mes').onchange = carregar; carregar().catch(falhou);
}
// ---------- Licitações (busca nacional no PNCP) ----------
// A coleta roda no GitHub às 10h e às 15h (workflow "Licitações") e grava em public.licitacoes; aqui a equipe filtra e marca.
// Ordem: estados prioritários do Admin primeiro (padrão PB, BA, PI, TO, DF, MG), depois o resto do Brasil; dentro, o prazo que vence antes.
const ESFERAS_LIC = { F: 'Federal', E: 'Estadual', M: 'Municipal', D: 'Distrital' };
const STATUS_LIC = { nova: ['nova', ''], interesse: ['⭐ interesse', 'aberto'], participando: ['✅ participando', 'recebido'], descartada: ['descartada', 'vencido'] };
const UFS_BR = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
const UFS_PRIORIDADE_PADRAO = ['PB', 'BA', 'PI', 'TO', 'DF', 'MG'];
const dataHoraBR = (v) => (v ? `${dataBR(v)} ${String(v).slice(11, 16)}` : '');
function prazoLic(enc) {
  if (!enc) return { txt: 'prazo não informado', cls: '', dias: 9999 };
  const ms = new Date(String(enc).slice(0, 19)) - new Date(); const dias = Math.floor(ms / 864e5);
  if (ms < 0) return { txt: 'encerrada', cls: 'vencido', dias: -1 };
  const hora = String(enc).slice(11, 16);
  if (String(enc).slice(0, 10) === hoje()) return { txt: `encerra hoje às ${hora}`, cls: 'vencido', dias: 0 };
  return { txt: `encerra em ${dias + 1} ${dias + 1 === 1 ? 'dia' : 'dias'} (${dataBR(enc)} ${hora})`, cls: dias < 2 ? 'vencido' : dias < 7 ? 'aberto' : 'recebido', dias: dias + 1 };
}
const PORTAIS_LIC = [[/comprasnet|compras\.gov/i, 'Compras.gov.br'], [/bll\.org|bllcompras/i, 'BLL'], [/licitanet/i, 'Licitanet'], [/portaldecompraspublicas/i, 'Portal de Compras Públicas'],
  [/bnc\.org|bnccompras/i, 'BNC'], [/licitacoes-e|bb\.com/i, 'Licitações-e (BB)'], [/licitamais/i, 'Licita Mais Brasil'], [/bbmnet/i, 'BBMNET'], [/compras\.mg|portaldecompras\.mg/i, 'Compras MG'], [/comprasnet\.ba|saeb\.ba/i, 'Compras BA'],
  [/licitardigital/i, 'Licitar Digital'], [/comprasbr/i, 'ComprasBR'], [/bolsanacional/i, 'BNC'], [/compraspublicas|portaldecompras/i, 'Portal de Compras Públicas']];
// Chat do pregão: plataformas cuja sala pública dá para ler sem login (função chat-licitacoes, script 52).
const CHAT_PLAT = [[/portaldecompraspublicas\.com\.br\/processos\//i, 'Portal de Compras Públicas', 1], [/bllcompras\.com\/(Process\/ProcessView|BatchList)/i, 'BLL', 1],
  [/bnccompras\.com\/(Process\/ProcessView|BatchList)/i, 'BNC', 1], [/licitanet\.com\.br\/(sessao|sala-disputa)\/\d+/i, 'Licitanet', 1], [/comprasnet|compras\.gov\.br|cnetmobile/i, 'Compras.gov.br', 0]];
const platChat = (u) => { const p = CHAT_PLAT.find(([r]) => r.test(u || '')); return p ? { nome: p[1], ok: !!p[2] } : null; };
const platChatTxt = (u) => { const p = platChat(u); return !u ? 'Sem link da plataforma: cole o endereço do processo.' : !p ? '⚠️ Plataforma não reconhecida: o monitor lê Portal de Compras Públicas, BLL, BNC e Licitanet.' : !p.ok ? `⚠️ ${p.nome}: a sala pública pede captcha, então o sistema não consegue ler. Acompanhe por lá.` : `Plataforma: <b>${p.nome}</b>. Lê a cada 5 min, de segunda a sábado, das 7h às 20h.`; };
// Palavras-chave do chat (company_settings.licitacoes_chat.destaques; prioridades por palavra; aviso "todas", "palavras" ou "urgentes"). Só o administrador edita.
const PALAVRAS_CHAT_PADRAO = ['HIGIVARO', '69.959.700', '69959700'];
let cfgChatCache = null;
async function cfgChat(forcar) { if (!cfgChatCache || forcar) cfgChatCache = (await ok(sb.from('company_settings').select('licitacoes_chat').eq('id', 1).single())).licitacoes_chat || {}; return cfgChatCache; }
const palavrasChat = (c) => (c?.destaques?.length ? c.destaques : PALAVRAS_CHAT_PADRAO);
// Prioridade de cada palavra-chave (company_settings.licitacoes_chat.prioridades; sem prioridade = importante).
const PRIO_CHAT = { urgente: { n: 3, ic: '🔴', rot: 'Urgente' }, alta: { n: 2, ic: '🟠', rot: 'Importante' }, normal: { n: 1, ic: '🔵', rot: 'Atenção' } };
const prioChat = (cfg, p) => cfg?.prioridades?.[p] || 'alta';
const analisaChat = (txt, cfg) => { const t = semAcento(txt), palavras = palavrasChat(cfg).filter((p) => t.includes(semAcento(p))); const prio = palavras.map((p) => prioChat(cfg, p)).sort((a, b) => PRIO_CHAT[b].n - PRIO_CHAT[a].n)[0] || null; return { palavras, prio }; };
const msgChatHtml = (x, cfg, topo = '') => { const c = analisaChat(x.mensagem, cfg), P = c.prio && PRIO_CHAT[c.prio]; return `<div class="lic-msg${P ? ' prio-' + c.prio : ''}"><small>${topo}${horaBA(x.enviada_em)}${x.autor ? ' · <b>' + esc(x.autor) + '</b>' : ''}${x.item ? ' · ' + esc(x.item) : ''}${P ? ` · <b>${P.ic} ${P.rot}: ${esc(c.palavras.join(', '))}</b>` : ''}</small><div>${esc(x.mensagem)}</div></div>`; };
// ---------- notificações no navegador e no celular (Web Push, script 53; service worker sw.js) ----------
const pushSuporte = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const ehIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const appInstalado = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const b64u = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((t.length + 3) % 4)), (c) => c.charCodeAt(0));
const nomeAparelho = () => { const u = navigator.userAgent; return `${/iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows' : /Mac/.test(u) ? 'Mac' : 'Outro'} · ${/Edg\//.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /SamsungBrowser/.test(u) ? 'Samsung' : /Firefox/.test(u) ? 'Firefox' : /Chrome/.test(u) ? 'Chrome' : /Safari/.test(u) ? 'Safari' : 'navegador'}${appInstalado() ? ' (app)' : ''}`; };
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => {
    const d = e.data || {};
    if (d.tipo === 'push') popupAviso(d);
    if (d.tipo === 'abrir' && d.url) { const h = String(d.url).split('#')[1]; if (h) location.hash = '#' + h; }
  });
}
// Aviso dentro da tela (pop-up), quando chega notificação com o sistema aberto.
function popupAviso(d) {
  let caixa = $('#popups'); if (!caixa) { caixa = document.createElement('div'); caixa.id = 'popups'; document.body.appendChild(caixa); }
  const el = document.createElement('div'); el.className = 'popup-aviso' + (String(d.titulo).startsWith('🔴') ? ' urgente' : /^(⚠️|🟠)/.test(String(d.titulo)) ? ' alerta' : '');
  el.innerHTML = `<b>${esc(d.titulo || 'Sistema HIGIVARO')}</b><div>${esc(d.corpo || '')}</div><span><button class="btn azul" data-a="ver">Ver</button> <button class="btn" data-a="x">Fechar</button></span>`;
  const fechar = () => el.remove();
  $('[data-a="x"]', el).onclick = fechar;
  $('[data-a="ver"]', el).onclick = () => { const h = String(d.url || '').split('#')[1]; if (h) location.hash = '#' + h; fechar(); };
  caixa.prepend(el); setTimeout(fechar, 60000);
}
async function regPush() { await navigator.serviceWorker.register('sw.js'); return navigator.serviceWorker.ready; }
async function estadoPush() {
  if (!pushSuporte()) return { st: ehIOS() && !appInstalado() ? 'iphone' : 'sem' };
  if (Notification.permission === 'denied') return { st: 'bloqueado' };
  const reg = await navigator.serviceWorker.getRegistration(); const sub = reg && (await reg.pushManager.getSubscription());
  if (!sub || Notification.permission !== 'granted') return { st: 'desligado' };
  const salvo = await sb.from('push_inscricoes').select('id').eq('endpoint', sub.endpoint).maybeSingle();
  return { st: salvo.data ? 'ligado' : 'desligado', sub };
}
async function ativarPush() {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('O navegador não deixou mostrar notificações. Libere nas configurações do site e tente de novo.');
  const chave = (await ok(sb.from('company_settings').select('push_publica').eq('id', 1).single())).push_publica;
  if (!chave) throw new Error('As chaves de notificação ainda estão sendo criadas. Tente de novo em alguns minutos.');
  const reg = await regPush(); let sub = await reg.pushManager.getSubscription();
  const nova = () => reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(chave) });
  try { sub = sub || (await nova()); } catch { if (sub) await sub.unsubscribe(); sub = await nova(); }
  const j = sub.toJSON();
  await sb.from('push_inscricoes').delete().eq('endpoint', j.endpoint);
  await ok(sb.from('push_inscricoes').insert({ user_id: S.user.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, aparelho: nomeAparelho() }));
}
async function desativarPush() {
  const reg = await navigator.serviceWorker.getRegistration(); const sub = reg && (await reg.pushManager.getSubscription());
  if (sub) { await sb.from('push_inscricoes').delete().eq('endpoint', sub.endpoint); await sub.unsubscribe(); }
}
async function testePush() {
  const { data, error } = await sb.functions.invoke('chat-licitacoes', { body: { acao: 'teste_push' } });
  if (error) { const d = await error.context?.json?.().catch(() => null); throw new Error(d?.motivo || error.message); }
  if (!data?.ok) throw new Error('a notificação de teste não saiu (' + (data?.motivo || 'sem resposta') + ')');
}
// Caixa "Notificações neste aparelho" (Monitoramento de chat).
async function caixaPush(el, onde = 'chat') {
  if (!el) return;
  let e; try { e = await estadoPush(); } catch { e = { st: 'desligado' }; }
  const txt = { iphone: 'No iPhone: abra o sistema no Safari, toque em <b>Compartilhar › Adicionar à Tela de Início</b>, abra o HIGIVARO pelo ícone e ative aqui.',
    sem: 'Este navegador não recebe notificações. Use o Chrome, o Edge, o Safari (iPhone com o app na tela de início) ou o Firefox.',
    bloqueado: 'As notificações estão <b>bloqueadas</b> neste navegador. Toque no cadeado ao lado do endereço, libere "Notificações" e volte aqui.',
    desligado: 'Aviso na tela, mesmo com o sistema fechado: prazo das licitações, chat dos pregões, vendas atrasadas, contas do dia, certidões, estoque e validade.',
    ligado: onde === 'chat' ? '✅ <b>Ativas neste aparelho.</b> Os avisos do chat seguem a regra das palavras-chave abaixo.' : '✅ <b>Ativas neste aparelho.</b>' }[e.st];
  el.innerHTML = `<div class="card lic-palavras"><div><b>📱 Notificações neste aparelho</b><div class="dica" style="margin:6px 0 0">${txt}</div></div>
    <span class="lic-push-bt">${e.st === 'desligado' ? '<button class="btn azul" id="pAtivar">🔔 Ativar</button>' : ''}${e.st === 'ligado' ? '<button class="btn" id="pTeste">Enviar teste</button> <button class="btn" id="pDesl">Desativar</button>' : ''}</span></div>`;
  const acao = (id, fn, msg) => { if ($(id)) $(id).onclick = async () => { try { await fn(); if (msg) aviso(msg); } catch (err) { aviso(err.message || String(err), true); } caixaPush(el, onde); }; };
  acao('#pAtivar', async () => { await ativarPush(); await testePush().catch(() => {}); }, 'Notificações ativadas neste aparelho. Mandei um aviso de teste.');
  acao('#pTeste', testePush, 'Aviso de teste enviado. Deve aparecer em alguns segundos.');
  acao('#pDesl', desativarPush, 'Notificações desativadas neste aparelho.');
}
const horaBA = (v) => (v ? new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Bahia', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '') : '');
// ===== Leitor de edital (fase 1, sem IA) =====
const edNrm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ');
// Itens do catálogo de documentos: [chave, nome, grupo, regex no texto normalizado, tipos da Documentação que atendem]
const ED_DOCS = [
  ['ccmei', 'CCMEI / ato constitutivo (contrato social)', 'Habilitação jurídica', /(ccmei|condicao de microempreendedor individual|ato constitutivo|contrato social|estatuto social|requerimento de empresario)/, ['ccmei']],
  ['cnpj', 'Inscrição no CNPJ (Cartão CNPJ)', 'Fiscal, social e trabalhista', /(cadastro nacional d[ae] pessoas? juridicas?|inscricao no cnpj|cartao (do )?cnpj|situacao cadastral)/, ['cartao_cnpj']],
  ['insc', 'Inscrição estadual ou municipal (cadastro de contribuinte)', 'Fiscal, social e trabalhista', /cadastro de contribuintes? (estadual|municipal|distrital)/, ['boletim_economico']],
  ['cnd_federal', 'Regularidade federal (Receita/PGFN)', 'Fiscal, social e trabalhista', /(fazenda federal|tributos federais|divida ativa da uniao|receita federal do brasil e|procuradoria-geral da fazenda nacional|\bpgfn\b|creditos tributarios federais)/, ['cnd_federal']],
  ['cnd_estadual', 'Regularidade estadual', 'Fiscal, social e trabalhista', /(fazenda estadual|fazenda (publica )?do estado|tributos estaduais|debitos estaduais|regularidade (fiscal )?(perante|com|junto a) a fazenda estadual)/, ['cnd_estadual']],
  ['cnd_municipal', 'Regularidade municipal', 'Fiscal, social e trabalhista', /(fazenda municipal|tributos municipais|debitos municipais|fazenda (publica )?do municipio)/, ['cnd_municipal']],
  ['fgts', 'Regularidade do FGTS (CRF)', 'Fiscal, social e trabalhista', /(\bfgts\b|fundo de garantia (do|por) tempo de servico)/, ['crf_fgts']],
  ['cndt', 'Débitos trabalhistas (CNDT)', 'Fiscal, social e trabalhista', /(\bcndt\b|debitos trabalhistas|justica do trabalho)/, ['cndt']],
  ['falencia', 'Certidão de falência / recuperação judicial', 'Econômico-financeira', /(certidao negativa de falencia|falencia (e|ou) (de )?recuperacao judicial|pedidos? de falencia)/, ['falencia']],
  ['balanco', 'Balanço patrimonial e demonstrações contábeis', 'Econômico-financeira', /balanco patrimonial/, []],
  ['indices', 'Índices contábeis (LG, SG, LC)', 'Econômico-financeira', /(liquidez geral|solvencia geral|liquidez corrente)/, []],
  ['pl', 'Capital social ou patrimônio líquido mínimo', 'Econômico-financeira', /(patrimonio liquido minimo|capital social minimo|capital minimo|patrimonio liquido (de|igual|nao inferior))/, []],
  ['atestado', 'Atestado de capacidade técnica', 'Técnica', /atestados? de capacidade tecnica|atestados? de (aptidao|desempenho)/, []],
  ['alvara_sanit', 'Alvará / licença sanitária', 'Técnica', /(alvara sanitario|licenca sanitaria|licenca de funcionamento (sanitaria|expedida pela vigilancia)|alvara (de funcionamento )?(da|expedido pela) vigilancia sanitaria)/, []],
  ['alvara', 'Alvará de funcionamento', 'Técnica', /alvara de (funcionamento|localizacao)/, []],
  ['afe', 'AFE da Anvisa (autorização de funcionamento)', 'Técnica', /(autorizacao de funcionamento( de empresa)?( \(afe\))? (expedida|emitida|concedida) pela (anvisa|agencia)|\bafe\b)/, []],
  ['anvisa', 'Registro / notificação Anvisa dos produtos', 'Produtos', /(registro (do produto |dos produtos )?(no|na|junto ao|junto a|perante a) (ministerio da saude|anvisa)|notificad[oa]s? (na|junto a|pela) anvisa|registro na anvisa)/, []],
  ['fispq', 'FISPQ / FDS', 'Produtos', /(\bfispq\b|ficha de informacoes de seguranca|ficha com dados de seguranca|\bfds\b)/, []],
  ['amostra', 'Amostra', 'Produtos', /(apresenta\w* (de |da |das |a |as )?amostras?|amostras? (do|dos|de|da) (produto|item|ite)|exig\w* (de |a )?amostras?|envio (de |das )?amostras?)/, []],
  ['catalogo', 'Catálogo, folder ou ficha técnica', 'Produtos', /(catalogos?(?! de (servicos?|materia))|folders?|fichas? tecnicas?|prospectos?)/, []],
  ['visita', 'Visita técnica', 'Técnica', /visita tecnica/, []],
  ['sancoes', 'Consulta de sanções (CEIS, CNEP, TCU, CNJ)', 'Consultas do pregoeiro', /(\bceis\b|\bcnep\b|licitantes inidoneos|improbidade administrativa)/, ['tcu_consolidada', 'ceis_cnep', 'tcu_inidoneos', 'improbidade']],
  ['sicaf', 'SICAF (cadastro que substitui documentos)', 'Consultas do pregoeiro', /\bsicaf\b/, []],
  ['garantia', 'Garantia da proposta', 'Econômico-financeira', /garantia (de|da) proposta/, []],
];
const ED_DECL = [['Menor de idade (art. 7º, XXXIII)', /(menores? de (16|18|dezesseis|dezoito)|art(igo)?\.? ?7[ºo°]?,? (inciso )?xxxiii)/], ['Enquadramento ME/EPP', /(enquadramento como (microempresa|me)|condicao de microempresa|beneficios da lei complementar n?[º°.]? ?123)/],
  ['Cumpre os requisitos de habilitação', /cumpre (plenamente )?os requisitos de habilitacao/], ['Inexistência de fato impeditivo', /(inexistencia de fatos? (superveniente|impeditivo)|fatos? impeditivos?)/],
  ['Reserva de cargos para PcD / reabilitados', /(reserva de cargos|pessoa(s)? com deficiencia|reabilitado)/], ['Trabalho degradante / forçado', /(trabalho (forcado|degradante|escravo)|condicao analoga)/],
  ['Proposta compatível com o mercado / custos', /(proposta economica compreende|integralidade dos custos)/], ['Elaboração independente da proposta', /elaboracao independente de proposta/]];
// Linhas de todos os arquivos com página e item (número de cláusula mais próximo acima).
function edLinhas(docs) {
  const out = [];
  for (const d of docs) { let item = '', al = '';
    d.paginas.forEach((ls, k) => ls.forEach((t) => { const m0 = t.match(/^\s*(\d{1,2}(?:\.\d{1,3}){0,5})([.)])?\s+([A-Za-zÀ-ú(“"].{0,3})/), m = m0 && (m0[1].includes('.') || m0[2] || /^[A-ZÀ-Ú]{3}/.test(m0[3])) ? m0 : null, ma = t.match(/^\s*([a-z]{1,2}(?:\.\d)?)\)\s/);
      if (m && m[1].length <= 14) { const top = Number(item.split(/[.,]/)[0]); if (!m[1].includes('.') && item.includes('.') && Number(m[1]) < top) item = item.split(',')[0] + ', nº ' + m[1]; else item = m[1]; al = ''; } else if (ma) al = ma[1];
      out.push({ doc: d.nome, pg: k + 1, item: item + (al ? ', alínea ' + al : ''), t, n: edNrm(t) }); }));
  }
  return out;
}
const edTrecho = (L, i, n = 2) => L.slice(i, i + 1 + n).filter((x) => x.doc === L[i].doc).map((x) => x.t).join(' ').slice(0, 360);
// Faixas de habilitação: do título "... HABILITAÇÃO ..." até o próximo título de 1º nível sem habilitação.
function edZonaHab(L) {
  const z = new Uint8Array(L.length); let dentro = 0, nivel = 0;
  for (let i = 0; i < L.length; i++) {
    const t = L[i].t, n = L[i].n, curto = t.length < 95;
    const tit = t.match(/^\s*(\d{1,2}(?:\.\d{1,3})*)\.?\s+(.*)$/), titHab = curto && /habilita/.test(n) && (t === t.toUpperCase() || (tit && /^(da|das|do|dos|fase|exigencias|documentos|relativos)?\s*\S*\s*habilita/.test(edNrm(tit[2]))));
    if (titHab) { dentro = 260; nivel = tit ? tit[1].split('.').length : 1; }
    else if (dentro && tit && curto && tit[1].split('.').length <= Math.max(1, nivel - 0) && tit[2] === tit[2].toUpperCase() && /[A-Z]{4}/.test(tit[2]) && !/habilita/.test(n)) dentro = 0;
    if (dentro) { z[i] = 1; dentro--; }
  }
  return z;
}
function edAnalisar(docs, atuais, dataDisputa) {
  const L = edLinhas(docs), z = edZonaHab(L), texto = L.reduce((s, x) => s + x.t.length, 0), pags = docs.reduce((s, d) => s + d.paginas.length, 0);
  const achar = (re) => { const v = []; for (let i = 0; i < L.length; i++) { const jun = L[i].n + ' ' + (L[i + 1]?.doc === L[i].doc ? L[i + 1].n : ''); if (re.test(L[i].n) || (re.test(jun) && !re.test(L[i + 1]?.n || ''))) v.push(i); } return v; };
  const docsAch = [];
  for (const [k, nome, grupo, re, tipos] of ED_DOCS) {
    const v = achar(re); if (!v.length) continue;
    const vh = v.filter((i) => z[i]); const i = (vh.length ? vh : v)[0];
    let st = 'conferir', venc = null;
    if (tipos.length) {
      const ds = (atuais || []).filter((d) => (d.titular || 'pj') === 'pj' && tipos.includes(d.tipo));
      const val = ds.filter((d) => !d.validade || d.validade >= hoje()).sort((a, b) => String(b.validade || '9999').localeCompare(String(a.validade || '9999')))[0];
      if (!val) st = 'falta'; else { venc = val.validade; st = dataDisputa && val.validade && val.validade < dataDisputa ? 'vence' : 'ok'; }
    }
    docsAch.push({ k, nome, grupo, hab: vh.length > 0, vezes: v.length, st, venc, loc: { doc: L[i].doc, pg: L[i].pg, item: L[i].item }, trecho: edTrecho(L, i) });
  }
  const decl = ED_DECL.map(([nome, re]) => { const v = achar(re); return v.length ? { nome, loc: { doc: L[v[0]].doc, pg: L[v[0]].pg, item: L[v[0]].item }, trecho: edTrecho(L, v[0]) } : null; }).filter(Boolean);
  // Fatos do processo
  const fato = (nome, reLinha, reValor, n = 2) => { for (let i = 0; i < L.length; i++) if (reLinha.test(L[i].n)) { const jun = L.slice(i, i + 1 + n).filter((x) => x.doc === L[i].doc).map((x) => x.n).join(' '); const m = jun.match(reValor); if (m) return { nome, valor: m, loc: { doc: L[i].doc, pg: L[i].pg, item: L[i].item }, trecho: edTrecho(L, i, n) }; } return null; };
  const DIAS = /(\d{1,3})\s*(\([a-z ]+\))?\s*(dias?( uteis| corridos| consecutivos)?|horas)/;
  const fatos = [
    fato('Impugnação', /impugna/, DIAS), fato('Pedido de esclarecimento', /esclarecimento/, DIAS),
    fato('Validade da proposta', /validade (da|das|de) propostas?|propostas? (tera|terao) validade|prazo de validade/, DIAS),
    fato('Prazo de entrega', /prazo (maximo )?(de|para) (a )?entrega|entregues? no prazo|prazo de fornecimento/, DIAS),
    fato('Critério de julgamento', /criterio de julgamento|menor preco/, /menor preco( (por|do)? ?(item|lote|grupo|global|unitario))?|maior desconto( (por|do)? ?(item|lote|grupo|global))?/, 1),
    fato('Modo de disputa', /modo de disputa/, /(aberto e fechado|fechado e aberto|aberto|fechado)/, 1),
    fato('Exclusivo para ME/EPP', /exclusiv[ao]s?/, /(microempresas?|me\/epp|me e epp|me\/epp\/mei)/, 1),
    fato('Data da sessão (no edital)', /(inicio (da |de )?sessao|sessao de disputa|abertura (das propostas|da sessao)|data da sessao|data da abertura|sessao publica (sera|ocorrera|tera)|data e hora)/, /(?:(\d{1,2}) ?h ?(\d{2})\D{0,15})?(\d{1,2})[/.](\d{1,2})[/.](20\d{2})(?:\D{0,25}?(\d{1,2}) ?(?:h|:) ?(\d{2}))?/, 0),
    fato('Registro de preços', /registro de precos/, /registro de precos/, 0),
    fato('MEI e o balanço', /balanco|demonstracoes contabeis/, /(dispens\w*|nao (sera|serao) exigid\w*).{0,160}(microempreendedor|\bmei\b)|(microempreendedor|\bmei\b).{0,160}(dispens\w*|nao (sera|serao) exigid\w*)/, 3),
  ].filter(Boolean).map((f) => ({ ...f, ...(f.nome === 'Data da sessão (no edital)' ? (() => { const v = f.valor, h = v[6] || v[1], mi = v[7] || v[2], iso = `${v[5]}-${v[4].padStart(2, '0')}-${v[3].padStart(2, '0')}`; return { data: iso + (h ? 'T' + h.padStart(2, '0') + ':' + mi : ''), dataTxt: dataBR(iso) + (h ? ' às ' + h.padStart(2, '0') + 'h' + mi : '') }; })() : {}), valor: f.nome === 'Data da sessão (no edital)' ? '' : f.nome === 'Exclusivo para ME/EPP' ? 'Sim (confira: pode valer só para parte dos itens)' : f.nome === 'Registro de preços' ? 'Sim' : f.nome === 'MEI e o balanço' ? 'O edital fala em dispensa para MEI: confira o trecho' : f.valor[0] }));
  return { docs: docsAch, decl, fatos, linhas: L, escaneado: texto / Math.max(1, pags) < 120, pags };
}
// Busca no edital: linhas (com a vizinha) que têm todas as palavras.
const ED_PARA = new Set('a o as os de da do das dos e em no na nos nas um uma para por com que se ao aos qual quais como sobre edital'.split(' '));
function edBuscar(L, q) {
  const ws = edNrm(q).replace(/[^a-z0-9/ ]/g, ' ').split(' ').filter((w) => w.length >= 3 && !ED_PARA.has(w)).map((w) => w.replace(/s$/, '')).map((w) => (w.length > 6 ? w.slice(0, -1) : w));
  if (!ws.length) return { ws, res: [], total: 0 };
  const frase = edNrm(q).replace(/[^a-z0-9]/g, '');
  const res = [];
  for (let i = 0; i < L.length; i++) {
    const jun = L.slice(i, i + 3).filter((x) => x.doc === L[i].doc).map((x) => x.n).join(' '), junC = jun.replace(/ /g, ''), tem = (w) => jun.includes(w);
    if (ws.every(tem) && ws.some((w) => L[i].n.includes(w))) {
      const pos = ws.map((w) => jun.indexOf(w)), junto = pos.every((p) => p >= 0) && Math.max(...pos) - Math.min(...pos) < 60 + 10 * ws.length;
      res.push({ i, nota: (frase && junC.includes(frase) ? 2 : 0) + (junto ? 1 : 0), loc: { doc: L[i].doc, pg: L[i].pg, item: L[i].item }, trecho: edTrecho(L, i) }); i += 2;
    }
  }
  res.sort((a, b) => b.nota - a.nota || a.i - b.i);
  return { ws, res: res.slice(0, 40), total: res.length };
}
// Leitura do PDF: linhas de cada página (mesma altura = mesma linha; espaço quando há folga entre os pedaços).
async function edLerPdf(bytes) {
  await carregarScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  const pdf = await pdfjsLib.getDocument({ data: bytes.slice(0) }).promise, pags = [];
  for (let p = 1; p <= Math.min(pdf.numPages, 400); p++) {
    const tc = await (await pdf.getPage(p)).getTextContent();
    const its = tc.items.filter((i) => String(i.str || '').trim()).map((i) => ({ x: i.transform[4], y: i.transform[5], s: i.str, w: i.width || 0, f: Math.abs(i.transform[0]) || 10 }));
    its.sort((a, b) => b.y - a.y || a.x - b.x);
    const linhas = []; let cur = null;
    for (const i of its) { if (cur && Math.abs(cur.y - i.y) <= 3) cur.p.push(i); else { cur = { y: i.y, p: [i] }; linhas.push(cur); } }
    pags.push(linhas.map((l) => { l.p.sort((a, b) => a.x - b.x); let t = '', fx = null; for (const i of l.p) { if (fx !== null && i.x - fx > Math.max(1, i.f * 0.2) && !/\s$/.test(t)) t += ' '; t += i.s; fx = i.x + i.w; } return t.replace(/\s+/g, ' ').trim(); }).filter(Boolean));
  }
  return pags;
}
// Arquivos do processo no PNCP: o Edital mais recente (retificação/republicação substitui o anterior) e o Termo de Referência mais recente.
const ED_CACHE = {};
async function edArquivosPNCP(cnpj, ano, seq) {
  const lista = ((await pncpJSON(`https://pncp.gov.br/api/pncp/v1/orgaos/${cnpj}/compras/${ano}/${seq}/arquivos`)) || []).filter((a) => a.statusAtivo !== false);
  const ult = (re) => lista.filter((a) => re.test(semAcento(a.tipoDocumentoNome || '') + ' ' + semAcento(a.titulo || ''))).sort((a, b) => String(b.dataPublicacaoPncp).localeCompare(String(a.dataPublicacaoPncp)) || b.sequencialDocumento - a.sequencialDocumento)[0];
  const ed = lista.filter((a) => /edital/i.test(a.tipoDocumentoNome || '')).sort((a, b) => String(b.dataPublicacaoPncp).localeCompare(String(a.dataPublicacaoPncp)) || b.sequencialDocumento - a.sequencialDocumento)[0] || ult(/edital/);
  const tr = lista.filter((a) => /termo de referencia/i.test(semAcento(a.tipoDocumentoNome || ''))).sort((a, b) => String(b.dataPublicacaoPncp).localeCompare(String(a.dataPublicacaoPncp)))[0];
  return { lista, escolhidos: [ed, tr].filter(Boolean) };
}
// Leitura de qualquer arquivo do processo: PDF, Word (.docx e .doc antigo), ODT, planilhas (.xlsx/.ods/.xls), RTF, TXT/HTML/XML
// e arquivos compactados (ZIP e RAR, inclusive um dentro do outro). Texto que não é PDF vira "partes" de 45 linhas.
const ED_LIMITE = 25;
const edTexto = (b) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); } };
const edXml = (x) => String(x).replace(/<w:tab\/>|<text:tab\/>/g, ' ').replace(/<\/w:p>|<w:br\/>|<\/text:p>|<\/text:h>|<text:line-break\/>|<\/row>|<\/table:table-row>/g, '\n').replace(/<\/c>|<\/table:table-cell>|<\/w:tc>/g, ' | ')
  .replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&amp;/g, '&');
const edHtml = (h) => edXml(String(h).replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n').replace(/<\/t[dh]>/gi, ' | ').replace(/&nbsp;/g, ' '));
function edRtfGrupos(r) { let out = '', i = 0; const pular = /^\{\\(\*|fonttbl|colortbl|stylesheet|info|listtable|listoverridetable|rsidtbl|generator|xmlnstbl|pict|themedata|colorschememapping|latentstyles|datastore|mmathPr|pgdsctbl)/;
  while (i < r.length) { if (r[i] === '{' && pular.test(r.slice(i, i + 40))) { let d = 0; for (; i < r.length; i++) { if (r[i] === '\\') { i++; continue; } if (r[i] === '{') d++; else if (r[i] === '}' && --d === 0) { i++; break; } } } else out += r[i++]; } return out; }
const edRtf = (r) => edRtfGrupos(String(r)).replace(/\\u(-?\d+) ?(\\'[0-9a-f]{2}|[^\\{}])?/gi, (_, n) => String.fromCharCode(n < 0 ? 65536 + Number(n) : n)).replace(/\\'([0-9a-f]{2})/gi, (_, h) => new TextDecoder('windows-1252').decode(new Uint8Array([parseInt(h, 16)])))
  .replace(/\\(par|line|row)\b ?/g, '\n').replace(/\\cell\b ?/g, ' | ').replace(/\\tab\b ?/g, ' ').replace(/\{\\\*[^{}]*\}/g, '').replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[{}]/g, '');
// .doc antigo (Word 97-2003): lê a tabela de peças do arquivo; .xls antigo: SheetJS. Se der errado, edBinario pega os trechos legíveis.
async function edOle(b, ext) {
  await carregarScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
  const cfb = XLSX.CFB.read(b, { type: 'array' }), wd = XLSX.CFB.find(cfb, 'WordDocument');
  if (!wd) { const wb = XLSX.read(b, { type: 'array' }); return wb.SheetNames.map((n) => XLSX.utils.sheet_to_csv(wb.Sheets[n], { FS: ' | ' }).replace(/( \| )+$/gm, '')).join('\n'); }
  const w = Uint8Array.from(wd.content), dv = new DataView(w.buffer), tb = XLSX.CFB.find(cfb, (dv.getUint16(0x0a, true) & 0x0200) ? '1Table' : '0Table');
  const t = Uint8Array.from(tb.content), tv = new DataView(t.buffer), fcClx = dv.getUint32(0x1a2, true), lcbClx = dv.getUint32(0x1a6, true);
  let k = fcClx; while (k < fcClx + lcbClx && t[k] === 1) k += 3 + tv.getInt16(k + 1, true);
  if (t[k] !== 2) throw new Error('Word sem tabela de peças');
  const lcb = tv.getUint32(k + 1, true), base = k + 5, n = (lcb - 4) / 12, w1252 = new TextDecoder('windows-1252'), w16 = new TextDecoder('utf-16le'); let txt = '';
  for (let i = 0; i < n; i++) {
    const cp0 = tv.getUint32(base + i * 4, true), cp1 = tv.getUint32(base + (i + 1) * 4, true), fc = tv.getUint32(base + (n + 1) * 4 + i * 8 + 2, true), comp = fc & 0x40000000;
    const ini = comp ? (fc & ~0x40000000) / 2 : fc, tam = (cp1 - cp0) * (comp ? 1 : 2); txt += (comp ? w1252 : w16).decode(w.subarray(ini, ini + tam));
  }
  return txt.replace(/\x13[^\x13\x14\x15]*\x14/g, '').replace(/[\x13\x14\x15]/g, '').replace(/\x07/g, ' | ').replace(/[\r\x0b\x0c]/g, '\n').replace(/[\x00-\x08\x0e-\x1f]/g, '');
}
function edBinario(b) {
  const l1 = new TextDecoder('windows-1252').decode(b).match(/[\x20-\x7E\xC0-\xFF\t\r\n]{6,}/g) || [];
  const u16 = new TextDecoder('utf-16le').decode(b.length % 2 ? b.slice(0, -1) : b).match(/[\x20-\x7E\u00C0-\u00FF\t\r\n]{6,}/g) || [];
  const bom = (xs) => xs.filter((t) => /[a-zà-ú]{3}/i.test(t) && (t.match(/[a-zà-ú ]/gi) || []).length / t.length > 0.7);
  const a = bom(l1), c = bom(u16), ta = a.join('').length, tc = c.join('').length;
  return (tc >= ta ? c : a).join('\n').replace(/\r/g, '\n');
}
function edPartes(txt) { const ls = String(txt).split(/\n/).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean), pags = []; for (let i = 0; i < ls.length; i += 45) pags.push(ls.slice(i, i + 45)); return pags; }
const edTipo = (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 ? 'pdf' : b[0] === 0x50 && b[1] === 0x4b ? 'zip' : b[0] === 0x52 && b[1] === 0x61 && b[2] === 0x72 && b[3] === 0x21 ? 'rar'
  : b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0 ? 'ole' : b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc ? '7z' : (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50) || (b[0] === 0x49 && b[1] === 0x49) || (b[0] === 0x4d && b[1] === 0x4d) ? 'img'
  : b[0] === 0x7b && b[1] === 0x5c && b[2] === 0x72 ? 'rtf' : 'texto';
let ED_UNRAR = null;
async function edAbrirRar(bytes) {
  if (!ED_UNRAR) ED_UNRAR = (async () => { const mod = await import('https://cdn.jsdelivr.net/npm/node-unrar-js@2.0.2/+esm'); const w = await (await fetch('https://cdn.jsdelivr.net/npm/node-unrar-js@2.0.2/esm/js/unrar.wasm')).arrayBuffer(); return { mod, w }; })();
  const { mod, w } = await ED_UNRAR, ex = await mod.createExtractorFromData({ wasmBinary: w.slice(0), data: bytes.slice().buffer });
  return [...ex.extract().files].filter((f) => !f.fileHeader.flags.directory && f.extraction).map((f) => ({ nome: f.fileHeader.name, bytes: f.extraction }));
}
// Devolve { docs, pulados }: cada doc tem nome, rot, data, tipo e bytes (PDF) ou paginas (o resto).
async function edAbrir(nome, bytes, meta, passo, nivel = 0, acc = { docs: [], pulados: [] }) {
  const curto = String(nome).split('/').pop(), base = curto.replace(/\.[a-z0-9]{2,4}$/i, ''), ext = (curto.match(/\.([a-z0-9]{2,4})$/i)?.[1] || '').toLowerCase();
  const doc = (paginas, tipo) => { const n = paginas.reduce((s, ls) => s + ls.join('').length, 0); if (n < 20) acc.pulados.push(curto + ' (sem texto)'); else acc.docs.push({ nome: base, rot: meta.rot, data: meta.data, tipo, paginas }); };
  if (acc.docs.length >= ED_LIMITE) { acc.pulados.push(curto + ' (limite de arquivos)'); return acc; }
  const t = edTipo(bytes);
  try {
    if (t === 'pdf') acc.docs.push({ nome: base, rot: meta.rot, data: meta.data, tipo: 'pdf', bytes, url: nivel === 0 ? meta.url : undefined });
    else if (t === 'zip') {
      await carregarScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
      const z = await JSZip.loadAsync(bytes), f = (n) => z.file(n), lerX = async (n) => edXml(await f(n).async('string'));
      if (f('word/document.xml')) { passo?.('Lendo ' + curto); doc(edPartes(await lerX('word/document.xml')), 'docx'); }
      else if (f('content.xml') && f('mimetype')) { passo?.('Lendo ' + curto); doc(edPartes(await lerX('content.xml')), 'odt'); }
      else if (f('xl/workbook.xml')) {
        passo?.('Lendo ' + curto); const ss = f('xl/sharedStrings.xml') ? [...(await f('xl/sharedStrings.xml').async('string')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => edXml(m[1])) : [];
        let txt = ''; for (const n of Object.keys(z.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort()) {
          const x = await f(n).async('string'); txt += [...x.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((r) => [...r[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)].map((c) => { const v = (c[2].match(/<v>([\s\S]*?)<\/v>/) || c[2].match(/<t[^>]*>([\s\S]*?)<\/t>/))?.[1] || ''; return /t="s"/.test(c[1]) ? ss[Number(v)] || '' : edXml(v); }).filter(Boolean).join(' | ')).join('\n') + '\n'; }
        doc(edPartes(txt), 'xlsx');
      } else {
        if (nivel > 3) throw new Error('compactado dentro de compactado demais');
        const fs = Object.values(z.files).filter((x) => !x.dir && !/(^|\/)(__MACOSX|\.)/.test(x.name));
        if (!fs.length) acc.pulados.push(curto + ' (compactado vazio)');
        for (const x of fs) { if (acc.docs.length >= ED_LIMITE) { acc.pulados.push(x.name.split('/').pop() + ' (limite de arquivos)'); continue; } passo?.('Abrindo ' + x.name.split('/').pop()); await edAbrir(x.name, await x.async('uint8array'), meta, passo, nivel + 1, acc); }
      }
    } else if (t === 'rar') {
      if (nivel > 3) throw new Error('compactado dentro de compactado demais');
      passo?.('Descompactando ' + curto + ' (RAR)…'); const fs = await edAbrirRar(bytes);
      if (!fs.length) acc.pulados.push(curto + ' (compactado vazio)');
      for (const x of fs) { passo?.('Abrindo ' + x.nome.split('/').pop()); await edAbrir(x.nome, x.bytes, meta, passo, nivel + 1, acc); }
    } else if (t === 'ole') { passo?.('Lendo ' + curto); let txt = ''; try { txt = await edOle(bytes, ext); } catch { txt = edBinario(bytes); } doc(edPartes(txt), ext === 'xls' ? 'xls' : 'doc'); }
    else if (t === 'rtf') { passo?.('Lendo ' + curto); doc(edPartes(edRtf(edTexto(bytes))), 'rtf'); }
    else if (t === '7z') acc.pulados.push(curto + ' (7-Zip: abra pela plataforma)');
    else if (t === 'img') acc.pulados.push(curto + ' (imagem)');
    else { const s = edTexto(bytes); if (/<html|<body|<p[ >]|<div/i.test(s.slice(0, 4000))) doc(edPartes(edHtml(s)), 'html'); else if (/^\s*</.test(s)) doc(edPartes(edXml(s)), 'xml'); else if (/[^\x09\x0a\x0d\x20-\x7e\u00a0-\uffff]/.test(s.slice(0, 2000))) acc.pulados.push(curto + ' (formato desconhecido)'); else doc(edPartes(s), 'txt'); }
  } catch (e) { acc.pulados.push(curto + ' (' + (e.message || 'não abriu') + ')'); }
  return acc;
}
async function edBaixar(a, passo, acc) {
  const url = a.url || a.uri, r = await fetch(url); if (!r.ok) throw new Error('O PNCP não entregou o arquivo (' + r.status + ').');
  const bytes = new Uint8Array(await r.arrayBuffer()), rot = /termo de refer/i.test(semAcento(a.tipoDocumentoNome || '')) ? 'TR' : /edital/i.test(semAcento((a.tipoDocumentoNome || '') + ' ' + (a.titulo || ''))) ? 'Edital' : 'Anexo';
  return edAbrir(String(a.titulo || rot), bytes, { rot, data: String(a.dataPublicacaoPncp || '').slice(0, 10), url }, passo, 0, acc);
}
const edLoc = (loc, docs) => { const d = docs.find((x) => x.nome === loc.doc), pdf = !d?.tipo || d.tipo === 'pdf', u = d && pdf ? d.url || d.blob : null, unico = d && docs.filter((x) => x.rot === d.rot).length === 1;
  const txt = `📄 ${docs.length > 1 ? esc(unico ? d.rot : loc.doc.length > 28 ? loc.doc.slice(0, 26) + '…' : loc.doc) + ' · ' : ''}${pdf ? 'p.' : 'parte'} ${loc.pg}${loc.item ? ' · item ' + esc(loc.item) : ''}`;
  return u ? `<a href="${esc(u)}#page=${loc.pg}" target="_blank" rel="noopener" title="Abrir o PDF nesta página">${txt}</a>` : txt; };
// Confere a citação da IA: cada pedaço do trecho (sem acento, sem espaço e sem pontuação) tem que estar na página citada
// (ou na seguinte, quando o trecho vira a página); se não estiver, procura no edital todo. Devolve onde achou ou null.
const edComp = (s) => edNrm(s).replace(/[^a-z0-9]/g, '');
function edConferir(docs, c) {
  const partes = String(c.trecho || '').split(/\.\.\.|…|\[\s*\.\.\.\s*\]/).map(edComp).filter((p) => p.length >= 12);
  if (!partes.length) return null;
  const alvo = docs.filter((d) => c.doc && (edNrm(d.nome).includes(edNrm(c.doc)) || edNrm(c.doc).includes(edNrm(d.nome)))), ordem = (alvo.length ? alvo : []).concat(docs.filter((d) => !alvo.includes(d)));
  for (const d of ordem) {
    d._comp = d._comp || d.paginas.map((ls) => edComp(ls.join(' ')));
    const pgs = [...new Set([Number(c.pagina) - 1, ...d._comp.keys()])].filter((k) => k >= 0 && k < d._comp.length);
    for (const k of pgs) { const t = d._comp[k] + (d._comp[k + 1] || ''); if (partes.every((p) => t.includes(p))) {
      d._L = d._L || edLinhas([d]); const p0 = partes[0].slice(0, 12), li = d._L.find((x) => x.pg === k + 1 && edComp(x.t).includes(p0)) || d._L.find((x) => x.pg === k + 1);
      return { doc: d.nome, pg: k + 1, item: li?.item || '' }; } }
  }
  return null;
}
// Cabeçalho e rodapé que se repetem em quase todas as páginas não vão para a IA (menos texto = resposta mais rápida).
function edSemRepetidas(pags) { if (pags.length < 6) return pags; const c = new Map(); pags.forEach((ls) => new Set(ls).forEach((t) => c.set(t, (c.get(t) || 0) + 1))); const lim = pags.length * 0.4; return pags.map((ls) => ls.filter((t) => (c.get(t) || 0) < lim || t.length > 160)); }
const edBase64 = (b) => new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.readAsDataURL(new Blob([b])); });
// Dias úteis: sem sábado, domingo e feriados nacionais (Carnaval e Corpus Christi também contam como não úteis, para o prazo
// calculado ficar sempre do lado seguro). Feriado estadual/municipal não entra: o aviso na tela lembra disso.
const edPascoa = (y) => { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1; return new Date(Date.UTC(y, mes - 1, dia)); };
const edIso = (d) => d.toISOString().slice(0, 10);
const edFeriado = (d) => { const y = d.getUTCFullYear(), md = edIso(d).slice(5); if (['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'].includes(md)) return true;
  const p = edPascoa(y).getTime(), dia = 864e5; return [-48, -47, -2, 60].some((k) => edIso(new Date(p + k * dia)) === edIso(d)); };
const edUtil = (d) => d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !edFeriado(d);
// n dias (úteis ou corridos) antes (sinal -1) ou depois (+1) da data ISO.
function edMoveDias(iso, n, uteis, sinal) { const d = new Date(String(iso).slice(0, 10) + 'T12:00:00Z'); if (!uteis) { d.setUTCDate(d.getUTCDate() + sinal * n); return edIso(d); } let k = 0; while (k < n) { d.setUTCDate(d.getUTCDate() + sinal); if (edUtil(d)) k++; } return edIso(d); }
const edDias = (v) => { const m = String(v || '').match(/(\d{1,3})\s*(?:\([^)]*\))?\s*(dias?|horas)(\s+uteis|\s+úteis)?/i); return m && /dia/i.test(m[2]) ? { n: Number(m[1]), uteis: !!m[3] } : null; };
const edAcento = (s) => String(s).replace(/\bpreco\b/g, 'preço').replace(/\buteis\b/g, 'úteis').replace(/\btres\b/g, 'três').replace(/\bunitario\b/g, 'unitário').replace(/\bquarenta e oito\b/g, 'quarenta e oito');
const ED_ST = { ok: ['✅', 'Temos, válido'], vence: ['⚠️', 'Vence antes da disputa, em'], falta: ['❌', 'Não temos válido na Documentação'], conferir: ['📎', 'Conferir (fora da Documentação)'] };
// Janela "Ler o edital": baixa a versão mais recente do PNCP (ou o PDF escolhido), lê e mostra prazos, documentos e a busca.
async function dialogoEdital(l, m) {
  await dialogo(`<h2 style="margin-top:0">📑 Edital · ${esc(l.orgao || '')}</h2><div id="edCorpo"><p class="carregando">Procurando o edital mais recente no PNCP…</p></div>
    <div class="acoes" style="margin-top:8px"><label class="btn" style="margin:0">📎 Ler outro arquivo<input type="file" id="edArq" accept=".pdf,.doc,.docx,.odt,.rtf,.txt,.htm,.html,.xls,.xlsx,.ods,.zip,.rar,application/pdf" hidden></label></div>`, 'Fechar', null, () => {
    const j = $('.fundo-dialogo:last-child'); $('.dialogo', j).classList.add('largo'); const c = $('#dCancela', j); if (c) c.remove();
    const corpo = $('#edCorpo', j), passo = (t) => { corpo.innerHTML = `<p class="carregando">${esc(t)}</p>`; };
    let pulados = [], outros = [];
    const ler = async (docs, origem) => {
      for (const d of docs) { if (d.paginas) continue; passo(`Lendo ${d.nome}…`); d.paginas = await edLerPdf(d.bytes); if (!d.url) d.blob = URL.createObjectURL(new Blob([d.bytes], { type: 'application/pdf' })); }
      if (!docs.length) throw new Error('nenhum arquivo com texto para ler' + (pulados.length ? ': ' + pulados.join('; ') : '') + '.');
      let atuais = []; try { atuais = await documentosAtuais(); } catch { /* sem acesso à Documentação: tudo fica "conferir" */ }
      const disputa = String(l.encerramento_proposta || l.abertura_proposta || '').slice(0, 10) || null;
      const r = edAnalisar(docs, atuais, disputa); if (l.chave) ED_CACHE[l.chave] = { docs, r, origem };
      mostrar(docs, r, origem, disputa);
    };
    const baseSessao = (r) => String(l.encerramento_proposta || '').slice(0, 10) || r.fatos.find((f) => f.nome === 'Data da sessão (no edital)')?.data?.slice(0, 10) || null;
    const edDataFato = (f, r) => { const d = edDias(f.valor), base = baseSessao(r); if (!d || !base) return '';
      if (['Impugnação', 'Pedido de esclarecimento'].includes(f.nome)) return ` → <b>até ${dataBR(edMoveDias(base, d.n, d.uteis, -1))}</b>`;
      if (f.nome === 'Validade da proposta') return ` → <b>até ${dataBR(edMoveDias(base, d.n, d.uteis, 1))}</b>`; return ''; };
    const datasHtml = (r, docs) => {
      const ses = String(l.encerramento_proposta || '').slice(0, 16), noEd = r.fatos.find((f) => f.nome === 'Data da sessão (no edital)'), base = baseSessao(r);
      const lin = [], fato = (n) => r.fatos.find((f) => f.nome === n), sem = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'], dsem = (iso) => sem[new Date(iso.slice(0, 10) + 'T12:00:00Z').getUTCDay()];
      const comDia = (iso, hora) => `<b>${dataBR(iso)}</b> (${dsem(iso)})${hora ? ' às ' + hora : ''}`;
      if (l.data_publicacao) lin.push(['Publicado no PNCP', comDia(String(l.data_publicacao).slice(0, 10))]);
      if (l.abertura_proposta) lin.push(['Propostas a partir de', comDia(String(l.abertura_proposta).slice(0, 10), String(l.abertura_proposta).slice(11, 16))]);
      if (ses) lin.push(['Fim das propostas / sessão (PNCP)', comDia(ses, ses.slice(11, 16)) + (prazoLic(l.encerramento_proposta).dias >= 0 ? ` · faltam ${prazoLic(l.encerramento_proposta).dias} dia(s)` : ' · encerrada')]);
      if (noEd) lin.push(['Sessão (escrito no edital)', comDia(noEd.data, noEd.data.slice(11, 16)) + (ses && noEd.data.slice(0, 10) !== ses.slice(0, 10) ? ' <b style="color:var(--amber)">⚠️ diferente do PNCP: confira (pode ter sido remarcada)</b>' : '') + ` · <small>${edLoc(noEd.loc, docs)}</small>`]);
      for (const [n, rot] of [['Impugnação', 'Impugnar até'], ['Pedido de esclarecimento', 'Pedir esclarecimento até']]) { const f = fato(n), d = f && edDias(f.valor);
        if (d && base) { const ate = edMoveDias(base, d.n, d.uteis, -1); lin.push([rot, comDia(ate) + ` · <small>${d.n} dia(s) ${d.uteis ? 'úteis' : 'corridos'} antes da sessão · ${edLoc(f.loc, docs)}${ate < hoje() ? ' · <b>prazo já passou</b>' : ''}</small>`]); } }
      { const f = fato('Validade da proposta'), d = f && edDias(f.valor); if (d && base) lin.push(['Proposta vale até', comDia(edMoveDias(base, d.n, d.uteis, 1)) + ` · <small>${d.n} dias contados da sessão · ${edLoc(f.loc, docs)}</small>`]); }
      { const f = fato('Prazo de entrega'), d = f && edDias(f.valor); if (d) lin.push(['Entrega', `${d.n} dia(s) ${d.uteis ? 'úteis' : 'corridos'} depois do pedido/empenho · <small>${edLoc(f.loc, docs)}</small>`]); }
      if (!lin.length) return '';
      return `<h3 style="margin:10px 0 4px">📅 Datas</h3><div class="tabela"><table class="ed-datas"><tbody>${lin.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${b}</td></tr>`).join('')}</tbody></table></div>
        <p class="dica" style="margin-top:4px">Prazos calculados pelos dias do edital, sem sábados, domingos e feriados nacionais. Feriado da cidade do órgão não entra: em dúvida, faça um dia antes.</p>`;
    };
    const mostrar = (docs, r, origem, disputa) => {
      const hab = r.docs.filter((d) => d.hab), fora = r.docs.filter((d) => !d.hab), grupos = [...new Set(hab.map((d) => d.grupo))];
      const linhaDoc = (d) => `<tr><td>${ED_ST[d.st][0]}</td><td><b>${esc(d.nome)}</b><br><small>${ED_ST[d.st][1]}${d.venc ? (d.st === 'vence' ? ' ' : ' até ') + dataBR(d.venc) : ''} · ${edLoc(d.loc, docs)}</small><details><summary><small>trecho do edital</small></summary><small>“${esc(d.trecho)}”</small></details></td></tr>`;
      corpo.innerHTML = `<p class="dica" style="margin-top:0">${origem}: ${docs.map((d) => `<b>${esc(d.rot === 'TR' ? 'TR · ' : '')}${esc(d.nome)}</b>${d.data ? ' (publicado em ' + dataBR(d.data) + ')' : ''} · ${d.paginas.length} ${!d.tipo || d.tipo === 'pdf' ? 'p.' : (d.paginas.length > 1 ? 'partes' : 'parte') + ' (' + d.tipo.toUpperCase() + ')'}`).join('; ')}.${disputa ? ` Documentos conferidos para a data da disputa (${dataBR(disputa)}).` : ''}${pulados.length ? `<br>Não deu para ler: ${esc(pulados.join('; '))}.` : ''}</p>
        ${outros.length ? `<p style="margin:0 0 8px"><button type="button" class="btn" id="edOutros">📂 Ler também os outros ${outros.length} arquivo(s) do processo</button></p>` : ''}
        ${r.escaneado ? '<p class="aviso-inline">⚠️ Este PDF parece escaneado (imagem): quase não tem texto para ler. Os resultados abaixo podem estar incompletos; confira no PDF.</p>' : ''}
        ${datasHtml(r, docs)}
        <h3 style="margin:10px 0 4px">Resumo</h3>${r.fatos.length ? `<div class="tabela"><table><tbody>${r.fatos.filter((f) => f.nome !== 'Data da sessão (no edital)').map((f) => `<tr><td><b>${esc(f.nome)}</b></td><td>${esc(edAcento(f.valor))}${edDataFato(f, r)}<br><small>${edLoc(f.loc, docs)}</small><details><summary><small>trecho</small></summary><small>“${esc(f.trecho)}”</small></details></td></tr>`).join('')}</tbody></table></div>` : '<p class="vazio">Não achei prazos no texto.</p>'}
        <h3 style="margin:14px 0 4px">Documentos de habilitação</h3>${hab.length ? grupos.map((g) => `<p style="margin:8px 0 2px;color:var(--muted);font-size:13px"><b>${esc(g)}</b></p><div class="tabela"><table class="ed-docs"><tbody>${hab.filter((d) => d.grupo === g).map(linhaDoc).join('')}</tbody></table></div>`).join('') : '<p class="vazio">Não achei a parte de habilitação no texto. Use a busca abaixo.</p>'}
        ${r.decl.length ? `<p style="margin:10px 0 2px"><b>Declarações citadas:</b> ${r.decl.map((d) => `${esc(d.nome)} <small>(${edLoc(d.loc, docs)})</small>`).join(' · ')}</p>` : ''}
        ${fora.length ? `<details style="margin-top:8px"><summary>Também citados fora da habilitação (${fora.length})</summary><div class="tabela"><table class="ed-docs"><tbody>${fora.map(linhaDoc).join('')}</tbody></table></div></details>` : ''}
        <h3 style="margin:14px 0 4px">🤖 Perguntar à IA</h3>
        <div class="linha"><input id="edP" placeholder="ex.: o MEI precisa apresentar balanço? Pede amostra?"><button type="button" class="btn pri" id="edPerg" style="flex:0 0 auto">Perguntar</button></div><div id="edIA"></div>
        <h3 style="margin:14px 0 4px">🔎 Buscar no edital</h3><div class="linha"><input id="edQ" placeholder="ex.: amostra, prazo de entrega, garantia, ME/EPP"><button type="button" class="btn azul" id="edBusca" style="flex:0 0 auto">Buscar</button></div><div id="edRes"></div>`;
      const perguntar = async () => {
        const q = $('#edP', j).value.trim(), box = $('#edIA', j); if (q.length < 3) return;
        const bt = $('#edPerg', j); bt.disabled = true; const caixa = document.createElement('div'); caixa.className = 'ed-ia'; caixa.innerHTML = `<p><b>❓ ${esc(q)}</b></p><p class="carregando">A IA está lendo o edital… (pode levar até 2 minutos)</p>`; box.prepend(caixa);
        try {
          const escan = r.escaneado && docs[0].bytes && (!docs[0].tipo || docs[0].tipo === 'pdf') && docs[0].bytes.length <= 10 * 1024 * 1024;
          const body = escan ? { pergunta: q, pdf: { nome: docs[0].nome, base64: await edBase64(docs[0].bytes) } } : { pergunta: q, fontes: docs.map((d) => ({ nome: d.nome, paginas: edSemRepetidas(d.paginas).map((ls) => ls.join('\n')) })) };
          const { data: x, error } = await sb.functions.invoke('edital', { body });
          if (error) throw new Error('a IA ainda não está disponível no sistema');
          if (!x?.ok) { caixa.innerHTML = `<p><b>❓ ${esc(q)}</b></p><p class="vazio">${x?.motivo === 'sem_chave' ? 'A IA ainda não foi ligada: falta cadastrar a chave grátis do Google no Supabase.' : esc(x?.texto || x?.motivo || 'Não deu certo agora.')}</p>`; return; }
          const conf = (x.citacoes || []).map((c) => ({ c, ach: escan ? null : edConferir(docs, c) }));
          const boas = conf.filter((k) => escan || k.ach), ruins = conf.length - boas.length;
          let html = `<p><b>❓ ${esc(q)}</b></p>`;
          if (!x.encontrado) html += '<p>🔍 <b>Não encontrei no edital.</b> Confira com a busca abaixo ou no PDF.</p>';
          else if (!boas.length) html += '<p class="aviso-inline">⚠️ A IA respondeu, mas não mostrou um trecho que exista no edital, então a resposta foi descartada. Use a busca abaixo ou leia o PDF.</p>';
          else html += `<div class="ed-resp">${esc(x.resposta).replace(/\n/g, '<br>')}</div>` + boas.map((k) => `<div class="ed-res"><small>${k.ach ? '✅ conferido no edital · ' + edLoc(k.ach, docs) : '📄 ' + esc(k.c.doc || 'Edital') + ' · p. ' + esc(k.c.pagina) + (k.c.item ? ' · item ' + esc(k.c.item) : '') + ' <i>(PDF escaneado: confira no PDF)</i>'}</small><div>“${esc(k.c.trecho)}”</div></div>`).join('');
          if (ruins && boas.length) html += `<p class="dica">${ruins} trecho(s) citado(s) pela IA não foram achados no edital e foram descartados.</p>`;
          caixa.innerHTML = html;
        } catch (e) { caixa.innerHTML = `<p><b>❓ ${esc(q)}</b></p><p class="vazio">Não deu certo: ${esc(e.message || e)}</p>`; }
        finally { bt.disabled = false; }
      };
      $('#edPerg', j).onclick = perguntar; $('#edP', j).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); perguntar(); } };
      const buscar = () => { const q = $('#edQ', j).value.trim(), b = edBuscar(r.linhas, q), res = $('#edRes', j); if (!q) { res.innerHTML = ''; return; }
        const marca = (t) => { let h = esc(t); b.ws.forEach((w) => { h = h.replace(new RegExp('(' + w.split('').map((c) => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '[\\u0300-\\u036f]?').join('') + ')', 'gi'), '<mark>$1</mark>'); }); return h; };
        res.innerHTML = b.res.length ? `<p class="dica">${b.total} trecho(s)${b.total > b.res.length ? `, mostrando ${b.res.length}` : ''}.</p>` + b.res.map((x) => `<div class="ed-res"><small>${edLoc(x.loc, docs)}</small><div>“${marca(x.trecho)}”</div></div>`).join('') : '<p class="vazio">Nada encontrado com todas essas palavras.</p>'; };
      $('#edBusca', j).onclick = buscar; $('#edQ', j).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); buscar(); } };
      if ($('#edOutros', j)) $('#edOutros', j).onclick = () => lerArquivos(outros, docs).catch((e) => { corpo.innerHTML = `<p class="vazio">Não deu para ler: ${esc(e.message || e)}</p>`; });
    };
    // Baixa e abre os arquivos do PNCP; "ja" são os documentos já lidos (para somar os anexos ao edital).
    const lerArquivos = async (lista, ja = []) => {
      const acc = { docs: [], pulados: [...pulados] };
      for (const a of lista) { passo('Baixando ' + (a.titulo || 'arquivo') + '…'); try { await edBaixar(a, passo, acc); } catch (e) { acc.pulados.push(String(a.titulo || 'arquivo') + ' (' + (e.message || 'não baixou') + ')'); } }
      pulados = acc.pulados; outros = outros.filter((a) => !lista.includes(a));
      await ler(ja.concat(acc.docs), 'Arquivos do processo no PNCP');
    };
    $('#edArq', j).onchange = async (ev) => { const f = ev.target.files[0]; if (!f) return; try { pulados = []; outros = []; passo('Abrindo ' + f.name + '…'); const acc = await edAbrir(f.name, new Uint8Array(await f.arrayBuffer()), { rot: 'Edital', data: null }, passo); pulados = acc.pulados; await ler(acc.docs, 'Arquivo escolhido'); } catch (e) { corpo.innerHTML = `<p class="vazio">Não consegui ler este arquivo: ${esc(e.message || e)}</p>`; } };
    (async () => {
      const c = l.chave && ED_CACHE[l.chave]; if (c) return mostrar(c.docs, c.r, c.origem, String(l.encerramento_proposta || l.abertura_proposta || '').slice(0, 10) || null);
      if (!m) { corpo.innerHTML = '<p class="vazio">Esta licitação não veio do PNCP: escolha o PDF do edital no botão abaixo.</p>'; return; }
      try {
        const { lista, escolhidos } = await edArquivosPNCP(m[1], m[2], m[3]);
        if (!lista.length) { corpo.innerHTML = '<p class="vazio">O PNCP não tem arquivos deste processo. Baixe na plataforma e escolha o arquivo no botão abaixo.</p>'; return; }
        // Sem edital marcado, ou edital sem texto (Word, imagem, compactado vazio): lê todos os arquivos do processo.
        const prim = escolhidos.length ? escolhidos : lista.slice(0, ED_LIMITE);
        outros = lista.filter((a) => !prim.includes(a)).slice(0, ED_LIMITE);
        const acc = { docs: [], pulados: [] };
        for (const a of prim) { passo('Baixando ' + (a.titulo || 'edital') + '…'); try { await edBaixar(a, passo, acc); } catch (e) { acc.pulados.push(String(a.titulo || 'arquivo') + ' (' + (e.message || 'não baixou') + ')'); } }
        pulados = acc.pulados;
        if (!acc.docs.some((d) => d.rot === 'Edital' || !escolhidos.length) && outros.length) { const resto = outros; await lerArquivos(resto, acc.docs); return; }
        await ler(acc.docs, 'Versão mais recente no PNCP');
      } catch (e) { corpo.innerHTML = `<p class="vazio">Não deu para ler o edital: ${esc(e.message || e)}</p>`; }
    })();
  });
}
// Plataforma onde a disputa corre: pelo link do sistema de origem ou, sem link, pelo "[Nome]" que o PNCP põe no começo do objeto.
function portalLic(link, objeto) {
  const pre = String(objeto || '').match(/^\s*\[([^\]]{3,60})\]/)?.[1]?.trim();
  if (!link) { if (!pre) return 'Não informado'; for (const [re, nome] of PORTAIS_LIC) if (re.test(pre.replace(/\s+/g, '').toLowerCase()) || nome.toLowerCase() === pre.toLowerCase()) return nome; return pre; }
  for (const [re, nome] of PORTAIS_LIC) if (re.test(link)) return nome;
  try { return new URL(link).hostname.replace(/^www\./, ''); } catch { return 'Outro'; }
}
const MODALIDADES_PNCP = { 6: 'Pregão - Eletrônico', 7: 'Pregão - Presencial', 8: 'Dispensa', 9: 'Inexigibilidade', 4: 'Concorrência - Eletrônica', 5: 'Concorrência - Presencial',
  12: 'Credenciamento', 10: 'Manifestação de Interesse', 11: 'Pré-qualificação', 1: 'Leilão - Eletrônico', 13: 'Leilão - Presencial', 2: 'Diálogo Competitivo', 3: 'Concurso' };
const SITUACOES_LIC = [['aberta', 'Aberta'], ['enc2', 'Encerra em até 2 dias'], ['futura', 'Futura (ainda não abriu)'], ['encerrada', 'Encerrada']];
const SIT_PADRAO = ['aberta', 'futura'];
function situacaoLic(l) {
  const agora = dhBahia().slice(0, 16), ab = String(l.abertura_proposta || '').slice(0, 16), en = String(l.encerramento_proposta || '').slice(0, 16);
  if (en && en < agora) return 'encerrada';
  if (ab && ab > agora) return 'futura';
  return 'aberta';
}
// Edital do PNCP (resultado da busca) no formato da tabela public.licitacoes.
function licDoPNCP(it, exata) {
  const m = String(it.item_url || '').match(/compras\/(\d{14})\/(\d{4})\/(\d+)/);
  const [cnpj, ano, seq] = m ? m.slice(1) : [it.orgao_cnpj, it.ano, it.numero_sequencial];
  return { id: null, fonte: 'pncp', chave: it.numero_controle_pncp, orgao: it.orgao_nome, orgao_cnpj: cnpj, unidade: it.unidade_nome, esfera: it.esfera_id, uf: it.uf,
    municipio: it.municipio_nome, codigo_ibge: it.codigo_ibge || null, modalidade: it.modalidade_licitacao_nome, numero: it.numero ? `${it.numero}/${it.ano}` : it.title, objeto: it.description || it.title || '',
    valor_estimado: it.valor_global || null, data_publicacao: it.data_publicacao_pncp || null, abertura_proposta: it.data_inicio_vigencia || null, encerramento_proposta: it.data_fim_vigencia || null,
    situacao: it.situacao_nome, link_pncp: cnpj ? `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${seq}` : null, link_origem: it.link_sistema_origem || it.link_processo_eletronico || null,
    srp: it.srp ?? null, palavras: [], provavel_servico: false, status: 'nova', _exata: exata, _vivo: true };
}
// Edital da API de consulta do PNCP (link colado na busca).
function licDaConsulta(d) {
  const o = d.orgaoEntidade || {}, u = d.unidadeOrgao || {};
  return { id: null, fonte: 'pncp', chave: d.numeroControlePNCP, orgao: o.razaoSocial, orgao_cnpj: o.cnpj, unidade: u.nomeUnidade, esfera: o.esferaId, uf: u.ufSigla, municipio: u.municipioNome,
    codigo_ibge: u.codigoIbge || null, modalidade: d.modalidadeNome, numero: d.numeroCompra, objeto: d.objetoCompra || '', valor_estimado: d.valorTotalEstimado || null,
    data_publicacao: d.dataPublicacaoPncp || null, abertura_proposta: d.dataAberturaProposta || null, encerramento_proposta: d.dataEncerramentoProposta || null, situacao: d.situacaoCompraNome,
    link_pncp: `https://pncp.gov.br/app/editais/${o.cnpj}/${d.anoCompra}/${d.sequencialCompra}`, link_origem: d.linkSistemaOrigem || d.linkProcessoEletronico || null,
    srp: d.srp ?? null, palavras: [], provavel_servico: false, status: 'nova', _exata: true, _vivo: true };
}
async function pncpJSON(url, quieto) {
  const r = await (quieto ? window.fetchQuieto : fetch)(url, { headers: { Accept: 'application/json' } });
  if (r.status === 429) throw new Error('O PNCP pediu uma pausa (muitas consultas seguidas). Espere 1 minuto e tente de novo.');
  if (r.status === 204) return null;
  if (!r.ok) throw new Error('O PNCP respondeu ' + r.status + '. Tente de novo em instantes.');
  return r.json();
}
// Distância por estrada de Barreiras (sede) até cada município, pelo código IBGE: calculada uma vez em 13/12/2026 com o
// OpenStreetMap (OSRM) em dados/distancias-barreiras.json. Número negativo = estimativa (linha reta × 1,3; ilhas e sem rota).
let DIST_BARREIRAS = null;
async function carregarDistancias() {
  if (!DIST_BARREIRAS) { try { DIST_BARREIRAS = await (await window.fetchQuieto('dados/distancias-barreiras.json?v=20261213')).json(); } catch { DIST_BARREIRAS = {}; } }
  return DIST_BARREIRAS;
}
const kmLic = (l) => { const v = DIST_BARREIRAS?.[String(l.codigo_ibge || '')]; return v === undefined || v === null ? null : Math.abs(v); };
const kmTxt = (l) => { const v = DIST_BARREIRAS?.[String(l.codigo_ibge || '')]; return v === undefined || v === null ? '' : v < 0 ? `~${(-v).toLocaleString('pt-BR')} km` : `${v.toLocaleString('pt-BR')} km`; };
const FILTRO_LIC_VAZIO = { kmMax: '', texto: '', id: '', unidade: '', numero: '', ufs: [], municipio: '', modalidades: [], esferas: [], status: [], situacoes: SIT_PADRAO, portais: [], vmin: '', vmax: '', pubDe: '', pubAte: '', semRP: false, servicos: false };

async function telaLicitacoes(modo) {
  if (modo === 'config') return telaLicitacoesConfig();
  const emp = await ok(sb.from('company_settings').select('licitacoes_config,licitacoes_coleta').eq('id', 1).single());
  const prio = (emp.licitacoes_config?.ufs_prioridade || UFS_PRIORIDADE_PADRAO).map((u) => String(u).toUpperCase());
  const col = emp.licitacoes_coleta;
  let todas = [];
  const carregar = async () => {
    let q = sb.from('licitacoes').select('id,chave,srp,orgao,unidade,esfera,uf,municipio,modalidade,numero,objeto,valor_estimado,data_publicacao,abertura_proposta,encerramento_proposta,situacao,link_pncp,link_origem,palavras,provavel_servico,status,observacao,status_por,status_em,criada_em,chat_url,chat_ativo,chat_verificado_em,chat_erro,chat_novas');
    q = modo === 'acompanhando' ? q.in('status', ['interesse', 'participando']) : q.or(`encerramento_proposta.is.null,encerramento_proposta.gte.${dhBahia().slice(0, 19)}`);
    todas = await ok(q.order('encerramento_proposta', { ascending: true, nullsFirst: false }).limit(5000));
    todas.forEach((l) => (l._portal = portalLic(l.link_origem, l.objeto)));
  };
  await Promise.all([carregar(), carregarDistancias()]);
  const ordemUF = (uf) => { const i = prio.indexOf(uf); return i < 0 ? 99 : i; };
  const chaveSalvos = 'lic_filtros_' + (S.perfil?.id || '');
  const salvos = () => { try { return JSON.parse(localStorage.getItem(chaveSalvos) || '[]'); } catch { return []; } };
  const marcaPadrao = modo === 'acompanhando' ? [] : ['nova', 'interesse', 'participando'];
  let F = { ...FILTRO_LIC_VAZIO, status: marcaPadrao };
  let ordem = { col: '', asc: true }, limite = 100;
  let vivo = null; // resultados da busca ao vivo no PNCP: { texto, link, lista, total, exatas }
  const unicos = (k) => [...new Set(todas.map((l) => l[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const multi = (id, rotulo, opcoes) => `<details class="multi" id="${id}"><summary>${rotulo}</summary><div class="multi-op">${opcoes.map(([v, t]) => `<label><input type="checkbox" value="${esc(v)}"> ${esc(t)}</label>`).join('') || '<small style="color:var(--muted)">nada ainda</small>'}</div></details>`;
  const marcaOp = modo === 'acompanhando' ? [['interesse', '⭐ Interesse'], ['participando', '✅ Participando']] : [['nova', 'Novas'], ['interesse', '⭐ Interesse'], ['participando', '✅ Participando'], ['descartada', 'Descartadas']];
  app.innerHTML = `${secao('licitacoes', '#/licitacoes/' + modo)}
    <div class="lic-cab"><div><h2 style="margin:0">${modo === 'acompanhando' ? 'Acompanhando' : 'Oportunidades'}</h2><small id="contagem" style="color:var(--muted)"></small></div>
      <button class="btn" id="atualizar" title="Recarrega a lista (a busca no PNCP roda sozinha às 10h e às 15h)">⟳ Atualizar</button></div>
    <div class="lic-barra">
      <input id="busca" type="search" placeholder="Buscar produto, serviço ou órgão no PNCP (Brasil inteiro) ou cole o link do PNCP" autocomplete="off">
      <button class="btn azul" id="buscar">🔍 Buscar</button>
      <button class="btn" id="abreFiltros">⚙ Filtros <span id="pontoFiltro" class="ponto" hidden></span></button>
      <button class="btn" id="verSalvos">🔖 Filtros salvos</button>
      <button class="btn" id="salvar">💾 Salvar</button>
    </div>
    <div id="faixaVivo"></div>
    <div class="card lic-filtros" id="painel" hidden>
      <div class="lic-grade">
        <input id="fId" placeholder="Nº interno (ex.: 125)" inputmode="numeric">
        <input id="fUnidade" placeholder="Órgão / unidade compradora">
        <input id="fNumero" placeholder="Nº da compra (ex.: 56/2026)">
        ${multi('fUfs', 'Estados (UFs)', [['__pri', `⭐ Prioritários (${prio.join(', ')})`], ...UFS_BR.map((u) => [u, u])])}
        <input id="fMun" placeholder="Município" list="listaMun"><datalist id="listaMun">${unicos('municipio').map((m) => `<option value="${esc(m)}">`).join('')}</datalist>
        ${multi('fMod', 'Modalidades', [...new Set([...Object.values(MODALIDADES_PNCP), ...unicos('modalidade')])].map((m) => [m, m]))}
        ${multi('fSit', 'Situação', SITUACOES_LIC)}
        ${multi('fSt', 'Marcação da equipe', marcaOp)}
        ${multi('fEsf', 'Esferas', Object.entries(ESFERAS_LIC))}
        ${multi('fPortal', 'Portal', [...new Set([...PORTAIS_LIC.map((p) => p[1]), ...unicos('_portal')])].sort((a, b) => a.localeCompare(b, 'pt-BR')).map((m) => [m, m]))}
        <input id="fKm" placeholder="Distância de Barreiras até (km)" inputmode="numeric">
        <input id="fVmin" placeholder="Valor mín. (R$)" inputmode="decimal">
        <input id="fVmax" placeholder="Valor máx. (R$)" inputmode="decimal">
        <div><label>Publicadas a partir de</label><input type="date" id="fPubDe"></div>
        <div><label>Publicadas até</label><input type="date" id="fPubAte"></div>
      </div>
      <div class="lic-fim">
        <span><label class="interruptor"><input type="checkbox" id="fSemRP"> Ocultar Registro de Preços</label>
          <label class="interruptor"><input type="checkbox" id="fServ"> Mostrar as que parecem serviço</label></span>
        <span><button class="btn" id="limpar">Limpar filtros</button> <button class="btn azul" id="aplicar">Aplicar</button></span>
      </div>
    </div>
    <div class="tabela lic-tab"><table><thead><tr>
      <th class="esconde-cel" data-ord="id">Nº</th><th data-ord="objeto">Objeto / Órgão</th><th class="esconde-cel" data-ord="modalidade">Modalidade</th>
      <th data-ord="uf">Estado</th><th class="num esconde-cel" data-ord="_km" title="Distância por estrada de Barreiras">Distância</th><th class="num" data-ord="valor_estimado">Valor</th><th class="esconde-cel" data-ord="abertura_proposta">Abertura</th>
      <th data-ord="encerramento_proposta">Status</th><th>Ações</th></tr></thead><tbody id="lista"></tbody></table></div>
    <div id="maisBox"></div>
    ${col?.erros?.length ? `<p class="aviso-inline">⚠️ ${col.erros.length} falha(s) na última busca automática do PNCP.</p>` : ''}`;

  // ----- filtros: tela <-> objeto F -----
  const lerMulti = (id) => $$(`#${id} input:checked`).map((c) => c.value);
  const porMulti = (id, vals) => { $$(`#${id} input`).forEach((c) => (c.checked = vals.includes(c.value))); resumoMulti(id); };
  const resumoMulti = (id) => { const d = $('#' + id), s = $('summary', d), base = s.dataset.base || (s.dataset.base = s.textContent); const v = $$(`#${id} input:checked`).map((c) => c.parentNode.textContent.trim()); s.textContent = v.length ? (v.length > 2 ? `${base}: ${v.length} selecionados` : v.join(', ')) : base; s.classList.toggle('tem', !!v.length); };
  const num = (v) => { const n = parseFloat(String(v).replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
  const lerTela = () => ({ texto: $('#busca').value.trim(), id: $('#fId').value.trim(), unidade: $('#fUnidade').value.trim(), numero: $('#fNumero').value.trim(),
    ufs: lerMulti('fUfs'), municipio: $('#fMun').value.trim(), modalidades: lerMulti('fMod'), esferas: lerMulti('fEsf'), status: lerMulti('fSt'), situacoes: lerMulti('fSit'), portais: lerMulti('fPortal'),
    kmMax: $('#fKm').value.trim(), vmin: $('#fVmin').value.trim(), vmax: $('#fVmax').value.trim(), pubDe: $('#fPubDe').value, pubAte: $('#fPubAte').value, semRP: $('#fSemRP').checked, servicos: $('#fServ').checked });
  const porTela = (f) => {
    $('#busca').value = f.texto || ''; $('#fId').value = f.id || ''; $('#fUnidade').value = f.unidade || ''; $('#fNumero').value = f.numero || ''; $('#fMun').value = f.municipio || '';
    porMulti('fUfs', f.ufs || []); porMulti('fMod', f.modalidades || []); porMulti('fEsf', f.esferas || []); porMulti('fSt', f.status || []); porMulti('fSit', f.situacoes || SIT_PADRAO); porMulti('fPortal', f.portais || []);
    $('#fKm').value = f.kmMax || ''; $('#fVmin').value = f.vmin || ''; $('#fVmax').value = f.vmax || ''; $('#fPubDe').value = f.pubDe || ''; $('#fPubAte').value = f.pubAte || '';
    $('#fSemRP').checked = !!f.semRP; $('#fServ').checked = !!f.servicos;
  };
  const filtrosAtivos = () => { const f = lerTela(); return !!(f.id || f.unidade || f.numero || f.ufs.length || f.municipio || f.modalidades.length || f.esferas.length || f.portais.length || f.situacoes.join() !== SIT_PADRAO.join() || f.kmMax || f.vmin || f.vmax || f.pubDe || f.pubAte || f.semRP || f.servicos || (modo !== 'acompanhando' && f.status.join() !== 'nova,interesse,participando') || (modo === 'acompanhando' && f.status.length)); };
  const sem = semAcento;
  const filtrar = (f = F, ordenar = true) => {
    const ufs = f.ufs.flatMap((u) => (u === '__pri' ? prio : [u])), vmin = num(f.vmin), vmax = num(f.vmax);
    const agora = dhBahia().slice(0, 16), em2 = new Date(Date.now() + 2 * 864e5 - 3 * 36e5).toISOString().slice(0, 16);
    const termos = vivo ? [] : sem(f.texto).split(/\s+/).filter(Boolean);
    const l = (vivo ? vivo.lista : todas).filter((x) => {
      if (vivo?.link) return true;
      if (!vivo && !f.servicos && x.provavel_servico && x.status === 'nova') return false;
      if (f.situacoes.length) { const s = situacaoLic(x), en = String(x.encerramento_proposta || '').slice(0, 16); if (!(f.situacoes.includes(s) || (f.situacoes.includes('enc2') && s === 'aberta' && en && en >= agora && en <= em2))) return false; }
      if (f.status.length && !f.status.includes(x.status)) return false;
      if (f.id && String(x.id) !== f.id.replace(/\D/g, '')) return false;
      if (f.unidade && !sem(`${x.orgao} ${x.unidade}`).includes(sem(f.unidade))) return false;
      if (f.numero && !sem(x.numero).includes(sem(f.numero))) return false;
      if (ufs.length && !ufs.includes(x.uf)) return false;
      if (f.municipio && !sem(x.municipio).includes(sem(f.municipio))) return false;
      if (f.modalidades.length && !f.modalidades.includes(x.modalidade)) return false;
      if (f.esferas.length && !f.esferas.includes(x.esfera)) return false;
      if (f.portais.length && !f.portais.includes(x._portal)) return false;
      if (f.kmMax && !(kmLic(x) !== null && kmLic(x) <= Number(soDig(f.kmMax)))) return false;
      if (vmin !== null && !(Number(x.valor_estimado) >= vmin)) return false;
      if (vmax !== null && !(Number(x.valor_estimado) <= vmax)) return false;
      const pub = String(x.data_publicacao || '').slice(0, 10);
      if (f.pubDe && (!pub || pub < f.pubDe)) return false;
      if (f.pubAte && (!pub || pub > f.pubAte)) return false;
      if (f.semRP && (x.srp || /registro\s+de\s+pre[cç]o/i.test(x.objeto || ''))) return false;
      if (termos.length) { const t = sem(`${x.objeto} ${x.orgao} ${x.unidade} ${x.municipio} ${x.numero} ${x.id}`); if (!termos.every((p) => t.includes(p))) return false; }
      return true;
    });
    if (!ordenar) return l;
    const c = ordem.col, s = ordem.asc ? 1 : -1;
    if (!c) return vivo ? l : l.sort((a, b) => ordemUF(a.uf) - ordemUF(b.uf) || String(a.encerramento_proposta || '9').localeCompare(String(b.encerramento_proposta || '9')));
    return l.sort((a, b) => {
      const va = c === '_km' ? kmLic(a) : a[c], vb = c === '_km' ? kmLic(b) : b[c];
      if (va == null || va === '') return 1; if (vb == null || vb === '') return -1;
      return (typeof va === 'number' || c === 'valor_estimado' || c === 'id' || c === '_km' ? Number(va) - Number(vb) : String(va).localeCompare(String(vb), 'pt-BR')) * s;
    });
  };

  // ----- tabela -----
  const valorCurto = (v) => (v ? 'R$ ' + Math.round(Number(v)).toLocaleString('pt-BR') : '—');
  const linha = (l) => {
    const p = prazoLic(l.encerramento_proposta), obj = l.objeto || '', prioUF = prio.includes(l.uf);
    const marca = (s, ic, tit) => `<button class="ic${l.status === s ? ' on' : ''}" data-marca="${esc(l.chave)}" data-st="${l.status === s ? 'nova' : s}" title="${l.status === s ? 'Desmarcar' : tit}">${ic}</button>`;
    const ir = l.link_origem || l.link_pncp;
    if (!l._portal || l._portal === 'Não informado') l._portal = portalLic(l.link_origem, l.objeto);
    const plat = `<span class="lic-plat" data-plat="${esc(l.chave)}" title="Plataforma da disputa">🖥️ ${esc(l._portal)}</span>`;
    return `<tr class="${l.status === 'descartada' ? 'lic-desc' : ''}">
      <td class="esconde-cel"><a class="lic-num clica" data-det="${esc(l.chave)}">${l.id ? '#' + l.id : '<small>PNCP</small>'}</a></td>
      <td class="clica" data-det="${esc(l.chave)}"><div class="lic-obj1" title="${esc(obj)}">${esc(obj)}</div><div class="lic-org">${l._vivo ? `<span class="lic-match${l._exata ? ' exata' : ''}">${l._exata ? 'Expressão exata' : 'Palavras separadas'}</span> ` : ''}${l.chat_ativo ? `<span class="lic-chat${l.chat_novas ? ' novo' : ''}${l.chat_erro ? ' erro' : ''}" title="${l.chat_erro ? 'Chat: ' + esc(l.chat_erro) : l.chat_novas ? l.chat_novas + ' mensagem(ns) nova(s) no chat' : 'Chat monitorado'}">💬${l.chat_novas ? ' ' + l.chat_novas : l.chat_erro ? ' !' : ''}</span> ` : ''}${esc(l.orgao || '')}${l.provavel_servico ? ' · <i>parece serviço</i>' : ''}<span class="lic-km-cel"> · ${plat}</span>${l.observacao ? ' · 📝' : ''}</div></td>
      <td class="esconde-cel"><span class="lic-mod">${esc(l.modalidade || '—')}</span><div class="lic-org">${plat}</div></td>
      <td><b${prioUF ? ' class="lic-uf-prio" title="Estado prioritário"' : ''}>${esc(l.uf || '')}</b><div class="lic-org">${esc(l.municipio || '')}${kmTxt(l) ? `<span class="lic-km-cel"> · ${kmTxt(l)}</span>` : ''}</div></td>
      <td class="num esconde-cel lic-km">${kmTxt(l) || '—'}</td>
      <td class="num lic-valor" data-valor="${esc(l.chave)}">${l.valor_estimado ? valorCurto(l.valor_estimado) : l._vivo && !l._completo ? '<small class="lic-buscando">buscando…</small>' : '<small style="color:var(--muted)">não informado</small>'}</td>
      <td class="esconde-cel">${l.abertura_proposta ? dataBR(l.abertura_proposta) : '—'}</td>
      <td><span class="selo ${p.cls}" title="${l.encerramento_proposta ? 'Encerra ' + dataHoraBR(l.encerramento_proposta) : ''}">${p.dias === -1 ? 'Encerrada' : p.dias === 0 ? 'Encerra hoje' : p.dias === 9999 ? 'Sem prazo' : `Encerra em ${p.dias}d`}</span>${l.status !== 'nova' ? `<div class="lic-org">${STATUS_LIC[l.status]?.[0] || l.status}</div>` : ''}</td>
      <td class="lic-acoes">${marca('interesse', '☆', 'Interesse')}${marca('participando', '✓', 'Participando')}${marca('descartada', '✕', 'Descartar')}${ir ? `<a class="ic" href="${esc(ir)}" target="_blank" rel="noopener" title="${l.link_origem ? 'Abrir na plataforma (' + esc(l._portal) + ')' : 'Edital no PNCP'}">↗</a>` : ''}</td></tr>`;
  };
  // Quantidade de processos em cada opção dos filtros (com os outros filtros aplicados, como se só ela estivesse marcada no grupo).
  const FACETAS = { fUfs: 'ufs', fMod: 'modalidades', fSit: 'situacoes', fSt: 'status', fEsf: 'esferas', fPortal: 'portais' };
  const contarFacetas = () => {
    for (const [id, k] of Object.entries(FACETAS)) $$(`#${id} .multi-op label`).forEach((lb) => {
      const cb = $('input', lb); if (!cb) return;
      const n = filtrar({ ...F, [k]: [cb.value] }, false).length;
      let sp = $('.multi-n', lb); if (!sp) { sp = document.createElement('small'); sp.className = 'multi-n'; lb.append(sp); }
      sp.textContent = ` (${n.toLocaleString('pt-BR')})`; lb.classList.toggle('multi-zero', !n);
    });
  };
  const desenhar = () => {
    const l = filtrar(); contarFacetas();
    $('#contagem').textContent = `${l.length} resultado${l.length === 1 ? '' : 's'} · ${ordem.col ? 'ordenado pela coluna escolhida' : vivo ? 'expressão exata primeiro, depois as mais recentes' : 'estados prioritários primeiro, depois o prazo que vence antes'}`;
    $('#faixaVivo').innerHTML = vivo ? `<div class="lic-vivo"><span>🔎 Busca no PNCP, Brasil inteiro: <b>"${esc(vivo.texto)}"</b>${vivo.link ? ' (edital do link colado)' : ` · ${vivo.exatas} com a expressão exata${vivo.total > vivo.lista.length ? ` · mostrando as ${vivo.lista.length} mais recentes de ${vivo.total.toLocaleString('pt-BR')}` : ''}`}</span> <button class="btn" id="sairVivo">✕ Voltar para a lista do dia</button></div>` : '';
    if ($('#sairVivo')) $('#sairVivo').onclick = () => { $('#busca').value = ''; aplicar(); };
    $('#pontoFiltro').hidden = !filtrosAtivos();
    $$('th[data-ord]').forEach((th) => { th.classList.toggle('ordem', th.dataset.ord === ordem.col); th.classList.toggle('desc', th.dataset.ord === ordem.col && !ordem.asc); });
    $('#lista').innerHTML = l.slice(0, limite).map(linha).join('') || `<tr><td colspan="9" class="vazio">${vivo ? 'Nada no PNCP com essa busca e esses filtros. Tente outra palavra ou tire filtros.' : todas.length ? 'Nenhuma licitação com esses filtros.' : modo === 'acompanhando' ? 'Nenhuma licitação marcada com interesse ou participando.' : 'Nenhuma licitação em aberto encontrada ainda. A busca roda às 10h e às 15h.'}</td></tr>`;
    $('#maisBox').innerHTML = l.length > limite ? `<div class="acoes"><button class="btn" id="mais">Mostrar mais (${l.length - limite} restantes)</button></div>` : '';
    if ($('#mais')) $('#mais').onclick = () => { limite += 100; desenhar(); };
    if (vivo) completarVivo(l.slice(0, limite));
    $$('[data-marca]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); marcar(b.dataset.marca, b.dataset.st); }));
    $$('[data-det]').forEach((d) => (d.onclick = () => detalhe(d.dataset.det)));
  };
  const acha = (chave) => (vivo?.lista || []).find((x) => x.chave === chave) || todas.find((x) => x.chave === chave);
  const juntarMarcas = (lista) => { const por = new Map(todas.map((x) => [x.chave, x])); return lista.map((x) => (por.has(x.chave) ? Object.assign(por.get(x.chave), { _vivo: true, _exata: x._exata, link_origem: por.get(x.chave).link_origem || x.link_origem }) : x)); };
  // Busca ao vivo: o navegador consulta o PNCP direto (sem custo). Primeiro a expressão exata (no objeto e nos itens do edital),
  // depois as palavras separadas; acento não importa. Estados, esferas e modalidades vão na própria consulta; o resto filtra aqui.
  const buscarVivo = async (texto) => {
    const link = texto.match(/editais\/(\d{14})\/(\d{4})\/(\d+)/);
    if (link) {
      const d = await pncpJSON(`https://pncp.gov.br/api/consulta/v1/orgaos/${link[1]}/compras/${link[2]}/${link[3]}`);
      if (!d) throw new Error('Edital não encontrado no PNCP.');
      vivo = { texto, link: true, lista: juntarMarcas([licDaConsulta(d)]), total: 1, exatas: 1 };
      return;
    }
    const sit = F.situacoes.length ? F.situacoes : SIT_PADRAO, status = [];
    if (sit.some((s) => s !== 'encerrada')) status.push('recebendo_proposta');
    if (sit.includes('encerrada')) status.push('encerradas');
    const ufs = F.ufs.flatMap((u) => (u === '__pri' ? prio : [u])), ids = Object.entries(MODALIDADES_PNCP).filter(([, n]) => F.modalidades.includes(n)).map(([k]) => k);
    const base = { tipos_documento: 'edital', ordenacao: '-data', tam_pagina: 100 };
    if (ufs.length) base.ufs = ufs.join('|');
    if (F.esferas.length) base.esferas = F.esferas.join('|');
    if (ids.length) base.modalidades = ids.join('|');
    const consulta = async (q, st, paginas) => {
      let itens = [], total = 0;
      for (let p = 1; p <= paginas; p++) {
        const d = await pncpJSON('https://pncp.gov.br/api/search/?' + new URLSearchParams({ ...base, q, status: st, pagina: p }));
        total = d?.total || 0; itens = itens.concat(d?.items || []);
        if (!d?.items?.length || itens.length >= total) break;
      }
      return { itens, total };
    };
    const vistos = new Set(), lista = []; let total = 0, exatas = 0;
    const junta = (itens, exata) => itens.forEach((it) => { if (it.cancelado || !it.numero_controle_pncp || vistos.has(it.numero_controle_pncp)) return; vistos.add(it.numero_controle_pncp); lista.push(licDoPNCP(it, exata)); if (exata) exatas++; });
    for (const st of status) {
      const ex = await consulta(`"${texto.replace(/"/g, '')}"`, st, 5); junta(ex.itens, true); total += ex.total;
      if (/\s/.test(texto.trim())) { const pal = await consulta(texto.replace(/"/g, ''), st, 3); junta(pal.itens, false); total += Math.max(0, pal.total - ex.total); }
    }
    vivo = { texto, link: false, lista: juntarMarcas(lista), total, exatas };
  };
  // A busca do PNCP quase nunca traz o valor: completa, um por vez e sem a janela "carregando", as linhas que estão na tela.
  let rodadaCompletar = 0;
  const completarVivo = async (linhas) => {
    const minha = ++rodadaCompletar;
    for (const l of linhas.filter((x) => x._vivo && !x._completo && !x.valor_estimado).slice(0, 60)) {
      if (minha !== rodadaCompletar || !document.body.contains($('#lista'))) return;
      const m = String(l.link_pncp || '').match(/editais\/(\d{14})\/(\d{4})\/(\d+)/); l._completo = true;
      if (m) {
        try {
          const d = await pncpJSON(`https://pncp.gov.br/api/consulta/v1/orgaos/${m[1]}/compras/${m[2]}/${m[3]}`, true);
          if (d) { l.valor_estimado = d.valorTotalEstimado || null; l.link_origem = l.link_origem || d.linkSistemaOrigem || null; if (l.link_origem) { l._portal = portalLic(l.link_origem, l.objeto); $$(`[data-plat="${CSS.escape(l.chave)}"]`).forEach((e) => (e.textContent = '🖥️ ' + l._portal)); } l.abertura_proposta = l.abertura_proposta || d.dataAberturaProposta || null; l.encerramento_proposta = d.dataEncerramentoProposta || l.encerramento_proposta; l.srp = l.srp ?? d.srp; }
        } catch { l._completo = false; return; } // o PNCP pediu pausa: para e tenta de novo no próximo desenho
      }
      const td = $(`td[data-valor="${CSS.escape(l.chave)}"]`);
      if (td) td.innerHTML = l.valor_estimado ? valorCurto(l.valor_estimado) : '<small style="color:var(--muted)">não informado</small>';
      await new Promise((r) => setTimeout(r, 450));
    }
  };
  const aplicar = async () => {
    F = lerTela(); limite = 100;
    const texto = F.texto.trim();
    if (!texto || /^#\d+$/.test(texto)) { vivo = null; if (texto) { F.id = texto; F.texto = ''; } return desenhar(); }
    try { await buscarVivo(texto); } catch (err) { aviso(err.message || String(err), true); vivo = null; }
    desenhar();
    if (vivo?.link && vivo.lista[0]) detalhe(vivo.lista[0].chave);
  };

  const marcar = async (chave, status, observacao) => {
    const l = acha(chave); const dados = { status, status_por: S.perfil.full_name, status_em: new Date().toISOString() };
    if (observacao !== undefined) dados.observacao = observacao;
    try {
      if (!l.id) { // resultado da busca ao vivo que ainda não está guardado: grava o edital com a marcação
        const ja = await ok(sb.from('licitacoes').select('id,status,observacao').eq('chave', chave).maybeSingle());
        if (ja) Object.assign(l, ja);
        else {
          const novo = Object.fromEntries(Object.entries(l).filter(([k]) => !k.startsWith('_') && k !== 'id'));
          novo.palavras = vivo?.texto && !vivo.link ? ['busca: ' + vivo.texto] : [];
          const r = await ok(sb.from('licitacoes').insert({ ...novo, ...dados }).select('id').single());
          Object.assign(l, dados, { id: r.id, _portal: portalLic(l.link_origem, l.objeto) }); todas.push(l);
          aviso(observacao !== undefined && status === 'nova' ? 'Anotação salva.' : 'Marcada como ' + (STATUS_LIC[status]?.[0] || status) + '.'); return desenhar();
        }
      }
      await ok(sb.from('licitacoes').update(dados).eq('id', l.id)); const anot
 = observacao !== undefined && status === l.status; if (!todas.includes(l)) todas.push(l); Object.assign(l, dados); aviso(anot ? 'Anotação salva.' : status === 'nova' ? 'Marcação retirada.' : 'Marcada como ' + (STATUS_LIC[status]?.[0] || status) + '.'); desenhar();
    } catch (err) { falhou(err); }
  };
  const detalhe = async (chave) => {
    const l = acha(chave); if (!l) return; const p = prazoLic(l.encerramento_proposta); l._portal = l._portal && l._portal !== 'Não informado' ? l._portal : portalLic(l.link_origem, l.objeto);
    const m = String(l.link_pncp || '').match(/editais\/(\d{14})\/(\d{4})\/(\d+)/);
    const termo = vivo && !vivo.link ? vivo.texto : F.texto;
    const obs = await dialogo(`<h2 style="margin-top:0">${l.id ? '#' + l.id + ' · ' : ''}${esc(l.orgao || 'Licitação')}</h2>
      <p style="margin-top:0"><span class="selo ${p.cls}">${p.txt}</span> ${esc(l.uf || '')} · ${esc(l.municipio || '')} · ${esc(ESFERAS_LIC[l.esfera] || '')} · ${esc(l.modalidade || '')}${l.numero ? ' · nº ' + esc(l.numero) : ''}</p>
      ${l.unidade && l.unidade !== l.orgao ? `<p style="margin:0 0 8px">Unidade: ${esc(l.unidade)}</p>` : ''}
      ${kmTxt(l) ? `<p style="margin:0 0 8px">🚚 <b>${kmTxt(l)}</b> de Barreiras até ${esc(l.municipio || '')}${String(kmTxt(l)).startsWith('~') ? ' (estimativa)' : ' por estrada'}</p>` : ''}
      <p style="white-space:pre-wrap">${esc(l.objeto || '')}</p>
      <div class="lic-info">${l.abertura_proposta || l.encerramento_proposta ? `<div><b>Proposta:</b> ${l.abertura_proposta ? dataHoraBR(l.abertura_proposta) : '—'} - ${l.encerramento_proposta ? dataHoraBR(l.encerramento_proposta) : '—'}</div>` : ''}${l.valor_estimado ? `<div><b>Valor estimado:</b> ${brl(l.valor_estimado)}</div>` : ''}<div><b>Portal:</b> ${esc(l._portal)}</div>${l.situacao ? `<div><b>Situação:</b> ${esc(l.situacao)}</div>` : ''}${l.palavras?.length ? `<div class="lic-info-sec">Achada pelas palavras: ${esc(l.palavras.join(', '))}</div>` : ''}${l.status_por ? `<div class="lic-info-sec">Marcada por ${esc(l.status_por)} em ${new Date(l.status_em).toLocaleString('pt-BR')}</div>` : ''}</div>
      <div class="acoes" style="margin-top:0">${l.link_origem ? `<a class="btn" href="${esc(l.link_origem)}" target="_blank" rel="noopener">Abrir na plataforma ↗</a>` : ''}${l.link_pncp ? `<a class="btn azul" href="${esc(l.link_pncp)}" target="_blank" rel="noopener">Edital no PNCP ↗</a>` : ''}<button type="button" class="btn pri" id="dLerEdital">📑 Ler o edital</button></div>
      <h3 style="margin:14px 0 6px">💬 Chat do pregão</h3><div id="dChat"></div>
      ${m ? '<h3 style="margin:14px 0 6px">Itens do edital</h3><div id="dItens"><p class="carregando"></p></div><h3 style="margin:14px 0 6px">Arquivos</h3><div id="dArq"><p class="carregando"></p></div>' : ''}
      <label>Anotações da equipe</label><textarea id="dObs" rows="3" placeholder="Ex.: pedir catálogo, conferir habilitação, itens que atendemos">${esc(l.observacao || '')}</textarea>`, 'Salvar anotação', () => $('#dObs').value, () => {
      $('.fundo-dialogo:last-child .dialogo').classList.add('largo');
      if (m) carregarItens(m[1], m[2], m[3], termo);
      $('#dLerEdital').onclick = () => dialogoEdital(l, m).catch(falhou);
      painelChat(l);
    });
    if (obs !== null && obs !== undefined && obs !== (l.observacao || '')) marcar(chave, l.status, obs.trim() || null);
  };
  const painelChat = (l) => painelChatLic(l, $('#dChat'), desenhar);
  // Itens e arquivos do edital, direto do PNCP. Os itens que têm a palavra buscada sobem e ficam destacados.
  const carregarItens = async (cnpj, ano, seq, termo) => {
    const base = `https://pncp.gov.br/api/pncp/v1/orgaos/${cnpj}/compras/${ano}/${seq}`;
    try {
      let itens = [];
      for (let p = 1; p <= 10; p++) { const lote = (await pncpJSON(`${base}/itens?pagina=${p}&tamanhoPagina=50`)) || []; itens = itens.concat(lote); if (lote.length < 50) break; }
      const t = semAcento(termo).split(/\s+/).filter((x) => x.length > 2), bate = (d) => !!t.length && t.every((x) => semAcento(d).includes(x));
      const total = itens.reduce((s, i) => s + (Number(i.valorTotal) || 0), 0), achados = itens.filter((i) => bate(i.descricao)).length;
      const el = $('#dItens'); if (!el) return;
      el.innerHTML = itens.length ? `${achados ? `<p class="dica" style="margin:0 0 6px">"${esc(termo)}" aparece em <b>${achados}</b> ${achados === 1 ? 'item' : 'itens'} (em destaque, no topo).</p>` : ''}<div class="tabela lic-itens"><table><thead><tr><th>Nº</th><th>Descrição</th><th class="num">Qtd</th><th class="num esconde-cel">Unitário</th><th class="num">Total</th></tr></thead><tbody>${
        itens.sort((a, b) => bate(b.descricao) - bate(a.descricao) || a.numeroItem - b.numeroItem).map((i) => `<tr${bate(i.descricao) ? ' class="lic-item-ok"' : ''}><td>${i.numeroItem}</td><td>${esc(i.descricao || '')}</td><td class="num">${(Number(i.quantidade) || 0).toLocaleString('pt-BR')} ${esc(i.unidadeMedida || '')}</td><td class="num esconde-cel">${i.valorUnitarioEstimado ? brl(i.valorUnitarioEstimado) : '—'}</td><td class="num">${i.valorTotal ? brl(i.valorTotal) : '—'}</td></tr>`).join('')
      }</tbody>${total ? `<tfoot><tr><td colspan="4" class="num"><b>Total geral</b></td><td class="num"><b>${brl(total)}</b></td></tr></tfoot>` : ''}</table></div>` : '<p class="vazio">O órgão não publicou os itens no PNCP.</p>';
    } catch (err) { if ($('#dItens')) $('#dItens').innerHTML = `<p class="vazio">Não deu para buscar os itens agora: ${esc(err.message)}</p>`; }
    try {
      const arqs = (await pncpJSON(`${base}/arquivos`)) || [];
      // Mais novo primeiro, com a data em que o órgão publicou cada arquivo no PNCP (retificações e avisos aparecem no topo).
      const nomeArq = (a) => String(a.titulo || a.tipoDocumentoNome || 'Arquivo').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
      if ($('#dArq')) $('#dArq').innerHTML = arqs.length ? `<div class="lic-arqs">${arqs.sort((x, y) => String(y.dataPublicacaoPncp || '').localeCompare(String(x.dataPublicacaoPncp || ''))).map((a, i) => `<a class="lic-arq${i === 0 && arqs.length > 1 ? ' novo' : ''}" href="${esc(String(a.url || a.uri || '').replace('/pncp-api/v1/', '/api/pncp/v1/'))}" target="_blank" rel="noopener">
        <span>📄 <b>${esc(nomeArq(a))}</b>${a.tipoDocumentoNome && a.tipoDocumentoNome !== a.titulo ? ` <small>${esc(a.tipoDocumentoNome)}</small>` : ''}</span>
        <small>${a.dataPublicacaoPncp ? `publicado em ${dataHoraBR(a.dataPublicacaoPncp)}` : 'sem data'}${i === 0 && arqs.length > 1 ? ' · <b>mais recente</b>' : ''}</small></a>`).join('')}</div>` : '<p class="vazio">Sem arquivos no PNCP.</p>';
    } catch (err) { if ($('#dArq')) $('#dArq').innerHTML = `<p class="vazio">Não deu para buscar os arquivos agora: ${esc(err.message)}</p>`; }

  };

  // ----- eventos -----
  porTela(F);
  $$('details.multi').forEach((d) => { d.addEventListener('change', () => resumoMulti(d.id)); });
  document.addEventListener('click', function fecharMultis(e) { if (!document.body.contains($('#painel'))) return document.removeEventListener('click', fecharMultis); $$('details.multi[open]').forEach((d) => { if (!d.contains(e.target)) d.open = false; }); });
  $('#buscar').onclick = aplicar; $('#aplicar').onclick = aplicar;
  $('#busca').onkeydown = (e) => { if (e.key === 'Enter') aplicar(); };
  $('#busca').oninput = () => { if (!$('#busca').value.trim() && vivo) aplicar(); };
  $('#abreFiltros').onclick = () => { $('#painel').hidden = !$('#painel').hidden; };
  $('#limpar').onclick = () => { porTela({ ...FILTRO_LIC_VAZIO, texto: $('#busca').value, status: marcaPadrao }); aplicar(); };
  $$('th[data-ord]').forEach((th) => (th.onclick = () => { const c = th.dataset.ord; ordem = ordem.col !== c ? { col: c, asc: c !== 'valor_estimado' } : ordem.asc === (c !== 'valor_estimado') ? { col: c, asc: !ordem.asc } : { col: '', asc: true }; desenhar(); }));
  $('#atualizar').onclick = async () => { try { await carregar(); await aplicar(); aviso('Lista atualizada.'); } catch (err) { falhou(err); } };
  $('#salvar').onclick = async () => {
    const nome = await dialogo(`<h2 style="margin-top:0">Salvar filtro</h2><p class="dica" style="margin-top:0">Guarda a busca e os filtros de agora para usar depois (fica salvo neste aparelho).</p><label>Nome</label><input id="dNome" placeholder="Ex.: Limpeza na Paraíba até 7 dias">`, 'Salvar', () => $('#dNome').value.trim() || undefined);
    if (!nome) return;
    const lista = salvos().filter((s) => s.nome !== nome); lista.push({ nome, f: lerTela() }); localStorage.setItem(chaveSalvos, JSON.stringify(lista)); aviso('Filtro salvo.');
  };
  $('#verSalvos').onclick = async () => {
    const lista = salvos();
    const esc_ = await dialogo(`<h2 style="margin-top:0">Filtros salvos</h2>${lista.length ? lista.map((s, i) => `<div class="lic-salvo"><button class="btn" data-usa="${i}" style="flex:1;text-align:left">${esc(s.nome)}</button><button class="btn" data-apaga="${i}" title="Apagar">🗑</button></div>`).join('') : '<p class="vazio">Nenhum filtro salvo ainda. Monte a busca e toque em 💾 Salvar.</p>'}`, 'Fechar', () => null, () => {
      $$('[data-usa]').forEach((b) => (b.onclick = () => { porTela(lista[b.dataset.usa].f); aplicar(); $('.fundo-dialogo:last-child')._fechar(); }));
      $$('[data-apaga]').forEach((b) => (b.onclick = () => { lista.splice(b.dataset.apaga, 1); localStorage.setItem(chaveSalvos, JSON.stringify(lista)); b.parentNode.remove(); }));
    });
    return esc_;
  };
  aplicar();
}
// Lê o chat de um processo agora (botão "Verificar agora"): a função chat-licitacoes busca na plataforma e grava as novas.
async function verificarChatLic(l, zerar) {
  try {
    const { data, error } = await sb.functions.invoke('chat-licitacoes', { body: { acao: 'verificar', id: l.id } });
    if (error) { const d = await error.context?.json?.().catch(() => null); throw new Error(d?.motivo || error.message); }
    if (!data?.ok) throw new Error(data?.motivo || 'não deu para ler o chat agora');
    if (data.novas && zerar) { l.chat_novas = 0; await sb.from('licitacoes').update({ chat_novas: 0 }).eq('id', l.id); }
    aviso(data.motivo || (data.primeira ? `Chat lido: ${data.guardadas} mensagem(ns) guardada(s).` : data.novas ? `${data.novas} mensagem(ns) nova(s).` : 'Nenhuma mensagem nova.'));
  } catch (err) { aviso('Chat: ' + (err.message || err), true); }
  const r = await sb.from('licitacoes').select('chat_verificado_em,chat_erro,chat_novas').eq('id', l.id).maybeSingle();
  if (r.data) Object.assign(l, r.data);
}
// Chat do pregão: o sistema lê a sala pública da plataforma (sem login) a cada 5 min e avisa por e-mail. Só lê, nunca manda nada.
async function painelChatLic(l, el, aoMudar = () => {}) {
  if (!el) return;
  const cfgC = await cfgChat().catch(() => ({}));
  if (!l.id) { el.innerHTML = '<p class="dica" style="margin:0">Marque ⭐ Interesse ou ✓ Participando para poder monitorar o chat deste processo.</p>'; return; }
  const url = l.chat_url || (platChat(l.link_origem) ? l.link_origem : '') || '', pode = ['interesse', 'participando'].includes(l.status);
  const lerMsgs = async () => ok(sb.from('licitacoes_chat').select('autor,mensagem,item,enviada_em,destaque').eq('licitacao_id', l.id).order('enviada_em', { ascending: false }).order('id', { ascending: false }).limit(300));
  const desenharChat = async () => {
    const msgs = l.chat_url ? await lerMsgs().catch(() => []) : [];
    if (!document.body.contains(el)) return;
    const v = $('#cUrl')?.value ?? url;
    el.innerHTML = `<div class="lic-chat-cfg">
      <input id="cUrl" value="${esc(v)}" placeholder="Cole o link do processo na plataforma (Portal de Compras Públicas, BLL, BNC ou Licitanet)">
      <div class="lic-chat-linha"><label class="interruptor"><input type="checkbox" id="cAtivo"${l.chat_ativo ? ' checked' : ''}${pode ? '' : ' disabled'}> Monitorar o chat e avisar por e-mail</label>
      <span><button class="btn" id="cSalvar">Salvar</button> <button class="btn azul" id="cVer"${l.chat_url ? '' : ' disabled'}>⟳ Verificar agora</button></span></div>
      <p class="dica" style="margin:6px 0 0"><span id="cPlat">${platChatTxt(v)}</span>
        ${pode ? '' : ' Marque ⭐ Interesse ou ✓ Participando para ligar o monitor.'}
        ${l.chat_verificado_em ? `<br>Última leitura: ${horaBA(l.chat_verificado_em)}` : ''}${l.chat_erro ? ` · <b style="color:var(--red)">${esc(l.chat_erro)}</b>` : ''}</p></div>
      ${msgs.length ? `<div class="lic-chat-lista">${msgs.map((x) => msgChatHtml(x, cfgC)).join('')}</div>`
        : l.chat_url ? '<p class="vazio" style="margin:6px 0 0">Nenhuma mensagem lida ainda. Toque em ⟳ Verificar agora.</p>' : ''}`;
    $('#cUrl').oninput = () => { $('#cPlat').innerHTML = platChatTxt($('#cUrl').value.trim()); };
    $('#cSalvar').onclick = async () => {
      const u = $('#cUrl').value.trim(), q = platChat(u), ativo = $('#cAtivo').checked;
      if (u && !/^https?:\/\//i.test(u)) return aviso('Cole o link completo (começando com https://).', true);
      if (ativo && !(q && q.ok)) return aviso(q ? q.nome + ' pede captcha: o sistema não consegue ler o chat de lá.' : 'Plataforma não reconhecida para o chat.', true);
      try {
        const dados = { chat_url: u || null, chat_ativo: !!(ativo && u) };
        await ok(sb.from('licitacoes').update(dados).eq('id', l.id)); Object.assign(l, dados);
        aviso(dados.chat_ativo ? 'Monitor do chat ligado.' : 'Salvo. Monitor do chat desligado.'); aoMudar();
        if (dados.chat_ativo && !l.chat_verificado_em) await verificarChat();
        else await desenharChat();
      } catch (err) { falhou(err); }
    };
    $('#cVer').onclick = verificarChat;
  };
  const verificarChat = async () => { await verificarChatLic(l, true); aoMudar(); await desenharChat(); };
  await desenharChat();
  if (l.chat_novas) { l.chat_novas = 0; sb.from('licitacoes').update({ chat_novas: 0 }).eq('id', l.id).then(() => aoMudar()); }
}

// Licitações › Monitoramento de chat: todos os processos com o chat lido pelo sistema, num lugar só (pedido do dono, 13/12).
async function telaLicitacoesChat() {
  let lics = [], feed = [], cfg = {}, pal = PALAVRAS_CHAT_PADRAO;
  const AVISO_TXT = { todas: 'e-mail e notificação a cada mensagem nova; as que citam palavra-chave vêm com a prioridade', palavras: 'e-mail e notificação só quando uma palavra-chave for citada', urgentes: 'e-mail e notificação só quando uma palavra 🔴 urgente for citada' };
  const carregar = async () => {
    cfg = await cfgChat(true); pal = palavrasChat(cfg);
    lics = await ok(sb.from('licitacoes').select('id,fonte,orgao,unidade,uf,municipio,codigo_ibge,modalidade,numero,objeto,situacao,valor_estimado,status,link_origem,encerramento_proposta,chat_url,chat_ativo,chat_verificado_em,chat_erro,chat_novas')
      .in('status', ['interesse', 'participando']).order('id', { ascending: false }).limit(3000));
    const ids = lics.filter((l) => l.chat_url).map((l) => l.id);
    feed = ids.length ? await ok(sb.from('licitacoes_chat').select('licitacao_id,autor,mensagem,item,enviada_em,destaque').in('licitacao_id', ids).order('enviada_em', { ascending: false }).limit(80)) : [];
  };
  await Promise.all([carregar(), carregarDistancias()]);
  setTimeout(() => caixaPush($('#cPushBox')), 0);
  app.innerHTML = `${secao('licitacoes', '#/licitacoes/chat')}
    <div class="lic-cab"><div><h2 style="margin:0">Monitoramento de chat</h2><small id="cResumo" style="color:var(--muted)"></small></div>
      <span><button class="btn" id="cAtualiza">⟳ Atualizar</button> <button class="btn azul" id="cNovo">＋ Monitorar processo</button></span></div>
    <div id="cPushBox"></div><div id="cPalBox"></div>
    <div class="tabela lic-tab lic-chat-tab"><table><thead><tr><th class="esconde-cel">Nº</th><th>Processo</th><th class="esconde-cel">Plataforma</th><th class="esconde-cel">Última leitura</th><th>Chat</th><th>Ações</th></tr></thead><tbody id="cLista"></tbody></table></div>
    <div id="cPodem"></div>
    <h3 style="margin:18px 0 8px">Últimas mensagens</h3><div id="cFeed"></div>`;
  const porId = () => new Map(lics.map((l) => [l.id, l]));
  const situacao = (l) => !l.chat_ativo ? '<span class="selo">desligado</span>' : l.chat_erro ? `<span class="selo vencido" title="${esc(l.chat_erro)}">erro na leitura</span>` : l.chat_novas ? `<span class="lic-chat novo">💬 ${l.chat_novas} nova${l.chat_novas === 1 ? '' : 's'}</span>` : l.chat_verificado_em ? '<span class="selo recebido">em dia</span>' : '<span class="selo">aguardando 1ª leitura</span>';
  const desenhar = () => {
    const mon = lics.filter((l) => l.chat_url).sort((a, b) => (b.chat_ativo - a.chat_ativo) || (b.chat_novas - a.chat_novas) || b.id - a.id);
    const podem = lics.filter((l) => !l.chat_url && platChat(l.link_origem)?.ok);
    const ativos = mon.filter((l) => l.chat_ativo), novas = ativos.reduce((t, l) => t + (l.chat_novas || 0), 0), erros = ativos.filter((l) => l.chat_erro).length;
    $('#cResumo').textContent = `${ativos.length} processo${ativos.length === 1 ? '' : 's'} monitorado${ativos.length === 1 ? '' : 's'} · ${novas} mensage${novas === 1 ? 'm nova' : 'ns novas'}${erros ? ` · ${erros} com erro` : ''}`;
    $('#cLista').innerHTML = mon.map((l) => `<tr${l.chat_ativo ? '' : ' class="lic-desc"'}>
      <td class="esconde-cel"><a class="lic-num clica" data-chat="${l.id}">#${l.id}</a></td>
      <td class="clica" data-chat="${l.id}"><div class="lic-obj1">${esc(l.orgao || 'Processo')}${l.numero ? ' · nº ' + esc(l.numero) : ''}</div><div class="lic-org">${esc([l.municipio, l.uf].filter(Boolean).join('/'))}${kmTxt(l) ? ' · ' + kmTxt(l) + ' de Barreiras' : ''}${l.modalidade ? ' · ' + esc(l.modalidade) : ''}${l.situacao && l.fonte === 'manual' ? ' · ' + esc(l.situacao) : ''}</div>${l.objeto && l.objeto !== l.orgao ? `<div class="lic-chat-obj">${esc(String(l.objeto).slice(0, 220))}</div>` : ''}</td>
      <td class="esconde-cel">${esc(platChat(l.chat_url)?.nome || portalLic(l.chat_url))}</td>
      <td class="esconde-cel">${horaBA(l.chat_verificado_em) || '—'}</td>
      <td>${situacao(l)}</td>
      <td class="lic-acoes"><button class="ic" data-chat="${l.id}" title="Ver o chat">💬</button><button class="ic" data-ver="${l.id}" title="Verificar agora">⟳</button><button class="ic${l.chat_ativo ? ' on' : ''}" data-liga="${l.id}" title="${l.chat_ativo ? 'Desligar o monitor' : 'Ligar o monitor'}">${l.chat_ativo ? '⏸' : '▶'}</button><a class="ic" href="${esc(l.chat_url)}" target="_blank" rel="noopener" title="Abrir na plataforma">↗</a><button class="ic lic-tira" data-tira-chat="${l.id}" title="Excluir do monitoramento">🗑</button></td></tr>`).join('')
      || '<tr><td colspan="6" class="vazio">Nenhum processo monitorado ainda. Toque em ＋ Monitorar processo.</td></tr>';
    $('#cPodem').innerHTML = podem.length ? `<h3 style="margin:18px 0 8px">Dá para monitorar (marcados com interesse ou participando)</h3><div class="lic-podem">${podem.map((l) => `<div class="lic-podem-it"><span><b>#${l.id}</b> ${esc(l.orgao || '')}${l.numero ? ' · nº ' + esc(l.numero) : ''}<small> · ${esc(platChat(l.link_origem).nome)}</small></span><button class="btn" data-ligar="${l.id}">▶ Monitorar</button></div>`).join('')}</div>` : '';
    const ordemP = ordemPal();
    $('#cPalBox').innerHTML = `<div class="card lic-palavras"><div><b>🔔 Palavras-chave do chat</b> <small>· ${AVISO_TXT[cfg.aviso] || AVISO_TXT.todas}</small>
      <div class="lic-chips">${ordemP.map((p) => `<span class="lic-chip prio-${prioChat(cfg, p)}" title="${PRIO_CHAT[prioChat(cfg, p)].rot}">${PRIO_CHAT[prioChat(cfg, p)].ic} ${esc(p)}</span>`).join('')}</div></div>${ehAdmin() ? '<button class="btn" id="cPal">✎ Editar</button>' : ''}</div>`;
    if ($('#cPal')) $('#cPal').onclick = editarPalavras;
    const m = porId();
    $('#cFeed').innerHTML = feed.length ? `<div class="lic-chat-lista lic-feed">${feed.map((x) => { const l = m.get(x.licitacao_id) || {}; return msgChatHtml(x, cfg, `<a class="clica" data-chat="${x.licitacao_id}"><b>#${x.licitacao_id} ${esc(String(l.orgao || '').slice(0, 60))}</b></a> · `); }).join('')}</div>` : '<p class="vazio">Nenhuma mensagem lida ainda.</p>';
    $$('[data-chat]').forEach((b) => (b.onclick = () => abrir(Number(b.dataset.chat))));
    $$('[data-ver]').forEach((b) => (b.onclick = async () => { const l = m.get(Number(b.dataset.ver)); await verificarChatLic(l, false); await recarregar(); }));
    $$('[data-liga]').forEach((b) => (b.onclick = () => ligar(m.get(Number(b.dataset.liga)), !m.get(Number(b.dataset.liga)).chat_ativo)));
    $$('[data-ligar]').forEach((b) => (b.onclick = () => { const l = m.get(Number(b.dataset.ligar)); l.chat_url = l.link_origem; ligar(l, true); }));
    $$('[data-tira-chat]').forEach((b) => (b.onclick = () => excluir(m.get(Number(b.dataset.tiraChat)))));
  };
  const recarregar = async () => { await carregar(); desenhar(); };
  const editarPalavras = async () => {
    const linhaP = (p = '', pr = 'alta') => `<div class="lic-pal-linha"><input class="pPal" value="${esc(p)}" placeholder="Palavra ou frase"><select class="pPrio">${Object.entries(PRIO_CHAT).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => `<option value="${k}"${k === pr ? ' selected' : ''}>${v.ic} ${v.rot}</option>`).join('')}</select><button class="btn" type="button" data-tira title="Tirar">🗑</button></div>`;
    const r = await dialogo(`<h2 style="margin-top:0">🔔 Palavras-chave do chat</h2>
      <p class="dica" style="margin-top:0">Quando uma mensagem do chat citar uma destas palavras, ela fica com a cor da prioridade e o aviso chega com a prioridade e a palavra no título. Maiúscula e acento não importam.<br>🔴 <b>Urgente</b>: agir na hora (convocação, diligência, prazo). 🟠 <b>Importante</b>: ver no dia. 🔵 <b>Atenção</b>: só acompanhar.</p>
      <div id="pLista">${ordemPal().map((p) => linhaP(p, prioChat(cfg, p))).join('')}</div>
      <button class="btn" type="button" id="pMais">＋ Adicionar palavra</button>
      <label style="margin-top:12px">Quando avisar (e-mail e notificação no navegador/celular)</label>
      ${Object.entries({ todas: 'A cada mensagem nova (as que citam palavra-chave vêm com a prioridade)', palavras: 'Só quando citar uma palavra-chave', urgentes: 'Só quando citar uma palavra 🔴 urgente' }).map(([k, t]) => `<label class="interruptor"><input type="radio" name="pAviso" value="${k}"${(cfg.aviso || 'todas') === k ? ' checked' : ''}> ${t}</label>`).join('')}`, 'Salvar', () => {
      const prioridades = {}, destaques = [];
      $$('#pLista .lic-pal-linha').forEach((d) => { const p = $('.pPal', d).value.trim(); if (p && !destaques.includes(p)) { destaques.push(p); prioridades[p] = $('.pPrio', d).value; } });
      return { destaques, prioridades, aviso: $('input[name="pAviso"]:checked')?.value || 'todas' };
    }, () => {
      $('.fundo-dialogo:last-child .dialogo').classList.add('largo');
      const ligaTira = () => $$('#pLista [data-tira]').forEach((b) => (b.onclick = () => b.parentNode.remove()));
      $('#pMais').onclick = () => { $('#pLista').insertAdjacentHTML('beforeend', linhaP()); ligaTira(); $('#pLista .lic-pal-linha:last-child .pPal').focus(); };
      ligaTira();
    });
    if (!r) return;
    if (!r.destaques.length) return aviso('Informe pelo menos uma palavra-chave.', true);
    try {
      const atual = await cfgChat(true);
      await ok(sb.from('company_settings').update({ licitacoes_chat: { ...atual, destaques: r.destaques, prioridades: r.prioridades, aviso: r.aviso } }).eq('id', 1));
      aviso('Palavras-chave salvas. Valem na próxima leitura do chat.'); await recarregar();
    } catch (err) { falhou(err); }
  };
  const ordemPal = () => [...pal].sort((a, b) => PRIO_CHAT[prioChat(cfg, b)].n - PRIO_CHAT[prioChat(cfg, a)].n);
  const ligar = async (l, ativo) => {
    try {
      await ok(sb.from('licitacoes').update({ chat_url: l.chat_url, chat_ativo: ativo }).eq('id', l.id)); l.chat_ativo = ativo;
      aviso(ativo ? 'Monitor do chat ligado.' : 'Monitor do chat desligado.');
      if (ativo && !l.chat_verificado_em) await verificarChatLic(l, false);
      await recarregar();
    } catch (err) { falhou(err); }
  };
  // Tira o processo do monitoramento (pedido do dono, 13/12). Processo incluído só pelo link sai também da lista de Licitações (descartada);
  // o da busca do PNCP continua lá com a marcação que tinha. Para voltar, é só monitorar de novo.
  const excluir = async (l) => {
    if (!l) return;
    const manual = l.fonte === 'manual';
    if (!await confirmar(`Excluir o processo #${l.id} do monitoramento?\n${l.orgao || 'Processo'}${l.numero ? ' · nº ' + l.numero : ''}\nO sistema para de ler o chat e de avisar.${manual ? ' Como entrou só pelo link, ele sai também da lista de Licitações.' : ' Ele continua na lista de Licitações.'}`)) return;
    try {
      await ok(sb.from('licitacoes').update({ chat_url: null, chat_ativo: false, chat_novas: 0 }).eq('id', l.id));
      if (manual) await ok(sb.from('licitacoes').update({ status: 'descartada', status_por: S.perfil.full_name, status_em: new Date().toISOString() }).eq('id', l.id));
      aviso(`Processo #${l.id} excluído do monitoramento.`); await recarregar();
    } catch (err) { falhou(err); }
  };
  const abrir = async (id) => {
    const l = porId().get(id); if (!l) return;
    await dialogo(`<h2 style="margin-top:0">#${l.id} · ${esc(l.orgao || 'Processo')}</h2><p class="dica" style="margin-top:0">${esc([l.municipio, l.uf].filter(Boolean).join('/'))}${l.numero ? ' · nº ' + esc(l.numero) : ''}${l.objeto && l.objeto !== l.orgao ? '<br>' + esc(l.objeto) : ''}</p><div id="dChat"></div>`, 'Fechar', () => null, () => {
      $('.fundo-dialogo:last-child .dialogo').classList.add('largo');
      painelChatLic(l, $('#dChat'), () => {});
    });
    await recarregar();
  };
  $('#cAtualiza').onclick = () => recarregar().then(() => aviso('Lista atualizada.')).catch(falhou);
  $('#cNovo').onclick = async () => {
    const op = lics.filter((l) => !l.chat_ativo).map((l) => `<option value="${l.id}">#${l.id} · ${esc(String(l.orgao || '').slice(0, 70))}${l.numero ? ' · nº ' + esc(l.numero) : ''}</option>`).join('');
    const r = await dialogo(`<h2 style="margin-top:0">Monitorar processo</h2>
      <label>Processo da lista (marcados com interesse ou participando)</label>
      <select id="nLic"><option value="">— processo fora da lista —</option>${op}</select>
      <label>Link do processo na plataforma</label><input id="nUrl" placeholder="Cole aqui o link do processo (https://...)">
      <p class="dica" style="margin:6px 0 0">Só o link basta: o sistema puxa sozinho o número, o órgão, o município e o objeto.</p>
      <p class="dica" id="nPlat" style="margin:6px 0 0">${platChatTxt('')}</p>`, 'Monitorar', () => ({ id: Number($('#nLic').value) || null, url: $('#nUrl').value.trim() }), () => {
      const lic = () => lics.find((l) => l.id === Number($('#nLic').value));
      $('#nLic').onchange = () => { const l = lic(); if (l) $('#nUrl').value = l.chat_url || (platChat(l.link_origem) ? l.link_origem : ''); $('#nPlat').innerHTML = platChatTxt($('#nUrl').value.trim()); };
      $('#nUrl').oninput = () => { $('#nPlat').innerHTML = platChatTxt($('#nUrl').value.trim()); };
    });
    if (!r) return;
    const q = platChat(r.url);
    if (!/^https?:\/\//i.test(r.url)) return aviso('Cole o link completo do processo (começando com https://).', true);
    if (!(q && q.ok)) return aviso(q ? q.nome + ' pede captcha: o sistema não consegue ler o chat de lá.' : 'Plataforma não reconhecida: o monitor lê Portal de Compras Públicas, BLL, BNC e Licitanet.', true);
    try {
      let l = r.id ? lics.find((x) => x.id === r.id) : null;
      if (!l) {
        const ja = await ok(sb.from('licitacoes').select('id,status').eq('chave', 'link:' + r.url).maybeSingle());
        if (ja) { l = { id: ja.id }; if (!['interesse', 'participando'].includes(ja.status)) await ok(sb.from('licitacoes').update({ status: 'participando', status_por: S.perfil.full_name, status_em: new Date().toISOString() }).eq('id', ja.id)); }
        else l = await ok(sb.from('licitacoes').insert({ fonte: 'manual', chave: 'link:' + r.url, orgao: `Processo da ${q.nome} (lendo os dados…)`, link_origem: r.url, status: 'participando', status_por: S.perfil.full_name, status_em: new Date().toISOString(), chat_url: r.url, chat_ativo: true }).select('id').single());
      }
      l.chat_url = r.url;
      await ligar(l, true);
    } catch (err) { falhou(err); }
  };
  desenhar();
}

async function telaLicitacoesConfig() {
  if (!ehAdmin()) { app.innerHTML = '<p class="vazio">Acesso restrito ao administrador.</p>'; return; }
  const emp = await ok(sb.from('company_settings').select('licitacoes_config,licitacoes_coleta').eq('id', 1).single());
  const c = emp.licitacoes_config || {}, col = emp.licitacoes_coleta;
  const linhas = (a) => (a || []).join('\n');
  app.innerHTML = `${secao('licitacoes', '#/licitacoes/config')}
    <div class="card"><form id="fl">
      <label>Estados prioritários, em ordem (siglas separadas por vírgula)</label><input name="ufs" value="${esc((c.ufs_prioridade || UFS_PRIORIDADE_PADRAO).join(', '))}">
      <div class="linha"><div><label>Palavras-chave (uma por linha)</label><textarea name="palavras" rows="12">${esc(linhas(c.palavras))}</textarea>
        <p class="dica">O PNCP é consultado com cada frase exata, no Brasil inteiro. Mais palavras = mais oportunidades (e mais coisa para descartar).</p></div>
      <div><label>Parece serviço, não produto (uma por linha)</label><textarea name="exclusoes" rows="12">${esc(linhas(c.exclusoes))}</textarea>
        <p class="dica">Licitações com estes termos não somem: ficam escondidas por padrão e aparecem marcando "Mostrar também as que parecem serviço".</p></div></div>
      <p class="dica">Última busca: ${col?.em ? `${new Date(col.em).toLocaleString('pt-BR', { timeZone: 'America/Bahia' })} · ${col.encontradas} em aberto · ${col.novas} novas${col.erros?.length ? ' · falhas: ' + esc(col.erros.join(' | ')) : ''}` : 'ainda não rodou'}. As mudanças valem na próxima busca automática (10h e 15h).</p>
      <div class="acoes"><button class="btn pri">Salvar configuração</button></div></form></div>`;
  $('#fl').onsubmit = async (ev) => {
    ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    const lista = (t) => [...new Set(String(t).split('\n').map((x) => x.trim()).filter(Boolean))];
    const ufs = [...new Set(f.ufs.split(/[,;\s]+/).map((x) => x.trim().toUpperCase()).filter((x) => UFS_BR.includes(x)))];
    const palavras = lista(f.palavras); if (!palavras.length) return aviso('Informe pelo menos uma palavra-chave.', true);
    try { await ok(sb.from('company_settings').update({ licitacoes_config: { ufs_prioridade: ufs, palavras, exclusoes: lista(f.exclusoes) } }).eq('id', 1)); S.sujo = false; aviso('Configuração salva. Vale na próxima busca.'); } catch (err) { falhou(err); }
  };
}
async function telaDespesas(modo) {
  if (!ehAdmin()) { app.innerHTML = '<p class="vazio">Despesas: acesso restrito ao administrador.</p>'; return; }
  const topo = secao('financeiro', modo === 'nova' ? '#/financeiro/despesas/nova' : '#/financeiro/despesas');
  if (modo === 'nova') { app.innerHTML = `${topo}<div id="form"></div>`; formDespesa(null, () => (location.hash = '#/financeiro/despesas'), () => (location.hash = '#/financeiro')); return; }
  app.innerHTML = `${topo}
  <div class="linha"><div style="flex:0 1 210px"><label>Mês de vencimento</label><input id="mes" type="month" value="" title="Deixe vazio para ver todos os meses"></div>
    <div style="flex:0 1 210px"><label>Situação</label><select id="sit"><option value="aberto" selected>Em aberto (a pagar)</option><option value="vencidas">Vencidas</option><option value="pago">Pagas</option><option value="">Todas</option></select></div>
    <div><label>Buscar</label><input id="busca" placeholder="Descrição ou fornecedor"></div></div>
  <p style="color:var(--muted);margin:6px 0 0;font-size:13px">Mês vazio = todos os meses. Clique numa despesa para editar, marcar como paga ou excluir.</p>
  <div class="acoes"><a class="btn pri" href="#/financeiro/despesas/nova">＋ Nova despesa</a><button class="btn azul" id="relatorio">📄 Gerar relatório (PDF)</button></div>
  <div id="form"></div><div id="kpis" class="grade" style="margin-top:12px"></div><div id="cats"></div>
  <div class="tabela" style="margin-top:12px"><table><thead><tr><th>Vencimento</th><th>Descrição</th><th class="esconde-cel">Categoria</th><th class="esconde-cel">Fornecedor</th><th class="num">Valor</th><th>Situação</th></tr></thead><tbody id="lista"></tbody></table></div>`;
  let atual = [];
  const carregar = async () => {
    const m = $('#mes').value; let q = sb.from('expenses').select('*').order('due_date').order('description').limit(2000);
    if (m) { const [a, b] = mesRange(m); q = q.gte('due_date', a).lte('due_date', b); }
    const t = limpaBusca($('#busca').value); if (t) q = q.or(`description.ilike.%${t}%,supplier.ilike.%${t}%,category.ilike.%${t}%`);
    let ds = await ok(q);
    const sit = $('#sit').value;
    if (sit === 'aberto') ds = ds.filter((d) => d.status === 'aberto'); if (sit === 'pago') ds = ds.filter((d) => d.status === 'pago');
    if (sit === 'vencidas') ds = ds.filter((d) => d.status === 'aberto' && diasAtraso(d.due_date) > 0);
    atual = ds;
    const soma = (l) => l.reduce((s, d) => s + Number(d.amount), 0);
    const pagas = ds.filter((d) => d.status === 'pago'), abertas = ds.filter((d) => d.status === 'aberto'), venc = abertas.filter((d) => diasAtraso(d.due_date) > 0);
    $('#kpis').innerHTML = `<div class="kpi"><small>Total de despesas</small><strong>${brl(soma(ds))}</strong></div><div class="kpi"><small>Pagas</small><strong>${brl(soma(pagas))}</strong></div>
      <div class="kpi"><small>A pagar</small><strong>${brl(soma(abertas))}</strong></div><div class="kpi"><small>Vencidas</small><strong style="color:var(--red)">${brl(soma(venc))}</strong></div>`;
    const porCat = {}; ds.forEach((d) => (porCat[d.category] = (porCat[d.category] || 0) + Number(d.amount)));
    $('#cats').innerHTML = Object.keys(porCat).length ? `<div class="card" style="margin-top:12px"><b>Por categoria</b><div style="margin-top:8px">${Object.entries(porCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => `<div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-bottom:1px solid var(--line)"><span>${esc(c)}</span><b>${brl(v)}</b></div>`).join('')}</div></div>` : '';
    $('#lista').innerHTML = ds.map((d) => `<tr class="clica" data-id="${d.id}"><td>${dataBR(d.due_date)}${d.original_due_date && d.original_due_date !== d.due_date ? `<br><small style="color:var(--muted)">dia útil (era ${dataBR(d.original_due_date)})</small>` : ''}</td><td>${esc(d.description)}</td><td class="esconde-cel">${esc(d.category)}</td><td class="esconde-cel">${esc(d.supplier || '')}</td><td class="num"><b>${brl(d.amount)}</b></td><td>${seloDespesa(d)}</td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Nenhuma despesa neste filtro.</td></tr>';
    $$('#lista tr[data-id]').forEach((tr) => (tr.onclick = () => formDespesa(ds.find((d) => d.id === tr.dataset.id), carregar)));
  };
  let tt; $('#busca').oninput = () => { clearTimeout(tt); tt = setTimeout(carregar, 300); }; $('#mes').onchange = carregar; $('#sit').onchange = carregar;
  $('#relatorio').onclick = () => pdfDespesas(atual, [$('#mes').value && 'Mês: ' + $('#mes').value.split('-').reverse().join('/'), $('#sit').selectedOptions[0].text, $('#busca').value.trim() && 'Filtro: ' + $('#busca').value.trim()].filter(Boolean).join(' • ')).catch(falhou);
  carregar();
}
// ---------- dias úteis ----------
// Feriados nacionais (fixos e móveis, incluindo Carnaval e Corpus Christi, quando os bancos não abrem) + 2 de Julho (Bahia).
function pascoa(ano) {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return new Date(ano, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1);
}
const _feriados = {};
function feriadosDoAno(ano) {
  if (_feriados[ano]) return _feriados[ano];
  const iso = (dt) => dt.toLocaleDateString('sv-SE'); const p = pascoa(ano); const mais = (n) => new Date(p.getFullYear(), p.getMonth(), p.getDate() + n);
  const lista = { [`${ano}-01-01`]: 'Confraternização Universal', [`${ano}-04-21`]: 'Tiradentes', [`${ano}-05-01`]: 'Dia do Trabalho', [`${ano}-07-02`]: 'Independência da Bahia', [`${ano}-09-07`]: 'Independência do Brasil',
    [`${ano}-10-12`]: 'Nossa Senhora Aparecida', [`${ano}-11-02`]: 'Finados', [`${ano}-11-15`]: 'Proclamação da República', [`${ano}-11-20`]: 'Consciência Negra', [`${ano}-12-25`]: 'Natal',
    [iso(mais(-48))]: 'Carnaval', [iso(mais(-47))]: 'Carnaval', [iso(mais(-2))]: 'Sexta-feira Santa', [iso(mais(60))]: 'Corpus Christi' };
  return (_feriados[ano] = lista);
}
// Se a data cair em sábado, domingo ou feriado, devolve o próximo dia útil (e o motivo).
function proximoDiaUtil(iso) {
  let dt = new Date(iso + 'T12:00:00'); const motivos = [];
  for (let n = 0; n < 15; n++) {
    const s = dt.toLocaleDateString('sv-SE'), fer = feriadosDoAno(dt.getFullYear())[s], dow = dt.getDay();
    if (dow !== 0 && dow !== 6 && !fer) return { data: s, motivo: motivos[0] || '' };
    motivos.push(fer || (dow === 6 ? 'sábado' : 'domingo')); dt.setDate(dt.getDate() + 1);
  }
  return { data: iso, motivo: '' };
}
// Datas de vencimento de uma despesa repetida: mesmo dia em cada mês (ou o último dia, se o mês for mais curto).
function datasRepetidas(iso, n) {
  const [y, m, dia] = iso.split('-').map(Number);
  return [...Array(Math.max(1, n))].map((_, k) => { const ult = new Date(y, m - 1 + k + 1, 0).getDate(); return new Date(y, m - 1 + k, Math.min(dia, ult)).toLocaleDateString('sv-SE'); });
}
function formDespesa(d, depois, aoCancelar) {
  d = d || {};
  $('#form').innerHTML = `<div class="card"><h2 style="margin-top:0">${d.id ? 'Editar despesa' : 'Nova despesa'}</h2><form id="fd">
    <div class="linha"><div style="flex:2 1 260px"><label>Descrição</label><input name="description" required value="${esc(d.description)}" placeholder="Ex.: Aluguel do depósito, Compra Candeias NF 1234"></div>
    <div><label>Categoria</label><select name="category">${CATEGORIAS.map((c) => `<option ${c === (d.category || 'Outros') ? 'selected' : ''}>${c}</option>`).join('')}</select></div></div>
    <div class="linha"><div><label>Fornecedor / a quem pagar</label><input name="supplier" value="${esc(d.supplier)}"></div><div><label>Valor (R$)</label><input name="amount" required inputmode="decimal" value="${d.amount != null ? String(d.amount).replace('.', ',') : ''}"></div><div><label>Data de vencimento</label><input type="date" name="due_date" required value="${String(d.original_due_date || d.due_date || hoje()).slice(0, 10)}"></div></div>
    <label style="display:flex;gap:8px;align-items:center;margin-top:12px;color:var(--ink)"><input type="checkbox" id="diaUtil" style="width:auto" ${d.business_day ? 'checked' : ''}> Pagamento somente em dia útil (se cair em sábado, domingo ou feriado, passa para o próximo dia útil)</label>
    <p class="dica" id="infoDiaUtil" hidden></p>
    <label style="display:flex;gap:8px;align-items:center;margin-top:12px;color:var(--ink)"><input type="checkbox" id="pago" style="width:auto" ${d.status === 'pago' ? 'checked' : ''}> Já está paga</label>
    <div class="linha" id="boxPago"><div><label>Data do pagamento</label><input type="date" name="paid_at" value="${String(d.paid_at || hoje()).slice(0, 10)}"></div><div><label>Forma de pagamento</label><select name="payment_method">${FORMAS.map((f) => `<option ${f === d.payment_method ? 'selected' : ''}>${f}</option>`).join('')}</select></div></div>
    ${d.id ? '' : '<div class="linha"><div style="flex:0 1 260px"><label>Repetir nos próximos meses (ex.: aluguel)</label><select name="repetir"><option value="1">Não repetir</option>' + [2, 3, 6, 12].map((n) => `<option value="${n}">${n} meses (inclui este)</option>`).join('') + '</select></div></div>'}
    <label>Observações</label><textarea name="notes">${esc(d.notes)}</textarea>
    <div class="acoes"><button class="btn pri">Salvar</button><button type="button" class="btn" id="cancela">Cancelar</button>${d.id ? '<button type="button" class="btn perigo" id="apaga">Excluir</button><button type="button" class="btn perigo" id="apagaProx" hidden></button>' : ''}</div></form></div>`;
  $('#form').scrollIntoView({ behavior: 'smooth' });
  // Despesa repetida (lançada junto com outras, ex.: DAS 12 meses): permite excluir esta e as próximas de uma vez.
  if (d.id && d.created_at) {
    sb.from('expenses').select('id,due_date').eq('created_at', d.created_at).eq('description', d.description).eq('status', 'aberto').gte('due_date', String(d.due_date).slice(0, 10)).then(({ data }) => {
      if (!data || data.length < 2 || !$('#apagaProx')) return;
      const b = $('#apagaProx'); b.hidden = false; b.textContent = `Excluir esta e as próximas (${data.length})`;
      b.onclick = async () => {
        if (!await confirmar(`Excluir ${data.length} despesas "${d.description}" (de ${dataBR(d.due_date)} em diante, só as não pagas)?`)) return;
        try { await ok(sb.from('expenses').delete().in('id', data.map((x) => x.id))); aviso(`${data.length} despesas excluídas.`); $('#form').innerHTML = ''; depois(); } catch (e) { falhou(e); }
      };
    });
  }
  const sinc = () => ($('#boxPago').hidden = !$('#pago').checked); $('#pago').onchange = sinc; sinc();
  // Mostra na hora em que dia o pagamento vai ficar (e, nas repetidas, o ajuste de cada mês).
  const infoUtil = () => {
    const box = $('#infoDiaUtil'), venc = $('#fd').due_date.value, rep = Number($('#fd').repetir?.value || 1);
    if (!$('#diaUtil').checked || !venc) { box.hidden = true; return; }
    const datas = datasRepetidas(venc, rep).map((x) => ({ x, u: proximoDiaUtil(x) }));
    const ajustadas = datas.filter((v) => v.u.data !== v.x);
    box.hidden = false;
    box.innerHTML = ajustadas.length ? `Ajustes para dia útil: ${ajustadas.slice(0, 6).map((v) => `${dataBR(v.x)} (${v.u.motivo}) → <b>${dataBR(v.u.data)}</b>`).join('; ')}${ajustadas.length > 6 ? ` e mais ${ajustadas.length - 6}` : ''}.` : `${dataBR(venc)} já é dia útil${rep > 1 ? ' (e os outros meses também)' : ''}.`;
  };
  $('#diaUtil').onchange = infoUtil; $('#fd').due_date.addEventListener('change', infoUtil); if ($('#fd').repetir) $('#fd').repetir.addEventListener('change', infoUtil); infoUtil();
  $('#cancela').onclick = () => (aoCancelar ? aoCancelar() : ($('#form').innerHTML = ''));
  if ($('#apaga')) $('#apaga').onclick = async () => { if (!await confirmar('Excluir a despesa "' + d.description + '"?')) return; try { await ok(sb.from('expenses').delete().eq('id', d.id)); aviso('Despesa excluída.'); $('#form').innerHTML = ''; depois(); } catch (e) { falhou(e); } };
  $('#fd').onsubmit = async (e) => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); const pago = $('#pago').checked; const rep = Number(f.repetir || 1); delete f.repetir;
    const util = $('#diaUtil').checked;
    const ajusta = (iso) => ({ original_due_date: iso, due_date: util ? proximoDiaUtil(iso).data : iso });
    const reg = { description: f.description.trim(), category: f.category, supplier: f.supplier.trim() || null, amount: num(f.amount), ...ajusta(f.due_date), business_day: util, notes: f.notes.trim() || null,
      status: pago ? 'pago' : 'aberto', paid_at: pago ? f.paid_at || hoje() : null, payment_method: pago ? f.payment_method : null };
    if (!reg.amount) return aviso('Informe o valor.', true);
    try {
      if (d.id) await ok(sb.from('expenses').update(reg).eq('id', d.id));
      else {
        const regs = datasRepetidas(f.due_date, rep).map((iso, k) => k === 0 ? { ...reg, created_by: S.perfil.full_name } : { ...reg, ...ajusta(iso), status: 'aberto', paid_at: null, payment_method: null, created_by: S.perfil.full_name });
        await ok(sb.from('expenses').insert(regs));
      }
      aviso(rep > 1 ? `Despesa lançada para ${rep} meses.` : 'Despesa salva.'); $('#form').innerHTML = ''; depois();
    } catch (err) { falhou(err); }
  };
}
async function pdfDespesas(lista, filtro) {
  const c = S.empresa || {};
  const { jsPDF } = window.jspdf; const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const logo = await carregarLogo();
  const M = 12, L = 186, NAVY = [3, 35, 68], TINTA = [13, 42, 74], CINZA = [96, 114, 138], LINHA = [223, 231, 240], FUNDO = [244, 247, 251], VERMELHO = [200, 55, 55];
  const agora = new Date().toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).slice(0, 17).replace(',', ' às');
  cabecalhoPdf(pdf, c, logo, 'RELATÓRIO DE DESPESAS', 'Contas a pagar', 'Gerado em ' + agora);
  const soma = (l) => l.reduce((s, d) => s + Number(d.amount), 0);
  const pagas = lista.filter((d) => d.status === 'pago'), abertas = lista.filter((d) => d.status === 'aberto'), venc = abertas.filter((d) => diasAtraso(d.due_date) > 0);
  let y = 48; const w = (L - 9) / 4;
  [['Total de despesas', brl(soma(lista)), TINTA], ['Pagas', brl(soma(pagas)), TINTA], ['A pagar', brl(soma(abertas)), TINTA], ['Vencidas', brl(soma(venc)), VERMELHO]].forEach(([r, v, cor], k) => {
    const x = M + k * (w + 3); pdf.setFillColor(...FUNDO); pdf.setDrawColor(...LINHA); pdf.roundedRect(x, y, w, 17, 2, 2, 'FD');
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(6.5); pdf.setTextColor(...CINZA); pdf.text(r.toUpperCase(), x + 4, y + 6); pdf.setFontSize(12); pdf.setTextColor(...cor); pdf.text(v, x + 4, y + 13);
  });
  y += 22;
  if (filtro) { pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8); pdf.setTextColor(...CINZA); pdf.text(filtro, M, y); y += 4; }
  const situacao = (d) => d.status === 'pago' ? 'Paga em ' + dataBR(d.paid_at) : textoPrazo(d.due_date);
  pdf.autoTable({
    startY: y + 1, margin: { left: M, right: M, top: 20, bottom: 22 },
    head: [['Vencimento', 'Descrição', 'Categoria', 'Fornecedor', 'Situação', 'Valor']],
    body: lista.map((d) => [dataBR(d.due_date), d.description, d.category, d.supplier || '', situacao(d), brl(d.amount)]),
    foot: [[{ content: `TOTAL (${lista.length} ${lista.length === 1 ? 'despesa' : 'despesas'})`, colSpan: 5, styles: { halign: 'right' } }, brl(soma(lista))]],
    theme: 'plain',
    styles: { font: 'helvetica', fontSize: 8, cellPadding: { top: 2, bottom: 2, left: 1.8, right: 1.8 }, textColor: TINTA, lineColor: LINHA, lineWidth: { bottom: 0.2 }, valign: 'middle' },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.5, lineWidth: 0 },
    footStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
    alternateRowStyles: { fillColor: [248, 250, 253] },
    columnStyles: { 0: { cellWidth: 20, fontStyle: 'bold' }, 2: { cellWidth: 32, textColor: CINZA }, 3: { cellWidth: 32 }, 4: { cellWidth: 30 }, 5: { cellWidth: 24, halign: 'right', fontStyle: 'bold' } },
    didParseCell: (k) => { if (k.section === 'body' && k.column.index === 4) { const t = String(k.cell.raw); k.cell.styles.fontStyle = 'bold'; k.cell.styles.textColor = t.startsWith('Paga') ? [60, 140, 30] : t.startsWith('Vencida') ? VERMELHO : t.startsWith('Vence hoje') ? [190, 120, 0] : TINTA; } if (k.section === 'head' && k.column.index === 5) k.cell.styles.halign = 'right'; },
    didDrawPage: (k) => { if (k.pageNumber > 1) { pdf.setFillColor(...NAVY); pdf.rect(0, 0, 210, 14, 'F'); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9); pdf.setTextColor(255, 255, 255); pdf.text('HIGIVARO  •  Relatório de despesas  •  ' + agora, M, 9); } },
  });
  // Resumo por categoria
  const porCat = {}; lista.forEach((d) => (porCat[d.category] = (porCat[d.category] || 0) + Number(d.amount)));
  if (Object.keys(porCat).length) {
    pdf.autoTable({ startY: pdf.lastAutoTable.finalY + 8, margin: { left: M, right: 210 - M - 100, bottom: 22 }, head: [['Por categoria', 'Total']], body: Object.entries(porCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, brl(v)]),
      theme: 'plain', styles: { fontSize: 8, textColor: TINTA, lineColor: LINHA, lineWidth: { bottom: 0.2 } }, headStyles: { fillColor: [47, 134, 222], textColor: [255, 255, 255], fontStyle: 'bold' }, columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } } });
  }
  if (!lista.length) { pdf.setFont('helvetica', 'normal'); pdf.setFontSize(10); pdf.setTextColor(...CINZA); pdf.text('Nenhuma despesa neste filtro.', 105, y + 25, { align: 'center' }); }
  rodapePdf(pdf, c);
  pdf.save(`Despesas-${hoje()}.pdf`);
}

// ---------- notas fiscais de entrada (compras) — só administrador ----------
// Carrega um script de CDN só quando for usado (pdf.js para PDF, ZXing para código de barras da foto).
const scriptsCarregados = {};
function carregarScript(src) {
  return (scriptsCarregados[src] = scriptsCarregados[src] || new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('não carregou ' + src)); document.head.appendChild(s); }));
}
// A chave de acesso (44 dígitos) já traz: UF, AAMM, CNPJ do emitente, modelo, série e número.
function dadosDaChave(ch) {
  ch = soDig(ch); if (ch.length !== 44) return null;
  return { access_key: ch, supplier_cnpj: formatarDoc(ch.slice(6, 20)), series: String(Number(ch.slice(22, 25))), number: String(Number(ch.slice(25, 34))) };
}
// XML da NF-e (procNFe ou NFe): fornecedor, número, data, itens, total e parcelas.
// XML pode vir em UTF-8 ou ISO-8859-1 (acentos): usa a codificação que o próprio arquivo declara.
async function lerTextoXml(f) {
  const buf = await f.arrayBuffer(); const ini = new TextDecoder('latin1').decode(buf.slice(0, 200));
  const cod = ((ini.match(/encoding=["']([\w-]+)/i) || [])[1] || 'utf-8').toLowerCase();
  try { return new TextDecoder(cod).decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}
// Lote e validade escritos no texto do item ("LOTE: 2410A VAL: 10/2027", "L.123 VENC 31/12/26", "FAB 01/24 VAL 01/27").
function loteValidadeDoTexto(t) {
  t = semAcento(t || '').toUpperCase();
  const lote = (t.match(/\b(?:LOTE[\s.:#-]*|LT[.:#-]\s*|L[.:#]\s*)([A-Z0-9][A-Z0-9\-\/]{1,19})/) || [])[1] || '';
  let val = '';
  const m = t.match(/\b(?:VALIDADE|VAL|VENC(?:IMENTO)?|VCTO|VCT|DT\.?\s*VAL)[\s.:#-]*(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4}|\d{1,2}[\/.\-]\d{4}|\d{1,2}[\/.\-]\d{2}\b)/);
  if (m) {
    const p = m[1].split(/[\/.\-]/);
    if (p.length === 3) { const a = p[2].length === 2 ? '20' + p[2] : p[2]; val = `${a}-${p[1].padStart(2, '0')}-${p[0].padStart(2, '0')}`; }
    else { const a = p[1].length === 2 ? '20' + p[1] : p[1]; const ult = new Date(Number(a), Number(p[0]), 0).getDate(); val = `${a}-${p[0].padStart(2, '0')}-${ult}`; } // só mês/ano: último dia do mês
    if (!/^(19|20)\d\d-(0[1-9]|1[0-2])-\d\d$/.test(val)) val = '';
  }
  return { lote: lote === 'OTE' ? '' : lote, val };
}
// Dados fiscais do produto tirados do item da nota de compra (pedido do dono, 05/12/2026: entrada com NCM e impostos automáticos).
// NCM e CEST: os do fornecedor. Origem: a do fornecedor; importado direto (1/6) vira "estrangeira adquirida no mercado interno" (2/7).
// ICMS: se o fornecedor já reteve o ICMS-ST (CST 10/30/60/70, CSOSN 201/202/203/500 ou valor de ST no item), a revenda do MEI sai
// com CSOSN 500 e CFOP 5405 (mercadoria com ST, contribuinte substituído); senão CSOSN 102 e CFOP 5102.
const CST_COM_ST = ['10', '30', '60', '70', '201', '202', '203', '500'];
function fiscalDoItemXml(det, prod, um, vST = 0) {
  const icms = det.getElementsByTagNameNS('*', 'ICMS')[0]?.firstElementChild || null;
  const cstForn = icms ? um(icms, 'CSOSN') || um(icms, 'CST') : '', origF = icms ? um(icms, 'orig') : '';
  const ncm = soDig(um(prod, 'NCM')), cest = soDig(um(prod, 'CEST'));
  const st = CST_COM_ST.includes(cstForn) || vST > 0 || (icms && Number(um(icms, 'vICMSSTRet')) > 0);
  return { ncm: /^\d{8}$/.test(ncm) && ncm !== '00000000' ? ncm : '', cest: /^\d{7}$/.test(cest) ? cest : '', origin: { 1: '2', 6: '7' }[origF] || (/^[0-8]$/.test(origF) ? origF : ''),
    cst: icms ? (st ? '500' : '102') : '', cfop: icms ? (st ? '5405' : '5102') : '', cstForn };
}
const fiscalResumo = (it) => { const f = it.fiscal || {}; if (it.acao === 'ignorar') return ''; if (!f.ncm) return ' · <b style="color:var(--red)">sem NCM na nota</b> (fica o do cadastro)'; return ` · <span title="Vai para o cadastro do produto (aba Tributos)">NCM ${f.ncm}${f.cest ? ' · CEST ' + f.cest : ''}${f.cst ? ` · CSOSN ${f.cst} / CFOP ${f.cfop}` : ''}</span>`; };
function lerXmlNfe(texto) {
  const doc = new DOMParser().parseFromString(texto, 'text/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('arquivo não é um XML válido');
  const um = (pai, nome) => { const el = (pai || doc).getElementsByTagNameNS('*', nome)[0]; return el ? el.textContent.trim() : ''; };
  const inf = doc.getElementsByTagNameNS('*', 'infNFe')[0];
  if (!inf) throw new Error('este XML não é de NF-e (não achei a tag infNFe)');
  const emit = doc.getElementsByTagNameNS('*', 'emit')[0];
  const itens = [...doc.getElementsByTagNameNS('*', 'det')].map((det) => {
    const prod = det.getElementsByTagNameNS('*', 'prod')[0];
    const ean = um(prod, 'cEAN'); const q = Number(um(prod, 'qCom')) || 0; const vProd = Number(um(prod, 'vProd')) || 0;
    // Lote e validade (grupo <rastro>, pode ter vários lotes por item).
    const rastros = [...det.getElementsByTagNameNS('*', 'rastro')].map((r) => ({ lote: um(r, 'nLote'), val: um(r, 'dVal') }));
    if (!rastros.length) { const lv = loteValidadeDoTexto(um(det, 'infAdProd') + ' ' + um(prod, 'xProd')); if (lv.lote || lv.val) rastros.push(lv); }
    // Frete, IPI e ICMS-ST destacados no item viram % sobre o valor dos produtos.
    const pct = (v) => (vProd ? Math.round((v / vProd) * 10000) / 100 : 0);
    const vFrete = Number(um(prod, 'vFrete')) || 0, vIPI = Number(um(det, 'vIPI')) || 0, vST = Number(um(det, 'vICMSST')) || 0;
    const fiscal = fiscalDoItemXml(det, prod, um, vST);
    return { supplier_code: um(prod, 'cProd'), ean: /^\d{8,14}$/.test(ean) ? ean : '', description: um(prod, 'xProd'), unit: um(prod, 'uCom'), quantity: q, unit_cost: q ? Math.round((vProd / q) * 10000) / 10000 : 0, vProd,
      lot: rastros.map((r) => r.lote).filter(Boolean).join(', '), expiry: rastros.map((r) => r.val).filter(Boolean).sort()[0] || '',
      xmlFrete: vFrete ? pct(vFrete) : null, xmlImposto: vIPI + vST ? pct(vIPI + vST) : null, fiscal };
  });
  const parcelas = [...doc.getElementsByTagNameNS('*', 'dup')].map((d) => ({ due_date: um(d, 'dVenc'), amount: Number(um(d, 'vDup')) || 0 })).filter((p) => p.amount);
  const tot = doc.getElementsByTagNameNS('*', 'ICMSTot')[0];
  const dest = doc.getElementsByTagNameNS('*', 'dest')[0];
  const prot = doc.getElementsByTagNameNS('*', 'infProt')[0];
  return {
    nota: { access_key: (inf.getAttribute('Id') || '').replace(/^NFe/, ''), number: um(null, 'nNF'), series: um(null, 'serie'), issue_date: (um(null, 'dhEmi') || um(null, 'dEmi')).slice(0, 10),
      supplier_name: um(emit, 'xNome'), supplier_cnpj: formatarDoc(um(emit, 'CNPJ') || um(emit, 'CPF')), total: Number(um(tot, 'vNF')) || 0, source: 'xml', xml: texto },
    xmlInfo: { modelo: um(null, 'mod'), ambiente: um(null, 'tpAmb'), destCnpj: soDig(um(dest, 'CNPJ') || um(dest, 'CPF')), vProd: Number(um(tot, 'vProd')) || 0,
      protStatus: um(prot, 'cStat'), protNumero: um(prot, 'nProt'), protMotivo: um(prot, 'xMotivo'), assinado: doc.getElementsByTagNameNS('*', 'Signature').length > 0 },
    itens, parcelas,
  };
}
// Dígito verificador da chave de acesso (módulo 11) e do CNPJ.
function chaveValida(ch) {
  ch = soDig(ch); if (ch.length !== 44) return false;
  let s = 0, p = 2; for (let i = 42; i >= 0; i--) { s += Number(ch[i]) * p; p = p === 9 ? 2 : p + 1; }
  const r = s % 11; return (r < 2 ? 0 : 11 - r) === Number(ch[43]);
}
function cnpjValido(c) {
  c = soDig(c); if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
  const dv = (base) => { let s = 0, p = base.length - 7; for (let i = 0; i < base.length; i++) { s += Number(base[i]) * p--; if (p < 2) p = 9; } const r = s % 11; return r < 2 ? 0 : 11 - r; };
  return dv(c.slice(0, 12)) === Number(c[12]) && dv(c.slice(0, 13)) === Number(c[13]);
}
// Consulta oficial da nota de compra na SEFAZ nacional (NFeDistribuicaoDFe), pela chave, com o certificado da HIGIVARO.
// Devolve a situação (autorizada / cancelada / denegada), os dados que a SEFAZ tem (emitente, valor, emissão) e,
// quando a SEFAZ já libera, o XML completo da nota.
async function consultarCompraSefaz(chave) {
  const r = await assinadorNFe('/nfe/distribuicao', { chave });
  const out = { cStat: String(r.cStat || ''), motivo: r.xMotivo || '', docs: r.docs || [] };
  const ler = (x) => new DOMParser().parseFromString(x, 'text/xml'), t = (d, k) => d.getElementsByTagNameNS('*', k)[0]?.textContent || '';
  for (const z of out.docs) {
    const d = ler(z.xml), sch = String(z.schema || '');
    if (/^resNFe/.test(sch)) Object.assign(out, { sit: { 1: 'autorizada', 2: 'denegada', 3: 'cancelada' }[t(d, 'cSitNFe')] || out.sit, cnpj: t(d, 'CNPJ') || t(d, 'CPF'), nome: t(d, 'xNome'), vNF: Number(t(d, 'vNF')) || 0, dhEmi: t(d, 'dhEmi'), protocolo: t(d, 'nProt') });
    else if (/^procNFe/.test(sch)) {
      const st = t(d.getElementsByTagNameNS('*', 'protNFe')[0] || d, 'cStat');
      Object.assign(out, { xmlCompleto: z.xml, sit: out.sit || (['100', '150'].includes(st) ? 'autorizada' : ['110', '301', '302', '303'].includes(st) ? 'denegada' : out.sit), cnpj: t(d.getElementsByTagNameNS('*', 'emit')[0], 'CNPJ'), nome: t(d.getElementsByTagNameNS('*', 'emit')[0], 'xNome'), vNF: Number(t(d.getElementsByTagNameNS('*', 'ICMSTot')[0], 'vNF')) || 0, dhEmi: t(d, 'dhEmi'), protocolo: t(d, 'nProt') });
    } else if (/^(resEvento|procEventoNFe)/.test(sch) && ['110111', '110112'].includes(t(d, 'tpEvento'))) out.cancelada = true;
  }
  if (out.cancelada) out.sit = 'cancelada';
  return out;
}
// Conferência da nota: dígitos, Receita e, com o programa do PC aberto, a consulta oficial na SEFAZ.
async function conferirNota(d) {
  const n = d.nota, x = d.xmlInfo || {}, r = [];
  const add = (st, txt) => r.push({ st, txt });
  if (n.access_key) {
    add(chaveValida(n.access_key) ? 'ok' : 'erro', chaveValida(n.access_key) ? 'Chave de acesso válida (dígito verificador confere).' : 'Chave de acesso INVÁLIDA (dígito verificador não confere).');
    const k = dadosDaChave(n.access_key);
    if (k && n.source === 'xml') add(soDig(k.supplier_cnpj) === soDig(n.supplier_cnpj) && k.number === String(Number(n.number)) && k.series === String(Number(n.series)) ? 'ok' : 'erro', 'Chave confere com CNPJ, número e série da nota.');
  } else add('aviso', 'Sem chave de acesso: não dá para conferir a nota.');
  const c = soDig(n.supplier_cnpj);
  if (c.length === 14) {
    if (!cnpjValido(c)) add('erro', 'CNPJ do fornecedor inválido.');
    else { const rf = await buscarCnpj(c); if (!rf) add('aviso', 'CNPJ do fornecedor não encontrado na Receita (ou consulta indisponível).'); else add(rf.situacao.includes('ativa') ? 'ok' : 'erro', `Fornecedor na Receita: ${rf.nome} (situação: ${rf.situacao}).`); }
  }
  if (n.source === 'xml') {
    const minha = soDig(S.empresa?.cnpj);
    if (minha) add(x.destCnpj === minha ? 'ok' : 'erro', x.destCnpj === minha ? 'Nota emitida para a HIGIVARO.' : `Nota emitida para OUTRO destinatário (${formatarDoc(x.destCnpj) || 'sem CNPJ'}).`);
    add(x.ambiente === '1' ? 'ok' : 'erro', x.ambiente === '1' ? 'Nota de produção (com valor fiscal).' : 'Nota de HOMOLOGAÇÃO/teste: SEM valor fiscal.');
    if (x.protStatus) add(['100', '150'].includes(x.protStatus) ? 'ok' : 'erro', `Protocolo da SEFAZ: ${x.protStatus} – ${x.protMotivo || ''} ${x.protNumero ? '(nº ' + x.protNumero + ')' : ''}`);
    else add('aviso', 'XML sem protocolo de autorização da SEFAZ (peça ao fornecedor o XML "procNFe" autorizado).');
    add(x.assinado ? 'ok' : 'aviso', x.assinado ? 'XML assinado digitalmente pelo emissor.' : 'XML sem assinatura digital.');
    const somaItens = d.itens.reduce((s, i) => s + (i.vProd || 0), 0);
    if (x.vProd) add(Math.abs(somaItens - x.vProd) < 0.05 ? 'ok' : 'erro', `Soma dos itens (${brl(somaItens)}) ${Math.abs(somaItens - x.vProd) < 0.05 ? 'confere' : 'NÃO confere'} com o total dos produtos (${brl(x.vProd)}).`);
    const somaParc = d.parcelas.reduce((s, p) => s + p.amount, 0);
    if (d.parcelas.length) add(Math.abs(somaParc - n.total) < 0.05 ? 'ok' : 'aviso', `Parcelas somam ${brl(somaParc)} (total da nota ${brl(n.total)}).`);
  }
  // Consulta oficial na SEFAZ (situação atual e valores)
  if (n.access_key && chaveValida(n.access_key)) {
    try {
      let sz = await consultarCompraSefaz(n.access_key);
      // Só veio o resumo (sem itens)? Registra a Ciência da Operação (evento 210210, não confirma a compra) e consulta
      // de novo: depois dela a SEFAZ entrega o XML completo. Pedido do dono em 04/12/2026; precisa do programa 1.3.
      if (sz.cStat === '138' && !sz.xmlCompleto && sz.sit === 'autorizada') {
        try {
          const ci = await assinadorNFe('/nfe/ciencia', { chave: n.access_key });
          if (ci.registrada) {
            add('ok', `Ciência da Operação registrada na SEFAZ${ci.cStat === '573' ? ' (já estava registrada)' : ''}${ci.protocolo ? ' · protocolo ' + ci.protocolo : ''}.`);
            await new Promise((r) => setTimeout(r, 4000));
            const sz2 = await consultarCompraSefaz(n.access_key);
            if (sz2.cStat === '138' && sz2.sit) sz = sz2;
            if (!sz.xmlCompleto) add('aviso', 'A SEFAZ ainda não liberou o XML completo (itens). Tente "Usar chave" de novo daqui a alguns minutos.');
          } else add('aviso', `Ciência da Operação não registrada: ${ci.cStat} – ${ci.xMotivo}`);
        } catch (e) { add('aviso', 'Não deu para registrar a Ciência da Operação (o programa HIGIVARO-NFe precisa ser a versão 1.3): ' + e.message); }
      }
      const quando = new Date().toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).slice(0, 17);
      if (sz.cStat === '138' && sz.sit) {
        add(sz.sit === 'autorizada' ? 'ok' : 'erro', `SEFAZ (consulta oficial em ${quando}): NF-e ${sz.sit.toUpperCase()}${sz.protocolo ? ' · protocolo ' + sz.protocolo : ''}.${sz.sit !== 'autorizada' ? ' Esta nota NÃO pode dar entrada no estoque.' : ''}`); if (sz.sit !== 'autorizada') r[r.length - 1].bloqueia = true;
        if (sz.cnpj) add(soDig(sz.cnpj) === soDig(n.supplier_cnpj) || !soDig(n.supplier_cnpj) ? 'ok' : 'erro', `Emitente na SEFAZ: ${sz.nome || ''} (${formatarDoc(sz.cnpj)})${soDig(n.supplier_cnpj) && soDig(sz.cnpj) !== soDig(n.supplier_cnpj) ? ' — DIFERENTE do fornecedor lido na nota' : ''}.`);
        if (sz.vNF) { if (!(Number(n.total) > 0)) n.total = sz.vNF; add(Math.abs(sz.vNF - Number(n.total)) < 0.05 ? 'ok' : 'erro', `Valor na SEFAZ: ${brl(sz.vNF)}${Math.abs(sz.vNF - Number(n.total)) < 0.05 ? ' (confere com a nota)' : ' — NÃO confere com o valor da nota (' + brl(n.total) + ')'}.`); }
        if (sz.dhEmi) { const de = sz.dhEmi.slice(0, 10); if (!n.issue_date) n.issue_date = de; add(de === n.issue_date ? 'ok' : 'aviso', `Emissão na SEFAZ: ${dataBR(de)}${de === n.issue_date ? '' : ' (na nota: ' + dataBR(n.issue_date) + ')'}.`); }
        if (!n.supplier_name && sz.nome) n.supplier_name = sz.nome;
        if (sz.xmlCompleto) d.xmlSefaz = sz.xmlCompleto;
      } else {
        const msg = { '137': 'a SEFAZ ainda não tem esta nota disponível para a HIGIVARO (tente de novo mais tarde).', '217': 'NF-e INEXISTENTE na SEFAZ para esta chave.', '640': 'a HIGIVARO não é destinatária desta nota (a SEFAZ não libera a consulta).', '641': 'a HIGIVARO não é destinatária desta nota (a SEFAZ não libera a consulta).', '632': 'nota com mais de 90 dias: a SEFAZ não libera mais a consulta por aqui.', '656': 'consultas demais em pouco tempo: a SEFAZ pediu para esperar 1 hora.' }[sz.cStat];
        add(sz.cStat === '217' || sz.cStat === '640' || sz.cStat === '641' ? 'erro' : 'aviso', `SEFAZ (consulta oficial): ${msg || sz.cStat + ' – ' + sz.motivo}`); if (sz.cStat === '217') r[r.length - 1].bloqueia = true;
      }
    } catch (e) { add('aviso', 'Não deu para consultar a SEFAZ agora: ' + e.message); }
  }
  return r;
}
// PDF do DANFE: lê o texto e procura a chave, o fornecedor ("Recebemos de ..."), a data e o valor total. Os itens são conferidos na revisão.
// DANFE em PDF: lê o texto com a posição de cada pedaço, remonta as linhas e tira chave, emissão, total, parcelas e itens.
// Funciona com PDF gerado pelo sistema emissor (com texto). PDF escaneado (imagem) não tem texto: aí só pela foto/chave.
const numBR = (s) => { s = String(s || '').trim(); if (!s) return 0; return s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) || 0 : Number(s) || 0; };
async function lerPdfDanfe(arq) {
  await carregarScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await arq.arrayBuffer()) }).promise;
  return lerTextoDanfe(await pedacosDoPdf(pdf));
}
async function pedacosDoPdf(pdf) {
  const pedacos = []; // { pg, x, y, s, w }
  for (let p = 1; p <= Math.min(pdf.numPages, 6); p++) {
    const tc = await (await pdf.getPage(p)).getTextContent();
    tc.items.forEach((i) => { const s = String(i.str || '').trim(); if (s) pedacos.push({ pg: p, x: i.transform[4], y: i.transform[5], s, w: i.width || 0 }); });
  }
  return pedacos;
}
function lerTextoDanfe(pedacos) {
  // Linhas: mesma página e mesma altura (tolerância de 2,5 pt), da esquerda para a direita.
  const linhas = [];
  pedacos.slice().sort((a, b) => a.pg - b.pg || b.y - a.y || a.x - b.x).forEach((q) => {
    const l = linhas.find((l) => l.pg === q.pg && Math.abs(l.y - q.y) <= 2.5);
    if (l) l.ps.push(q); else linhas.push({ pg: q.pg, y: q.y, ps: [q] });
  });
  linhas.forEach((l) => { l.ps.sort((a, b) => a.x - b.x); l.t = l.ps.map((q) => q.s).join(' ').replace(/\s+/g, ' ').trim(); });
  const texto = linhas.map((l) => l.t).join('\n'), plano = texto.replace(/\s+/g, ' ');
  // Valor logo abaixo de um rótulo (o DANFE põe o rótulo em cima e o valor embaixo, na mesma coluna).
  const abaixo = (rot, padrao) => {
    for (const r of pedacos.filter((q) => rot.test(q.s))) {
      const mesma = r.s.replace(rot, '').match(padrao); if (mesma) return mesma[0];
      const cands = pedacos.filter((q) => q.pg === r.pg && q.y < r.y - 1 && r.y - q.y < 22 && q.x > r.x - 40 && q.x < r.x + Math.max(r.w, 60) + 40 && padrao.test(q.s))
        .sort((a, b) => (r.y - a.y) - (r.y - b.y) || Math.abs(a.x - r.x) - Math.abs(b.x - r.x));
      if (cands[0]) return cands[0].s.match(padrao)[0];
    }
    return '';
  };
  const chaves = (plano.match(/(?:\d{4}\s?){10}\d{4}/g) || []).map(soDig).filter((c) => c.length === 44);
  const chave = chaves.find(chaveValida) || chaves[0] || '';
  const base = dadosDaChave(chave) || {};
  const nome = ((plano.match(/RECEBEMOS DE (.+?) OS PRODUTOS/i) || [])[1] || '').trim();
  const dinheiro = /[\d.]*\d,\d{2}/;
  const data = abaixo(/DATA D[AE] EMISS[ÃA]O/i, /\d{2}\/\d{2}\/\d{4}/) || (plano.match(/EMISS[ÃA]O\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i) || [])[1] || '';
  const total = abaixo(/VALOR TOTAL DA NOTA|V\. ?TOTAL DA NOTA/i, dinheiro) || (plano.match(/VALOR TOTAL DA NOTA\s*:?\s*R?\$?\s*([\d.]+,\d{2})/i) || [])[1] || '';
  const totalProd = abaixo(/VALOR TOTAL DOS PRODUTOS|V\. ?TOTAL PRODUTOS/i, dinheiro);
  const frete = abaixo(/VALOR DO FRETE/i, dinheiro), ipi = abaixo(/VALOR (TOTAL )?DO IPI/i, dinheiro), st = abaixo(/VALOR DO ICMS (SUBST|ST)/i, dinheiro);
  // Parcelas (FATURA / DUPLICATAS): pares "vencimento + valor".
  const iFat = texto.search(/FATURA|DUPLICATA/i), iCalc = texto.search(/C[ÁA]LCULO DO IMPOSTO/i);
  const trechoFat = iFat >= 0 ? texto.slice(iFat, iCalc > iFat ? iCalc : iFat + 800) : '';
  const parcelas = [...trechoFat.matchAll(/(\d{2}\/\d{2}\/\d{4})\D{0,25}?([\d.]*\d,\d{2})/g)].map((m) => ({ due_date: m[1].split('/').reverse().join('-'), amount: numBR(m[2]) })).filter((p) => p.amount > 0);
  // Itens: linhas do quadro "DADOS DO(S) PRODUTO(S)" com NCM (8 números), CST/CSOSN, CFOP, unidade, quantidade, valor unitário e total.
  const reItem = /^(\S+)\s+(.+?)\s+(\d{8}|\d{4}\.\d{2}\.\d{2})\s+(?:\d\/?\d{2,3}\s+|\d{3,4}\s+)?([1-7]\d{3})\s+([A-Za-zÀ-ú]{1,6}\.?)\s+([\d.]*\d(?:,\d{1,4})?)\s+([\d.]*\d,\d{2,10})\s+([\d.]*\d,\d{2})/;
  const fim = /DADOS ADICIONAIS|C[ÁA]LCULO DO ISSQN|INFORMA[ÇC][ÕO]ES COMPLEMENTARES|RESERVADO AO FISCO/i;
  const cabecalho = /C[ÓO]D(IGO)?\.? ?PROD|DESCRI[ÇC][ÃA]O DO PRODUTO|NCM\/?SH|CFOP|QUANT|V\. ?UNIT|VALOR UNIT/i;
  const itens = []; let dentro = false; // o quadro de produtos pode continuar nas páginas seguintes
  linhas.forEach((l, k) => {
    const t = l.t;
    if (/DADOS D[OE]S? PRODUTOS?/i.test(t)) { dentro = true; return; }
    if (!dentro) return;
    if (fim.test(t)) { dentro = false; return; }
    const m = t.match(reItem);
    if (!m && cabecalho.test(t)) return;
    if (m) {
      const q = numBR(m[6]), vu = numBR(m[7]), vt = numBR(m[8]);
      const ncmPdf = soDig(m[3]);
      itens.push({ supplier_code: m[1], ean: '', description: m[2].trim(), unit: m[5].replace('.', '').toUpperCase(), quantity: q, unit_cost: q ? Math.round((vt / q) * 10000) / 10000 : vu, vProd: vt, lot: '', expiry: '', xmlFrete: null, xmlImposto: null, fiscal: { ncm: /^\d{8}$/.test(ncmPdf) && ncmPdf !== '00000000' ? ncmPdf : '', cest: '', origin: '', cst: '', cfop: '' } });
    } else if (itens.length && l.pg === linhas[k - 1].pg && !/^[\d.,\s%]+$/.test(t) && t.length < 140) itens[itens.length - 1].description += ' ' + t; // descrição que quebrou de linha
  });
  // Lote e validade escritos na descrição (ex.: "LOTE: AS2611 VAL: 30/05/2027").
  itens.forEach((it) => {
    const d = it.description;
    const lote = (d.match(/\bLOTE?\s*[:.\-]?\s*([A-Z0-9][A-Z0-9\-\/]{1,20})/i) || [])[1];
    const val = (d.match(/\b(?:VAL(?:IDADE)?|VENC(?:IMENTO)?|DT\.? ?VAL)\s*[:.\-]?\s*(\d{2}\/\d{2}\/\d{2,4})/i) || [])[1];
    if (lote) it.lot = lote.toUpperCase();
    if (val) { const [dd, mm, aa] = val.split('/'); it.expiry = `${aa.length === 2 ? '20' + aa : aa}-${mm}-${dd}`; }
    it.description = d.replace(/\s+/g, ' ').trim().toUpperCase();
  });
  // Frete, IPI e ST da nota inteira rateados pelo valor dos produtos (vira % em cada item).
  const vp = numBR(totalProd) || itens.reduce((s, i) => s + i.vProd, 0);
  if (vp) { const pf = numBR(frete) / vp * 100, pi = (numBR(ipi) + numBR(st)) / vp * 100; itens.forEach((i) => { if (pf) i.xmlFrete = Math.round(pf * 100) / 100; if (pi) i.xmlImposto = Math.round(pi * 100) / 100; }); }
  return { nota: { ...base, supplier_name: nome, issue_date: data ? data.split('/').reverse().join('-') : '', total: numBR(total), source: 'pdf' }, itens, parcelas, texto: !!plano.trim() };
}
async function lerFotoDanfe(arq) {
  const url = URL.createObjectURL(arq);
  try {
    if ('BarcodeDetector' in window) {
      try { const img = await createImageBitmap(arq); const r = await new BarcodeDetector({ formats: ['code_128'] }).detect(img); const c = r.map((x) => soDig(x.rawValue)).find((x) => x.length === 44); if (c) return c; } catch { /* tenta ZXing */ }
    }
    await carregarScript('https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js');
    const r = await new ZXing.BrowserMultiFormatReader().decodeFromImageUrl(url);
    const c = soDig(r.getText()); return c.length === 44 ? c : '';
  } catch { return ''; } finally { URL.revokeObjectURL(url); }
}
async function telaNotas(modo) {
  if (!ehAdmin()) { app.innerHTML = '<p class="vazio">Notas fiscais: acesso restrito ao administrador.</p>'; return; }
  const topo = secao('notas', '#/notas/' + modo);
  if (modo === 'lista') {
    const ns = await ok(sb.from('purchase_invoices').select('id,number,series,issue_date,supplier_name,supplier_cnpj,total,items_count,source,created_at').order('created_at', { ascending: false }).limit(300));
    app.innerHTML = `${topo}<div class="tabela"><table><thead><tr><th>Emissão</th><th>NF</th><th>Fornecedor</th><th class="esconde-cel">Itens</th><th class="esconde-cel">Origem</th><th class="num">Total</th></tr></thead><tbody>
      ${ns.map((n) => `<tr class="clica" onclick="location.hash='#/nota/${n.id}'"><td>${dataBR(n.issue_date)}</td><td>${esc(n.number || '')}${n.series ? '/' + esc(n.series) : ''}</td><td>${esc(n.supplier_name || '')}<br><small style="color:var(--muted)">${esc(n.supplier_cnpj || '')}</small></td><td class="esconde-cel">${n.items_count}</td><td class="esconde-cel">${esc(n.source.toUpperCase())}</td><td class="num"><b>${brl(n.total)}</b></td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Nenhuma nota de entrada lançada ainda.</td></tr>'}</tbody></table></div>`;
    return;
  }
  if (modo === 'xml') {
    app.innerHTML = `${topo}<div class="card"><h2 style="margin-top:0">Entrada por XML</h2>
      <p>Escolha o arquivo <b>XML</b> da nota de compra (o fornecedor manda por e-mail junto com a nota). O sistema lê fornecedor, itens, custos e parcelas, e você confere antes de dar entrada.</p>
      <label class="btn azul grande" style="margin:0">📂 Escolher arquivo XML<input type="file" id="arq" accept=".xml,text/xml,application/xml" hidden></label></div><div id="rev"></div>`;
    $('#arq').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { await carregando('Lendo a nota fiscal…', async () => revisarNota(lerXmlNfe(await lerTextoXml(f)))); } catch (err) { falhou(err); }
    };
    return;
  }
  // PDF ou foto
  app.innerHTML = `${topo}<div class="card"><h2 style="margin-top:0">Entrada por PDF ou foto da nota</h2>
    <p>O sistema lê a <b>chave de acesso</b> (no PDF pelo texto, na foto pelo código de barras) e, com ela, o fornecedor, o número e o total. <b>Os itens você confere ou lança</b> na tela seguinte.</p>
    <div class="acoes"><label class="btn azul" style="margin:0">📄 Escolher PDF<input type="file" id="pdf" accept="application/pdf,.pdf" hidden></label>
    <label class="btn azul" style="margin:0">📷 Foto da nota<input type="file" id="foto" accept="image/*" capture="environment" hidden></label></div>
    <label>Ou digite a chave de acesso (44 números)</label><div class="linha"><input id="chave" inputmode="numeric" placeholder="0000 0000 0000 ..."><button class="btn" id="usarChave" style="flex:0 0 auto">Usar chave</button></div>
    <p id="pst" style="color:var(--muted)"></p></div><div id="rev"></div>`;
  const comChave = async (dados) => {
    if (dados.nota.supplier_cnpj && !dados.nota.supplier_name) { const r = await buscarCnpj(soDig(dados.nota.supplier_cnpj)); if (r) dados.nota.supplier_name = r.nome; }
    if (dados.nota.total && !dados.parcelas.length) dados.parcelas = [{ due_date: new Date(Date.now() + 30 * 864e5).toLocaleDateString('sv-SE'), amount: dados.nota.total }];
    revisarNota(dados);
  };
  $('#pdf').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return; $('#pst').textContent = 'Lendo o PDF…';
    try { const d = await carregando('Lendo o PDF da nota…', () => lerPdfDanfe(f)); $('#pst').textContent = !d.texto ? 'Este PDF é uma imagem escaneada (sem texto): use "Foto da nota", digite a chave ou, melhor, peça o XML ao fornecedor.' : (d.nota.access_key ? 'Chave encontrada: ' + d.nota.access_key : 'Não achei a chave no PDF.') + ' · ' + (d.itens.length ? d.itens.length + (d.itens.length === 1 ? ' item lido' : ' itens lidos') + ' do PDF. Confira tudo abaixo.' : 'Não consegui ler os itens deste PDF: lance os itens abaixo (ou use o XML).'); await comChave(d); } catch (err) { falhou(err); }
  };
  $('#foto').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return; $('#pst').textContent = 'Lendo o código de barras da foto…';
    const ch = await carregando('Lendo o código de barras da foto…', () => lerFotoDanfe(f));
    if (!ch) { $('#pst').textContent = 'Não consegui ler o código de barras. Tire a foto mais de perto, com boa luz e o código reto, ou digite a chave.'; return; }
    $('#pst').textContent = 'Chave lida: ' + ch; await comChave({ nota: { ...dadosDaChave(ch), source: 'foto', total: 0 }, itens: [], parcelas: [] });
  };
  $('#usarChave').onclick = async () => {
    const d = dadosDaChave($('#chave').value); if (!d) return aviso('A chave precisa ter 44 números.', true);
    await comChave({ nota: { ...d, source: 'manual', total: 0 }, itens: [], parcelas: [] });
  };
}
// Sugestões do estoque para um item da nota: separa as palavras importantes da descrição (tira "de", "cx", "c/"…),
// busca produtos que tenham qualquer uma delas e ordena pelos que têm mais palavras em comum (tamanho como "5l" vale mais).
const PALAVRAS_FRACAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'c', 'com', 'cx', 'caixa', 'un', 'und', 'unid', 'pct', 'pc', 'fd', 'fardo', 'emb', 'para', 'p', 'tipo', 'novo', 'nova', 'item', 'teste']);
// Normaliza medidas: "5 LT", "5 LITROS", "5L" → "5l"; "500 ML" → "500ml"; "1,6 KG" → "1.6kg".
const normMedidas = (t) => semAcento(t).replace(/(\d)[,](\d)/g, '$1.$2').replace(/(\d+(?:\.\d+)?)\s*(litros?|lts?|lt|l)\b/g, '$1l').replace(/(\d+(?:\.\d+)?)\s*ml\b/g, '$1ml').replace(/(\d+(?:\.\d+)?)\s*(kgs?|kilos?|kg)\b/g, '$1kg').replace(/(\d+(?:\.\d+)?)\s*(grs?|gramas?|g)\b/g, '$1g');
async function sugerirProdutos(desc) {
  const n = normMedidas(desc);
  const palavras = [...new Set(n.replace(/[^a-z0-9.]+/g, ' ').split(' ').filter((w) => w.length >= 2 && !PALAVRAS_FRACAS.has(w) && !/^\d+$/.test(w)))].slice(0, 10);
  if (!palavras.length) return [];
  const raizes = [...new Set(palavras.map((w) => w.replace(/^(\d+(?:\.\d+)?)(l|ml|kg|g)$/, '$1')))];
  const ps = await ok(sb.from('products').select('id,code,description,brand,unit,stock,price,cost,busca,sem_lote,validade_indeterminada').or(raizes.slice(0, 8).map((w) => `busca.ilike.%${w}%`).join(',')).limit(150));
  const medidasDe = (t) => (t.match(/\d+(?:\.\d+)?(?:l|ml|kg|g)\b/g) || []);
  const mDesc = medidasDe(n);
  const pont = ps.map((p) => {
    const alvo = normMedidas(`${p.description} ${p.brand || ''}`), mProd = medidasDe(alvo);
    let sc = palavras.reduce((t, w) => t + (alvo.includes(w) ? (/\d/.test(w) ? 3 : 1) : 0), 0);
    if (p.brand && n.includes(semAcento(p.brand))) sc += 2;            // mesma marca
    if (mDesc.length && mProd.length && !mDesc.some((x) => mProd.includes(x))) sc -= 3; // tamanho diferente
    return { p, s: sc };
  });
  const minimo = palavras.length >= 2 ? 2 : 1;
  return pont.filter((x) => x.s >= minimo).sort((a, b) => b.s - a.s || a.p.price - b.p.price).slice(0, 5).map((x) => x.p);
}
// Percentuais de preço do item: do XML (frete/imposto destacados) > do produto ligado > padrão do Admin.
function aplicarPercentuais(it, trocouProduto = false) {
  const pad = padroesPreco(), p = it.produto || {};
  // "Sem lote" / "Validade indeterminada" vêm marcados do cadastro do produto (se a nota não trouxe lote / validade).
  if (trocouProduto || it.semLote == null) it.semLote = !!p.sem_lote && !String(it.lot || '').trim();
  if (trocouProduto || it.validadeIndet == null) it.validadeIndet = !!p.validade_indeterminada && !it.expiry;
  if (trocouProduto || it.margin_pct == null) {
    it.freight_pct = it.xmlFrete ?? p.freight_pct ?? pad.freight_pct; it.tax_pct = it.xmlImposto ?? p.tax_pct ?? pad.tax_pct;
    it.other_pct = p.other_pct ?? pad.other_pct; it.margin_pct = p.margin_pct ?? pad.margin_pct;
  }
  // Lote novo: se o custo for o mesmo do produto, mantém o preço atual; se mudou, o preço do lote vem da formação de preço (sugerido).
  const custoNovo = (Number(it.unit_cost) || 0) / (Number(it.factor) || 1), mesmoCusto = p.cost != null && Math.abs(Number(p.cost) - custoNovo) < 0.005;
  it.precoManual = false; it.sale_price = it.acao === 'ligar' && p.price && mesmoCusto ? Number(p.price) : sugerido(it); it.update_price = false;
  // Mantendo o preço atual (mesmo custo), mantém o atacado atual, desde que não fique abaixo do custo; senão, atacado pela fórmula.
  const atacAtual = it.acao === 'ligar' && p.price && mesmoCusto && Number(p.price_wholesale) > 0 ? Number(p.price_wholesale) : null;
  it.sale_price_wholesale = atacAtual && atacAtual >= custoFinalDoItem(it) ? atacAtual : sugeridoAtac(it);
}
// Preço sugerido na entrada de nota: mesma formação de preço do cadastro (impostos automáticos + padrões do Admin).
const formacaoDoItem = (it) => ({ ...pricingPadrao(it.produto || {}), frete: it.freight_pct, ipi: it.tax_pct, st: 0, outros_c: it.other_pct, margem: it.margin_pct });
const sugerido = (it) => calcPreco((it.unit_cost || 0) / (it.factor || 1), formacaoDoItem(it)).preco;
// Atacado do lote pela formação de preço (reserva e margem do atacado no Admin), nunca pela proporção do varejo.
const sugeridoAtac = (it) => precoAtacadoFormado((it.unit_cost || 0) / (it.factor || 1), formacaoDoItem(it)).preco || null;
const custoFinalDoItem = (it) => calcPreco((it.unit_cost || 0) / (it.factor || 1), formacaoDoItem(it)).custoFinal;
const dec = (x) => (x == null || x === '' ? '' : String(x).replace('.', ','));
// Linha de lote/validade e formação de preço de cada item da nota.
function linhaPreco(it) {
  const sug = sugerido(it), ligado = it.acao === 'ligar' && it.produto;
  return `<div class="linha preco-item">
    <div style="flex:0 1 210px"><label>Lote${it.semLote ? '' : ' *'}</label><div class="campo-marca"><input data-c="lot" class="${it.lot || it.semLote ? '' : 'falta'}" value="${esc(it.semLote ? '' : it.lot || '')}"${it.semLote ? ' disabled placeholder="sem lote"' : ''}><label><input type="checkbox" data-c="semLote"${it.semLote ? ' checked' : ''}> Sem lote</label></div></div>
    <div style="flex:0 1 270px"><label>Validade${it.validadeIndet ? '' : ' *'}</label><div class="campo-marca"><input type="${it.validadeIndet ? 'text' : 'date'}" data-c="expiry" class="${it.expiry || it.validadeIndet ? '' : 'falta'}" value="${esc(it.validadeIndet ? '' : it.expiry || '')}"${it.validadeIndet ? ' disabled placeholder="indeterminada"' : ''}><label><input type="checkbox" data-c="validadeIndet"${it.validadeIndet ? ' checked' : ''}> Validade indeterminada</label></div></div>
    <div style="flex:0 1 80px"><label>Frete %</label><input data-c="freight_pct" inputmode="decimal" value="${dec(it.freight_pct)}"></div>
    <div style="flex:0 1 100px"><label>Imp. compra %</label><input data-c="tax_pct" inputmode="decimal" value="${dec(it.tax_pct)}"></div>
    <div style="flex:0 1 80px"><label>Outros %</label><input data-c="other_pct" inputmode="decimal" value="${dec(it.other_pct)}"></div>
    <div style="flex:0 1 90px"><label>Margem % *</label><input data-c="margin_pct" inputmode="decimal" class="${it.margin_pct === '' || it.margin_pct == null ? 'falta' : ''}" value="${dec(it.margin_pct)}"></div>
    <div style="flex:0 1 130px"><label>Preço varejo do lote *</label><input data-c="sale_price" inputmode="decimal" class="${it.sale_price > 0 ? '' : 'falta'}" value="${dec(it.sale_price)}"></div>
    <div style="flex:0 1 130px"><label>Preço atacado do lote</label><input data-c="sale_price_wholesale" inputmode="decimal" value="${dec(it.sale_price_wholesale ?? sugeridoAtac(it) ?? '')}" placeholder="opcional"></div>
  </div>
  ${(() => { const cf = custoFinalDoItem(it), ab = cf > 0 ? [Number(it.sale_price) > 0 && Number(it.sale_price) < cf ? 'varejo' : '', Number(it.sale_price_wholesale) > 0 && Number(it.sale_price_wholesale) < cf ? 'atacado' : ''].filter(Boolean) : []; return ab.length ? `<div class="dica" style="margin:4px 0;color:var(--red)"><b>⚠️ Preço de ${ab.join(' e ')} ABAIXO DO CUSTO (${brl(cf)}): prejuízo.</b></div>` : ''; })()}
  ${(it.lotesAtuais || []).length ? `<div class="dica" style="margin:4px 0"><b>📦 Lotes deste produto já em estoque</b> (continuam com o preço deles; o lote novo terá o preço acima):<br>${it.lotesAtuais.map((l) => `${esc(l.lote || 's/ nº')} · ${String(l.saldo).replace('.', ',')} un. · custo ${brl(l.custo)} · varejo ${brl(l.preco)}${Number(l.preco_atacado) > 0 ? ' · atacado ' + brl(l.preco_atacado) : ''}${l.validade ? ' · val. ' + dataBR(l.validade) : ''}${Math.abs(Number(l.custo) - (it.unit_cost || 0) / (it.factor || 1)) > 0.004 ? ' <b style="color:#b07800">(custo diferente)</b>' : ''}`).join('<br>')}</div>` : ''}
  <div class="dica" style="margin:4px 0">Preço sugerido: <b>${brl(sug)}</b>${sugeridoAtac(it) ? ` · atacado ${ATACADO_MIN}+ un.: <b>${brl(sugeridoAtac(it))}</b>` : ''} <button type="button" class="btn" data-usar="1" style="padding:2px 10px;margin-left:6px">Usar</button>
    ${ligado ? ` · preço atual do produto: <b>${brl(it.produto.price)}</b> <label style="display:inline-flex;gap:6px;align-items:center;margin:0 0 0 10px;color:var(--ink)"><input type="checkbox" data-c="update_price" style="width:auto" ${it.update_price ? 'checked' : ''}> atualizar o preço de venda</label>` : ''}</div>`;
}

// Revisão antes de dar entrada: liga cada item a um produto, define o fator (ex.: CX com 12 = 12) e as parcelas do contas a pagar.
async function revisarNota(dados) {
  const n = dados.nota, itens = dados.itens, parcelas = dados.parcelas;
  if (n.access_key) { const ja = await ok(sb.from('purchase_invoices').select('id,number').eq('access_key', n.access_key).maybeSingle()); if (ja) { aviso('Esta nota já foi lançada (NF ' + ja.number + ').', true); location.hash = '#/nota/' + ja.id; return; } }
  // Liga automaticamente: 1) o mesmo item já veio deste fornecedor antes; 2) mesmo código de barras.
  const cnpj = n.supplier_cnpj || '';
  let marcas = []; try { marcas = [...new Set((await ok(sb.from('products').select('brand').not('brand', 'is', null).limit(5000))).map((x) => String(x.brand).trim()).filter((b) => b.length >= 2))].sort((a, b) => b.length - a.length); } catch { /* sem marcas */ }
  for (const it of itens) {
    let pid = null, fator = 1;
    if (it.supplier_code && cnpj) {
      const ant = await ok(sb.from('purchase_items').select('product_id,factor,purchase_invoices!inner(supplier_cnpj)').eq('supplier_code', it.supplier_code).eq('purchase_invoices.supplier_cnpj', cnpj).not('product_id', 'is', null).limit(1));
      if (ant[0]) { pid = ant[0].product_id; fator = Number(ant[0].factor) || 1; }
    }
    if (!pid && it.ean) { const p = await ok(sb.from('products').select('id').eq('ean', it.ean).limit(1)); if (p[0]) pid = p[0].id; }
    if (fator === 1 && /^(CX|CAIXA|FD|FARDO|PCT|PACOTE|DZ|KIT)/i.test(it.unit || '')) { const m = semAcento(it.description).match(/(?:\b(\d{1,3})\s*x\s*\d|c\/\s*(\d{1,3})\b|\bcom\s+(\d{1,3})\b)/); const f = m && Number(m[1] || m[2] || m[3]); if (f > 1) fator = f; }
    it.factor = fator; it.acao = pid ? 'ligar' : 'escolher';
    if (!it.novoMarca) { const d = ' ' + semAcento(it.description) + ' '; it.novoMarca = marcas.find((b) => d.includes(' ' + semAcento(b) + ' ')) || ''; }
    if (!it.novoUnid) it.novoUnid = (it.unit || 'UND').toUpperCase();
    if (pid) it.produto = (await ok(sb.from('products').select('*').eq('id', pid).single()));
    else { it.sugestoes = await sugerirProdutos(it.description); if (!it.sugestoes.length) it.acao = 'novo'; }
    aplicarPercentuais(it);
  }
  try { const lm = await lotesDosProdutos(itens.map((i) => i.produto?.id)); itens.forEach((i) => (i.lotesAtuais = i.produto ? lm[i.produto.id] || [] : [])); } catch { /* sem lotes */ }
  const conferencia = await conferirNota(dados); n.checks = conferencia;
  if (dados.xmlSefaz && n.source !== 'xml') { try { const dx = lerXmlNfe(dados.xmlSefaz); if (await confirmar('A SEFAZ entregou o XML oficial completo desta nota (itens, valores e parcelas). Preencher a entrada com ele?', '✅ Sim, preencher')) return revisarNota(dx); } catch { /* segue com o que tem */ } }
  S.sujo = true; // nota carregada e ainda não lançada: sair pede confirmação
  const fonte = { xml: 'XML', pdf: 'PDF', foto: 'foto', manual: 'chave digitada' }[n.source] || n.source;
  const icone_ = { ok: '✅', erro: '❌', aviso: '⚠️', info: 'ℹ️' };
  $('#rev').innerHTML = `<div class="card conferencia"><h2 style="margin-top:0">Conferência da nota</h2>${conferencia.map((c) => `<div class="conf-${c.st}">${icone_[c.st]} ${esc(c.txt)}</div>`).join('')}</div>
  <div class="card"><h2 style="margin-top:0">Conferir nota antes de dar entrada <small style="color:var(--muted);font-weight:400">(lida do ${fonte})</small></h2>
    <div class="linha"><div style="flex:2 1 260px"><label>Fornecedor</label><input id="nForn" value="${esc(n.supplier_name)}"></div><div><label>CNPJ</label><input id="nCnpj" value="${esc(n.supplier_cnpj)}"></div></div>
    <div class="linha"><div><label>Nº da NF</label><input id="nNum" value="${esc(n.number)}"></div><div><label>Série</label><input id="nSerie" value="${esc(n.series)}"></div><div><label>Emissão${!n.issue_date && n.access_key ? ` <small style="color:var(--muted)">(pela chave: ${n.access_key.slice(4, 6)}/20${n.access_key.slice(2, 4)})</small>` : ''}</label><input type="date" id="nData" value="${esc(n.issue_date)}" ${!n.issue_date && n.access_key ? `min="20${n.access_key.slice(2, 4)}-${n.access_key.slice(4, 6)}-01" max="20${n.access_key.slice(2, 4)}-${n.access_key.slice(4, 6)}-31"` : ''}></div><div><label>Valor total (R$)</label><input id="nTotal" inputmode="decimal" value="${String(n.total || '').replace('.', ',')}"></div></div>
    ${n.access_key ? `<p style="color:var(--muted);margin:8px 0 0">Chave: ${esc(n.access_key)} · <a href="https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx?tipoConsulta=resumo&tipoConteudo=7PhJ+gAVw2g=" target="_blank" id="abrirSefaz">consultar na SEFAZ</a> (a chave é copiada; cole lá e resolva o "não sou robô")</p>` : ''}
    ${n.access_key && !itens.length ? `<div class="dica" style="margin-top:12px"><b>📥 Puxar todos os dados da nota (emissão, valor, itens e parcelas)</b><br>A chave sozinha não traz os itens nem o valor. Baixe o XML desta nota pela chave (grátis) e importe aqui que o sistema preenche tudo:
      <div class="acoes" style="margin-top:8px"><a class="btn azul" href="https://www.fsist.com.br/" target="_blank" rel="noopener" id="abrirFsist">1. Baixar o XML no Fsist</a><label class="btn pri" style="margin:0">2. Importar o XML baixado<input type="file" id="xmlDaChave" accept=".xml,text/xml,application/xml" hidden></label></div>
      <small>No Fsist: cole a chave (o sistema já copia), clique em consultar, resolva o "não sou robô" e baixe o XML. Outra opção: pedir o XML ao fornecedor por e-mail ou WhatsApp.</small></div>` : ''}
  </div>
  <div class="card"><h2 style="margin-top:0">Itens</h2><p style="color:var(--muted);margin-top:0">Para cada item: ligue a um produto seu ou cadastre como novo. <b>Fator</b> = quantas unidades do seu estoque vêm em 1 unidade da nota (ex.: caixa com 12 → 12).</p>
    <div id="itens"></div>
    <div style="position:relative;margin-top:10px"><input id="addItem" placeholder="＋ Adicionar item (palavras-chave do produto)"><div id="sugAdd"></div></div></div>
  <div class="card"><h2 style="margin-top:0">Contas a pagar</h2><label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="lancar" style="width:auto" ${parcelas.length ? 'checked' : ''}> Lançar as parcelas em Despesas (a pagar)</label>
    <div id="parcs"></div><button class="btn" id="maisParc" style="margin-top:8px">＋ Parcela</button></div>
  <div class="acoes"><button class="btn pri grande" id="confirmar">Dar entrada no estoque</button></div>`;
  $('#rev').scrollIntoView({ behavior: 'smooth' });
  if ($('#abrirSefaz')) $('#abrirSefaz').onclick = () => { navigator.clipboard?.writeText(n.access_key).catch(() => {}); };
  if ($('#abrirFsist')) $('#abrirFsist').onclick = () => { navigator.clipboard?.writeText(n.access_key).then(() => aviso('Chave copiada: cole no Fsist.'), () => {}); };
  if ($('#xmlDaChave')) $('#xmlDaChave').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const d = lerXmlNfe(await lerTextoXml(f)); if (d.nota.access_key && d.nota.access_key !== n.access_key && !await confirmar('Este XML é de outra nota (chave diferente). Usar mesmo assim?')) return; revisarNota(d); } catch (err) { falhou(err); }
  };
  const desenharItens = () => {
    $('#itens').innerHTML = itens.length ? itens.map((it, k) => `<div class="item-nota" data-k="${k}">
      <div><b>${esc(it.description)}</b><br><small style="color:var(--muted)">${it.supplier_code ? 'cód. fornecedor ' + esc(it.supplier_code) : ''}${it.ean ? ' · EAN ' + esc(it.ean) : ''}${fiscalResumo(it)}</small></div>
      <div class="linha" style="margin-top:6px">
        <div style="flex:0 1 90px"><label>Qtd</label><input data-c="quantity" inputmode="decimal" value="${String(it.quantity).replace('.', ',')}"></div>
        <div style="flex:0 1 70px"><label>Un.</label><input data-c="unit" value="${esc(it.unit || '')}"></div>
        <div style="flex:0 1 120px"><label>Custo un. (R$)</label><input data-c="unit_cost" inputmode="decimal" value="${String(it.unit_cost).replace('.', ',')}"></div>
        <div style="flex:0 1 80px"><label>Fator</label><input data-c="factor" inputmode="decimal" value="${String(it.factor || 1).replace('.', ',')}"></div>
        <div style="flex:2 1 240px"><label>Produto no seu estoque</label>
          <select data-c="acao"><option value="ligar" ${it.acao === 'ligar' ? 'selected' : ''} ${it.produto ? '' : 'disabled'}>${it.produto ? esc(it.produto.code + ' · ' + it.produto.description) : '(nenhum ligado)'}</option><option value="escolher" ${it.acao === 'escolher' ? 'selected' : ''}>Procurar produto…</option><option value="novo" ${it.acao === 'novo' ? 'selected' : ''}>Cadastrar como produto novo</option><option value="ignorar" ${it.acao === 'ignorar' ? 'selected' : ''}>Não dar entrada neste item</option></select></div>
      </div>
      ${it.acao === 'escolher' && it.sugestoes?.length ? `<div class="sug-estoque"><small><b>Parecidos no seu estoque</b> (clique no certo):</small>${it.sugestoes.map((p, j) => `<button type="button" class="chip ${j === 0 ? 'melhor' : ''}" data-sug="${j}">${esc(p.code)} · ${esc(p.description)}${p.brand ? ' · ' + esc(p.brand) : ''} <small>(estoque ${p.stock})</small></button>`).join('')}</div>` : ''}
      ${it.acao === 'novo' && !it.produto && it.sugestoes && !it.sugestoes.length ? '<p class="dica">Nenhum produto parecido no seu estoque: provavelmente é <b>produto novo</b>. Confira a descrição e o preço abaixo.</p>' : ''}
      ${it.acao === 'escolher' ? `<div style="position:relative"><input class="buscaProd" placeholder="${it.sugestoes?.length ? 'Não é nenhum destes? Busque por palavras-chave' : 'Palavras-chave do seu produto'}" value="${esc(it.busca || '')}"><div class="sugProd"></div></div>` : ''}
      ${it.acao === 'novo' ? `<div class="linha"><div style="flex:2 1 240px"><label>Descrição do produto novo *</label><input data-c="novoDesc" class="${(it.novoDesc ?? it.description) ? '' : 'falta'}" value="${esc(it.novoDesc ?? it.description)}"></div><div><label>Marca *</label><input data-c="novoMarca" class="${it.novoMarca ? '' : 'falta'}" value="${esc(it.novoMarca || '')}"></div><div style="flex:0 1 110px"><label>Unidade *</label><input data-c="novoUnid" class="${it.novoUnid ? '' : 'falta'}" value="${esc(it.novoUnid ?? '')}" placeholder="UND"></div></div>` : ''}
      ${it.acao !== 'ignorar' ? linhaPreco(it) : ''}
      <small style="color:var(--muted)">Entra no estoque: <b>${(num(String(it.quantity).replace('.', ',')) * (it.factor || 1)).toLocaleString('pt-BR')}</b> ${it.acao === 'ignorar' ? '(ignorado)' : ''} · custo por unidade de estoque: <b>${brl(it.unit_cost / (it.factor || 1))}</b></small>
      <button class="btn perigo" data-x="${k}" style="float:right;padding:4px 10px">✕</button></div>`).join('') : '<p class="vazio">Nenhum item ainda. Use “Adicionar item” abaixo.</p>';
    $$('#itens [data-c]').forEach((el) => (el.onchange = () => {
      const it = itens[el.closest('[data-k]').dataset.k], c = el.dataset.c;
      if (['lot', 'expiry', 'novoDesc', 'novoMarca', 'novoUnid', 'unit'].includes(c)) {
        it[c] = el.value; S.sujo = true;
        if (c === 'expiry' && el.value && !/^(19|20)\d\d-/.test(el.value)) return; // ainda digitando o ano
        el.classList.toggle('falta', !String(el.value).trim()); return;
      }
      it[c] = el.type === 'checkbox' ? el.checked : ['quantity', 'unit_cost', 'factor', 'freight_pct', 'tax_pct', 'other_pct', 'margin_pct', 'sale_price', 'sale_price_wholesale'].includes(c) ? num(el.value) : el.value;
      if (['unit_cost', 'factor', 'freight_pct', 'tax_pct', 'other_pct', 'margin_pct'].includes(c) && !it.precoManual) { it.sale_price = sugerido(it); it.sale_price_wholesale = sugeridoAtac(it); }
      if (c === 'sale_price') { it.precoManual = true; if (it.acao === 'ligar') it.update_price = true; }
      if (c === 'factor' && !it.factor) it.factor = 1;
      desenharItens();
    }));
    $$('#itens [data-x]').forEach((b) => (b.onclick = () => { itens.splice(b.dataset.x, 1); desenharItens(); }));
    $$('#itens [data-sug]').forEach((b) => (b.onclick = async () => { const it = itens[b.closest('[data-k]').dataset.k]; it.produto = it.sugestoes[b.dataset.sug]; it.acao = 'ligar'; aplicarPercentuais(it, true); try { it.lotesAtuais = (await lotesDosProdutos([it.produto.id]))[it.produto.id] || []; } catch { it.lotesAtuais = []; } desenharItens(); }));
    $$('#itens [data-usar]').forEach((b) => (b.onclick = () => { const it = itens[b.closest('[data-k]').dataset.k]; it.sale_price = sugerido(it); it.sale_price_wholesale = sugeridoAtac(it); it.precoManual = false; if (it.acao === 'ligar') it.update_price = true; S.sujo = true; desenharItens(); }));
    $$('#itens .buscaProd').forEach((inp) => {
      let t; inp.oninput = () => { clearTimeout(t); t = setTimeout(async () => {
        const it = itens[inp.closest('[data-k]').dataset.k]; it.busca = inp.value; const box = inp.nextElementSibling;
        if (inp.value.trim().length < 2) return (box.innerHTML = '');
        const ps = await buscarProdutos(inp.value, 10);
        box.innerHTML = `<div class="sugestoes">${ps.map((p) => `<div data-id="${p.id}"><b>${esc(p.code)} · ${esc(p.description)}</b><br><small>${esc(p.brand || '')} · estoque ${p.stock} · ${brl(p.price)}</small></div>`).join('') || '<div>Nada encontrado</div>'}</div>`;
        box.querySelectorAll('[data-id]').forEach((d) => (d.onclick = () => { it.produto = ps.find((p) => p.id === d.dataset.id); it.acao = 'ligar'; aplicarPercentuais(it, true); desenharItens(); }));
      }, 250); };
    });
  };
  let ta; $('#addItem').oninput = () => { clearTimeout(ta); ta = setTimeout(async () => {
    const v = $('#addItem').value; if (v.trim().length < 2) return ($('#sugAdd').innerHTML = '');
    const ps = await buscarProdutos(v, 10);
    $('#sugAdd').innerHTML = `<div class="sugestoes">${ps.map((p) => `<div data-id="${p.id}"><b>${esc(p.code)} · ${esc(p.description)}</b><br><small>${esc(p.brand || '')} · estoque ${p.stock} · custo atual ${p.cost != null ? brl(p.cost) : '—'}</small></div>`).join('') || '<div>Nada encontrado</div>'}</div>`;
    $$('#sugAdd [data-id]').forEach((d) => (d.onclick = () => { const p = ps.find((x) => x.id === d.dataset.id); itens.push({ description: p.description, unit: p.unit, quantity: 1, unit_cost: Number(p.cost || 0), factor: 1, acao: 'ligar', produto: p }); aplicarPercentuais(itens[itens.length - 1], true); $('#addItem').value = ''; $('#sugAdd').innerHTML = ''; desenharItens(); }));
  }, 250); };
  const desenharParcs = () => {
    $('#parcs').innerHTML = parcelas.map((p, k) => `<div class="linha" data-p="${k}"><div style="flex:0 1 180px"><label>Vencimento</label><input type="date" data-c="due_date" value="${esc(p.due_date)}"></div><div style="flex:0 1 160px"><label>Valor (R$)</label><input data-c="amount" inputmode="decimal" value="${String(p.amount).replace('.', ',')}"></div><button class="btn perigo" data-xp="${k}" style="flex:0 0 auto;align-self:flex-end">✕</button></div>`).join('') || '<p class="vazio" style="padding:6px">Sem parcelas.</p>';
    $$('#parcs [data-c]').forEach((el) => (el.onchange = () => { const p = parcelas[el.closest('[data-p]').dataset.p]; p[el.dataset.c] = el.dataset.c === 'amount' ? num(el.value) : el.value; }));
    $$('#parcs [data-xp]').forEach((b) => (b.onclick = () => { parcelas.splice(b.dataset.xp, 1); desenharParcs(); }));
  };
  $('#maisParc').onclick = () => { parcelas.push({ due_date: new Date(Date.now() + 30 * 864e5).toLocaleDateString('sv-SE'), amount: 0 }); $('#lancar').checked = true; desenharParcs(); };
  desenharItens(); desenharParcs();
  $('#confirmar').onclick = async () => {
    const pend = itens.filter((it) => it.acao === 'escolher' || (it.acao === 'ligar' && !it.produto));
    if (pend.length) return aviso(`Falta escolher o produto de ${pend.length} item(ns), ou marque "Não dar entrada".`, true);
    if (!itens.some((it) => it.acao !== 'ignorar')) return aviso('Nenhum item para dar entrada.', true);
    const faltas = [];
    itens.forEach((it, k) => { if (it.acao === 'ignorar') return; const nome = `item ${k + 1}`;
      if (!(it.quantity > 0)) faltas.push(nome + ': quantidade'); if (!(it.unit_cost > 0)) faltas.push(nome + ': custo');
      if (!(it.sale_price > 0)) faltas.push(nome + ': preço de venda'); if (it.margin_pct === '' || it.margin_pct == null) faltas.push(nome + ': margem');
      if (!it.semLote && !String(it.lot || '').trim()) faltas.push(nome + ': lote (ou marque "Sem lote")'); if (!it.validadeIndet && !it.expiry) faltas.push(nome + ': validade (ou marque "Validade indeterminada")');
      if (it.acao === 'novo') { if (!String(it.novoDesc ?? it.description).trim()) faltas.push(nome + ': descrição'); if (!String(it.novoMarca || '').trim()) faltas.push(nome + ': marca'); if (!String(it.novoUnid || '').trim()) faltas.push(nome + ': unidade'); } });
    if (!$('#nForn').value.trim()) faltas.push('nota: fornecedor'); if (!$('#nNum').value.trim()) faltas.push('nota: número'); if (!$('#nData').value) faltas.push('nota: data de emissão'); if (!num($('#nTotal').value)) faltas.push('nota: valor total');
    if (faltas.length) { desenharItens(); return aviso('Preencha antes de dar entrada: ' + faltas.slice(0, 6).join('; ') + (faltas.length > 6 ? ` (e mais ${faltas.length - 6})` : ''), true); }
    const bloq = conferencia.find((c) => c.bloqueia); if (bloq) return aviso('Entrada bloqueada: ' + bloq.txt, true);
    if (conferencia.some((c) => c.st === 'erro') && !await confirmar('A conferência encontrou problemas (❌) nesta nota. Dar entrada mesmo assim?')) return;
    const abaixo = itens.filter((it) => it.acao !== 'ignorar').filter((it) => { const cf = custoFinalDoItem(it); return cf > 0 && ((Number(it.sale_price) > 0 && Number(it.sale_price) < cf) || (Number(it.sale_price_wholesale) > 0 && Number(it.sale_price_wholesale) < cf)); });
    if (abaixo.length && !await confirmar(`${abaixo.length} item(ns) com preço de venda ABAIXO DO CUSTO (prejuízo):\n${abaixo.map((it) => '• ' + (it.novoDesc ?? it.description)).join('\n')}\n\nDar entrada mesmo assim?`)) return;
    const payload = {
      nota: { ...n, supplier_name: $('#nForn').value.trim().toUpperCase(), supplier_cnpj: $('#nCnpj').value.trim(), number: $('#nNum').value.trim(), series: $('#nSerie').value.trim(), issue_date: $('#nData').value, total: num($('#nTotal').value) },
      itens: itens.filter((it) => it.acao !== 'ignorar').map((it) => ({ product_id: it.acao === 'ligar' ? it.produto.id : null, ...(it.acao === 'novo' ? { novo: { description: it.novoDesc ?? it.description, brand: it.novoMarca || '', unit: it.novoUnid || 'UND' } } : {}),
        supplier_code: it.supplier_code || '', ean: it.ean || '', description: it.description, unit: it.unit, quantity: it.quantity, unit_cost: it.unit_cost, factor: it.factor || 1,
        lot: it.semLote ? '' : it.lot || '', expiry: it.validadeIndet ? '' : it.expiry || '', sem_lote: !!it.semLote, validade_indeterminada: !!it.validadeIndet, freight_pct: num(it.freight_pct), tax_pct: num(it.tax_pct), other_pct: num(it.other_pct), margin_pct: num(it.margin_pct), sale_price: it.sale_price, sale_price_wholesale: it.sale_price_wholesale ? num(String(it.sale_price_wholesale).replace('.', ',')) : sugeridoAtac(it), fiscal: it.fiscal || null, update_price: it.acao === 'ligar' ? !!it.update_price : true })),
      parcelas: $('#lancar').checked ? parcelas.filter((p) => p.amount > 0 && p.due_date) : [],
    };
    const totEst = payload.itens.reduce((s, i) => s + i.quantity * i.factor, 0);
    if (!await confirmar(`Dar entrada de ${payload.itens.length} item(ns) (${totEst.toLocaleString('pt-BR')} unidades no estoque)${payload.parcelas.length ? ' e lançar ' + payload.parcelas.length + ' parcela(s) em Despesas' : ''}?`, '✅ Sim, dar entrada')) return;
    const b = $('#confirmar'); b.disabled = true;
    try { const id = await ok(sb.rpc('registrar_entrada', { p: payload })); aviso('Entrada registrada. Estoque atualizado.'); location.hash = '#/nota/' + id; } catch (e) { falhou(e); b.disabled = false; }
  };
}
async function telaNotaEntrada(id) {
  if (!ehAdmin()) { app.innerHTML = '<p class="vazio">Acesso restrito ao administrador.</p>'; return; }
  const [n, its] = await Promise.all([ok(sb.from('purchase_invoices').select('*').eq('id', id).single()), ok(sb.from('purchase_items').select('*, products(code,description)').eq('invoice_id', id))]);
  app.innerHTML = `${secao('notas', '#/notas/lista')}
  <div class="card"><h2 style="margin-top:0">NF ${esc(n.number || '')}${n.series ? ' / série ' + esc(n.series) : ''} · ${esc(n.supplier_name || '')}</h2>
    ${esc(n.supplier_cnpj || '')} · emissão ${dataBR(n.issue_date)} · total <b>${brl(n.total)}</b> · lançada por ${esc(n.created_by || '')} em ${new Date(n.created_at).toLocaleDateString('pt-BR')} (origem: ${esc(n.source.toUpperCase())})
    ${n.access_key ? `<br><small style="color:var(--muted)">Chave: ${esc(n.access_key)}</small>` : ''}
    <div class="acoes">${n.xml ? '<button class="btn" id="baixarXml">Baixar XML</button>' : ''}<button class="btn perigo" id="estornar">Excluir nota (desfazer entrada)</button></div></div>
  ${Array.isArray(n.checks) && n.checks.length ? `<div class="card conferencia"><h2 style="margin-top:0">Conferência feita na entrada</h2>${n.checks.map((c) => `<div class="conf-${c.st}">${{ ok: '✅', erro: '❌', aviso: '⚠️', info: 'ℹ️' }[c.st] || ''} ${esc(c.txt)}</div>`).join('')}</div>` : ''}
  <div class="tabela"><table><thead><tr><th>Item da nota</th><th class="num">Qtd</th><th class="num">Custo un.</th><th class="num">Fator</th><th class="esconde-cel">Lote / validade</th><th class="esconde-cel">Frete / imp. / outros / margem</th><th class="num">Preço venda</th><th>Produto no estoque</th><th class="num">Entrou</th></tr></thead><tbody>
  ${its.map((i) => `<tr><td>${esc(i.description)}<br><small style="color:var(--muted)">${esc(i.supplier_code || '')} ${esc(i.unit || '')}</small></td><td class="num">${i.quantity}</td><td class="num">${brl(i.unit_cost)}</td><td class="num">${i.factor}</td>
    <td class="esconde-cel">${esc(i.lot || (i.sem_lote ? 'sem lote' : '—'))}<br><small>${i.expiry ? 'val. ' + dataBR(i.expiry) : i.validade_indeterminada ? 'val. indeterminada' : ''}</small></td><td class="esconde-cel"><small>${[i.freight_pct, i.tax_pct, i.other_pct, i.margin_pct].map((x) => (x == null ? '—' : String(x).replace('.', ',') + '%')).join(' / ')}</small></td>
    <td class="num">${i.sale_price != null ? brl(i.sale_price) : '—'}</td><td>${i.products ? esc(i.products.code + ' · ' + i.products.description) : '<span style="color:var(--muted)">—</span>'}</td><td class="num"><b>${i.stock_added}</b></td></tr>`).join('')}</tbody></table></div>`;
  $('#estornar').onclick = async () => {
    if (!await confirmar(`Excluir a NF ${n.number || ''} de ${n.supplier_name || ''}?\n\nO estoque que entrou por ela será retirado e as parcelas lançadas em Despesas serão apagadas. Produtos cadastrados por ela continuam cadastrados.`)) return;
    try { await ok(sb.rpc('estornar_entrada', { p_id: id })); aviso('Nota excluída e entrada desfeita.'); location.hash = '#/notas/lista'; } catch (e) { falhou(e); }
  };
  if ($('#baixarXml')) $('#baixarXml').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([n.xml], { type: 'text/xml' })); a.download = `NF-${n.number || 'entrada'}.xml`; a.click(); };
}

// ---------- admin ----------
async function telaAdmin(modo) {
  if (!ehAdmin()) { app.innerHTML = '<p class="vazio">Acesso restrito ao administrador.</p>'; return; }
  const [e, us] = await Promise.all([ok(sb.from('company_settings').select('*').eq('id', 1).single()), ok(sb.from('profiles').select('*').order('created_at'))]);
  const campo = (n, rot, extra = '') => `<div><label>${rot}</label><input name="${n}" value="${esc(e[n] ?? '')}" ${extra}></div>`;
  app.innerHTML = `${secao('admin', '#/admin/' + modo)}
  <div class="card" ${modo === 'empresa' ? '' : 'hidden'}><h2 style="margin-top:0">Empresa</h2><form id="fe"><div class="linha">${campo('name', 'Nome')}${campo('cnpj', 'CNPJ')}</div><div class="linha">${campo('phone', 'Telefone')}${campo('email', 'E-mail')}</div>
  <div class="linha">${campo('address', 'Endereço')}${campo('monthly_goal', 'Meta mensal (R$)', 'inputmode="decimal"')}</div>
  <label>Texto padrão no rodapé do orçamento</label><textarea name="observations_text">${esc(e.observations_text || '')}</textarea>
  <h3 style="margin:16px 0 4px">Proposta comercial (PDF)</h3><p class="dica" style="margin-top:0">Textos da proposta que sai pelo botão 📑 do orçamento. Em branco = o texto padrão do sistema (aparece apagado no campo).</p>
  <label>Quem somos</label><textarea name="pr_apresentacao" rows="3" placeholder="${esc(PROPOSTA_PADRAO.apresentacao)}">${esc(e.proposta_config?.apresentacao || '')}</textarea>
  <label>Por que a HIGIVARO (um por linha)</label><textarea name="pr_diferenciais" rows="5" placeholder="${esc(PROPOSTA_PADRAO.diferenciais)}">${esc(e.proposta_config?.diferenciais || '')}</textarea>
  <label>Condições extras (uma por linha)</label><textarea name="pr_condicoes" rows="2" placeholder="Ex.: Pedido mínimo de R$ 200 para entrega">${esc(e.proposta_config?.condicoes || '')}</textarea>
  <p class="dica">A formação de preço (margem, frete, comissão, regime de impostos) agora fica em <a href="#/admin/precos">Admin › Formação de preços</a>.</p>
  <div class="acoes"><button class="btn pri">Salvar empresa</button></div></form></div>
  ${modo === 'precos' ? formPrecosAdmin(e) : ''}
  ${modo === 'nfe' ? formNFeAdmin(e) : ''}
  <div ${modo === 'usuarios' ? '' : 'hidden'}><div class="acoes" style="margin-top:0"><button class="btn pri" id="novoUsuario">＋ Novo usuário</button></div><div id="formUsuario"></div></div>
  <div class="card" ${modo === 'usuarios' ? '' : 'hidden'}><h2 style="margin-top:0">Usuários</h2><p style="color:var(--muted);margin-top:0">Use <b>＋ Novo usuário</b> para cadastrar com e-mail e senha temporária: no primeiro acesso a pessoa é obrigada a criar a senha pessoal. Em <b>Definir acessos</b>, escolha os módulos e as telas de cada vendedor (administrador acessa tudo; Despesas, Comissões e Admin são só do administrador).</p>
  <div class="tabela"><table><thead><tr><th>Nº login</th><th>Nome</th><th class="esconde-cel">E-mail</th><th>Acesso</th><th>Tipo</th><th>Ativo</th><th>Comissão</th><th>Pode acessar</th><th></th></tr></thead><tbody>
  ${us.map((u) => `<tr data-id="${u.id}"><td><input type="number" min="1" max="99999" data-num="${u.id}" value="${u.login_number ?? ''}" style="width:80px" placeholder="—"></td><td>${esc(u.full_name)}</td><td class="esconde-cel">${esc(u.email)}</td>
    <td><select data-c="access_status" ${u.id === S.perfil.id ? 'disabled' : ''}><option ${u.access_status === 'liberado' ? 'selected' : ''}>liberado</option><option ${u.access_status === 'aguardando' ? 'selected' : ''}>aguardando</option></select></td>
    <td><select data-c="role" ${u.id === S.perfil.id ? 'disabled' : ''}><option value="user" ${u.role === 'user' ? 'selected' : ''}>vendedor</option><option value="admin" ${u.role === 'admin' ? 'selected' : ''}>admin</option></select></td>
    <td><input type="checkbox" data-c="active" ${u.active ? 'checked' : ''} ${u.id === S.perfil.id ? 'disabled' : ''} style="width:auto"></td>
    <td>${u.role === 'admin' ? '' : `<span style="white-space:nowrap"><input type="number" min="0" max="100" step="0.5" data-comissao="${u.id}" value="${u.comissao_pct ?? ''}" placeholder="—" style="width:80px"> %</span>`}</td>
    <td>${u.role === 'admin' ? '<small style="color:var(--muted)">tudo (administrador)</small>' : `<button class="btn" data-acessos="${u.id}" style="padding:5px 10px;font-size:13px">🔐 Definir acessos</button><br><small style="color:var(--muted)">${esc(resumoAcessos(u))}</small>`}</td>
    <td>${u.id === S.perfil.id ? '' : `<button class="btn" data-senha="${u.id}" style="padding:5px 10px;font-size:13px">Nova senha temporária</button> <button class="btn perigo" data-apagar="${u.id}" style="padding:5px 10px;font-size:13px">Apagar</button>`}${u.must_change_password ? '<br><small style="color:#9a6700">aguardando criar a senha pessoal</small>' : ''}</td></tr>`).join('')}
  </tbody></table></div></div>`;
  // Senha temporária: 8 caracteres fáceis de ditar (sem 0/O, 1/l), para o admin repassar ao usuário.
  const gerarSenha = () => { const c = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'; const r = crypto.getRandomValues(new Uint32Array(8)); return [...r].map((n) => c[n % c.length]).join(''); };
  const proxNum = Math.max(0, ...us.map((u) => Number(u.login_number) || 0)) + 1;
  // Nº de login de cada usuário: o administrador define; não pode repetir.
  $$('[data-num]').forEach((inp) => (inp.onchange = async () => {
    const v = inp.value ? Number(inp.value) : null;
    if (v != null && us.some((u) => u.id !== inp.dataset.num && Number(u.login_number) === v)) { aviso('O nº ' + v + ' já é de outro usuário.', true); return; }
    try { await ok(sb.from('profiles').update({ login_number: v }).eq('id', inp.dataset.num)); aviso('Nº de login atualizado.'); const u = us.find((x) => x.id === inp.dataset.num); if (u) u.login_number = v; } catch (err) { falhou(err); }
  }));
  $('#novoUsuario').onclick = () => {
    $('#formUsuario').innerHTML = `<div class="card"><h2 style="margin-top:0">Novo usuário</h2><form id="fu">
      <div class="linha"><div style="flex:2 1 240px"><label>Nome *</label><input name="nome" required></div><div style="flex:2 1 240px"><label>E-mail *</label><input name="email" type="email" required autocomplete="off"></div><div style="flex:0 1 140px"><label>Nº de login *</label><input name="numero" type="number" min="1" max="99999" required value="${proxNum}"></div></div>
      <div class="linha"><div><label>Senha temporária * (mínimo 8)</label><div class="linha" style="gap:6px"><input name="senha" id="senhaTemp" required minlength="8" autocomplete="new-password"><button type="button" class="btn" id="gerar" style="flex:0 0 auto">Gerar</button></div></div>
        <div style="flex:0 1 200px"><label>Tipo</label><select name="tipo" id="tipoU"><option value="user">Vendedor</option><option value="admin">Administrador</option></select></div></div>
      <div id="boxPerms"><label>Pode acessar</label><div class="permissoes">${AREAS.map(([a, rot]) => `<label><input type="checkbox" name="perm" value="${a}" ${AREAS_EXPLICITAS.includes(a) ? '' : 'checked'}> ${rot}</label>`).join('')}</div></div>
      <p class="dica">Passe o e-mail e a senha temporária para a pessoa. No primeiro acesso, o sistema pede para ela criar a própria senha; a temporária deixa de valer.</p>
      <div class="acoes"><button class="btn pri">Criar usuário</button><button type="button" class="btn" id="cancelaU">Cancelar</button></div></form></div>`;
    $('#gerar').onclick = () => { $('#senhaTemp').value = gerarSenha(); S.sujo = true; };
    $('#tipoU').onchange = () => ($('#boxPerms').hidden = $('#tipoU').value === 'admin');
    $('#cancelaU').onclick = () => { $('#formUsuario').innerHTML = ''; S.sujo = false; };
    $('#fu').onsubmit = async (ev) => {
      ev.preventDefault(); const f = new FormData(ev.target);
      const perms = f.getAll('perm'); const tipo = f.get('tipo');
      if (tipo !== 'admin' && !perms.length) return aviso('Marque pelo menos uma área que o usuário pode acessar.', true);
      try {
        const numero = Number(f.get('numero'));
        if (us.some((u) => Number(u.login_number) === numero)) return aviso('O nº ' + numero + ' já é de outro usuário.', true);
        const uid = await ok(sb.rpc('admin_criar_usuario', { p_nome: f.get('nome'), p_email: f.get('email'), p_senha: f.get('senha'), p_role: tipo, p_perms: perms }));
        await ok(sb.from('profiles').update({ login_number: numero }).eq('id', uid));
        const email = f.get('email'), senha = f.get('senha');
        aviso('Usuário criado.'); await telaAdmin(modo);
        const bv = await enviarBoasVindas(uid);
        await dialogo(`<h2 style="margin-top:0">Usuário criado ✅</h2><p>Passe estes dados para a pessoa:</p><p style="font-size:17px">Endereço: <b>${esc(location.origin + location.pathname)}</b><br>Nº do usuário: <b>${numero}</b> (ou o e-mail ${esc(email)})<br>Senha temporária: <b>${esc(senha)}</b></p><p class="dica">No primeiro acesso ela vai criar a senha pessoal.</p>
          <p>${bv.ok ? '📧 E-mail de boas-vindas enviado para ' + esc(email) + ' (a senha temporária não vai no e-mail).' : '⚠️ E-mail de boas-vindas não enviado: ' + esc(bv.motivo)}</p>`, 'Entendi');
      } catch (err) { falhou(err); }
    };
    $('#fu').nome.focus();
  };
  $$('[data-apagar]').forEach((b) => (b.onclick = async () => {
    const nome = b.closest('tr').children[1].textContent;
    if (!await confirmar(`Apagar o usuário ${nome}?\n\nEle(a) não vai mais conseguir entrar. Orçamentos e vendas feitos por ele(a) continuam no sistema. Isto não pode ser desfeito.`)) return;
    try { await ok(sb.rpc('admin_apagar_usuario', { p_user: b.dataset.apagar })); aviso('Usuário apagado.'); await telaAdmin(modo); } catch (err) { falhou(err); }
  }));
  $$('[data-senha]').forEach((b) => (b.onclick = async () => {
    const nova = gerarSenha(); const nome = b.closest('tr').children[1].textContent;
    const r = await dialogo(`<h2 style="margin-top:0">Nova senha temporária</h2><p>Para <b>${esc(nome)}</b>. A senha atual deixa de valer e, no próximo acesso, ele(a) cria uma senha pessoal.</p><label>Senha temporária</label><input id="dSenha" value="${nova}">`, 'Definir senha', () => $('#dSenha').value);
    if (!r) return;
    try { await ok(sb.rpc('admin_senha_temporaria', { p_user: b.dataset.senha, p_senha: r })); aviso('Senha temporária definida.'); await telaAdmin(modo); await dialogo(`<h2 style="margin-top:0">Senha definida ✅</h2><p>Passe para <b>${esc(nome)}</b> a senha temporária: <b style="font-size:18px">${esc(r)}</b></p>`, 'Entendi'); } catch (err) { falhou(err); }
  }));
  // Comissão do vendedor (%) sobre as vendas confirmadas do mês. Vazio = sem comissão.
  $$('[data-comissao]').forEach((inp) => (inp.onchange = async () => {
    const txt = String(inp.value).trim().replace(',', '.');
    const v = txt === '' ? null : Number(txt);
    if (v !== null && (Number.isNaN(v) || v < 0 || v > 100)) return aviso('Informe um percentual entre 0 e 100.', true);
    try { await ok(sb.from('profiles').update({ comissao_pct: v }).eq('id', inp.dataset.comissao)); aviso('Comissão salva.'); const u = us.find((x) => x.id === inp.dataset.comissao); if (u) u.comissao_pct = v; } catch (err) { falhou(err); }
  }));
  $$('[data-acessos]').forEach((b) => (b.onclick = async () => {
    const u = us.find((x) => x.id === b.dataset.acessos); const novas = await janelaAcessos(u);
    if (!novas) return;
    try { await ok(sb.from('profiles').update({ permissions: novas }).eq('id', u.id)); aviso('Acessos salvos.'); await telaAdmin(modo); } catch (err) { falhou(err); }
  }));
  if (modo === 'precos') ligarPrecosAdmin(e);
  if (modo === 'nfe') ligarNFeAdmin(e);
  $('#fe').onsubmit = async (ev) => {
    ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target)); f.monthly_goal = num(f.monthly_goal);
    f.proposta_config = { apresentacao: f.pr_apresentacao.trim(), diferenciais: f.pr_diferenciais.trim(), condicoes: f.pr_condicoes.trim() }; delete f.pr_apresentacao; delete f.pr_diferenciais; delete f.pr_condicoes;
    try { await ok(sb.from('company_settings').update(f).eq('id', 1)); S.empresa = { ...S.empresa, ...f }; aviso('Empresa salva.'); } catch (err) { falhou(err); }
  };
  $$('tr[data-id] [data-c]').forEach((el) => (el.onchange = async () => {
    const v = el.type === 'checkbox' ? el.checked : el.value;
    try { await ok(sb.from('profiles').update({ [el.dataset.c]: v }).eq('id', el.closest('tr').dataset.id)); aviso('Usuário atualizado.'); if (el.dataset.c === 'role') telaAdmin(modo); } catch (err) { falhou(err); }
  }));
}
// ---------- NF-e emitidas: registro, XML e cancelamento ----------
// Cada NF-e fica registrada (quem emitiu, quando, de qual aparelho). A cada emissão ou cancelamento o banco manda e-mail ao dono.
const seloNFe = (n) => `<span class="selo ${n.status === 'autorizada' ? 'recebido' : n.status === 'cancelada' ? 'vencido' : 'devolvida'}">${n.status}</span>${n.ambiente !== '1' ? ' <span class="selo devolvida">teste</span>' : ''}`;
// O assinador (certificado da HIGIVARO) é chamado por aqui; a forma de assinar (programa no PC ou cofre do servidor) fica escondida atrás desta função.
async function assinadorNFe(caminho, dados) {
  let r;
  try { r = await fetch('http://localhost:8765' + caminho, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dados) }); }
  catch { throw new Error('o programa HIGIVARO-NFe não está aberto neste computador (ele precisa estar rodando, com o certificado da HIGIVARO instalado). Se o navegador perguntar, permita o acesso à rede local.'); }
  const j = await r.json(); if (!j.ok) throw new Error(j.erro || 'falha no assinador'); return j;
}
const dhBahia = () => { const d = new Date(Date.now() - 3 * 3600e3); return d.toISOString().slice(0, 19) + '-03:00'; };
const NFE_DIAS_ATRAS = 30; // limite da SEFAZ para data de emissão atrasada (rejeição 228)
const minDataNFe = () => new Date(Date.now() - 3 * 3600e3 - NFE_DIAS_ATRAS * 864e5).toISOString().slice(0, 10);
const dhEmiNFe = (data) => { const agora = dhBahia(); return data && data < agora.slice(0, 10) && data >= minDataNFe() ? data + agora.slice(10) : agora; };
function baixarArquivo(nome, texto, tipo = 'application/xml') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([texto], { type: tipo })); a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
async function telaNFeEmitidas() {
  if (!pode('emitir_nfe') && !pode('vendas')) { app.innerHTML = '<p class="vazio">Sem acesso às NF-e.</p>'; return; }
  app.innerHTML = `${secao('notas', '#/notas/emitidas')}
  <div class="linha"><div style="flex:0 1 200px"><label>Mês</label><input id="mes" type="month" value="" title="Vazio = todos os meses"></div>
    <div style="flex:0 1 200px"><label>Situação</label><select id="sit"><option value="">Todas</option><option>autorizada</option><option>cancelada</option><option>rejeitada</option><option>rascunho</option></select></div>
    <div><label>Buscar</label><input id="busca" placeholder="Cliente, nº da nota ou chave"></div></div>
  <p style="color:var(--muted);margin:6px 0 0;font-size:13px">📧 A cada NF-e emitida ou cancelada o sistema manda um e-mail para o administrador. Clique numa nota para ver os detalhes, baixar o XML ou cancelar.</p>
  <div id="kpis" class="grade" style="margin-top:12px"></div>
  <div class="tabela" style="margin-top:12px"><table><thead><tr><th>Emitida em</th><th>NF-e</th><th>Cliente</th><th class="num">Valor</th><th>Situação</th><th class="esconde-cel">Emitida por</th></tr></thead><tbody id="lista"></tbody></table></div>`;
  let ns = [];
  const carregar = async () => {
    let q = sb.from('nfe').select('id,sale_id,ambiente,serie,numero,chave,status,cstat,motivo,protocolo,valor,cliente,cliente_doc,emitida_por,emitida_em,dispositivo,cancelada_por,cancelada_em,motivo_cancelamento,protocolo_cancelamento').eq('modelo', '55').order('emitida_em', { ascending: false }).limit(1000);
    const m = $('#mes').value; if (m) { const [a, b] = mesRange(m); q = q.gte('emitida_em', a + 'T00:00:00-03:00').lte('emitida_em', b + 'T23:59:59-03:00'); }
    if ($('#sit').value) q = q.eq('status', $('#sit').value);
    const t = limpaBusca($('#busca').value); if (t) q = q.or(`cliente.ilike.%${t}%,chave.ilike.%${t}%` + (/^[0-9]{1,9}$/.test(t) ? `,numero.eq.${t}` : ''));
    ns = await ok(q);
    const aut = ns.filter((n) => n.status === 'autorizada');
    $('#kpis').innerHTML = `<div class="kpi"><small>Autorizadas</small><strong>${aut.length}</strong></div><div class="kpi"><small>Valor autorizado</small><strong>${brl(aut.reduce((s, n) => s + Number(n.valor || 0), 0))}</strong></div><div class="kpi"><small>Canceladas</small><strong style="color:var(--red)">${ns.filter((n) => n.status === 'cancelada').length}</strong></div>`;
    $('#lista').innerHTML = ns.map((n, k) => `<tr class="clica" data-k="${k}"><td>${new Date(n.emitida_em).toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).slice(0, 17)}</td><td>nº ${esc(n.numero ?? '')} <small style="color:var(--muted)">série ${esc(n.serie ?? '')}</small></td><td>${esc(n.cliente || '')}</td><td class="num">${brl(n.valor)}</td><td>${seloNFe(n)}</td><td class="esconde-cel">${esc(n.emitida_por || '')}</td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Nenhuma NF-e emitida ainda.</td></tr>';
    $$('#lista tr[data-k]').forEach((tr) => (tr.onclick = () => detalheNFe(ns[tr.dataset.k], carregar)));
  };
  let tt; $('#busca').oninput = () => { clearTimeout(tt); tt = setTimeout(carregar, 300); }; $('#mes').onchange = carregar; $('#sit').onchange = carregar;
  carregar();
}
async function detalheNFe(n, depois) {
  const horas = (Date.now() - new Date(n.emitida_em).getTime()) / 3600e3;
  const podeCancelar = n.status === 'autorizada' && pode('emitir_nfe');
  const linha = (r, v) => v ? `<tr><td style="color:var(--muted);padding:3px 12px 3px 0">${r}</td><td><b>${esc(v)}</b></td></tr>` : '';
  const acao = await dialogo(`<h2 style="margin-top:0">NF-e ${n.status === 'rascunho' ? '(espelho, nº definido ao concluir)' : 'nº ' + esc(n.numero ?? '')} ${seloNFe(n)}</h2>
    <table style="font-size:14px">${linha('Cliente', (n.cliente || '') + (n.cliente_doc ? ' · ' + n.cliente_doc : ''))}${linha('Valor', brl(n.valor))}${linha('Série', String(n.serie ?? ''))}${linha('Chave', n.chave)}${linha('Protocolo', n.protocolo)}${linha('SEFAZ', (n.cstat || '') + ' ' + (n.motivo || ''))}
    ${linha('Emitida por', n.emitida_por)}${linha('Emitida em', new Date(n.emitida_em).toLocaleString('pt-BR', { timeZone: 'America/Bahia' }))}${linha('Aparelho', n.dispositivo)}
    ${n.status === 'cancelada' ? linha('Cancelada por', n.cancelada_por) + linha('Cancelada em', new Date(n.cancelada_em).toLocaleString('pt-BR', { timeZone: 'America/Bahia' })) + linha('Motivo', n.motivo_cancelamento) + linha('Protocolo do cancelamento', n.protocolo_cancelamento) : ''}</table>
    ${n.status === 'rascunho' ? '<p class="dica">📝 <b>Rascunho</b>: ainda não foi enviado à SEFAZ. Veja o espelho, conclua para enviar ou exclua.</p>' : ''}
    <div class="acoes">${n.status === 'rascunho' && pode('emitir_nfe') ? '<button type="button" class="btn pri" id="dConcluir">✅ Concluir e enviar à SEFAZ</button>' : ''}${n.status !== 'rejeitada' ? `<button type="button" class="btn azul" id="dDanfe">${n.status === 'rascunho' ? '👁 Espelho (PDF)' : '📄 DANFE (PDF)'}</button>` : ''}${n.status === 'cancelada' ? '<button type="button" class="btn azul" id="dCancPdf">📄 Comprovante do cancelamento (PDF)</button>' : ''}${n.status === 'rascunho' && pode('emitir_nfe') ? '<button type="button" class="btn perigo" id="dExcluirR">🗑 Excluir rascunho</button>' : ''}<button type="button" class="btn" id="dXml">⬇️ Baixar XML</button>${pode('emitir_nfe') && n.status !== 'rascunho' ? '<button type="button" class="btn" id="dClonar" title="Abre uma NF-e avulsa com os mesmos itens e cliente, para ajustar e emitir">📋 Clonar e emitir de novo</button>' : ''}${n.chave && n.status !== 'rejeitada' ? '<button type="button" class="btn" id="dConsultar">🔎 Consultar na SEFAZ</button>' : ''}${n.sale_id ? `<a class="btn" href="#/venda/${n.sale_id}">Ver a venda</a>` : ''}${podeCancelar ? '<button type="button" class="btn" id="dCce" title="Corrige dados que não mudam valores, impostos, destinatário nem datas">✍️ Carta de correção</button>' : ''}${podeCancelar ? '<button type="button" class="btn perigo" id="dCancelar">Cancelar NF-e</button>' : ''}</div>
    <div id="dCces"></div>
    <p id="dSefaz" class="dica" hidden></p>
    ${podeCancelar && horas > 24 ? '<p class="dica">Esta nota foi emitida há mais de 24 horas: a SEFAZ-BA pode recusar o cancelamento comum. Se recusar, fale com o contador.</p>' : ''}`,
    'Fechar', null, () => {
      $('.fundo-dialogo:last-child .dialogo').classList.add('largo'); $('.fundo-dialogo:last-child #dCancela').remove(); // só "Fechar" (evita confundir com "Cancelar NF-e")
      if ($('#dDanfe')) $('#dDanfe').onclick = async () => { try { const x = await ok(sb.from('nfe').select('xml').eq('id', n.id).single()); await danfePDF(x.xml, { cancelada: n.status === 'cancelada' }); } catch (e) { falhou(e); } };
      if ($('#dCancPdf')) $('#dCancPdf').onclick = () => cancelamentoPDF(n).catch(falhou);
      if ($('#dConcluir')) $('#dConcluir').onclick = async () => { try { const x = await ok(sb.from('nfe').select('dados').eq('id', n.id).single()); if (!x.dados?.v) return aviso('Rascunho sem os dados da nota.', true); $('.fundo-dialogo:last-child').remove(); emitirNFe(x.dados.v, depois, x.dados.itens, { id: n.id, dados: x.dados }); } catch (e) { falhou(e); } };
      if ($('#dExcluirR')) $('#dExcluirR').onclick = async () => { if (!await confirmar('Excluir este rascunho de NF-e? (Ele nunca foi enviado à SEFAZ.)')) return; try { await ok(sb.rpc('nfe_rascunho_excluir', { p_id: n.id })); $('.fundo-dialogo:last-child').remove(); aviso('Rascunho excluído.'); depois && depois(); } catch (e) { falhou(e); } };
      // Consulta a situação oficial da nota na SEFAZ-BA (pelo programa do PC) e mostra o link do portal nacional.
      if ($('#dConsultar')) $('#dConsultar').onclick = async (ev) => {
        const b = ev.target, p = $('#dSefaz'); b.disabled = true; p.hidden = false; p.textContent = 'Consultando a SEFAZ-BA…';
        const portal = `https://${n.ambiente === '1' ? 'www' : 'hom'}.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx?tipoConsulta=resumo&tipoConteudo=7PhJ+gAVw2g=`;
        try {
          const r = await assinadorNFe('/nfe/consultar', { amb: n.ambiente, chave: n.chave });
          const st = String(r.protCStat || r.cStat), nomes = { '100': '✅ AUTORIZADA (a nota está válida na SEFAZ)', '101': '❌ CANCELADA na SEFAZ', '135': '❌ CANCELADA na SEFAZ', '110': '⛔ DENEGADA', '301': '⛔ DENEGADA', '217': '⚠️ NÃO ENCONTRADA na SEFAZ' };
          p.innerHTML = `<b>${nomes[st] || esc(st)}</b><br>SEFAZ: ${esc(r.cStat)} – ${esc(r.xMotivo)}${r.protocolo ? '<br>Protocolo: ' + esc(r.protocolo) : ''}<br><small>Consulta feita agora, direto na SEFAZ-BA${n.ambiente === '2' ? ' (ambiente de teste)' : ''}. Também dá para conferir no <a href="${portal}" target="_blank" rel="noopener">portal nacional da NF-e</a> com a chave.</small>`;
        } catch (e) { p.innerHTML = '❌ ' + esc(e.message) + `<br><small>Você pode conferir no <a href="${portal}" target="_blank" rel="noopener">portal nacional da NF-e</a> com a chave.</small>`; }
        b.disabled = false;
      };
      if ($('#dClonar')) $('#dClonar').onclick = async () => {
        try {
          const x = await ok(sb.from('nfe').select('xml').eq('id', n.id).single()); if (!x.xml) return aviso('Esta nota não tem XML guardado para clonar.', true);
          const doc = new DOMParser().parseFromString(x.xml, 'text/xml'), t = (p, k) => p?.getElementsByTagNameNS('*', k)[0]?.textContent || '';
          const dest = doc.getElementsByTagNameNS('*', 'dest')[0];
          const dets = [...doc.getElementsByTagNameNS('*', 'det')].map((d) => { const p = d.getElementsByTagNameNS('*', 'prod')[0]; return { code: t(p, 'cProd'), description: t(p, 'xProd'), unit: t(p, 'uCom'), quantity: Number(t(p, 'qCom')) || 1, unit_price: Number(t(p, 'vUnCom')) || 0, discount_value: Number(t(p, 'vDesc')) || 0 }; });
          const ps = await ok(sb.from('products').select('id,code').in('code', dets.map((d) => d.code).filter(Boolean)));
          dets.forEach((d) => { d.product_id = ps.find((p) => p.code === d.code)?.id || null; });
          S.clonarNFe = { numero: n.numero, cliente: { client_doc: t(dest, 'CNPJ') || t(dest, 'CPF'), client_name: t(dest, 'xNome'), client_phone: t(dest, 'fone'), client_email: t(dest, 'email') }, itens: dets };
          $('.fundo-dialogo:last-child')?._fechar?.(); location.hash = '#/notas/avulsa';
        } catch (e) { falhou(e); }
      };
      $('#dXml').onclick = async () => { try { const x = await ok(sb.from('nfe').select('xml,xml_cancelamento,chave').eq('id', n.id).single()); if (!x.xml) return aviso('Esta nota não tem XML guardado.', true); baixarArquivo(`NFe${x.chave}.xml`, x.xml); if (x.xml_cancelamento) baixarArquivo(`NFe${x.chave}-cancelamento.xml`, x.xml_cancelamento); } catch (e) { falhou(e); } };
      if ($('#dCancelar')) $('#dCancelar').onclick = () => { $('.fundo-dialogo:last-child').remove(); cancelarNFe(n, depois); };
      if ($('#dCce')) $('#dCce').onclick = () => { $('.fundo-dialogo:last-child').remove(); emitirCCe(n, depois); };
      // Cartas de correção desta nota (a última é a que vale), com PDF e XML de cada uma.
      if (['autorizada', 'cancelada'].includes(n.status)) sb.from('nfe_cce').select('id,seq,correcao,protocolo,registrada_em,xml,criada_por').eq('nfe_id', n.id).order('seq', { ascending: false }).then(({ data }) => {
        if (!data?.length || !$('#dCces')) return;
        $('#dCces').innerHTML = `<div class="card" style="margin-top:10px"><b>✍️ Cartas de correção</b> <small style="color:var(--muted)">(a mais nova substitui as anteriores)</small>${data.map((c, k) => `<div style="padding:8px 0;border-bottom:1px solid var(--line)"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap"><span><b>Carta nº ${c.seq}</b>${k === 0 ? ' <span class="selo">vigente</span>' : ''} <small style="color:var(--muted)">${c.registrada_em ? new Date(c.registrada_em).toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).slice(0, 17) : ''} · protocolo ${esc(c.protocolo || '')} · ${esc(c.criada_por || '')}</small></span><span><button type="button" class="btn azul" data-ccepdf="${k}" style="padding:4px 10px">📄 PDF</button> <button type="button" class="btn" data-ccexml="${k}" style="padding:4px 10px">⬇️ XML</button></span></div><small>${esc(c.correcao)}</small></div>`).join('')}</div>`;
        $$('[data-ccepdf]').forEach((b) => (b.onclick = () => ccePDF(n, data[b.dataset.ccepdf]).catch(falhou)));
        $$('[data-ccexml]').forEach((b) => (b.onclick = () => { const c = data[b.dataset.ccexml]; if (!c.xml) return aviso('Esta carta não tem XML guardado.', true); baixarArquivo(`CCe-${n.chave}-${c.seq}.xml`, c.xml); }));
      });
    });
  return acao;
}
// Cancelamento (evento 110111): justificativa de 15 a 255 letras, assinada com o certificado e enviada à SEFAZ-BA.
async function cancelarNFe(n, depois) {
  const motivo = await dialogo(`<h2 style="margin-top:0">Cancelar NF-e nº ${esc(n.numero ?? '')}</h2><p>${esc(n.cliente || '')} · <b>${brl(n.valor)}</b></p>
    <label>Motivo do cancelamento * <small>(mínimo 15 letras; vai para a SEFAZ)</small></label><textarea id="dMotivo" rows="3" maxlength="255" placeholder="Ex.: venda desfeita a pedido do cliente antes da entrega"></textarea>
    <p class="dica">O cancelamento não pode ser desfeito. Um e-mail de aviso será enviado ao administrador.</p>`, 'Cancelar a nota',
    () => { const m = $('#dMotivo').value.trim().replace(/\s+/g, ' '); if (m.length < 15) { $('#dMotivo').classList.add('falta'); aviso('O motivo precisa ter pelo menos 15 letras.', true); return undefined; } return m; },
    () => setTimeout(() => $('#dMotivo').focus(), 30));
  if (!motivo) return;
  const semAc = motivo.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[<>&"']/g, ' ');
  const xml = `<evento versao="1.00" xmlns="http://www.portalfiscal.inf.br/nfe"><infEvento Id="ID110111${n.chave}01"><cOrgao>29</cOrgao><tpAmb>${n.ambiente}</tpAmb><CNPJ>69959700000104</CNPJ><chNFe>${n.chave}</chNFe><dhEvento>${dhBahia()}</dhEvento><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento><verEvento>1.00</verEvento><detEvento versao="1.00"><descEvento>Cancelamento</descEvento><nProt>${n.protocolo}</nProt><xJust>${semAc}</xJust></detEvento></infEvento></evento>`;
  try {
    aviso('Enviando o cancelamento para a SEFAZ-BA…');
    const r = await assinadorNFe('/evento', { amb: n.ambiente, xml });
    if (!['135', '155'].includes(String(r.cStat))) throw new Error(`SEFAZ recusou (${r.cStat || r.loteStat}): ${r.xMotivo || r.loteMotivo}`);
    await ok(sb.rpc('registrar_cancelamento_nfe', { p_id: n.id, p_motivo: motivo, p_protocolo: r.protocolo, p_xml: r.xmlEvento }));
    aviso('NF-e cancelada. Cancelamento registrado.'); depois && depois();
  } catch (e) { falhou(e); }
}
// ---------- Carta de Correção Eletrônica (CC-e, evento 110110) ----------
// Ajuste SINIEF 07/05 e § 1º-A do art. 7º do Convênio S/N/1970: até 20 por NF-e autorizada; a nova SUBSTITUI a anterior
// (tem que trazer todas as correções); texto de 15 a 1000 caracteres. O texto de xCondUso é fixo (o leiaute só aceita este).
const CCE_COND_USO = 'A Carta de Correcao e disciplinada pelo paragrafo 1o-A do art. 7o do Convenio S/N, de 15 de dezembro de 1970 e pode ser utilizada para regularizacao de erro ocorrido na emissao de documento fiscal, desde que o erro nao esteja relacionado com: I - as variaveis que determinam o valor do imposto tais como: base de calculo, aliquota, diferenca de preco, quantidade, valor da operacao ou da prestacao; II - a correcao de dados cadastrais que implique mudanca do remetente ou do destinatario; III - a data de emissao ou de saida.';
const CCE_MAX = 20;
const textoCCe = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[<>&"']/g, ' ').replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
const xmlCCe = (n, seq, correcao) => `<evento versao="1.00" xmlns="http://www.portalfiscal.inf.br/nfe"><infEvento Id="ID110110${n.chave}${String(seq).padStart(2, '0')}"><cOrgao>29</cOrgao><tpAmb>${n.ambiente}</tpAmb><CNPJ>69959700000104</CNPJ><chNFe>${n.chave}</chNFe><dhEvento>${dhBahia()}</dhEvento><tpEvento>110110</tpEvento><nSeqEvento>${seq}</nSeqEvento><verEvento>1.00</verEvento><detEvento versao="1.00"><descEvento>Carta de Correcao</descEvento><xCorrecao>${correcao}</xCorrecao><xCondUso>${CCE_COND_USO}</xCondUso></detEvento></infEvento></evento>`;
async function emitirCCe(n, depois) {
  try {
    const ant = await ok(sb.from('nfe_cce').select('seq,correcao').eq('nfe_id', n.id).order('seq', { ascending: false }));
    if (ant.length >= CCE_MAX) return aviso(`Esta NF-e já tem ${CCE_MAX} cartas de correção, o limite da legislação.`, true);
    const seq = (ant[0]?.seq || 0) + 1;
    const texto = await dialogo(`<h2 style="margin-top:0">✍️ Carta de correção · NF-e nº ${esc(n.numero ?? '')}</h2>
      <p style="margin-top:0">${esc(n.cliente || '')} · <b>${brl(n.valor)}</b> · carta nº ${seq} de até ${CCE_MAX}</p>
      <div class="dica" style="background:#fff8e6;border-color:#f0d58a"><b>A carta de correção NÃO pode corrigir</b> (§ 1º-A do art. 7º do Convênio S/N/1970):<br>
        I – o que muda o valor do imposto: base de cálculo, alíquota, preço, <b>quantidade</b>, <b>valor</b> da operação;<br>
        II – dados cadastrais que <b>troquem o remetente ou o destinatário</b> (outro CNPJ/CPF ou outra empresa);<br>
        III – a <b>data de emissão ou de saída</b>.<br>Para esses casos: cancelar a nota (até 24 h) e emitir outra, ou falar com o contador.</div>
      ${ant.length ? `<p class="dica">⚠️ Esta carta <b>substitui</b> a carta nº ${ant[0].seq}. Escreva <b>todas</b> as correções, inclusive as da carta anterior (o texto dela já está abaixo).</p>` : ''}
      <label>O que está sendo corrigido * <small>(de 15 a 1000 caracteres; diga o campo, o que estava e o que é o certo)</small></label>
      <textarea id="dCce" rows="6" maxlength="1000" placeholder="Ex.: Onde se lê endereço do destinatário RUA A, 10, leia-se RUA B, 100. Onde se lê descrição do item 2 DETERGENTE 500ML, leia-se DETERGENTE NEUTRO 500ML.">${esc(ant[0]?.correcao || '')}</textarea>
      <small id="dCceN" style="color:var(--muted)"></small>
      <label style="display:flex;gap:8px;align-items:flex-start;font-weight:400;margin-top:10px"><input type="checkbox" id="dCceOk" style="width:auto;margin-top:3px"> Confirmo que a correção não altera valores, quantidades, impostos, remetente/destinatário nem datas.</label>
      <p class="dica">A carta é assinada com o certificado da HIGIVARO e registrada na SEFAZ-BA${n.ambiente === '2' ? ' (ambiente de teste)' : ''}. Depois de registrada, não dá para apagar: só mandar outra carta que a substitua.</p>`,
      '✍️ Registrar na SEFAZ',
      () => {
        const t = textoCCe($('#dCce').value);
        if (t.length < 15 || t.length > 1000) { $('#dCce').classList.add('falta'); aviso('O texto da correção precisa ter de 15 a 1000 caracteres.', true); return undefined; }
        if (!$('#dCceOk').checked) { aviso('Confirme que a correção está dentro do que a lei permite.', true); return undefined; }
        return t;
      },
      () => {
        $('.fundo-dialogo:last-child .dialogo').classList.add('largo');
        const conta = () => { const k = textoCCe($('#dCce').value).length; $('#dCceN').textContent = `${k} de 1000 caracteres${k < 15 ? ' (mínimo 15)' : ''}`; };
        $('#dCce').oninput = conta; conta(); setTimeout(() => $('#dCce').focus(), 30);
      });
    if (!texto) return;
    aviso('Enviando a carta de correção para a SEFAZ-BA…');
    const r = await assinadorNFe('/evento', { amb: n.ambiente, xml: xmlCCe(n, seq, texto) });
    if (!['135', '136'].includes(String(r.cStat))) throw new Error(`a SEFAZ recusou a carta de correção (${r.cStat || r.loteStat}): ${r.xMotivo || r.loteMotivo || ''}`);
    const ret = r.xmlEvento ? new DOMParser().parseFromString(r.xmlEvento, 'text/xml').getElementsByTagNameNS('*', 'retEvento')[0] : null;
    const dhReg = ret?.getElementsByTagNameNS('*', 'dhRegEvento')[0]?.textContent || '';
    const cce = { nfe_id: n.id, seq, correcao: texto, protocolo: r.protocolo || '', registrada_em: dhReg, xml: r.xmlEvento || '' };
    try { await ok(sb.rpc('registrar_cce', { p: cce })); }
    catch (e) { await dialogo(`<h2 style="margin-top:0">⚠️ Carta registrada na SEFAZ, mas não gravada no sistema</h2><p>A SEFAZ registrou a carta nº ${seq} (protocolo ${esc(r.protocolo || '')}), mas o sistema não conseguiu gravar (${esc(e.message)}). Baixe o XML agora e me avise.</p>`, 'Baixar XML', () => baixarArquivo(`CCe-${n.chave}-${seq}.xml`, r.xmlEvento || '')); }
    aviso('Carta de correção registrada na SEFAZ.');
    const acao = await dialogo(`<h2 style="margin-top:0">✅ Carta de correção nº ${seq} registrada</h2><p>NF-e nº ${esc(n.numero ?? '')} · ${esc(n.cliente || '')}<br>Protocolo ${esc(r.protocolo || '')}</p><p class="dica">Envie o PDF (e o XML) ao cliente: ele também precisa da carta.</p>`, '📄 Baixar o PDF', () => 'pdf');
    if (acao === 'pdf') ccePDF(n, cce).catch(falhou);
    depois && depois();
  } catch (e) { falhou(e); }
}
// PDF de evento da NF-e registrado na SEFAZ: carta de correção (110110) ou, com cce.tipo = 'canc', o comprovante do
// cancelamento (110111). Dados da nota (emitente, destinatário, chave) e do evento (nº, protocolo, data e texto).
async function ccePDF(n, cce) {
  const canc = cce.tipo === 'canc';
  const x = await ok(sb.from('nfe').select('xml').eq('id', n.id).single());
  const doc = new DOMParser().parseFromString(x.xml || '', 'text/xml'), um = (p, k) => (p || doc).getElementsByTagNameNS('*', k)[0], t = (p, k) => (p ? um(p, k)?.textContent : '') || '';
  const inf = um(null, 'infNFe'), ide = inf && um(inf, 'ide'), emit = inf && um(inf, 'emit'), dest = inf && um(inf, 'dest'), ee = emit && um(emit, 'enderEmit'), ed = dest && um(dest, 'enderDest'), prot = um(null, 'infProt');
  const ev = cce.xml ? new DOMParser().parseFromString(cce.xml, 'text/xml') : null, ret = ev?.getElementsByTagNameNS('*', 'retEvento')[0], ie = ev?.getElementsByTagNameNS('*', 'infEvento')[0];
  const dhEv = ie?.getElementsByTagNameNS('*', 'dhEvento')[0]?.textContent || '', dhReg = ret?.getElementsByTagNameNS('*', 'dhRegEvento')[0]?.textContent || cce.registrada_em || '';
  const quando = (s) => (s ? new Date(s).toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).replace(',', '') : '');
  const { jsPDF } = window.jspdf; const pdf = new jsPDF({ unit: 'mm', format: 'a4' }); const M = 10, L = 190; let y = M;
  const caixa = (x0, yy, w, h, rot, val, o = {}) => {
    pdf.setDrawColor(0); pdf.setLineWidth(0.2); pdf.rect(x0, yy, w, h);
    if (rot) { pdf.setFont('helvetica', 'normal'); pdf.setFontSize(6); pdf.setTextColor(60); pdf.text(rot.toUpperCase(), x0 + 1.2, yy + 2.8); }
    if (val) { pdf.setFont('helvetica', o.b ? 'bold' : 'normal'); pdf.setFontSize(o.s || 9); pdf.setTextColor(0); pdf.text(pdf.splitTextToSize(String(val), w - 2.4).slice(0, o.max || 1), x0 + 1.2, yy + (o.dy || h - 2)); }
  };
  const titulo = (s) => { pdf.setFont('helvetica', 'bold'); pdf.setFontSize(7.5); pdf.setTextColor(0); pdf.text(s, M, y + 3); y += 4.2; };
  // Cabeçalho
  const logo = await carregarLogo(); caixa(M, y, 110, 30, '', '');
  if (logo) { try { pdf.addImage(logo, 'PNG', M + 2, y + 3, 22, 22); } catch { /* sem logo */ } }
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9.5); pdf.text(pdf.splitTextToSize(t(emit, 'xNome'), 80), M + 27, y + 7);
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7.5); pdf.text(pdf.splitTextToSize(`${t(ee, 'xLgr')}, ${t(ee, 'nro')} - ${t(ee, 'xBairro')}\n${t(ee, 'xMun')} - ${t(ee, 'UF')} · CEP ${t(ee, 'CEP').replace(/(\d{5})(\d{3})/, '$1-$2')}\nCNPJ ${formatarDoc(t(emit, 'CNPJ'))} · IE ${t(emit, 'IE')}`, 80), M + 27, y + 16);
  caixa(M + 110, y, L - 110, 30, '', ''); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(12); pdf.text(canc ? 'CANCELAMENTO DE NF-e' : 'CARTA DE CORREÇÃO', M + 110 + (L - 110) / 2, y + 8, { align: 'center' });
  pdf.setFontSize(9); pdf.text(canc ? 'COMPROVANTE DO EVENTO' : 'ELETRÔNICA (CC-e)', M + 110 + (L - 110) / 2, y + 13, { align: 'center' });
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7.5); pdf.text(canc ? ['Evento 110111 registrado na SEFAZ-BA', 'A NF-e abaixo não tem mais valor fiscal'] : ['Evento 110110 registrado na SEFAZ-BA', `Carta nº ${cce.seq} · substitui as anteriores`], M + 110 + (L - 110) / 2, y + 19, { align: 'center' });
  if (n.ambiente === '2') { pdf.setFont('helvetica', 'bold'); pdf.setTextColor(200, 30, 30); pdf.text('AMBIENTE DE TESTE - SEM VALOR FISCAL', M + 110 + (L - 110) / 2, y + 27.5, { align: 'center' }); pdf.setTextColor(0); }
  y += 33;
  // NF-e corrigida ou cancelada
  titulo(canc ? 'NF-e CANCELADA' : 'NF-e CORRIGIDA');
  const barras = barrasCode128C(n.chave), mods = [...barras].reduce((s, c) => s + Number(c), 0), mw = (L - 4) / mods; let xb = M + 2; pdf.setFillColor(0);
  [...barras].forEach((c, i) => { const w = Number(c) * mw; if (i % 2 === 0) pdf.rect(xb, y + 1, w, 10, 'F'); xb += w; }); y += 12;
  caixa(M, y, L, 9, 'Chave de acesso', n.chave.replace(/(\d{4})/g, '$1 ').trim(), { b: true }); y += 9;
  caixa(M, y, 25, 9, 'Modelo', '55'); caixa(M + 25, y, 20, 9, 'Série', t(ide, 'serie') || String(n.serie ?? '')); caixa(M + 45, y, 35, 9, 'Número', String(n.numero ?? t(ide, 'nNF'))); caixa(M + 80, y, 40, 9, 'Data de emissão', quando(t(ide, 'dhEmi')).slice(0, 10)); caixa(M + 120, y, L - 120, 9, 'Protocolo de autorização', prot ? `${t(prot, 'nProt')} - ${quando(t(prot, 'dhRecbto'))}` : (n.protocolo || '')); y += 9;
  caixa(M, y, L - 50, 9, 'Destinatário', t(dest, 'xNome') || n.cliente || ''); caixa(M + L - 50, y, 50, 9, 'CNPJ / CPF', formatarDoc(t(dest, 'CNPJ') || t(dest, 'CPF') || soDig(n.cliente_doc))); y += 9;
  caixa(M, y, L - 50, 9, 'Endereço do destinatário', ed ? `${t(ed, 'xLgr')}, ${t(ed, 'nro')} - ${t(ed, 'xBairro')} - ${t(ed, 'xMun')}/${t(ed, 'UF')}` : ''); caixa(M + L - 50, y, 50, 9, 'Valor total da nota', brl(n.valor)); y += 12;
  // Evento
  titulo('EVENTO REGISTRADO');
  const protReg = ret?.getElementsByTagNameNS('*', 'nProt')[0]?.textContent || cce.protocolo || ''; // protocolo devolvido pela SEFAZ (retEvento)
  caixa(M, y, 35, 9, canc ? 'Evento' : 'Nº sequencial', canc ? '110111' : String(cce.seq)); caixa(M + 35, y, 45, 9, 'Data/hora do evento', quando(dhEv)); caixa(M + 80, y, 55, 9, 'Protocolo do registro', protReg); caixa(M + 135, y, L - 135, 9, 'Registrado em', quando(dhReg)); y += 12;
  titulo(canc ? 'JUSTIFICATIVA DO CANCELAMENTO' : 'CORREÇÃO');
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9.5); const lc = pdf.splitTextToSize(cce.correcao, L - 6), hc = Math.max(30, lc.length * 4.6 + 6);
  pdf.rect(M, y, L, hc); pdf.text(lc, M + 3, y + 6); y += hc + 3;
  titulo(canc ? 'BASE LEGAL' : 'CONDIÇÕES DE USO');
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7.5); const lu = pdf.splitTextToSize(canc ? 'Cancelamento da NF-e homologado pela SEFAZ nos termos da cláusula décima segunda do Ajuste SINIEF 07/05: após a autorização de uso, o emitente pode solicitar o cancelamento da NF-e, desde que não tenha ocorrido a circulação da mercadoria, no prazo definido pela legislação. O cancelamento é feito por evento assinado digitalmente pelo emitente e registrado pela SEFAZ.' : 'A Carta de Correção é disciplinada pelo § 1º-A do art. 7º do Convênio S/N, de 15 de dezembro de 1970, e pode ser utilizada para regularização de erro ocorrido na emissão de documento fiscal, desde que o erro não esteja relacionado com: I - as variáveis que determinam o valor do imposto tais como: base de cálculo, alíquota, diferença de preço, quantidade, valor da operação ou da prestação; II - a correção de dados cadastrais que implique mudança do remetente ou do destinatário; III - a data de emissão ou de saída.', L - 6);
  pdf.rect(M, y, L, lu.length * 3.5 + 5); pdf.text(lu, M + 3, y + 4.5); y += lu.length * 3.5 + 9;
  pdf.setFontSize(7.5); pdf.setTextColor(80); pdf.text(pdf.splitTextToSize(canc ? 'Este documento é a representação impressa do evento de cancelamento registrado na SEFAZ. A situação da NF-e (cancelada) pode ser conferida no portal nacional da NF-e (www.nfe.fazenda.gov.br), consultando a chave de acesso acima.' : 'Este documento é a representação impressa da Carta de Correção Eletrônica registrada na SEFAZ. A validade pode ser conferida no portal nacional da NF-e (www.nfe.fazenda.gov.br), consultando a chave de acesso acima.', L), M, y); pdf.setTextColor(0);
  pdf.save(canc ? `Cancelamento-NFe-${n.numero ?? ''}-${n.chave.slice(-6)}.pdf` : `CCe-${n.numero ?? ''}-${cce.seq}-${n.chave.slice(-6)}.pdf`);
}
// Comprovante do cancelamento (evento 110111) em PDF, com os dados guardados no cancelamento.
async function cancelamentoPDF(n) {
  const x = await ok(sb.from('nfe').select('xml_cancelamento,motivo_cancelamento,protocolo_cancelamento,cancelada_em').eq('id', n.id).single());
  return ccePDF(n, { tipo: 'canc', seq: 1, correcao: x.motivo_cancelamento || 'Não informada.', protocolo: x.protocolo_cancelamento || '', registrada_em: x.cancelada_em || '', xml: x.xml_cancelamento || '' });
}

// ---------- NFS-e (nota de serviço) — Sistema Nacional da NFS-e ----------
// O MEI emite a NFS-e só pelo Emissor Nacional (Resolução CGSN 169/2022). A DPS é montada aqui; o programa HIGIVARO-NFe
// (no PC, com o certificado) assina e envia ao Sistema Nacional, que devolve a NFS-e com número e chave de acesso.
// MEI: opSimpNac 2, regEspTrib 0, ISS não retido (tpRetISSQN 1) e indTotTrib 0. As notas ficam na tabela nfe com modelo = 'nfse'.
const CODIGOS_SERVICO = [
  ['170202', '17.02.02 · Expediente, secretaria em geral, apoio e infraestrutura administrativa'],
  ['170201', '17.02.01 · Datilografia, digitação, estenografia'],
  ['170204', '17.02.04 · Redação, edição, revisão'],
  ['170203', '17.02.03 · Resposta audível'],
];
const MOTIVOS_CANC_NFSE = [['1', 'Erro na emissão'], ['2', 'Serviço não prestado'], ['9', 'Outros']];
const txtNfse = (s, max) => String(s ?? '').replace(/[\u0000-\u001F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const dhNfse = () => new Date(Date.now() - 3 * 3600e3 - 60e3).toISOString().slice(0, 19) + '-03:00'; // 1 min para trás: o Sistema Nacional recusa horário "no futuro"
const ambNfse = (cfg) => (cfg.nfse_ambiente === '2' ? '2' : '1');

// novo = leiaute da reforma tributária (finNFSe e indDest), que o ambiente de teste já exige; a produção usa o 1.01 atual.
function montarDPS({ cfg, d, ndps, amb, novo }) {
  const cMun = soDig(cfg.cMun) || '2903201', serie = String(Number(cfg.nfse_serie) || 1).padStart(5, '0');
  const id = `DPS${cMun}269959700000104${serie}${String(ndps).padStart(15, '0')}`;
  const doc = soDig(d.doc), dh = dhNfse(), compet = d.competencia && d.competencia <= dh.slice(0, 10) ? d.competencia : dh.slice(0, 10);
  const toma = doc ? `<toma><${doc.length === 14 ? 'CNPJ' : 'CPF'}>${doc}</${doc.length === 14 ? 'CNPJ' : 'CPF'}><xNome>${txtNfse(d.nome, 300)}</xNome>${soDig(d.fone).length >= 6 ? `<fone>${soDig(d.fone).slice(0, 20)}</fone>` : ''}${/^\S+@\S+\.\S+$/.test(d.email || '') ? `<email>${txtNfse(d.email, 80)}</email>` : ''}</toma>` : '';
  const xml = `<?xml version="1.0" encoding="UTF-8"?><DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"><infDPS Id="${id}"><tpAmb>${amb}</tpAmb><dhEmi>${dh}</dhEmi><verAplic>HIGIVARO-1.1</verAplic><serie>${serie}</serie><nDPS>${ndps}</nDPS><dCompet>${compet}</dCompet><tpEmit>1</tpEmit>${novo ? '<finNFSe>0</finNFSe>' : ''}<cLocEmi>${cMun}</cLocEmi>`
    + `<prest><CNPJ>69959700000104</CNPJ><regTrib><opSimpNac>2</opSimpNac><regEspTrib>0</regEspTrib></regTrib></prest>${toma}${novo ? '<indDest>0</indDest>' : ''}`
    + `<serv><locPrest><cLocPrestacao>${cMun}</cLocPrestacao></locPrest><cServ><cTribNac>${soDig(d.ctrib)}</cTribNac><xDescServ>${txtNfse(d.descricao, 2000)}</xDescServ></cServ></serv>`
    + `<valores><vServPrest><vServ>${nf2(d.valor)}</vServ></vServPrest><trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>1</tpRetISSQN></tribMun><totTrib><indTotTrib>0</indTotTrib></totTrib></trib></valores></infDPS></DPS>`;
  return { id, xml };
}
async function proximoDPS(cfg, amb) {
  const serie = Number(cfg.nfse_serie) || 1;
  const u = await ok(sb.from('nfe').select('ndps').eq('modelo', 'nfse').eq('ambiente', amb).eq('serie', serie).in('status', ['autorizada', 'cancelada']).order('ndps', { ascending: false }).limit(1));
  return Math.max(Number(cfg.nfse_proximo) || 1, (Number(u[0]?.ndps) || 0) + 1);
}
const errosNfse = (r) => (r.erros || (r.erro ? [r.erro] : [])).map((e) => `${e.Codigo || e.codigo || ''} – ${e.Descricao || e.descricao || ''}${e.Complemento ? ' (' + e.Complemento + ')' : ''}`).join(' | ') || (r.texto ? String(r.texto).slice(0, 300) : `resposta HTTP ${r.http}`);

async function telaNFSe() {
  if (!pode('emitir_nfe') && !pode('vendas')) { app.innerHTML = '<p class="vazio">Sem acesso às notas fiscais.</p>'; return; }
  app.innerHTML = `${secao('notas', '#/notas/servico')}
  <div class="linha"><div style="flex:0 1 200px"><label>Mês</label><input id="mes" type="month" value="" title="Vazio = todos os meses"></div>
    <div style="flex:0 1 200px"><label>Situação</label><select id="sit"><option value="">Todas</option><option>autorizada</option><option>cancelada</option><option>rejeitada</option><option>rascunho</option></select></div>
    <div><label>Buscar</label><input id="busca" placeholder="Tomador, CPF/CNPJ ou nº"></div></div>
  <p class="dica" style="margin-top:4px">🧾 Nota de <b>serviço</b> (CNAE 8219-9/99), emitida no <b>Sistema Nacional da NFS-e</b> com o certificado da HIGIVARO. A cada nota emitida ou cancelada, o administrador recebe um e-mail.</p>
  <div class="kpis" id="kpis"></div>
  <div class="tabela"><table><thead><tr><th>Emitida em</th><th>Nº</th><th>Tomador</th><th class="num">Valor</th><th>Situação</th><th class="esconde-cel">Por</th></tr></thead><tbody id="lista"></tbody></table></div>`;
  const carregar = async () => {
    let q = sb.from('nfe').select('id,ambiente,serie,numero,ndps,chave,status,cstat,motivo,protocolo,valor,cliente,cliente_doc,emitida_por,emitida_em,dispositivo,cancelada_por,cancelada_em,motivo_cancelamento').eq('modelo', 'nfse').order('emitida_em', { ascending: false }).limit(300);
    const mes = $('#mes').value; if (mes) { const [a, m] = mes.split('-').map(Number); q = q.gte('emitida_em', `${mes}-01T03:00:00Z`).lt('emitida_em', `${m === 12 ? a + 1 : a}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01T03:00:00Z`); }
    if ($('#sit').value) q = q.eq('status', $('#sit').value);
    const t = limpaBusca($('#busca').value); if (t) q = q.or(`cliente.ilike.%${t}%,cliente_doc.ilike.%${soDig(t) || t}%` + (/^\d{1,9}$/.test(t) ? `,numero.eq.${t}` : ''));
    const ns = await ok(q), aut = ns.filter((n) => n.status === 'autorizada');
    $('#kpis').innerHTML = `<div class="kpi"><small>Autorizadas</small><strong>${aut.length}</strong></div><div class="kpi"><small>Valor autorizado</small><strong>${brl(aut.reduce((s, n) => s + Number(n.valor || 0), 0))}</strong></div><div class="kpi"><small>Canceladas</small><strong style="color:var(--red)">${ns.filter((n) => n.status === 'cancelada').length}</strong></div>`;
    $('#lista').innerHTML = ns.map((n, k) => `<tr class="clica" data-k="${k}"><td>${new Date(n.emitida_em).toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).slice(0, 17)}</td><td>${n.numero ? 'nº ' + esc(n.numero) : '<small style="color:var(--muted)">DPS ' + esc(n.ndps ?? '') + '</small>'}</td><td>${esc(n.cliente || '')}</td><td class="num">${brl(n.valor)}</td><td>${seloNFe(n)}</td><td class="esconde-cel">${esc(n.emitida_por || '')}</td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Nenhuma NFS-e ainda.</td></tr>';
    $$('#lista tr[data-k]').forEach((tr) => (tr.onclick = () => detalheNFSe(ns[tr.dataset.k], carregar)));
  };
  let tt; $('#busca').oninput = () => { clearTimeout(tt); tt = setTimeout(carregar, 300); }; $('#mes').onchange = carregar; $('#sit').onchange = carregar;
  carregar().catch(falhou);
}

// "NF canceladas" e "Espelhos": NF-e (produtos) e NFS-e (serviços) juntas, pela situação. O espelho (rascunho) sai
// desta lista quando a nota é emitida ou excluída; a cancelada fica para consulta e para baixar DANFE, comprovante e XML.
async function telaNFSituacao(qual) {
  if (!pode('emitir_nfe') && !pode('vendas')) { app.innerHTML = '<p class="vazio">Sem acesso às notas fiscais.</p>'; return; }
  const esp = qual === 'espelhos', quando = (x) => (x ? new Date(x).toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).slice(0, 17) : '');
  app.innerHTML = `${secao('notas', '#/notas/' + qual)}
  <div class="faixa-tema${esp ? '' : ' verm'}">${icone(esp ? 'espelho' : 'cancelada')}<div>${esp
    ? '<b>Espelhos</b>: notas salvas com <b>Prever</b> e ainda <b>não enviadas</b> (sem valor fiscal). O número da nota só é definido ao concluir, por isso o espelho não gasta número. Clique para ver o espelho, concluir ou excluir. Emitida ou excluída, a nota sai desta lista.'
    : '<b>NF canceladas</b> (produtos e serviços): a nota continua registrada no fisco e o número dela não volta para a numeração. Clique para baixar o DANFE marcado CANCELADA, o comprovante do cancelamento e as cartas de correção.'}</div></div>
  <div class="linha"><div style="flex:0 1 220px"><label>Tipo</label><select id="tipo"><option value="">Produtos e serviços</option><option value="55">NF-e (produtos)</option><option value="nfse">NFS-e (serviços)</option></select></div>
    <div><label>Buscar</label><input id="busca" placeholder="Cliente, CPF/CNPJ ou nº"></div></div>
  <div class="tabela" style="margin-top:12px"><table><thead><tr><th>${esp ? 'Salvo em' : 'Cancelada em'}</th><th>Tipo</th><th>Nº</th><th>Cliente / tomador</th><th class="num">Valor</th><th class="esconde-cel">${esp ? 'Por' : 'Cancelada por'}</th></tr></thead><tbody id="lista"></tbody></table></div>`;
  const carregar = async () => {
    let q = sb.from('nfe').select('id,modelo,sale_id,ambiente,serie,numero,ndps,chave,status,cstat,motivo,protocolo,valor,cliente,cliente_doc,emitida_por,emitida_em,dispositivo,cancelada_por,cancelada_em,motivo_cancelamento,protocolo_cancelamento')
      .eq('status', esp ? 'rascunho' : 'cancelada').in('modelo', ['55', 'nfse']).order(esp ? 'emitida_em' : 'cancelada_em', { ascending: false }).limit(500);
    if ($('#tipo').value) q = q.eq('modelo', $('#tipo').value);
    const t = limpaBusca($('#busca').value); if (t) q = q.or(`cliente.ilike.%${t}%,cliente_doc.ilike.%${soDig(t) || t}%` + (/^\d{1,9}$/.test(t) ? `,numero.eq.${t}` : ''));
    const ns = await ok(q);
    $('#lista').innerHTML = ns.map((n, k) => `<tr class="clica" data-k="${k}"><td>${quando(esp ? n.emitida_em : n.cancelada_em)}</td><td>${n.modelo === 'nfse' ? 'NFS-e (serviço)' : 'NF-e (produto)'}${n.ambiente !== '1' ? ' <span class="selo devolvida">teste</span>' : ''}</td><td>${esp ? '<small style="color:var(--muted)">definido ao concluir</small>' : 'nº ' + esc(n.numero ?? '')}</td><td>${esc(n.cliente || '')}</td><td class="num">${brl(n.valor)}</td><td class="esconde-cel">${esc((esp ? n.emitida_por : n.cancelada_por) || '')}</td></tr>`).join('')
      || `<tr><td colspan="6" class="vazio">${esp ? 'Nenhum espelho pendente.' : 'Nenhuma nota cancelada.'}</td></tr>`;
    $$('#lista tr[data-k]').forEach((tr) => (tr.onclick = () => { const n = ns[tr.dataset.k]; (n.modelo === 'nfse' ? detalheNFSe : detalheNFe)(n, carregar); }));
  };
  let tt; $('#busca').oninput = () => { clearTimeout(tt); tt = setTimeout(() => carregar().catch(falhou), 300); }; $('#tipo').onchange = () => carregar().catch(falhou);
  carregar().catch(falhou);
}

// Tela "Emitir NFS-e (serviço)": abre a janela de emissão; ao terminar, vai para a lista de NFS-e.
async function telaEmitirNFSe() {
  if (!pode('emitir_nfe')) { app.innerHTML = '<p class="vazio">Sem permissão para emitir notas fiscais.</p>'; return; }
  app.innerHTML = `${secao('notas', '#/notas/servico/emitir')}<p class="dica">Preencha a nota de serviço na janela. Se ela foi fechada, clique abaixo para abrir de novo.</p><div class="acoes"><button class="btn pri" id="abrirNfse">＋ Abrir o formulário da NFS-e</button></div>`;
  const abrir = () => emitirNFSe(null, () => { location.hash = '#/notas/servico'; });
  $('#abrirNfse').onclick = abrir; abrir();
}
// Janela de emissão: tomador + serviço. "Prever" salva o rascunho e gera o espelho; "Concluir" envia ao Sistema Nacional.
async function emitirNFSe(rascunho, depois) {
  try {
    const emp = await ok(sb.from('company_settings').select('*').eq('id', 1).single()), cfg = emp.nfe_config || {};
    if (!cfg.razao || !cfg.cMun) return aviso('Preencha e salve os dados fiscais em Admin › NF-e antes de emitir.', true);
    const amb = ambNfse(cfg), r0 = rascunho?.dados || {};
    const d0 = { doc: r0.doc || '', nome: r0.nome || '', email: r0.email || '', fone: r0.fone || '', ctrib: r0.ctrib || cfg.nfse_ctrib || '170202', descricao: r0.descricao ?? (cfg.nfse_desc || ''), valor: r0.valor || '', competencia: r0.competencia || hoje() };
    let rascId = rascunho?.id || null, mudou = false;
    const ler = (silencioso) => {
      const d = { doc: soDig($('#sDoc').value), nome: $('#sNome').value.trim().toUpperCase(), email: $('#sEmail').value.trim(), fone: soDig($('#sFone').value), ctrib: soDig($('#sCod').value === 'outro' ? $('#sCodOutro').value : $('#sCod').value), descricao: $('#sDesc').value.trim(), valor: num($('#sValor').value), competencia: $('#sComp').value };
      const falta = [];
      if (d.doc && ![11, 14].includes(d.doc.length)) falta.push('CPF (11) ou CNPJ (14 números)');
      if (d.doc && !d.nome) falta.push('nome do tomador');
      if (d.ctrib.length !== 6) falta.push('código do serviço (6 números)');
      if (d.descricao.length < 3) falta.push('descrição do serviço');
      if (!(d.valor > 0)) falta.push('valor');
      if (!d.competencia || d.competencia > hoje()) falta.push('data do serviço (não pode ser futura)');
      if (falta.length) { if (!silencioso) aviso('Falta: ' + falta.join(', '), true); return undefined; }
      return d;
    };
    const salvarRascunho = async (d, ndps) => {
      const m = montarDPS({ cfg, d, ndps, amb, novo: amb === '2' });
      rascId = await ok(sb.rpc('nfe_rascunho_salvar', { p_id: rascId, p: { modelo: 'nfse', ndps, ambiente: amb, serie: Number(cfg.nfse_serie) || 1, valor: d.valor, cliente: d.nome || 'TOMADOR NÃO IDENTIFICADO', cliente_doc: d.doc, sale_id: '', xml: m.xml, dispositivo: dispositivo(), dados: d } }));
      mudou = true; return m;
    };
    const cods = CODIGOS_SERVICO.some(([c]) => c === d0.ctrib) ? CODIGOS_SERVICO : [...CODIGOS_SERVICO, [d0.ctrib, d0.ctrib + ' · (código salvo)']];
    const d = await dialogo(`<h2 style="margin-top:0">NFS-e · nota de serviço ${rascunho ? '<small style="color:var(--muted);font-weight:400">(rascunho)</small>' : ''}${amb === '2' ? ' <span class="selo">teste</span>' : ''}</h2>
      <h3 style="margin:8px 0 4px">Tomador (quem contratou o serviço)</h3>
      <div class="linha"><div style="flex:1 1 150px"><label>CPF ou CNPJ</label><input id="sDoc" inputmode="numeric" value="${esc(d0.doc)}" placeholder="Só números"></div>
        <div style="flex:3 1 260px"><label>Nome / Razão social</label><input id="sNome" value="${esc(d0.nome)}"></div></div>
      <div class="linha"><div style="flex:2 1 200px"><label>E-mail <small>(opcional)</small></label><input id="sEmail" type="email" value="${esc(d0.email)}"></div>
        <div style="flex:1 1 140px"><label>Telefone <small>(opcional)</small></label><input id="sFone" inputmode="tel" value="${esc(d0.fone)}"></div></div>
      <p id="sDocInfo" class="dica" hidden></p>
      <h3 style="margin:12px 0 4px">Serviço</h3>
      <label>Código do serviço (lista nacional) *</label>
      <select id="sCod">${cods.map(([c, r]) => `<option value="${c}" ${c === d0.ctrib ? 'selected' : ''}>${esc(r)}</option>`).join('')}<option value="outro">Outro código…</option></select>
      <input id="sCodOutro" inputmode="numeric" maxlength="6" placeholder="Código de 6 números (ex.: 170202)" hidden style="margin-top:6px">
      <label>Descrição do serviço * <small>(sai na nota)</small></label>
      <textarea id="sDesc" rows="4" maxlength="2000" placeholder="Ex.: Serviço de apoio administrativo: digitação e organização de documentos referente a novembro/2026.">${esc(d0.descricao)}</textarea>
      <div class="linha"><div style="flex:1 1 140px"><label>Valor do serviço (R$) *</label><input id="sValor" inputmode="decimal" value="${d0.valor ? esc(String(d0.valor).replace('.', ',')) : ''}"></div>
        <div style="flex:1 1 160px"><label>Data do serviço (competência) *</label><input id="sComp" type="date" max="${hoje()}" value="${esc(d0.competencia)}"></div></div>
      <div class="acoes"><button type="button" class="btn azul" id="sPrever">👁 Prever (salvar rascunho e ver o espelho)</button></div>
      <p class="dica">MEI: o ISS já é pago no DAS, por isso a nota sai <b>sem retenção</b> e sem destaque de impostos.<br><b>Prever</b> salva como rascunho, <b>sem enviar</b>. <b>Concluir</b> envia ao Sistema Nacional da NFS-e: a nota passa a ter <b>valor fiscal</b>.</p>`, '✅ Concluir e emitir',
      () => ler(),
      () => {
        $('.fundo-dialogo:last-child .dialogo').classList.add('largo');
        $('#sCod').onchange = () => { $('#sCodOutro').hidden = $('#sCod').value !== 'outro'; if (!$('#sCodOutro').hidden) $('#sCodOutro').focus(); };
        const buscar = async () => {
          const doc = soDig($('#sDoc').value), info = $('#sDocInfo');
          if (doc.length !== 14 || $('#sNome').value.trim()) return;
          info.hidden = false; info.textContent = 'Buscando o CNPJ na Receita…';
          try { const r = await fetch('https://brasilapi.com.br/api/cnpj/v1/' + doc); if (!r.ok) throw new Error(); const j = await r.json(); $('#sNome').value = j.razao_social || ''; if (!$('#sEmail').value && j.email) $('#sEmail').value = String(j.email).toLowerCase(); info.textContent = '✅ Nome preenchido pelo cadastro do CNPJ na Receita. Confira.'; }
          catch { info.textContent = 'Não encontrei o CNPJ automaticamente: preencha o nome.'; }
        };
        $('#sDoc').onchange = buscar; $('#sDoc').onblur = buscar;
        $('#sPrever').onclick = async (ev) => {
          const dd = ler(); if (!dd) return; const b = ev.target; b.disabled = true;
          try { const ndps = await proximoDPS(cfg, amb), m = await salvarRascunho(dd, ndps); await danfsePDF(m.xml, cfg); aviso('Espelho gerado (não foi enviado). Ele fica em Notas fiscais › Espelhos.'); }
          catch (e) { falhou(e); }
          b.disabled = false;
        };
      });
    if (!d) { if (mudou) depois && depois(); return; }
    if (!await confirmar(`Emitir a NFS-e no Sistema Nacional${amb === '2' ? ' (AMBIENTE DE TESTE)' : ''}?\n\n${d.nome || 'Tomador não identificado'} · ${brl(d.valor)}\n\nDepois de emitida, a nota tem valor fiscal.`, '✅ Sim, emitir')) { if (mudou) depois && depois(); return; }
    await assinadorNFe('/status', {});
    aviso('Enviando a NFS-e para o Sistema Nacional…');
    let ndps = await proximoDPS(cfg, amb), novo = amb === '2', r, m;
    for (let tent = 0; tent < 6; tent++) {
      m = montarDPS({ cfg, d, ndps, amb, novo });
      r = await assinadorNFe('/nfse/enviar', { amb, xml: m.xml });
      const cods = (r.erros || []).map((e) => e.Codigo);
      if (cods.includes('E1235') && /finNFSe|indDest/.test(errosNfse(r)) && tent < 5) { novo = !novo; continue; } // leiaute mudou no Sistema Nacional
      if (cods.includes('E0014') && tent < 5) { ndps++; continue; } // nº da DPS já usado: passa para o próximo
      break;
    }
    const autorizada = !!r.chaveAcesso && [200, 201].includes(Number(r.http));
    const nx = autorizada && r.nfseXml ? new DOMParser().parseFromString(r.nfseXml, 'text/xml') : null;
    const numero = nx ? Number(nx.getElementsByTagNameNS('*', 'nNFSe')[0]?.textContent) || null : null;
    const reg = { modelo: 'nfse', ndps, rascunho_id: rascId || '', ambiente: amb, serie: Number(cfg.nfse_serie) || 1, numero, chave: autorizada ? r.chaveAcesso : null, status: autorizada ? 'autorizada' : 'rejeitada', cstat: autorizada ? '100' : (r.erros || [])[0]?.Codigo || String(r.http || ''), motivo: autorizada ? 'NFS-e gerada no Sistema Nacional' : errosNfse(r), protocolo: autorizada ? (nx?.getElementsByTagNameNS('*', 'nDFSe')[0]?.textContent || null) : null, valor: d.valor, cliente: d.nome || 'TOMADOR NÃO IDENTIFICADO', cliente_doc: d.doc, sale_id: '', dispositivo: dispositivo(), xml: autorizada ? (r.nfseXml || r.xmlAssinado) : (r.xmlAssinado || m.xml) };
    try { await ok(sb.rpc('registrar_nfe', { p: reg })); } catch (e) { if (autorizada) await dialogo(`<h2 style="margin-top:0">⚠️ NFS-e emitida, mas não registrada</h2><p>O Sistema Nacional gerou a NFS-e nº ${numero ?? ''} (chave ${esc(r.chaveAcesso)}), mas o sistema não conseguiu gravar o registro (${esc(e.message)}). Baixe o XML agora e me avise.</p>`, 'Baixar XML', () => baixarArquivo(`NFSe${r.chaveAcesso}.xml`, r.nfseXml || '')); }
    if (autorizada) {
      aviso('NFS-e emitida e registrada.');
      const acao = await dialogo(`<h2 style="margin-top:0">✅ NFS-e nº ${numero ?? ''} emitida</h2><p>${esc(d.nome || 'Tomador não identificado')} · <b>${brl(d.valor)}</b><br><small>Chave ${esc(r.chaveAcesso)}</small></p><p style="color:var(--muted)">O administrador recebeu o e-mail de aviso.</p>`, '📄 DANFSe (PDF)', () => 'pdf');
      if (acao === 'pdf') pdfNFSe({ chave: r.chaveAcesso, ambiente: amb, status: 'autorizada', numero, ndps, xml: r.nfseXml }, cfg).catch(falhou);
    } else {
      await dialogo(`<h2 style="margin-top:0">❌ O Sistema Nacional recusou a NFS-e</h2><p><b>${esc(reg.motivo)}</b></p><p class="dica">Corrija o que a mensagem indica e conclua de novo.${rascId ? ' O rascunho continua salvo na lista de NFS-e.' : ' A tentativa ficou registrada na lista de NFS-e.'}</p>`, 'Entendi');
    }
    depois && depois();
  } catch (e) { falhou(e); }
}

async function detalheNFSe(n, depois) {
  const podeCancelar = n.status === 'autorizada' && pode('emitir_nfe');
  const linha = (r, v) => v ? `<tr><td style="color:var(--muted);padding:3px 12px 3px 0">${r}</td><td><b>${esc(v)}</b></td></tr>` : '';
  const quando = (s) => new Date(s).toLocaleString('pt-BR', { timeZone: 'America/Bahia' });
  return dialogo(`<h2 style="margin-top:0">NFS-e ${n.numero ? 'nº ' + esc(n.numero) : '(DPS ' + esc(n.ndps ?? '') + ')'} ${seloNFe(n)}</h2>
    <table style="font-size:14px">${linha('Tomador', (n.cliente || '') + (n.cliente_doc ? ' · ' + formatarDoc(n.cliente_doc) : ''))}${linha('Valor', brl(n.valor))}${linha('Nº da DPS', String(n.ndps ?? ''))}${linha('Chave de acesso', n.chave)}${linha('Situação', (n.cstat ? n.cstat + ' · ' : '') + (n.motivo || ''))}
    ${linha('Emitida por', n.emitida_por)}${linha('Emitida em', quando(n.emitida_em))}${linha('Aparelho', n.dispositivo)}
    ${n.status === 'cancelada' ? linha('Cancelada por', n.cancelada_por) + linha('Cancelada em', quando(n.cancelada_em)) + linha('Motivo', n.motivo_cancelamento) : ''}</table>
    ${n.status === 'rascunho' ? '<p class="dica">📝 <b>Rascunho</b>: ainda não foi enviado ao Sistema Nacional. Veja o espelho, conclua para emitir ou exclua.</p>' : ''}
    <div class="acoes">${n.status === 'rascunho' && pode('emitir_nfe') ? '<button type="button" class="btn pri" id="sConcluir">✅ Concluir e emitir</button>' : ''}${n.status !== 'rejeitada' ? `<button type="button" class="btn azul" id="sPdf">${n.status === 'rascunho' ? '👁 Espelho (PDF)' : '📄 DANFSe (PDF)'}</button>` : ''}${n.status === 'rascunho' && pode('emitir_nfe') ? '<button type="button" class="btn perigo" id="sExcluir">🗑 Excluir rascunho</button>' : ''}<button type="button" class="btn" id="sXml">⬇️ Baixar XML</button>${pode('emitir_nfe') && n.status !== 'rascunho' ? '<button type="button" class="btn" id="sClonar" title="Abre uma NFS-e nova com o mesmo tomador e serviço, para ajustar e emitir">📋 Clonar e emitir de novo</button>' : ''}${n.chave ? '<button type="button" class="btn" id="sConsultar">🔎 Consultar no Sistema Nacional</button>' : ''}${podeCancelar ? '<button type="button" class="btn perigo" id="sCancelar">Cancelar NFS-e</button>' : ''}</div>
    <p id="sRes" class="dica" hidden></p>`, 'Fechar', null, () => {
    $('.fundo-dialogo:last-child .dialogo').classList.add('largo'); $('.fundo-dialogo:last-child #dCancela').remove();
    const fechaEsta = () => $('.fundo-dialogo:last-child').remove();
    const lerNota = async (campos) => ok(sb.from('nfe').select(campos).eq('id', n.id).single());
    const cfgAtual = async () => (await ok(sb.from('company_settings').select('nfe_config').eq('id', 1).single())).nfe_config || {};
    if ($('#sPdf')) $('#sPdf').onclick = async (ev) => { const b = ev.target; b.disabled = true; try { const x = await lerNota('xml'); const tipo = await pdfNFSe({ ...n, xml: x.xml }, await cfgAtual()); if (tipo === 'proprio' && n.status !== 'rascunho') aviso('O Sistema Nacional não entregou o PDF oficial agora; foi gerado o DANFSe pelo sistema, no mesmo modelo.'); } catch (e) { falhou(e); } b.disabled = false; };
    if ($('#sConcluir')) $('#sConcluir').onclick = async () => { try { const x = await lerNota('dados'); if (!x.dados) return aviso('Rascunho sem os dados da nota.', true); fechaEsta(); emitirNFSe({ id: n.id, dados: x.dados }, depois); } catch (e) { falhou(e); } };
    if ($('#sExcluir')) $('#sExcluir').onclick = async () => { if (!await confirmar('Excluir este rascunho de NFS-e? (Ele nunca foi enviado.)')) return; try { await ok(sb.rpc('nfe_rascunho_excluir', { p_id: n.id })); fechaEsta(); aviso('Rascunho excluído.'); depois && depois(); } catch (e) { falhou(e); } };
    if ($('#sClonar')) $('#sClonar').onclick = async () => {
      try {
        const x = await lerNota('xml,dados');
        let d = x.dados && x.dados.descricao ? { ...x.dados } : null;
        if (!d && x.xml) { const doc = new DOMParser().parseFromString(x.xml, 'text/xml'), t = (p, k) => p?.getElementsByTagNameNS('*', k)[0]?.textContent || '', toma = doc.getElementsByTagNameNS('*', 'toma')[0];
          d = { doc: t(toma, 'CNPJ') || t(toma, 'CPF'), nome: t(toma, 'xNome'), email: t(toma, 'email'), fone: t(toma, 'fone'), ctrib: t(doc, 'cTribNac'), descricao: t(doc, 'xDescServ'), valor: Number(t(doc, 'vServ')) || '' }; }
        if (!d) return aviso('Não achei os dados desta nota para clonar.', true);
        d.competencia = hoje(); fechaEsta(); emitirNFSe({ id: null, dados: d }, depois);
      } catch (e) { falhou(e); }
    };
    $('#sXml').onclick = async () => { try { const x = await lerNota('xml,xml_cancelamento,chave,ndps'); if (!x.xml) return aviso('Esta nota não tem XML guardado.', true); baixarArquivo(`NFSe${x.chave || 'DPS' + x.ndps}.xml`, x.xml); if (x.xml_cancelamento) baixarArquivo(`NFSe${x.chave}-cancelamento.xml`, x.xml_cancelamento); } catch (e) { falhou(e); } };
    if ($('#sConsultar')) $('#sConsultar').onclick = async (ev) => {
      const b = ev.target, p = $('#sRes'); b.disabled = true; p.hidden = false; p.textContent = 'Consultando o Sistema Nacional…';
      try {
        const r = await assinadorNFe('/nfse/consultar', { amb: n.ambiente, chave: n.chave });
        if (!r.nfseXml) throw new Error(errosNfse(r));
        const x = new DOMParser().parseFromString(r.nfseXml, 'text/xml'), t = (k) => x.getElementsByTagNameNS('*', k)[0]?.textContent || '';
        p.innerHTML = `✅ <b>Nota encontrada no Sistema Nacional</b> · nº ${esc(t('nNFSe'))} · ${brl(t('vLiq') || n.valor)}${n.status === 'cancelada' ? '<br>Cancelamento registrado no sistema da HIGIVARO.' : ''}<br><small>Também dá para conferir no <a href="https://www.nfse.gov.br/consultapublica" target="_blank" rel="noopener">portal da NFS-e</a> com a chave de acesso.</small>`;
      } catch (e) { p.innerHTML = '❌ ' + esc(e.message); }
      b.disabled = false;
    };
    if ($('#sCancelar')) $('#sCancelar').onclick = () => { fechaEsta(); cancelarNFSe(n, depois); };
  });
}

async function cancelarNFSe(n, depois) {
  const r0 = await dialogo(`<h2 style="margin-top:0">Cancelar NFS-e nº ${esc(n.numero ?? '')}</h2><p>${esc(n.cliente || '')} · <b>${brl(n.valor)}</b></p>
    <label>Motivo *</label><select id="sMot">${MOTIVOS_CANC_NFSE.map(([c, r]) => `<option value="${c}">${r}</option>`).join('')}</select>
    <label>Explique * <small>(mínimo 15 letras; vai para o Sistema Nacional)</small></label><textarea id="sJust" rows="3" maxlength="255" placeholder="Ex.: valor digitado errado, a nota será emitida de novo"></textarea>
    <p class="dica">O cancelamento não pode ser desfeito. A prefeitura pode ter prazo para cancelar. Um e-mail de aviso será enviado ao administrador.</p>`, 'Cancelar a nota',
    () => { const m = $('#sJust').value.trim().replace(/\s+/g, ' '); if (m.length < 15) { $('#sJust').classList.add('falta'); aviso('A explicação precisa ter pelo menos 15 letras.', true); return undefined; } return { cod: $('#sMot').value, m }; },
    () => setTimeout(() => $('#sJust').focus(), 30));
  if (!r0) return;
  const xml = `<?xml version="1.0" encoding="UTF-8"?><pedRegEvento xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"><infPedReg Id="PRE${n.chave}101101"><tpAmb>${n.ambiente}</tpAmb><verAplic>HIGIVARO-1.1</verAplic><dhEvento>${dhNfse()}</dhEvento><CNPJAutor>69959700000104</CNPJAutor><chNFSe>${n.chave}</chNFSe><e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>${r0.cod}</cMotivo><xMotivo>${txtNfse(r0.m, 255)}</xMotivo></e101101></infPedReg></pedRegEvento>`;
  try {
    aviso('Enviando o cancelamento ao Sistema Nacional…');
    const r = await assinadorNFe('/nfse/evento', { amb: n.ambiente, chave: n.chave, xml });
    if (![200, 201].includes(Number(r.http))) throw new Error('O Sistema Nacional recusou: ' + errosNfse(r));
    const motivo = (MOTIVOS_CANC_NFSE.find((x) => x[0] === r0.cod) || [])[1] + ': ' + r0.m;
    await ok(sb.rpc('registrar_cancelamento_nfe', { p_id: n.id, p_motivo: motivo, p_protocolo: null, p_xml: r.eventoXml || r.xmlAssinado }));
    aviso('NFS-e cancelada. Cancelamento registrado.'); depois && depois();
  } catch (e) { falhou(e); }
}

// PDF da NFS-e: o oficial (gerado pelo Sistema Nacional) quando o governo ainda entrega; senão, o nosso no leiaute oficial.
async function pdfNFSe(n, cfg) {
  if (n.chave && n.status === 'autorizada') {
    try {
      const r = await assinadorNFe('/nfse/danfse', { amb: n.ambiente, chave: n.chave });
      if (r.pdfB64) { const a = document.createElement('a'); a.href = 'data:application/pdf;base64,' + r.pdfB64; a.download = `NFSe-${n.numero || n.ndps}.pdf`; a.click(); return 'oficial'; }
    } catch { /* gera o nosso */ }
  }
  await danfsePDF(n.xml, cfg, { cancelada: n.status === 'cancelada' }); return 'proprio';
}
let qrLib, logoNfse;
const carregarQR = () => qrLib || (qrLib = new Promise((ok, erro) => { if (window.qrcode) return ok(); const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js'; s.onload = ok; s.onerror = () => { qrLib = null; erro(new Error('não carregou o QR code')); }; document.head.appendChild(s); }));
const carregarLogoNfse = () => logoNfse || (logoNfse = fetch('logo-nfse.png').then((r) => r.blob()).then((b) => new Promise((ok) => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(b); })).catch(() => (logoNfse = null)));

// DANFSe v2.0 — Nota Técnica SE/CGNFS-e nº 008/2026 (Anexo I). Medidas em mm: margem 3, largura útil 204, 4 colunas de 50,9.
// Espelho (DPS ainda não enviada): mesmo modelo, com a marcação de que a nota NÃO foi enviada ao Sistema Nacional.
async function danfsePDF(xml, cfg = {}, opc = {}) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const um = (pai, k) => (pai === null ? doc : pai)?.getElementsByTagNameNS('*', k)[0], t = (pai, k) => um(pai, k)?.textContent || '';
  const inf = um(null, 'infNFSe'), dps = um(null, 'infDPS'), prest = um(dps, 'prest'), toma = um(dps, 'toma'), interm = um(dps, 'interm'), emit = um(inf, 'emit'), espelho = !inf;
  const tpAmb = t(dps, 'tpAmb'), teste = tpAmb === '2';
  const chave = inf ? (inf.getAttribute('Id') || '').replace('NFS', '') : '';
  const [jsPDF, logo] = [window.jspdf.jsPDF, await carregarLogoNfse()];
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const X0 = 3, W = 204, C = W / 4, cx = (i) => X0 + i * C, VERM = [220, 0, 0], CINZA = 242;
  const pt = (p) => p * 0.3528; // pontos → mm
  const dh = (s) => s ? new Date(s).toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).replace(',', '') : '-';
  const vv = (x) => x !== '' && x != null ? 'R$ ' + Number(x).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-';
  const fDoc = (p) => { const c = t(p, 'CNPJ') || t(p, 'CPF') || t(p, 'NIF'); return c ? (/^\d+$/.test(c) ? formatarDoc(c) : c) : '-'; };
  const corta = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 3) + '...' : s; };
  const hLinha = (y) => { pdf.setDrawColor(0); pdf.setLineWidth(pt(0.5)); pdf.line(X0, y, X0 + W, y); };
  // célula: rótulo (6 pt negrito) + conteúdo (7 pt). o.id = rótulo da identificação (7 pt, maiúsculo).
  const cel = (i, y, rot, val, o = {}) => {
    const x = cx(i), w = (o.span || 1) * C;
    if (o.cinza) { pdf.setFillColor(CINZA); pdf.rect(x, y, w, o.h || 6.7, 'F'); }
    if (rot) { pdf.setFont('helvetica', 'bold'); pdf.setFontSize(o.id || o.bloco ? 7 : 6); pdf.setTextColor(0); pdf.text(rot, x + 1, y + (o.id || o.bloco ? 2.9 : 2.5)); }
    if (val != null) { pdf.setFont('helvetica', o.b ? 'bold' : 'normal'); pdf.setFontSize(7); pdf.setTextColor(...(o.cor || [0, 0, 0])); pdf.text(pdf.splitTextToSize(String(val === '' ? '-' : val), w - 2).slice(0, o.max || 1), x + 1, y + (rot ? 5.6 : 3.2)); pdf.setTextColor(0); }
  };
  let y = 3;
  // ---- Cabeçalho (cinza) ----
  pdf.setFillColor(CINZA); pdf.rect(X0, y, W, 11.6, 'F');
  if (logo) pdf.addImage(logo, 'PNG', X0 + 1.9, y + 1.4, 40, 8.1);
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9); pdf.text('DANFSe v2.0', X0 + 102, y + 4.2, { align: 'center' }); pdf.text('Documento Auxiliar da NFS-e', X0 + 102, y + 7.6, { align: 'center' });
  if (teste || espelho) { pdf.setTextColor(...VERM); pdf.text(espelho ? 'ESPELHO - NFS-e NÃO ENVIADA - SEM VALOR FISCAL' : 'NFS-e SEM VALIDADE JURÍDICA', X0 + 102, y + 10.9, { align: 'center' }); pdf.setTextColor(0); }
  const munEmi = `${t(inf, 'xLocEmi') || cfg.municipio || 'Barreiras'} / ${t(emit, 'UF') || 'BA'}`;
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8); pdf.text(`Município: ${munEmi}`, cx(3) + 1, y + 3.6);
  pdf.setFontSize(6); pdf.text(`Ambiente Gerador: ${espelho ? '-' : t(inf, 'ambGer') === '1' ? 'Prefeitura' : 'Sistema Nacional da NFS-e'}`, cx(3) + 1, y + 6.8); pdf.text(`Tipo de Ambiente: ${tpAmb === '1' ? 'Produção' : 'Produção Restrita (Homologação)'}`, cx(3) + 1, y + 9.4);
  y += 11.6; hLinha(y);
  // ---- Identificação (3 colunas + QR à direita) ----
  const yId = y;
  cel(0, y, 'CHAVE DE ACESSO DA NFS-E', espelho ? 'NÃO ENVIADA AO SISTEMA NACIONAL' : chave, { id: 1, span: 3, b: espelho, cor: espelho ? VERM : undefined }); y += 6.7;
  cel(0, y, 'NÚMERO DA NFS-E', espelho ? '-' : t(inf, 'nNFSe'), { id: 1 }); cel(1, y, 'COMPETÊNCIA DA NFS-E', dataBR(t(dps, 'dCompet')), { id: 1 }); cel(2, y, 'DATA E HORA DA EMISSÃO DA NFS-E', espelho ? '-' : dh(t(inf, 'dhProc')), { id: 1 }); y += 6.7;
  cel(0, y, 'NÚMERO DA DPS', t(dps, 'nDPS'), { id: 1 }); cel(1, y, 'SÉRIE DA DPS', String(Number(t(dps, 'serie')) || t(dps, 'serie')), { id: 1 }); cel(2, y, 'DATA E HORA DA EMISSÃO DA DPS', dh(t(dps, 'dhEmi')), { id: 1 }); y += 6.7;
  const EMIT = { 1: 'Prestador do Serviço', 2: 'Tomador do Serviço', 3: 'Intermediário do Serviço' }, FIN = { 0: 'NFS-e regular' };
  cel(0, y, 'EMITENTE DA NFS-E', EMIT[t(dps, 'tpEmit') || '1'], { id: 1, cinza: 1 });
  cel(1, y, 'SITUAÇÃO DA NFS-E', espelho ? 'NÃO ENVIADA (ESPELHO)' : opc.cancelada ? 'NFS-e Cancelada' : 'NFS-e Gerada', { id: 1, cor: espelho ? VERM : undefined, b: espelho });
  cel(2, y, 'FINALIDADE', FIN[t(dps, 'finNFSe') || '0'] || 'NFS-e regular', { id: 1 }); y += 6.7;
  // QR Code (X 17,48 cm / Y 1,67 cm; mínimo 1,52 cm) e texto de autenticidade
  const qx = X0 + 174.8 - 3, qy = 3 + 16.7 - 3, qs = 16;
  if (espelho) {
    pdf.setDrawColor(...VERM); pdf.setLineWidth(0.4); pdf.rect(cx(3) + 4, yId + 2, C - 8, 22); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(8.5); pdf.setTextColor(...VERM);
    pdf.text(['NFS-e NÃO ENVIADA', 'AO SISTEMA NACIONAL', 'SEM VALOR FISCAL'], cx(3) + C / 2, yId + 9, { align: 'center' }); pdf.setTextColor(0); pdf.setDrawColor(0);
  } else {
    try {
      await carregarQR(); const q = window.qrcode(0, 'M'); q.addData('https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=' + chave); q.make();
      const n = q.getModuleCount(), s = qs / n; pdf.setFillColor(0); for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) pdf.rect(qx + c * s, qy + r * s, s, s, 'F');
    } catch { /* sem QR, fica a chave */ }
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(6); pdf.text(['A autenticidade desta NFS-e pode ser verificada', 'pela leitura deste código QR ou pela consulta da', 'chave de acesso no portal nacional da NFS-e'], cx(3) + 1, qy + qs + 2.4);
  }
  hLinha(y);
  // ---- Blocos de pessoas ----
  const SN = { 1: 'Não Optante', 2: 'Optante - Microempreendedor Individual (MEI)', 3: 'Optante - Microempresa ou Empresa de Pequeno Porte (ME/EPP)' };
  const REG = { 1: 'Regime de apuração dos tributos federais e municipal pelo SN', 2: 'Regime de apuração dos tributos federais pelo SN e ISSQN pela NFS-e', 3: 'Regime de apuração dos tributos federais e municipal pela NFS-e' };
  const endereco = (p) => { const e = um(p, 'end') || um(p, 'enderNac'); if (!e) return '-'; return [t(e, 'xLgr'), t(e, 'nro'), t(e, 'xCpl'), t(e, 'xBairro')].filter(Boolean).join(', ') || '-'; };
  const munP = (p, nomeMun) => { const e = um(p, 'end') || um(p, 'enderNac'); const cm = t(e, 'cMun'); return cm ? `${nomeMun || (cm === '2903201' ? 'Barreiras' : cm)} / ${t(e, 'UF') || 'BA'}` : '-'; };
  const ibgeCep = (p) => { const e = um(p, 'end') || um(p, 'enderNac'); const cm = t(e, 'cMun'), cep = t(e, 'CEP'); return cm || cep ? `${cm || '-'} / ${cep ? cep.replace(/(\d{2})(\d{3})(\d{3})/, '$1.$2-$3') : '-'}` : '-'; };
  const pessoa = (titulo, p, extra) => {
    cel(0, y, titulo, null, { bloco: 1, cinza: 1, h: 6.2 }); cel(1, y, 'CNPJ / CPF / NIF', fDoc(p)); cel(2, y, 'Indicador Municipal (Inscrição)', t(p, 'IM') || '-'); cel(3, y, 'Telefone', t(p, 'fone') || '-'); y += 6.2;
    cel(0, y, 'Nome / Nome Empresarial', corta(t(p, 'xNome'), 80), { span: 2 }); cel(2, y, 'Município / Sigla UF', extra?.mun || munP(p)); cel(3, y, 'Código IBGE / CEP', extra?.ibge || ibgeCep(p)); y += 6.2;
    cel(0, y, 'Endereço', corta(extra?.end || endereco(p), 90), { span: 2 }); cel(2, y, 'E-mail', (t(p, 'email') || '-').toLowerCase(), { span: 2 }); y += 6.2;
  };
  // Prestador: os dados cadastrais vêm do grupo "emit" da NFS-e (no espelho, dos dados fiscais da empresa).
  const pEmit = emit;
  cel(0, y, 'PRESTADOR / FORNECEDOR', null, { bloco: 1, cinza: 1, h: 6.2 }); cel(1, y, 'CNPJ / CPF / NIF', formatarDoc(t(prest, 'CNPJ') || '69959700000104')); cel(2, y, 'Indicador Municipal (Inscrição)', t(prest, 'IM') || '-'); cel(3, y, 'Telefone', t(pEmit, 'fone') || t(prest, 'fone') || cfg.fone || '-'); y += 6.2;
  cel(0, y, 'Nome / Nome Empresarial', corta(t(pEmit, 'xNome') || cfg.razao || '', 80), { span: 2 }); cel(2, y, 'Município / Sigla UF', munEmi);
  cel(3, y, 'Código IBGE / CEP', `${t(pEmit, 'cMun') || cfg.cMun || '2903201'} / ${(t(pEmit, 'CEP') || cfg.cep || '').replace(/(\d{2})(\d{3})(\d{3})/, '$1.$2-$3') || '-'}`); y += 6.2;
  cel(0, y, 'Endereço', corta(pEmit ? endereco(pEmit) : [cfg.logradouro, cfg.numero, cfg.complemento, cfg.bairro].filter(Boolean).join(', '), 90), { span: 2 }); cel(2, y, 'E-mail', (t(pEmit, 'email') || t(prest, 'email') || '-').toLowerCase(), { span: 2 }); y += 6.2;
  cel(0, y, 'Simples Nacional na Data de Competência', SN[t(prest, 'opSimpNac')] || '-', { span: 2 }); cel(2, y, 'Regime de Apuração Tributária pelo SN', REG[t(prest, 'regApTribSN')] || '-', { span: 2 }); y += 6.2;
  hLinha(y);
  if (toma) pessoa('TOMADOR / ADQUIRENTE', toma); else { cel(0, y, 'TOMADOR/ADQUIRENTE DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e', null, { bloco: 1, span: 4, cinza: 1, h: 5 }); y += 5; }
  hLinha(y);
  cel(0, y, 'O DESTINATÁRIO É O PRÓPRIO TOMADOR/ADQUIRENTE DA OPERAÇÃO', null, { bloco: 1, span: 4, cinza: 1, h: 5 }); y += 5; hLinha(y);
  if (interm) pessoa('INTERMEDIÁRIO DA OPERAÇÃO', interm); else { cel(0, y, 'INTERMEDIÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e', null, { bloco: 1, span: 4, cinza: 1, h: 5 }); y += 5; }
  hLinha(y);
  // ---- Serviço prestado ----
  const ct = t(dps, 'cTribNac'), cm = t(dps, 'cTribMun'), descCod = t(inf, 'xTribNac') || ((CODIGOS_SERVICO.find((c) => c[0] === ct) || [])[1] || '').replace(/^\d{2}\.\d{2}\.\d{2} · /, '');
  cel(0, y, 'SERVIÇO PRESTADO', null, { bloco: 1, cinza: 1, h: 6.2 }); cel(1, y, 'Código de Tributação Nacional / Municipal', `${ct.replace(/(\d{2})(\d{2})(\d{2})/, '$1.$2.$3')}${cm ? ' / ' + cm : ''}`); cel(2, y, 'Código da NBS', t(dps, 'cNBS') || '-');
  cel(3, y, 'Local da Prestação / Sigla UF / País', `${t(inf, 'xLocPrestacao') || 'Barreiras'} / BA`); y += 6.2;
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7); pdf.setTextColor(90); pdf.text(pdf.splitTextToSize(descCod, W - 2).slice(0, 2), X0 + 1, y + 2.8); pdf.setTextColor(0); y += descCod.length > 150 ? 6.4 : 3.8;
  // ---- Tributação (altura fixa; o que sobra vai para a descrição) ----
  const ISS = { 1: 'Operação Tributável', 2: 'Imunidade', 3: 'Exportação de Serviço', 4: 'Não Incidência' }, RET = { 1: 'Não Retido', 2: 'Retido pelo Tomador', 3: 'Retido pelo Intermediário' }, REGESP = { 0: 'Nenhum', 1: 'Ato Cooperado', 2: 'Estimativa', 3: 'Microempresa Municipal', 4: 'Notário ou Registrador', 5: 'Profissional Autônomo', 6: 'Sociedade de Profissionais' };
  const vS = t(dps, 'vServ'), vLiq = t(inf, 'vLiq') || vS, vIss = t(inf, 'vISSQN'), vBC = t(inf, 'vBC'), pAl = t(inf, 'pAliqAplic');
  const resto = 297 - 3 - y - 6.2 * 9 - 26;
  const descr = pdf.splitTextToSize(t(dps, 'xDescServ'), W - 2), hDesc = Math.max(18, resto);
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(6); pdf.text('Descrição do Serviço', X0 + 1, y + 2.5); pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7); pdf.text(descr.slice(0, Math.floor((hDesc - 4) / 3)), X0 + 1, y + 5.6);
  y += hDesc; hLinha(y);
  cel(0, y, 'TRIBUTAÇÃO MUNICIPAL (ISSQN)', null, { bloco: 1, cinza: 1, h: 6.2 }); cel(1, y, 'Tipo de Tributação do ISSQN', ISS[t(dps, 'tribISSQN')] || '-'); cel(2, y, 'Município / Sigla UF / País de Incidência do ISSQN', `${t(inf, 'xLocIncid') || 'Barreiras'} / BA`, { span: 2 }); y += 6.2;
  cel(0, y, 'Regime Especial de Tributação do ISSQN', REGESP[t(prest, 'regEspTrib') || '0']); cel(1, y, 'Tipo de Imunidade do ISSQN', '-'); cel(2, y, 'Suspensão da Exigibilidade do ISSQN', 'Não'); cel(3, y, 'Número Processo Suspensão', '-'); y += 6.2;
  cel(0, y, 'BC ISSQN', vv(vBC)); cel(1, y, 'Alíquota Aplicada', pAl ? pAl.replace('.', ',') + '%' : '-'); cel(2, y, 'Retenção do ISSQN', RET[t(dps, 'tpRetISSQN')] || '-'); cel(3, y, 'ISSQN Apurado', vv(vIss)); y += 6.2;
  hLinha(y);
  cel(0, y, 'TRIBUTAÇÃO FEDERAL (EXCETO CBS)', null, { bloco: 1, cinza: 1, h: 6.2 }); cel(1, y, 'IRRF', vv(t(dps, 'vRetIRRF'))); cel(2, y, 'Contribuição Previdenciária - Retida', vv(t(dps, 'vRetCP'))); cel(3, y, 'Contribuições Sociais - Retidas', vv(t(dps, 'vRetCSLL'))); y += 6.2;
  cel(0, y, 'PIS - Débito Apuração Própria', vv(t(dps, 'vPis'))); cel(1, y, 'COFINS - Débito Apuração Própria', vv(t(dps, 'vCofins'))); cel(2, y, 'Descrição Contrib. Sociais - Retidas', '-', { span: 2 }); y += 6.2;
  hLinha(y);
  cel(0, y, 'TRIBUTAÇÃO IBS / CBS', null, { bloco: 1, cinza: 1, h: 6.2 }); cel(1, y, 'CST / cClassTrib', '-'); cel(2, y, 'Indicador de Operação / Código IBGE Incidência / Município Incidência / Sigla UF', '-', { span: 2 }); y += 6.2;
  cel(0, y, 'Base de Cálculo Após Exclusões e Reduções', '-'); cel(1, y, 'Valor Total Apurado - IBS', '-'); cel(2, y, 'Valor Total Apurado - CBS', '-'); y += 6.2;
  hLinha(y);
  cel(0, y, 'VALOR TOTAL DA NFS-E', null, { bloco: 1, cinza: 1, h: 6.2 }); cel(1, y, 'VALOR DA OPERAÇÃO / SERVIÇO', vv(vS), { bloco: 1 }); cel(2, y, 'Desconto Incondicionado', vv(t(dps, 'vDescIncond'))); cel(3, y, 'Desconto Condicionado', vv(t(dps, 'vDescCond'))); y += 6.2;
  cel(0, y, 'Total das Retenções (ISSQN / Federais)', vv(t(inf, 'vTotalRet'))); cel(1, y, 'VALOR LÍQUIDO DA NFS-e', vv(vLiq), { bloco: 1, b: 1 }); cel(2, y, 'Total do IBS/CBS', '-');
  cel(3, y, 'VALOR LÍQUIDO DA NFS-e + IBS/CBS', vv(vLiq), { bloco: 1, b: 1, cinza: 1, h: 6.2 }); y += 6.2;
  hLinha(y);
  // ---- Informações complementares ----
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(7); pdf.text('INFORMAÇÕES COMPLEMENTARES', X0 + 1, y + 3);
  const info = [t(dps, 'xInfComp'), t(inf, 'xOutInf')].filter(Boolean);
  if (espelho) info.unshift('ESPELHO PARA CONFERÊNCIA: esta NFS-e ainda NÃO foi enviada ao Sistema Nacional da NFS-e e não tem valor fiscal. O número e a chave de acesso são definidos no envio.');
  pdf.setFont('helvetica', espelho ? 'bold' : 'normal'); pdf.setFontSize(7); if (espelho) pdf.setTextColor(...VERM);
  pdf.text(pdf.splitTextToSize(info.join('\n') || '-', W - 2), X0 + 1, y + 6.4); pdf.setTextColor(0);
  // Borda da página (1 pt)
  pdf.setLineWidth(pt(1)); pdf.setDrawColor(0); pdf.rect(X0, 3, W, 291);
  if (opc.cancelada) { pdf.setFont('helvetica', 'normal'); pdf.setFontSize(80); pdf.setTextColor(166); pdf.text('CANCELADA', 105, 175, { align: 'center', angle: 35 }); pdf.setTextColor(0); }
  pdf.save(`${espelho ? 'ESPELHO-NFSe-DPS' + t(dps, 'nDPS') : 'NFSe-' + t(inf, 'nNFSe')}.pdf`);
}

// ---------- Emissão de NF-e (modelo 55, MEI, SEFAZ-BA) ----------
// A nota é montada aqui; o programa HIGIVARO-NFe (no PC, com o certificado instalado no Windows) assina e envia à SEFAZ-BA.
// MEI: CRT 4, CSOSN 102 (ou 500 quando o ICMS já foi pago por substituição); em 2026 o MEI não informa o grupo IBS/CBS.
const TPAG = { 'Dinheiro': '01', 'Cartão de crédito': '03', 'Cartão de débito': '04', 'A prazo (fiado)': '05', 'Boleto': '15', 'Pix': '17', 'Transferência': '18' };
const xmlTxt = (s, max = 60) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const nf2 = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);
const nf4 = (n) => (Math.round((Number(n) || 0) * 10000) / 10000).toFixed(4);
const dvChaveNFe = (c) => { let s = 0, p = 2; for (let i = c.length - 1; i >= 0; i--) { s += Number(c[i]) * p; p = p === 9 ? 2 : p + 1; } const r = s % 11; return r < 2 ? 0 : 11 - r; };
const gtinValido = (g) => { g = soDig(g); if (![8, 12, 13, 14].includes(g.length)) return false; const d = [...g].map(Number), dv = d.pop(); const s = d.reverse().reduce((t, x, i) => t + x * (i % 2 ? 1 : 3), 0); return (10 - (s % 10)) % 10 === dv; };
const dispositivo = () => { const ua = navigator.userAgent; const so = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'outro'; const nav = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'navegador'; return so + ' · ' + nav; };

async function proximoNumeroNFe(cfg) {
  const amb = cfg.ambiente === '1' ? '1' : '2', serie = Number(cfg.serie) || 1;
  const u = await ok(sb.from('nfe').select('numero').eq('modelo', '55').eq('ambiente', amb).eq('serie', serie).in('status', ['autorizada', 'cancelada']).order('numero', { ascending: false }).limit(1));
  return Math.max(Number(cfg.proximo) || 1, (Number(u[0]?.numero) || 0) + 1);
}
// Código IBGE do município pelo nome (API pública do IBGE).
async function codigoMunicipio(nome, uf) {
  try {
    const l = await (await fetch(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${uf}/municipios`)).json();
    const alvo = semAcento(nome).trim(); const m = l.find((x) => semAcento(x.nome) === alvo); return m ? String(m.id) : '';
  } catch { return ''; }
}
// Endereço e IE pelo CNPJ: BrasilAPI (Receita) e, se falhar, cnpj.ws; IE da Bahia confirmada na SEFAZ-BA pelo programa do PC.
async function dadosDoCnpj(doc) {
  let dados = null, fonte = '';
  try {
    const r = await fetch('https://brasilapi.com.br/api/cnpj/v1/' + doc);
    if (r.ok) { const j = await r.json(); dados = { nome: j.razao_social || '', logradouro: [j.descricao_tipo_de_logradouro, j.logradouro].filter(Boolean).join(' '), numero: j.numero || 'S/N', complemento: j.complemento || '', bairro: j.bairro || '', cMun: String(j.codigo_municipio_ibge || ''), municipio: j.municipio || '', uf: j.uf || 'BA', cep: soDig(j.cep) }; fonte = 'cadastro do CNPJ na Receita'; }
  } catch { /* tenta a reserva */ }
  if (!dados || !dados.logradouro || dados.cMun.length !== 7) {
    try {
      const r = await fetch('https://publica.cnpj.ws/cnpj/' + doc);
      if (r.ok) { const j = await r.json(), e = j.estabelecimento || {}; dados = { nome: j.razao_social || dados?.nome || '', logradouro: [e.tipo_logradouro, e.logradouro].filter(Boolean).join(' '), numero: e.numero || 'S/N', complemento: e.complemento || '', bairro: e.bairro || '', cMun: String(e.cidade?.ibge_id || ''), municipio: e.cidade?.nome || '', uf: e.estado?.sigla || 'BA', cep: soDig(e.cep) };
        const ie = (e.inscricoes_estaduais || []).find((i) => i.ativo && i.estado?.sigla === dados.uf); if (ie) Object.assign(dados, { ie: soDig(ie.inscricao_estadual), ind: '1', final: false }); fonte = 'cadastro do CNPJ (Receita)'; }
    } catch { /* sem dados */ }
  }
  if (!dados) return null;
  if (dados.uf === 'BA') {
    try { const c = await assinadorNFe('/cadastro', { cnpj: doc, uf: 'BA' }); const cad = (c.cadastros || []).find((x) => x.situacao === '1'); if (cad?.IE) { Object.assign(dados, { ie: cad.IE, ind: '1', final: false }); fonte += ' + IE na SEFAZ-BA'; } } catch { /* sem IE */ }
  }
  return { dados, fonte };
}
// Destinatário: última NF-e do cliente > cadastro do CNPJ (Receita + SEFAZ-BA) > preenchimento manual. Sempre conferido numa janela.
async function dadosDestinatario(v) {
  const doc = soDig(v.client_doc);
  const d = { doc, nome: v.client_name || '', ie: '', ind: doc.length === 14 ? '9' : '9', logradouro: '', numero: '', complemento: '', bairro: '', cMun: '', municipio: '', uf: 'BA', cep: '', fone: soDig(v.client_phone), email: v.client_email || '', final: true };
  let fonte = '';
  if (doc) {
    try {
      const ult = await ok(sb.from('nfe').select('xml').eq('modelo', '55').eq('cliente_doc', doc).not('xml', 'is', null).order('emitida_em', { ascending: false }).limit(1));
      if (ult[0]?.xml) {
        const x = new DOMParser().parseFromString(ult[0].xml, 'text/xml'), de = x.getElementsByTagNameNS('*', 'dest')[0];
        const t = (n) => de?.getElementsByTagNameNS('*', n)[0]?.textContent || '';
        if (de) { Object.assign(d, { logradouro: t('xLgr'), numero: t('nro'), complemento: t('xCpl'), bairro: t('xBairro'), cMun: t('cMun'), municipio: t('xMun'), uf: t('UF') || 'BA', cep: t('CEP'), ie: t('IE'), ind: t('indIEDest') || d.ind }); fonte = 'última NF-e deste cliente'; }
      }
    } catch { /* segue */ }
  }
  if (!fonte && doc.length === 14) { const c = await dadosDoCnpj(doc); if (c) { Object.assign(d, c.dados); fonte = c.fonte; } }
  const campo = (k, r, w = 1, extra = '') => `<div style="flex:${w} 1 ${w * 100}px"><label>${r}</label><input id="dd_${k}" value="${esc(d[k] ?? '')}" ${extra}></div>`;
  return dialogo(`<h2 style="margin-top:0">Destinatário da NF-e</h2><p style="color:var(--muted);margin-top:0">${fonte ? 'Dados preenchidos pelo ' + esc(fonte) + '. ' : ''}Confira antes de emitir.</p>
    <div class="linha">${campo('doc', 'CPF ou CNPJ *', 1, 'inputmode="numeric"')}${campo('nome', 'Nome / Razão social *', 3)}</div>
    <div class="linha"><div style="flex:2 1 200px"><label>Inscrição Estadual</label><select id="dd_ind"><option value="1" ${d.ind === '1' ? 'selected' : ''}>1 - Contribuinte do ICMS (tem IE)</option><option value="2" ${d.ind === '2' ? 'selected' : ''}>2 - Isento de IE</option><option value="9" ${d.ind === '9' ? 'selected' : ''}>9 - Não contribuinte</option></select></div>${campo('ie', 'Nº da IE', 1, 'inputmode="numeric"')}</div>
    <div class="linha">${campo('logradouro', 'Logradouro *', 3)}${campo('numero', 'Número *')}${campo('complemento', 'Complemento', 2)}</div>
    <div class="linha">${campo('bairro', 'Bairro *', 2)}${campo('municipio', 'Município *', 2)}${campo('uf', 'UF *', 1, 'maxlength="2"')}${campo('cep', 'CEP *', 1, 'inputmode="numeric"')}</div>
    <div class="linha">${campo('cMun', 'Cód. IBGE do município *', 1, 'inputmode="numeric"')}${campo('fone', 'Telefone', 1, 'inputmode="tel"')}${campo('email', 'E-mail', 2)}</div>
    <div class="linha"><div><label>Consumidor final?</label><select id="dd_final"><option value="1" ${d.final ? 'selected' : ''}>Sim (usa os produtos)</option><option value="0" ${d.final ? '' : 'selected'}>Não (vai revender)</option></select></div>
      <div><label>Venda</label><select id="dd_pres"><option value="1">Presencial (no balcão)</option><option value="9">Com entrega / pelo WhatsApp</option></select></div></div>`,
    'Continuar',
    () => {
      const g = (k) => String($('#dd_' + k).value || '').trim();
      const r = { doc: soDig(g('doc')), nome: g('nome'), ind: g('ind'), ie: soDig(g('ie')), logradouro: g('logradouro'), numero: g('numero') || 'S/N', complemento: g('complemento'), bairro: g('bairro'), municipio: g('municipio'), uf: g('uf').toUpperCase(), cep: soDig(g('cep')), cMun: soDig(g('cMun')), fone: soDig(g('fone')), email: g('email'), final: g('final') === '1', pres: g('pres') };
      const falta = [];
      if (![11, 14].includes(r.doc.length)) falta.push('CPF/CNPJ'); if (r.nome.length < 2) falta.push('nome'); if (!r.logradouro) falta.push('logradouro'); if (!r.bairro) falta.push('bairro');
      if (!r.municipio) falta.push('município'); if (r.uf.length !== 2) falta.push('UF'); if (r.cep.length !== 8) falta.push('CEP (8 números)'); if (r.cMun.length !== 7) falta.push('código IBGE (7 números)');
      if (r.ind === '1' && !r.ie) falta.push('nº da IE');
      if (falta.length) { aviso('Falta: ' + falta.join(', '), true); return undefined; }
      if (r.uf !== 'BA') { aviso('Por enquanto o sistema emite só para clientes da Bahia. Para outro estado, fale com o contador (há regras de diferencial de alíquota).', true); return undefined; }
      return r;
    },
    () => {
      $('.fundo-dialogo:last-child .dialogo').classList.add('largo');
      const buscaIbge = async () => { if (soDig($('#dd_cMun').value).length === 7 || !$('#dd_municipio').value.trim()) return; const c = await codigoMunicipio($('#dd_municipio').value, ($('#dd_uf').value || 'BA').toUpperCase()); if (c) $('#dd_cMun').value = c; };
      $('#dd_municipio').addEventListener('change', buscaIbge); $('#dd_uf').addEventListener('change', buscaIbge); buscaIbge();
      autoCep($('#dd_cep'), { rua: $('#dd_logradouro'), bairro: $('#dd_bairro'), cidade: $('#dd_municipio'), uf: $('#dd_uf'), numero: $('#dd_numero') }, () => { $('#dd_cMun').value = ''; buscaIbge(); });
      $('#dd_ind').onchange = () => { if ($('#dd_ind').value === '1') $('#dd_final').value = '0'; };
      // CNPJ digitado ou trocado na janela: busca o endereço e a IE sozinho (e pelo botão 🔎).
      const docBox = $('#dd_doc').parentElement; docBox.insertAdjacentHTML('beforeend', '<button type="button" class="btn mini" id="dd_busca" title="Buscar endereço pelo CNPJ" style="margin-top:4px;font-size:13px;font-weight:600">🔎 Buscar pelo CNPJ</button><small id="dd_st" style="color:var(--muted);display:block"></small>');
      let ultimo = '';
      const buscar = async (forcar) => {
        const c = soDig($('#dd_doc').value); if (c.length !== 14 || (!forcar && c === ultimo)) return; ultimo = c;
        $('#dd_st').textContent = 'Buscando o CNPJ…'; const r = await dadosDoCnpj(c);
        if (!r) { $('#dd_st').textContent = 'CNPJ não encontrado: preencha à mão.'; return; }
        Object.entries(r.dados).forEach(([k, v]) => { if (k === 'final') $('#dd_final').value = v ? '1' : '0'; else if ($('#dd_' + k) && v != null && v !== '') $('#dd_' + k).value = v; });
        $('#dd_st').textContent = '✅ Preenchido pelo ' + r.fonte + '. Confira.';
      };
      $('#dd_busca').onclick = () => buscar(true); $('#dd_doc').addEventListener('input', () => buscar(false));
      if (soDig($('#dd_doc').value).length === 14 && !$('#dd_logradouro').value) buscar(true);
    });
}
// Monta o XML da NF-e 4.00 (sem assinatura) e devolve a chave e os totais.
function montarXmlNFe({ cfg, emp, v, itens, pm, dest, numero, amb, obsNFe = '', dataEmi = '' }) {
  const serie = Number(cfg.serie) || 1, dh = dhEmiNFe(dataEmi), aamm = dh.slice(2, 4) + dh.slice(5, 7), cnpj = '69959700000104';
  let cNF; do { cNF = String(Math.floor(Math.random() * 1e8)).padStart(8, '0'); } while (cNF === String(numero).padStart(8, '0'));
  const base = '29' + aamm + cnpj + '55' + String(serie).padStart(3, '0') + String(numero).padStart(9, '0') + '1' + cNF;
  const cDV = dvChaveNFe(base), chave = base + cDV;
  const indPres = dest.pres === '9' ? '9' : '1', bon = !!v.bonificacao;
  let vProd = 0, vDesc = 0;
  const dets = itens.map((it, k) => {
    const p = pm[it.product_id] || {};
    const q = Number(it.quantity) || 0, vu = Number(it.unit_price) || 0, vp = Math.round(q * vu * 100) / 100, ds = Math.round((Number(it.discount_value) || 0) * 100) / 100;
    vProd += vp; vDesc += ds;
    let csosn = String(p.cst || '102'); const orig = String(p.origin ?? '0');
    let cfop = soDig(p.cfop) || '5102'; if (csosn === '500' && cfop === '5102') cfop = '5405';
    // Bonificação: CFOP 5910 e CSOSN 400 (não tributada pelo Simples); produto com ST vai com CSOSN 900 (orientação do contador).
    if (bon) { cfop = '5910'; csosn = csosn === '500' ? '900' : '400'; }
    const ean = gtinValido(p.ean) ? soDig(p.ean) : 'SEM GTIN', un = xmlTxt(it.unit || 'UN', 6) || 'UN';
    const icms = ['102', '103', '300', '400'].includes(csosn) ? `<ICMSSN102><orig>${orig}</orig><CSOSN>${csosn}</CSOSN></ICMSSN102>` : csosn === '500' ? `<ICMSSN500><orig>${orig}</orig><CSOSN>500</CSOSN></ICMSSN500>` : `<ICMSSN900><orig>${orig}</orig><CSOSN>900</CSOSN></ICMSSN900>`;
    return `<det nItem="${k + 1}"><prod><cProd>${xmlTxt(it.code || p.code || String(k + 1), 60)}</cProd><cEAN>${ean}</cEAN><xProd>${xmlTxt(it.description, 120)}</xProd><NCM>${soDig(p.ncm)}</NCM>${soDig(p.cest).length === 7 ? `<CEST>${soDig(p.cest)}</CEST>` : ''}<CFOP>${cfop}</CFOP><uCom>${un}</uCom><qCom>${nf4(q)}</qCom><vUnCom>${nf4(vu)}</vUnCom><vProd>${nf2(vp)}</vProd><cEANTrib>${ean}</cEANTrib><uTrib>${un}</uTrib><qTrib>${nf4(q)}</qTrib><vUnTrib>${nf4(vu)}</vUnTrib>${ds > 0 ? `<vDesc>${nf2(ds)}</vDesc>` : ''}<indTot>1</indTot></prod>`
      + `<imposto><ICMS>${icms}</ICMS><PIS><PISOutr><CST>99</CST><vBC>0.00</vBC><pPIS>0.0000</pPIS><vPIS>0.00</vPIS></PISOutr></PIS><COFINS><COFINSOutr><CST>99</CST><vBC>0.00</vBC><pCOFINS>0.0000</pCOFINS><vCOFINS>0.00</vCOFINS></COFINSOutr></COFINS></imposto></det>`;
  });
  vProd = Math.round(vProd * 100) / 100; vDesc = Math.round(vDesc * 100) / 100; const vNF = Math.round((vProd - vDesc) * 100) / 100;
  const ender = (o, tag) => `<${tag}><xLgr>${xmlTxt(o.logradouro, 60)}</xLgr><nro>${xmlTxt(o.numero || 'S/N', 60)}</nro>${o.complemento ? `<xCpl>${xmlTxt(o.complemento, 60)}</xCpl>` : ''}<xBairro>${xmlTxt(o.bairro, 60)}</xBairro><cMun>${o.cMun}</cMun><xMun>${xmlTxt(o.municipio, 60)}</xMun><UF>${o.uf || 'BA'}</UF><CEP>${soDig(o.cep)}</CEP><cPais>1058</cPais><xPais>BRASIL</xPais>${soDig(o.fone).length >= 6 ? `<fone>${soDig(o.fone).slice(0, 14)}</fone>` : ''}</${tag}>`;
  const nomeDest = amb === '2' ? 'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL' : xmlTxt(dest.nome, 60);
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(dest.email || '');
  const tPag = bon ? '90' : TPAG[v.payment_method] || '99', recebido = v.payment_status === 'recebido';
  const prazo = !bon && !recebido && v.due_date && String(v.due_date).slice(0, 10) >= hoje();
  const xml = `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe versao="4.00" Id="NFe${chave}">`
    + `<ide><cUF>29</cUF><cNF>${cNF}</cNF><natOp>${bon ? 'REMESSA EM BONIFICACAO' : 'VENDA DE MERCADORIA'}</natOp><mod>55</mod><serie>${serie}</serie><nNF>${numero}</nNF><dhEmi>${dh}</dhEmi><tpNF>1</tpNF><idDest>1</idDest><cMunFG>${cfg.cMun || '2903201'}</cMunFG><tpImp>1</tpImp><tpEmis>1</tpEmis><cDV>${cDV}</cDV><tpAmb>${amb}</tpAmb><finNFe>1</finNFe><indFinal>${dest.final ? 1 : 0}</indFinal><indPres>${indPres}</indPres>${indPres === '9' ? '<indIntermed>0</indIntermed>' : ''}<procEmi>0</procEmi><verProc>HIGIVARO 1.0</verProc></ide>`
    + `<emit><CNPJ>${cnpj}</CNPJ><xNome>${xmlTxt(cfg.razao || emp.name || 'HIGIVARO', 60)}</xNome><xFant>HIGIVARO</xFant>${ender(cfg, 'enderEmit')}<IE>${soDig(cfg.ie)}</IE><CRT>4</CRT></emit>`
    + `<dest>${dest.doc.length === 14 ? `<CNPJ>${dest.doc}</CNPJ>` : `<CPF>${dest.doc}</CPF>`}<xNome>${nomeDest}</xNome>${ender(dest, 'enderDest')}<indIEDest>${dest.ind}</indIEDest>${dest.ind === '1' ? `<IE>${dest.ie}</IE>` : ''}${emailOk ? `<email>${xmlTxt(dest.email, 60)}</email>` : ''}</dest>`
    + `<autXML><CNPJ>${soDig(cfg.contador) .length === 14 ? soDig(cfg.contador) : '13937073000156'}</CNPJ></autXML>`
    + dets.join('')
    + `<total><ICMSTot><vBC>0.00</vBC><vICMS>0.00</vICMS><vICMSDeson>0.00</vICMSDeson><vFCP>0.00</vFCP><vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST><vFCPSTRet>0.00</vFCPSTRet><vProd>${nf2(vProd)}</vProd><vFrete>0.00</vFrete><vSeg>0.00</vSeg><vDesc>${nf2(vDesc)}</vDesc><vII>0.00</vII><vIPI>0.00</vIPI><vIPIDevol>0.00</vIPIDevol><vPIS>0.00</vPIS><vCOFINS>0.00</vCOFINS><vOutro>0.00</vOutro><vNF>${nf2(vNF)}</vNF></ICMSTot></total>`
    + `<transp><modFrete>${v.freight_type === 'CIF' ? '0' : v.freight_type === 'FOB' ? '1' : '9'}</modFrete></transp>`
    + (prazo ? `<cobr><fat><nFat>${numero}</nFat><vOrig>${nf2(vProd)}</vOrig><vDesc>${nf2(vDesc)}</vDesc><vLiq>${nf2(vNF)}</vLiq></fat><dup><nDup>001</nDup><dVenc>${String(v.due_date).slice(0, 10)}</dVenc><vDup>${nf2(vNF)}</vDup></dup></cobr>` : '')
    + `<pag><detPag>${bon ? '' : `<indPag>${prazo ? 1 : 0}</indPag>`}<tPag>${tPag}</tPag>${tPag === '99' ? '<xPag>OUTROS</xPag>' : ''}<vPag>${nf2(bon ? 0 : vNF)}</vPag>${['03', '04'].includes(tPag) ? '<card><tpIntegra>2</tpIntegra></card>' : ''}</detPag></pag>`
    + `<infAdic><infCpl>${xmlTxt('DOCUMENTO EMITIDO POR MEI - NAO GERA DIREITO A CREDITO FISCAL DE ICMS E IPI.' + (bon ? ' REMESSA EM BONIFICACAO, SEM COBRANCA.' : '') + (v.number ? (bon ? (String(v.number).includes(',') ? ' BONIFICACOES N ' : ' BONIFICACAO N ') : String(v.number).includes(',') ? ' VENDAS N ' : ' VENDA N ') + v.number + '.' : '') + (obsNFe ? ' ' + obsNFe : ''), 2000)}</infCpl></infAdic>`
    + (soDig(cfg.fone).length >= 6 ? `<infRespTec><CNPJ>${cnpj}</CNPJ><xContato>${xmlTxt(cfg.razao || 'HIGIVARO', 60)}</xContato><email>${xmlTxt(emp.email || 'higivaroadm@gmail.com', 60)}</email><fone>${soDig(cfg.fone).slice(0, 14)}</fone></infRespTec>` : '')
    + `</infNFe></NFe>`;
  return { xml, chave, vNF, vProd, vDesc };
}
// Fluxo completo: confere tudo, monta, envia pelo programa do PC, registra (o banco manda o e-mail) e oferece o DANFE.
// Textos prontos para as informações complementares (rodapé da NF-e); o administrador edita em Admin › NF-e.
const TEXTOS_RODAPE_PADRAO = ['Mercadoria entregue conforme o pedido.', 'Pagamento via Pix.', 'Trocas somente com a apresentação desta nota, em até 7 dias.'];
const textosRodape = (cfg) => (Array.isArray(cfg?.textos) && cfg.textos.length ? cfg.textos : TEXTOS_RODAPE_PADRAO);
// NF-e de uma ou mais vendas: a venda principal fica em sale_id e todas as que entraram na nota em vendas (script 38).
const filtroNFeVendas = (ids) => ids.map((x) => `sale_id.eq.${x},vendas.cs.{${x}}`).join(',');
// v = venda (ou documento avulso); itensAvulsos = itens escolhidos na NF-e avulsa (se não vier, usa os itens da venda).
async function emitirNFe(v, depois, itensAvulsos, rascunho) {
  try {
    const emp = await ok(sb.from('company_settings').select('*').eq('id', 1).single()), cfg = emp.nfe_config || {};
    if (!cfg.ie || !cfg.logradouro || !cfg.cMun || !cfg.razao) return aviso('Preencha e salve os dados fiscais em Admin › NF-e antes de emitir.', true);
    const amb = '1'; // só produção (nota com valor fiscal)
    // Vendas da nota: a NF-e avulsa pode juntar várias (v.vendas); a da tela da venda tem só v.id.
    const idsV = v.vendas?.length ? v.vendas : v.id ? [v.id] : [], varias = idsV.length > 1;
    if (idsV.length) {
      const filtro = filtroNFeVendas(idsV);
      const ja = await ok(sb.from('nfe').select('numero').or(filtro).eq('status', 'autorizada').limit(1));
      if (ja.length) return aviso(`${varias ? 'Uma destas vendas' : 'Esta venda'} já tem a NF-e nº ${ja[0].numero} autorizada.`, true);
      if (!rascunho) { const r = await ok(sb.from('nfe').select('id').or(filtro).eq('status', 'rascunho').limit(1)); if (r.length && !await confirmar(`${varias ? 'Uma destas vendas' : 'Esta venda'} já tem um rascunho de NF-e salvo (veja em Notas fiscais › Espelhos). Criar outro mesmo assim?`)) return; }
    }
    const vincular = async (nid) => { if (nid && idsV.length) await ok(sb.rpc('nfe_vincular_vendas', { p_id: nid, p_vendas: idsV })); };
    const itens = itensAvulsos || await ok(sb.from('sale_items').select('*').eq('sale_id', v.id).order('description'));
    if (!itens.length) return aviso('Nenhum item para a nota.', true);
    const ids = [...new Set(itens.map((i) => i.product_id).filter(Boolean))];
    const prods = ids.length ? await ok(sb.from('products').select('id,code,ncm,cest,cfop,cst,origin,ean').in('id', ids)) : [];
    const pm = Object.fromEntries(prods.map((p) => [p.id, p]));
    const semNcm = itens.filter((i) => soDig(pm[i.product_id]?.ncm).length !== 8);
    const csosnRuim = itens.filter((i) => pm[i.product_id] && !['102', '103', '300', '400', '500', '900'].includes(String(pm[i.product_id].cst || '102')));
    if (semNcm.length || csosnRuim.length) return dialogo(`<h2 style="margin-top:0">Ajuste os produtos antes de emitir</h2>
      ${semNcm.length ? `<p><b>Sem NCM (8 números)</b> — cadastre na aba Tributos do produto:</p><ul>${semNcm.map((i) => `<li>${esc(i.code || '')} · ${esc(i.description)}</li>`).join('')}</ul>` : ''}
      ${csosnRuim.length ? `<p><b>CSOSN não usado pelo MEI</b> — use 102 (ou 500 se o ICMS já veio pago por substituição):</p><ul>${csosnRuim.map((i) => `<li>${esc(i.description)}</li>`).join('')}</ul>` : ''}
      <p class="dica">O NCM vem na nota de compra do fornecedor (ou confirme com o contador).</p>`, 'Entendi');
    const dest = rascunho?.dados?.dest || await dadosDestinatario(v); if (!dest) return;
    const numProv = await proximoNumeroNFe(cfg), textos = textosRodape(cfg);
    let rascId = rascunho?.id || null, mudou = false;
    const salvarRascunho = async (obs, dataEmi) => {
      const m = montarXmlNFe({ cfg, emp, v, itens, pm, dest, numero: numProv, amb, obsNFe: obs, dataEmi });
      rascId = await ok(sb.rpc('nfe_rascunho_salvar', { p_id: rascId, p: { ambiente: amb, serie: Number(cfg.serie) || 1, valor: m.vNF, cliente: dest.nome, cliente_doc: dest.doc, sale_id: v.id || '', xml: m.xml, dispositivo: dispositivo(), dados: { v, itens, dest, obs, dataEmi } } }));
      await vincular(rascId);
      mudou = true; return m;
    };
    const previa = montarXmlNFe({ cfg, emp, v, itens, pm, dest, numero: numProv, amb });
    const obsNFe = await dialogo(`<h2 style="margin-top:0">NF-e ${rascunho ? '(rascunho)' : ''} · nº ${numProv} <small style="color:var(--muted);font-weight:400">(número confirmado ao concluir)</small></h2>
      <p><b>${esc(dest.nome)}</b> · ${esc(formatarDoc(dest.doc))}<br>${itens.length} ${itens.length === 1 ? 'item' : 'itens'} · <b>${brl(previa.vNF)}</b>${previa.vDesc ? ' (desconto ' + brl(previa.vDesc) + ')' : ''}</p>
      <div class="linha"><div style="flex:0 1 220px"><label>Data de emissão</label><input id="dDataEmi" type="date" value="${esc(rascunho?.dados?.dataEmi || hoje())}" min="${minDataNFe()}" max="${hoje()}"></div>
        <div style="flex:1 1 260px;align-self:flex-end"><small style="color:var(--muted)">Hoje por padrão. Para uma nota esquecida, escolha a data da venda (até ${NFE_DIAS_ATRAS} dias para trás; data futura não é aceita).</small></div></div>
      <label>Informações complementares (rodapé da NF-e)</label>
      <select id="dTxt"><option value="">＋ Inserir um texto pronto…</option>${textos.map((t, k) => `<option value="${k}">${esc(t.length > 90 ? t.slice(0, 90) + '…' : t)}</option>`).join('')}</select>
      <textarea id="dObsNfe" rows="4" maxlength="1500" placeholder="Ex.: dados do pedido, condições de entrega, observações do cliente…" style="margin-top:6px">${esc(rascunho?.dados?.obs ?? v.observations ?? '')}</textarea>
      <small style="color:var(--muted)">O aviso obrigatório do MEI sai sempre na nota${v.number ? ', junto com o nº da venda' : ''}. Os textos prontos são editados em Admin › NF-e.</small>
      <div class="acoes"><button type="button" class="btn azul" id="dPrever">👁 Prever (salvar rascunho e ver o espelho)</button></div>
      <p class="dica"><b>Prever</b> salva a nota como rascunho e gera o espelho em PDF, <b>sem enviar à SEFAZ</b>.<br><b>Concluir</b> envia a nota à SEFAZ-BA: ela passa a ter <b>valor fiscal</b>.</p>`, '✅ Concluir e enviar à SEFAZ',
      () => { const de = $('#dDataEmi').value || hoje(); if (de > hoje() || de < minDataNFe()) { aviso(`Data de emissão fora do permitido: de ${dataBR(minDataNFe())} até hoje.`, true); return; } return { obs: $('#dObsNfe').value.trim().replace(/\s+/g, ' '), dataEmi: de }; },
      () => {
        $('.fundo-dialogo:last-child .dialogo').classList.add('largo');
        $('#dTxt').onchange = () => { const k = $('#dTxt').value; if (k === '') return; const ta = $('#dObsNfe'); ta.value = (ta.value.trim() ? ta.value.trim() + ' ' : '') + textos[k]; $('#dTxt').value = ''; ta.focus(); };
        $('#dPrever').onclick = async (ev) => {
          const b = ev.target; b.disabled = true;
          try { const de = $('#dDataEmi').value || hoje(); if (de > hoje() || de < minDataNFe()) throw new Error(`Data de emissão fora do permitido: de ${dataBR(minDataNFe())} até hoje.`); const m = await salvarRascunho($('#dObsNfe').value.trim().replace(/\s+/g, ' '), de); await danfePDF(m.xml); aviso('Espelho gerado (não foi enviado à SEFAZ). Ele fica em Notas fiscais › Espelhos.'); }
          catch (e) { falhou(e); }
          b.disabled = false;
        };
      });
    if (obsNFe === null) { if (mudou) depois && depois(); return; }
    const dataEmi = obsNFe.dataEmi, atrasada = dataEmi < hoje();
    if (!await confirmar(`Concluir e enviar a NF-e para a SEFAZ-BA?\n\n${dest.nome} · ${brl(previa.vNF)}\nData de emissão: ${dataBR(dataEmi)}${atrasada ? ' (anterior a hoje)' : ''}\n\nDepois de autorizada, a nota tem valor fiscal (cancelamento só em até 24 horas).`, '✅ Sim, enviar à SEFAZ')) { if (mudou) depois && depois(); return; }
    await assinadorNFe('/status', {});
    const numero = await proximoNumeroNFe(cfg);
    const m = montarXmlNFe({ cfg, emp, v, itens, pm, dest, numero, amb, obsNFe: obsNFe.obs, dataEmi });
    aviso('Enviando a NF-e para a SEFAZ-BA…');
    const r = await assinadorNFe('/nfe/enviar', { amb, xml: m.xml });
    const autorizada = ['100', '150'].includes(String(r.cStat));
    const reg = { sale_id: v.id || null, rascunho_id: rascId || '', ambiente: amb, serie: Number(cfg.serie) || 1, numero, chave: m.chave, status: autorizada ? 'autorizada' : 'rejeitada', cstat: String(r.cStat || r.loteStat || ''), motivo: r.xMotivo || r.loteMotivo || '', protocolo: r.protocolo || null, valor: m.vNF, cliente: dest.nome, cliente_doc: dest.doc, dispositivo: dispositivo(), xml: autorizada ? r.xmlAutorizado : (r.xmlAssinado || m.xml) };
    let nid = null;
    try { nid = await ok(sb.rpc('registrar_nfe', { p: reg })); } catch (e) { if (autorizada) await dialogo(`<h2 style="margin-top:0">⚠️ NF-e autorizada, mas não registrada</h2><p>A SEFAZ autorizou a nota nº ${numero}, mas o sistema não conseguiu gravar o registro (${esc(e.message)}). Baixe o XML agora e me avise.</p>`, 'Baixar XML', () => baixarArquivo(`NFe${m.chave}.xml`, r.xmlAutorizado)); }
    try { await vincular(nid); } catch (e) { aviso('A NF-e foi registrada, mas não consegui ligar todas as vendas a ela: ' + e.message, true); }
    if (autorizada) {
      aviso('NF-e autorizada e registrada.');
      const acao = await dialogo(`<h2 style="margin-top:0">✅ NF-e nº ${numero} autorizada</h2><p>Protocolo ${esc(r.protocolo || '')}<br>${esc(dest.nome)} · <b>${brl(m.vNF)}</b></p><p style="color:var(--muted)">O administrador recebeu o e-mail de aviso.</p>`, '📄 DANFE (PDF)', () => 'danfe');
      if (acao === 'danfe') danfePDF(r.xmlAutorizado).catch(falhou);
    } else {
      await dialogo(`<h2 style="margin-top:0">❌ A SEFAZ recusou a NF-e</h2><p><b>${esc(reg.cstat)} – ${esc(reg.motivo)}</b></p><p class="dica">Corrija o que a mensagem indica (produto, cliente ou dados fiscais) e conclua de novo.${rascId ? ' O rascunho continua salvo em Notas fiscais › NF-e emitidas.' : ' A tentativa ficou registrada em Notas fiscais › NF-e emitidas.'}</p>`, 'Entendi');
    }
    depois && depois();
  } catch (e) { falhou(e); }
}

// ---------- NF-e avulsa: puxa uma venda pelo número ou monta os itens à mão ----------
async function telaNFeAvulsa() {
  if (!pode('emitir_nfe')) { app.innerHTML = '<p class="vazio">Sem permissão para emitir NF-e.</p>'; return; }
  // Várias vendas na mesma nota (pedido do dono, 04/12/2026), inclusive de clientes diferentes: no fim escolhe o cliente da NF-e.
  let itens = [], vendas = [];
  const docCli = (v) => soDig(v.client_doc) || 'nome:' + String(v.client_name || '').trim().toUpperCase();
  app.innerHTML = `${secao('notas', '#/notas/avulsa')}
  <div class="card"><h2 style="margin-top:0">Puxar de vendas <small style="color:var(--muted);font-weight:400">(opcional)</small></h2>
    <div class="linha"><div style="flex:0 1 200px"><label>Nº da venda</label><input id="nVenda" inputmode="numeric" placeholder="Ex.: 12"></div><div style="flex:0 0 auto;align-self:flex-end"><button class="btn azul" id="carregar">＋ Adicionar venda</button></div></div>
    <div id="lVendas"></div>
    <p id="stVenda" style="color:var(--muted);margin:6px 0 0">Pode juntar várias vendas na mesma nota, até de clientes diferentes (no final você escolhe o cliente da NF-e).</p></div>
  <div class="card"><h2 style="margin-top:0">Cliente</h2>
    <div class="linha"><div style="flex:0 1 140px"><label>Cód. cliente</label><input id="aCod" inputmode="numeric"></div><div><label>CPF ou CNPJ *</label><input id="aDoc" inputmode="numeric"></div><div style="flex:2 1 260px"><label>Nome / Razão social *</label><input id="aNome"></div></div>
    <div class="linha"><div><label>Telefone</label><input id="aFone" inputmode="tel"></div><div><label>E-mail</label><input id="aEmail" type="email"></div></div>
    <small style="color:var(--muted)">O endereço é preenchido na próxima etapa (pelo CNPJ ou pela última nota do cliente).</small></div>
  <div class="card"><h2 style="margin-top:0">Itens</h2>
    <div style="position:relative"><input id="aBusca" placeholder="＋ Adicionar produto (palavras-chave)"><div id="aSug"></div></div>
    <div class="tabela" style="margin-top:10px"><table><thead><tr><th>Produto</th><th class="num">Qtd</th><th class="num">Preço un.</th><th class="num">Desconto R$</th><th class="num">Total</th><th></th></tr></thead><tbody id="aItens"></tbody></table></div>
    <p class="total" id="aTot"></p></div>
  <div class="card"><h2 style="margin-top:0">Pagamento</h2>
    <div class="linha"><div><label>Forma</label><select id="aForma">${FORMAS.map((f) => `<option>${f}</option>`).join('')}</select></div>
      <div><label>Situação</label><select id="aPago"><option value="recebido">Já recebido (à vista)</option><option value="aberto">A receber (a prazo)</option></select></div>
      <div id="aVencBox" hidden><label>Vencimento</label><input type="date" id="aVenc" value="${new Date(Date.now() + 30 * 864e5).toLocaleDateString('sv-SE')}"></div></div></div>
  <div class="acoes"><button class="btn pri grande" id="aEmitir">🧾 Continuar para emitir</button></div>`;
  const desenhar = () => {
    $('#aItens').innerHTML = itens.map((i, k) => `<tr><td>${esc(i.description)}<br><small style="color:var(--muted)">${esc(i.code || '')} · ${esc(i.unit || '')}${i.venda ? ' · venda ' + esc(i.venda) : ''}</small></td>
      <td class="num"><input data-k="${k}" data-c="quantity" inputmode="decimal" value="${String(i.quantity).replace('.', ',')}" style="width:70px"></td>
      <td class="num"><input data-k="${k}" data-c="unit_price" inputmode="decimal" value="${String(i.unit_price).replace('.', ',')}" style="width:90px"></td>
      <td class="num"><input data-k="${k}" data-c="discount_value" inputmode="decimal" value="${String(i.discount_value || 0).replace('.', ',')}" style="width:80px"></td>
      <td class="num">${brl(i.quantity * i.unit_price - (i.discount_value || 0))}</td><td><button class="btn perigo" data-x="${k}" style="padding:3px 8px">✕</button></td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Nenhum item. Carregue uma venda ou adicione produtos.</td></tr>';
    $$('#aItens [data-c]').forEach((inp) => (inp.onchange = () => { itens[inp.dataset.k][inp.dataset.c] = num(inp.value); S.sujo = true; desenhar(); }));
    $$('#aItens [data-x]').forEach((b) => (b.onclick = () => { itens.splice(b.dataset.x, 1); S.sujo = true; desenhar(); }));
    const tot = itens.reduce((s, i) => s + i.quantity * i.unit_price - (i.discount_value || 0), 0);
    $('#aTot').textContent = itens.length ? `${itens.length} ${itens.length === 1 ? 'item' : 'itens'} · Total ${brl(tot)}` : '';
  };
  const cliente = (c) => { $('#aCod').value = c.code || c.client_code || ''; $('#aDoc').value = c.doc || c.client_doc || ''; $('#aNome').value = c.name || c.client_name || ''; $('#aFone').value = c.phone || c.client_phone || ''; $('#aEmail').value = c.email || c.client_email || ''; };
  if (S.clonarNFe) { const c = S.clonarNFe; S.clonarNFe = null; cliente(c.cliente); itens = c.itens; S.sujo = true; desenhar(); $('#stVenda').innerHTML = `📋 Itens e cliente copiados da NF-e nº <b>${esc(c.numero ?? '')}</b>. Altere o que precisar (produtos, quantidades, preços ou o cliente) e continue para emitir.`; }
  $('#carregar').onclick = async () => {
    const n = soDig($('#nVenda').value); if (!n) return aviso('Digite o nº da venda.', true);
    try {
      const vs = await ok(sb.from('sales').select('*').in('number', [n, n.padStart(5, '0'), n.padStart(6, '0')]).limit(1)); const v = vs[0];
      if (!v) { $('#stVenda').textContent = 'Venda nº ' + n + ' não encontrada.'; return; }
      if (vendas.some((x) => x.id === v.id)) { $('#stVenda').textContent = 'A venda nº ' + v.number + ' já está na lista.'; return; }
      if (v.status !== 'confirmada') { $('#stVenda').textContent = 'A venda nº ' + v.number + ' está devolvida.'; return; }
      if (vendas.length && !!vendas[0].bonificacao !== !!v.bonificacao) { $('#stVenda').textContent = 'Não dá para juntar bonificação e venda na mesma NF-e: emita notas separadas.'; return; }
      const ja = await ok(sb.from('nfe').select('numero').or(filtroNFeVendas([v.id])).eq('status', 'autorizada').limit(1));
      if (ja.length) { $('#stVenda').textContent = `A venda nº ${v.number} já tem a NF-e nº ${ja[0].numero} autorizada.`; return; }
      const its = (await ok(sb.from('sale_items').select('*').eq('sale_id', v.id).order('description'))).map((i) => ({ product_id: i.product_id, code: i.code, description: i.description, unit: i.unit, quantity: Number(i.quantity), unit_price: Number(i.unit_price), discount_value: Number(i.discount_value || 0), venda: v.number }));
      // A primeira venda preenche cliente e pagamento; as seguintes só somam os itens.
      if (!vendas.length) { cliente(v); pagamentoDe(v); }
      vendas.push(v); itens.push(...its); $('#nVenda').value = '';
      const nCli = new Set(vendas.map(docCli)).size;
      $('#stVenda').innerHTML = `✅ Venda nº <b>${esc(v.number)}</b> de ${dataBR(v.date)} adicionada: ${its.length} ${its.length === 1 ? 'item' : 'itens'}, ${brl(v.total)}.${nCli > 1 ? ' <b>São vendas de clientes diferentes:</b> ao continuar, você escolhe para qual cliente sai a NF-e.' : ''} Você pode ajustar os itens antes de emitir.`;
      S.sujo = true; desenharVendas(); desenhar(); $('#nVenda').focus();
    } catch (e) { falhou(e); }
  };
  const pagamentoDe = (v) => { $('#aForma').value = v.payment_method || 'Pix'; $('#aPago').value = v.payment_status === 'aberto' ? 'aberto' : 'recebido'; $('#aVencBox').hidden = $('#aPago').value !== 'aberto'; if (v.due_date) $('#aVenc').value = String(v.due_date).slice(0, 10); };
  // Lista das vendas adicionadas (✕ tira a venda e os itens dela).
  const desenharVendas = () => {
    $('#lVendas').innerHTML = vendas.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px">${vendas.map((v, k) => `<span class="selo" style="display:inline-flex;gap:6px;align-items:center;padding:5px 8px">nº ${esc(v.number)} · ${esc(v.client_name || 'sem cliente')} · ${brl(v.total)} <button class="btn perigo" data-xv="${k}" style="padding:0 6px" title="Tirar esta venda">✕</button></span>`).join('')}</div>` : '';
    $$('#lVendas [data-xv]').forEach((b) => (b.onclick = () => {
      const [v] = vendas.splice(Number(b.dataset.xv), 1); itens = itens.filter((i) => i.venda !== v.number);
      if (vendas.length && soDig($('#aDoc').value) === soDig(v.client_doc)) { cliente(vendas[0]); pagamentoDe(vendas[0]); }
      $('#stVenda').textContent = `Venda nº ${v.number} retirada.`; S.sujo = true; desenharVendas(); desenhar();
    }));
  };
  $('#nVenda').onkeydown = (e) => { if (e.key === 'Enter') $('#carregar').click(); };
  let tc; $('#aCod').oninput = () => { clearTimeout(tc); tc = setTimeout(async () => { const c = soDig($('#aCod').value); if (!c) return; const r = await ok(sb.from('clients').select('*').eq('code', Number(c)).maybeSingle()); if (r) cliente(r); }, 350); };
  $('#aDoc').oninput = async () => { const d = soDig($('#aDoc').value); if (d.length !== 11 && d.length !== 14) return; const c = await clientePorDoc(d); if (c) cliente(c); else if (d.length === 14) { const r = await buscarCnpj(d); if (r) { $('#aNome').value = r.nome.toUpperCase(); if (r.email && !$('#aEmail').value) $('#aEmail').value = r.email; if (r.fone && !$('#aFone').value) $('#aFone').value = r.fone; } } };
  $('#aPago').onchange = () => ($('#aVencBox').hidden = $('#aPago').value !== 'aberto');
  let tb; $('#aBusca').oninput = () => { clearTimeout(tb); tb = setTimeout(async () => {
    const t = $('#aBusca').value; if (t.trim().length < 2) return ($('#aSug').innerHTML = '');
    const ps = await buscarProdutos(t, 20);
    $('#aSug').innerHTML = ps.length ? `<div class="sugestoes">${ps.map((p) => `<div data-id="${p.id}"><b>${esc(p.description)}</b><br><small>${esc(p.code)} · ${esc(p.unit || '')} · ${brl(p.price)}${p.ncm ? '' : ' · <span style="color:var(--red)">sem NCM</span>'}</small></div>`).join('')}</div>` : '<p class="vazio">Nada encontrado.</p>';
    $$('#aSug [data-id]').forEach((d) => (d.onclick = () => { const p = ps.find((x) => x.id === d.dataset.id); const ja = itens.find((i) => i.product_id === p.id); if (ja) ja.quantity += 1; else itens.push({ product_id: p.id, code: p.code, description: p.description, unit: p.unit, quantity: 1, unit_price: Number(p.price) || 0, discount_value: 0 }); $('#aBusca').value = ''; $('#aSug').innerHTML = ''; S.sujo = true; desenhar(); $('#aBusca').focus(); }));
  }, 250); };
  $('#aEmitir').onclick = async () => {
    // Vendas de clientes diferentes: pergunta para qual deles sai a nota (os itens de todas entram nela).
    let principal = vendas[0] || null;
    const clis = [...new Map(vendas.map((v) => [docCli(v), v])).values()];
    if (clis.length > 1) {
      const k = await dialogo(`<h2 style="margin-top:0">Para qual cliente sai a NF-e?</h2><p>As vendas adicionadas são de clientes diferentes. Escolha o destinatário da nota; os itens de todas as vendas entram nela.</p>
        ${clis.map((v, k) => `<label style="display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-bottom:1px solid var(--line);font-weight:400;cursor:pointer"><input type="radio" name="dCli" value="${k}" ${docCli(v) === docCli({ client_doc: $('#aDoc').value, client_name: $('#aNome').value }) ? 'checked' : ''} style="width:auto;margin-top:4px"><span><b>${esc(v.client_name || 'Sem nome')}</b><br><small style="color:var(--muted)">${v.client_doc ? esc(formatarDoc(soDig(v.client_doc))) + ' · ' : ''}venda${vendas.filter((x) => docCli(x) === docCli(v)).length > 1 ? 's' : ''} nº ${vendas.filter((x) => docCli(x) === docCli(v)).map((x) => esc(x.number)).join(', ')}</small></span></label>`).join('')}`,
        'Continuar', () => { const r = document.querySelector('[name=dCli]:checked'); if (!r) { aviso('Escolha o cliente da nota.', true); return; } return Number(r.value); });
      if (k === null) return;
      principal = clis[k]; cliente(principal); pagamentoDe(principal);
    }
    const doc = soDig($('#aDoc').value), nome = $('#aNome').value.trim();
    if (![11, 14].includes(doc.length) || nome.length < 2) return aviso('Informe o CPF/CNPJ e o nome do cliente.', true);
    if (!itens.length) return aviso('Adicione pelo menos um item.', true);
    if (itens.some((i) => !(i.quantity > 0) || !(i.unit_price > 0))) return aviso('Confira quantidade e preço de todos os itens.', true);
    const pago = $('#aPago').value === 'recebido';
    const v = { id: principal?.id || null, bonificacao: vendas.length > 0 && vendas.every((x) => x.bonificacao), vendas: vendas.map((x) => x.id), number: vendas.map((x) => x.number).join(', '), client_name: nome.toUpperCase(), client_doc: doc, client_phone: $('#aFone').value.trim(), client_email: $('#aEmail').value.trim(), payment_method: $('#aForma').value, payment_status: pago ? 'recebido' : 'aberto', due_date: pago ? hoje() : $('#aVenc').value, observations: [...new Set(vendas.map((x) => (x.observations || '').trim()).filter(Boolean))].join(' ') };
    emitirNFe(v, () => { S.sujo = false; location.hash = '#/notas/emitidas'; }, itens.map((i) => ({ ...i })));
  };
  desenhar();
}
// ---------- DANFE (PDF) a partir do XML autorizado ----------
// Código de barras CODE-128C da chave de acesso.
const C128 = '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'.split(' ');
function barrasCode128C(digitos) {
  const vals = [105]; for (let i = 0; i < digitos.length; i += 2) vals.push(Number(digitos.substr(i, 2)));
  const chk = vals.reduce((s, x, i) => s + x * (i || 1), 0) % 103; vals.push(chk, 106);
  return vals.map((x) => C128[x]).join('');
}
async function danfePDF(xml, opc = {}) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const um = (pai, n) => (pai || doc).getElementsByTagNameNS('*', n)[0];
  const t = (pai, n) => um(pai, n)?.textContent || '';
  const inf = um(null, 'infNFe'), ide = um(inf, 'ide'), emit = um(inf, 'emit'), dest = um(inf, 'dest'), tot = um(inf, 'ICMSTot'), prot = um(null, 'infProt');
  const chave = (inf.getAttribute('Id') || '').replace('NFe', ''), homolog = t(ide, 'tpAmb') === '2', espelho = !prot;
  const { jsPDF } = window.jspdf; const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const M = 6, L = 198; let y = M;
  const brlX = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const caixa = (x, yy, w, h, rot, val, o = {}) => {
    pdf.setDrawColor(0); pdf.setLineWidth(0.2); pdf.rect(x, yy, w, h);
    if (rot) { pdf.setFont('helvetica', 'normal'); pdf.setFontSize(5.5); pdf.setTextColor(60); pdf.text(rot.toUpperCase(), x + 1, yy + 2.6); }
    if (val != null && val !== '') { pdf.setFont('helvetica', o.b ? 'bold' : 'normal'); pdf.setFontSize(o.s || 8); pdf.setTextColor(0); const linhas = pdf.splitTextToSize(String(val), w - 2); pdf.text(o.a === 'right' ? linhas[0] : linhas.slice(0, o.max || 1), o.a === 'right' ? x + w - 1 : x + 1, yy + (o.dy || h - 1.6), o.a === 'right' ? { align: 'right' } : undefined); }
  };
  const titulo = (txt) => { pdf.setFont('helvetica', 'bold'); pdf.setFontSize(6.5); pdf.setTextColor(0); pdf.text(txt, M, y + 2.6); y += 3.4; };
  const fmtDoc = (c) => formatarDoc(c), dataHora = (s) => s ? new Date(s).toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).replace(',', '') : '';
  // Canhoto
  caixa(M, y, L - 42, 7, '', `RECEBEMOS DE ${t(emit, 'xNome')} OS PRODUTOS CONSTANTES DA NOTA FISCAL INDICADA AO LADO. EMISSÃO: ${dataHora(t(ide, 'dhEmi')).slice(0, 10)} · DESTINATÁRIO: ${t(dest, 'xNome')} · VALOR TOTAL: R$ ${brlX(t(tot, 'vNF'))}`, { s: 6, dy: 4.5, max: 2 });
  caixa(M, y + 7, 40, 8, 'Data de recebimento', ''); caixa(M + 40, y + 7, L - 82, 8, 'Identificação e assinatura do recebedor', '');
  caixa(M + L - 42, y, 42, 15, '', ''); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(10); pdf.text('NF-e', M + L - 21, y + 5, { align: 'center' }); pdf.setFontSize(8); pdf.text(`Nº ${t(ide, 'nNF').padStart(9, '0').replace(/(\d{3})(\d{3})(\d{3})/, '$1.$2.$3')}`, M + L - 21, y + 9.5, { align: 'center' }); pdf.text(`SÉRIE ${t(ide, 'serie')}`, M + L - 21, y + 13, { align: 'center' });
  y += 17; pdf.setLineDashPattern([1, 1], 0); pdf.line(M, y - 1, M + L, y - 1); pdf.setLineDashPattern([], 0);
  // Cabeçalho (emitente | DANFE | chave + natureza, protocolo, IE e CNPJ). Sai em todas as folhas (o manual do DANFE exige
  // a identificação nas folhas adicionais); o "FOLHA x/y" é escrito no fim, quando se sabe o total de folhas.
  const hE = 34, logo = await carregarLogo(), ee = um(emit, 'enderEmit'), folhas = [];
  const cabecalho = () => {
  caixa(M, y, 82, hE, '', '');
  if (logo) { try { pdf.addImage(logo, 'PNG', M + 2, y + 3, 22, 22); } catch { /* sem logo */ } }
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9); pdf.text(pdf.splitTextToSize(t(emit, 'xNome'), 54), M + 26, y + 7);
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7); pdf.text(pdf.splitTextToSize(`${t(ee, 'xLgr')}, ${t(ee, 'nro')}${t(ee, 'xCpl') ? ' - ' + t(ee, 'xCpl') : ''} - ${t(ee, 'xBairro')}\n${t(ee, 'xMun')} - ${t(ee, 'UF')} · CEP ${t(ee, 'CEP').replace(/(\d{5})(\d{3})/, '$1-$2')}${t(ee, 'fone') ? '\nFone: ' + t(ee, 'fone') : ''}`, 54), M + 26, y + 17);
  caixa(M + 82, y, 34, hE, '', ''); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(12); pdf.text('DANFE', M + 99, y + 6, { align: 'center' });
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(6); pdf.text(['Documento Auxiliar da', 'Nota Fiscal Eletrônica'], M + 99, y + 9.5, { align: 'center' });
  pdf.setFontSize(7); pdf.text(['0 - ENTRADA', '1 - SAÍDA'], M + 85, y + 17); pdf.rect(M + 106, y + 14.5, 6, 5); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(10); pdf.text(t(ide, 'tpNF'), M + 109, y + 18.4, { align: 'center' });
  pdf.setFontSize(8); pdf.text(`Nº ${t(ide, 'nNF').padStart(9, '0').replace(/(\d{3})(\d{3})(\d{3})/, '$1.$2.$3')}`, M + 99, y + 25, { align: 'center' }); pdf.text(`SÉRIE ${t(ide, 'serie')}`, M + 99, y + 29, { align: 'center' }); folhas.push([pdf.internal.getCurrentPageInfo().pageNumber, y + 32.5]);
  const xC = M + 116, wC = L - 116; caixa(xC, y, wC, hE, '', '');
  const barras = barrasCode128C(chave), mods = [...barras].reduce((s, c) => s + Number(c), 0), mw = (wC - 6) / mods; let xb = xC + 3; pdf.setFillColor(0);
  [...barras].forEach((c, i) => { const w = Number(c) * mw; if (i % 2 === 0) pdf.rect(xb, y + 2, w, 12, 'F'); xb += w; });
  // Espelho (não enviada): aviso em vermelho sobre o código de barras, como nos emissores do mercado.
  if (espelho) { pdf.setFont('helvetica', 'bold'); pdf.setFontSize(12.5); pdf.setTextColor(220, 20, 20); pdf.text('NF-E NÃO ENVIADA PARA SEFAZ', xC + wC / 2, y + 9.8, { align: 'center' }); pdf.setTextColor(0); }
  caixa(xC, y + 15, wC, 8, 'Chave de acesso', chave.replace(/(\d{4})/g, '$1 ').trim(), { b: true, s: 7.5 });
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(6.5); pdf.text(pdf.splitTextToSize('Consulta de autenticidade no portal nacional da NF-e www.nfe.fazenda.gov.br/portal ou no site da Sefaz Autorizadora', wC - 4), xC + wC / 2, y + 27, { align: 'center' });
  y += hE;
  caixa(M, y, 116, 8, 'Natureza da operação', t(ide, 'natOp')); caixa(M + 116, y, L - 116, 8, 'Protocolo de autorização de uso', prot ? `${t(prot, 'nProt')} - ${dataHora(t(prot, 'dhRecbto'))}` : ''); y += 8;
  caixa(M, y, 66, 8, 'Inscrição estadual', t(emit, 'IE')); caixa(M + 66, y, 66, 8, 'Insc. estadual do subst. trib.', ''); caixa(M + 132, y, L - 132, 8, 'CNPJ', fmtDoc(t(emit, 'CNPJ'))); y += 10;
  };
  cabecalho();
  const hCab = hE + 18; // altura do cabeçalho (o espaço que ele ocupa no topo das folhas seguintes)
  // Destinatário
  const ed = um(dest, 'enderDest'); titulo('DESTINATÁRIO / REMETENTE');
  caixa(M, y, 118, 8, 'Nome / razão social', t(dest, 'xNome')); caixa(M + 118, y, 48, 8, 'CNPJ / CPF', fmtDoc(t(dest, 'CNPJ') || t(dest, 'CPF'))); caixa(M + 166, y, L - 166, 8, 'Data da emissão', dataHora(t(ide, 'dhEmi')).slice(0, 10)); y += 8;
  caixa(M, y, 96, 8, 'Endereço', `${t(ed, 'xLgr')}, ${t(ed, 'nro')}${t(ed, 'xCpl') ? ' - ' + t(ed, 'xCpl') : ''}`); caixa(M + 96, y, 46, 8, 'Bairro / distrito', t(ed, 'xBairro')); caixa(M + 142, y, 24, 8, 'CEP', t(ed, 'CEP').replace(/(\d{5})(\d{3})/, '$1-$2')); caixa(M + 166, y, L - 166, 8, 'Data da saída', ''); y += 8;
  caixa(M, y, 70, 8, 'Município', t(ed, 'xMun')); caixa(M + 70, y, 34, 8, 'Fone / fax', t(ed, 'fone')); caixa(M + 104, y, 12, 8, 'UF', t(ed, 'UF')); caixa(M + 116, y, 50, 8, 'Inscrição estadual', t(dest, 'IE')); caixa(M + 166, y, L - 166, 8, 'Hora da saída', ''); y += 10;
  // Fatura
  const dups = [...doc.getElementsByTagNameNS('*', 'dup')];
  if (dups.length) { titulo('FATURA / DUPLICATAS'); caixa(M, y, L, 8, '', dups.map((d) => `Nº ${t(d, 'nDup')}  venc. ${t(d, 'dVenc').split('-').reverse().join('/')}  R$ ${brlX(t(d, 'vDup'))}`).join('     '), { s: 7.5 }); y += 10; }
  // Cálculo do imposto
  // Cálculo do imposto com os campos do modelo do manual (PIS, COFINS e valor aproximado dos tributos; no MEI saem zerados).
  titulo('CÁLCULO DO IMPOSTO'); const w7 = L / 7;
  [['Base de cálc. do ICMS', 'vBC'], ['Valor do ICMS', 'vICMS'], ['Base cálc. ICMS S.T.', 'vBCST'], ['Valor do ICMS S.T.', 'vST'], ['Valor do PIS', 'vPIS'], ['Valor da COFINS', 'vCOFINS'], ['V. total produtos', 'vProd']].forEach(([r, k], i) => caixa(M + i * w7, y, w7, 8, r, brlX(t(tot, k)), { a: 'right' })); y += 8;
  [['Valor do frete', 'vFrete'], ['Valor do seguro', 'vSeg'], ['Desconto', 'vDesc'], ['Outras despesas', 'vOutro'], ['Valor total do IPI', 'vIPI'], ['V. aprox. tributos', 'vTotTrib'], ['V. total da nota', 'vNF']].forEach(([r, k], i) => caixa(M + i * w7, y, w7, 8, r, brlX(t(tot, k)), { a: 'right', b: k === 'vNF' })); y += 10;
  // Transporte: modalidade do frete e transportadora como estão no XML da nota.
  const MODFRETE = { 0: '0 - POR CONTA DO REMETENTE (CIF)', 1: '1 - POR CONTA DO DESTINATÁRIO (FOB)', 2: '2 - POR CONTA DE TERCEIROS', 3: '3 - PRÓPRIO, POR CONTA DO REMETENTE', 4: '4 - PRÓPRIO, POR CONTA DO DESTINATÁRIO', 9: '9 - SEM OCORRÊNCIA DE TRANSPORTE' };
  const tr = um(inf, 'transp'), ta = tr && um(tr, 'transporta'), mf = tr ? t(tr, 'modFrete') : '9';
  titulo('TRANSPORTADOR / VOLUMES TRANSPORTADOS'); caixa(M, y, 120, 8, 'Razão social', ta ? t(ta, 'xNome') : ''); caixa(M + 120, y, L - 120, 8, 'Frete por conta', MODFRETE[mf] || mf, { s: 7 }); y += 10;
  // Itens
  titulo('DADOS DOS PRODUTOS / SERVIÇOS');
  const dets = [...doc.getElementsByTagNameNS('*', 'det')];
  const comCab = new Set([1]);
  pdf.autoTable({ startY: y, margin: { left: M, right: M, bottom: 40, top: M + hCab }, theme: 'grid',
    // Folhas adicionais: repete o cabeçalho (emitente, DANFE, chave) no topo; a tabela já repete o título das colunas.
    didDrawPage: () => { const pg = pdf.internal.getCurrentPageInfo().pageNumber; if (comCab.has(pg)) return; comCab.add(pg); const yy = y; y = M; cabecalho(); y = yy; },
    head: [['CÓDIGO', 'DESCRIÇÃO DO PRODUTO', 'NCM/SH', 'CSOSN', 'CFOP', 'UN', 'QUANT.', 'V. UNIT.', 'V. TOTAL', 'BC ICMS', 'V. ICMS', 'ALÍQ.']],
    body: dets.map((d) => { const p = um(d, 'prod'), ic = um(d, 'ICMS'); return [t(p, 'cProd'), t(p, 'xProd'), t(p, 'NCM'), (t(ic, 'orig') || '0') + t(ic, 'CSOSN'), t(p, 'CFOP'), t(p, 'uCom'), Number(t(p, 'qCom')).toLocaleString('pt-BR', { maximumFractionDigits: 4 }), brlX(t(p, 'vUnCom')), brlX(t(p, 'vProd')), '0,00', '0,00', '0,00']; }),
    styles: { font: 'helvetica', fontSize: 6.5, cellPadding: 0.8, lineColor: 0, lineWidth: 0.1, textColor: 0 }, headStyles: { fillColor: [255, 255, 255], textColor: 0, fontStyle: 'bold', fontSize: 5.8 },
    columnStyles: { 0: { cellWidth: 15 }, 2: { cellWidth: 14 }, 3: { cellWidth: 10 }, 4: { cellWidth: 9 }, 5: { cellWidth: 8 }, 6: { cellWidth: 14, halign: 'right' }, 7: { cellWidth: 15, halign: 'right' }, 8: { cellWidth: 16, halign: 'right' }, 9: { cellWidth: 11, halign: 'right' }, 10: { cellWidth: 11, halign: 'right' }, 11: { cellWidth: 9, halign: 'right' } } });
  y = pdf.lastAutoTable.finalY + 2; if (y > 255) { pdf.addPage(); y = M; cabecalho(); }
  titulo('DADOS ADICIONAIS'); caixa(M, y, 140, 30, 'Informações complementares', t(inf, 'infCpl') + (espelho ? '\nNF-e NÃO PROTOCOLADA NA SEFAZ - SEM VALOR FISCAL' : ''), { s: 7, dy: 6, max: 8 }); caixa(M + 140, y, L - 140, 30, 'Reservado ao fisco', '');
  if (homolog) { pdf.setFont('helvetica', 'bold'); pdf.setFontSize(40); pdf.setTextColor(210, 40, 40); pdf.text('SEM VALOR FISCAL', 105, 170, { align: 'center', angle: 25 }); pdf.setFontSize(12); pdf.text('NF-e emitida em ambiente de homologação (teste)', 105, 182, { align: 'center', angle: 25 }); pdf.setTextColor(0); }
  // "FOLHA x/y" em cada folha, agora que o total é conhecido.
  const nFolhas = pdf.getNumberOfPages();
  folhas.forEach(([pg, yy]) => { pdf.setPage(pg); pdf.setFont('helvetica', 'normal'); pdf.setFontSize(6.5); pdf.setTextColor(0); pdf.text(`FOLHA ${pg}/${nFolhas}`, M + 99, yy, { align: 'center' }); });
  // Nota cancelada: marca "CANCELADA" em todas as folhas, para o DANFE não circular como nota válida.
  if (opc.cancelada) for (let pg = 1; pg <= nFolhas; pg++) { pdf.setPage(pg); if (pdf.GState) pdf.setGState(new pdf.GState({ opacity: 0.4 })); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(60); pdf.setTextColor(220, 30, 30); pdf.text('CANCELADA', 105, 175, { align: 'center', angle: 30 }); pdf.setFontSize(12); pdf.text('NF-e cancelada na SEFAZ - sem valor fiscal', 105, 190, { align: 'center', angle: 30 }); pdf.setTextColor(0); if (pdf.GState) pdf.setGState(new pdf.GState({ opacity: 1 })); }
  pdf.setPage(nFolhas);
  pdf.save(`${espelho ? 'ESPELHO-NFe' : 'DANFE'}-${t(ide, 'nNF')}-${chave.slice(-6)}.pdf`);
}
// E-mail de boas-vindas (função "boas-vindas" no Supabase, envia pelo Gmail da HIGIVARO). Nunca trava o cadastro se falhar.
async function enviarBoasVindas(userId) {
  try {
    const r = await fetch(HGV.url + '/functions/v1/boas-vindas', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: HGV.chave }, body: JSON.stringify({ user_id: userId }) });
    return await r.json();
  } catch (e) { return { ok: false, motivo: 'sem conexão com o serviço de e-mail' }; }
}
// Preço de venda sugerido: custo × (1 + frete% + imposto% + outros%) × (1 + margem%).
const precoSugerido = (custo, f, t, o, m) => Math.round((Number(custo) || 0) * (1 + ((Number(f) || 0) + (Number(t) || 0) + (Number(o) || 0)) / 100) * (1 + (Number(m) || 0) / 100) * 100) / 100;
const padroesPreco = () => { const c = configPreco(); return { margin_pct: c.margem, freight_pct: c.frete, tax_pct: 0, other_pct: c.outros_c }; };
// ---------- Admin › NF-e: certificado no cofre, teste da SEFAZ e dados fiscais ----------
// Chama a função "nfe" do servidor (o certificado fica no cofre do Supabase; o navegador nunca vê o certificado).
async function chamarNFe(dados) {
  const { data, error } = await sb.functions.invoke('nfe', { body: dados });
  if (error) { let m = error.message; try { const j = await error.context.json(); m = j.erro || m; } catch { /* mantém */ } throw new Error(m); }
  if (!data?.ok) throw new Error(data?.erro || 'falha na função de NF-e');
  return data;
}
const CAMPOS_FISCAIS = [['razao', 'Razão social (como na SEFAZ) *', 4], ['ie', 'Inscrição Estadual *', 1], ['logradouro', 'Logradouro *', 3], ['numero', 'Número *', 1], ['complemento', 'Complemento', 2], ['bairro', 'Bairro *', 2], ['cMun', 'Cód. município IBGE *', 1], ['municipio', 'Município *', 2], ['cep', 'CEP *', 1], ['fone', 'Telefone', 1]];
function formNFeAdmin(e) {
  const c = e.nfe_config || {}, v = (k, pad = '') => esc(c[k] ?? pad);
  return `<div class="card"><h2 style="margin-top:0">1. Certificado digital neste computador</h2>
    <p style="color:var(--muted);margin-top:0">A NF-e é assinada pelo programa <b>HIGIVARO-NFe</b>, que roda neste computador e usa o certificado A1 da HIGIVARO instalado no Windows. O certificado não sai do computador. Cada PC que for emitir precisa ter o certificado instalado e o programa aberto.</p>
    <div class="acoes"><button class="btn azul" id="vCert">Verificar certificado e programa</button></div><p id="rCert" class="dica" hidden></p></div>
  <div class="card"><h2 style="margin-top:0">2. Conexão com a SEFAZ-BA</h2>
    <div class="acoes"><button class="btn" id="tHom">Testar ambiente de TESTE</button><button class="btn" id="tProd">Testar PRODUÇÃO</button></div><p id="rSefaz" class="dica" hidden></p></div>
  <div class="card"><h2 style="margin-top:0">3. Dados fiscais da HIGIVARO (saem na NF-e)</h2>
    <div class="acoes" style="margin-top:0"><button class="btn azul" id="bCad">🔎 Buscar meus dados na SEFAZ-BA</button></div><p id="rCad" class="dica" hidden></p>
    <form id="ffis"><div class="linha" style="flex-wrap:wrap">${CAMPOS_FISCAIS.map(([k, r, w]) => `<div style="flex:${w} 1 ${w * 110}px"><label>${r}</label><input name="${k}" value="${v(k, k === 'municipio' ? 'BARREIRAS' : k === 'cMun' ? '2903201' : '')}"></div>`).join('')}</div>
    <div class="linha"><div><label>Ambiente</label><input value="PRODUÇÃO (notas com valor fiscal)" disabled></div>
      <div style="flex:0 1 110px"><label>Série</label><input name="serie" inputmode="numeric" value="${v('serie', '1')}"></div><div style="flex:0 1 160px"><label>Próximo nº da NF-e</label><input name="proximo" inputmode="numeric" value="${v('proximo', '1')}"></div></div>
    <label>Textos prontos para o rodapé da NF-e <small>(um por linha; aparecem no menu na hora de emitir)</small></label>
    <textarea name="textos" rows="5" placeholder="Ex.: Mercadoria entregue conforme o pedido.">${esc(textosRodape(c).join('\n'))}</textarea>
    <p class="dica">As notas são emitidas em <b>PRODUÇÃO</b> (com valor fiscal). Na emissão, use <b>Prever</b> para salvar o rascunho e conferir o espelho antes de <b>Concluir</b>. O próximo nº deve continuar a numeração que a empresa já usa (se já emitiu notas em outro emissor, nesta mesma série).</p>
    <h3 style="margin:18px 0 4px">NFS-e (nota de serviço · Sistema Nacional)</h3>
    <div class="linha"><div style="flex:2 1 260px"><label>Código do serviço padrão</label><select name="nfse_ctrib">${CODIGOS_SERVICO.map(([cc, r]) => `<option value="${cc}" ${(c.nfse_ctrib || '170202') === cc ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></div>
      <div style="flex:0 1 110px"><label>Série da DPS</label><input name="nfse_serie" inputmode="numeric" value="${v('nfse_serie', '1')}"></div><div style="flex:0 1 160px"><label>Próximo nº da DPS</label><input name="nfse_proximo" inputmode="numeric" value="${v('nfse_proximo', '1')}"></div>
      <div style="flex:1 1 200px"><label>Ambiente da NFS-e</label><select name="nfse_ambiente"><option value="1" ${c.nfse_ambiente !== '2' ? 'selected' : ''}>PRODUÇÃO (valor fiscal)</option><option value="2" ${c.nfse_ambiente === '2' ? 'selected' : ''}>TESTE (sem valor fiscal)</option></select></div></div>
    <label>Descrição padrão do serviço <small>(vem preenchida na hora de emitir; dá para mudar)</small></label><textarea name="nfse_desc" rows="2" maxlength="2000">${v('nfse_desc')}</textarea>
    <p class="dica">CNAE de serviço da HIGIVARO: 8219-9/99 (apoio administrativo) → código nacional 17.02.02. Confirme com o contador. As séries 1 a 49999 são as de sistema próprio (o site e o app do governo usam outra faixa), então a numeração não se mistura.</p>
    <div class="acoes"><button class="btn pri">Salvar dados fiscais</button></div></form></div>`;
}
function ligarNFeAdmin(e) {
  const mostra = (id, html, erro) => { const p = $(id); p.hidden = false; p.innerHTML = html; p.style.background = erro ? '#fdecea' : ''; p.style.color = erro ? 'var(--red)' : ''; };
  const ocupado = async (b, fn) => { b.disabled = true; const t = b.textContent; b.textContent = 'Aguarde…'; try { await fn(); } finally { b.disabled = false; b.textContent = t; } };
  $('#vCert').onclick = (ev) => ocupado(ev.target, async () => { try { const r = await assinadorNFe('/status', {}); mostra('#rCert', `✅ Programa aberto e certificado encontrado: <b>${esc(r.titular)}</b> · válido até <b>${dataBR(r.validade)}</b>`); } catch (er) { mostra('#rCert', '❌ ' + esc(er.message), true); } });
  const testar = (amb, b) => ocupado(b, async () => { try { const r = await assinadorNFe('/sefaz/status', { amb }); mostra('#rSefaz', `${r.cStat === '107' ? '✅' : '⚠️'} ${amb === '1' ? 'PRODUÇÃO' : 'TESTE'}: ${esc(r.cStat)} – ${esc(r.xMotivo)}`, r.cStat !== '107'); } catch (er) { mostra('#rSefaz', '❌ ' + esc(er.message), true); } });
  $('#tHom').onclick = (ev) => testar('2', ev.target); $('#tProd').onclick = (ev) => testar('1', ev.target);
  $('#bCad').onclick = (ev) => ocupado(ev.target, async () => {
    try {
      const r = await assinadorNFe('/cadastro', { cnpj: '69959700000104', uf: 'BA' });
      const c = (r.cadastros || [])[0]; if (!c) return mostra('#rCad', `⚠️ ${esc(r.cStat)} – ${esc(r.xMotivo)}`, true);
      const f = $('#ffis'); ['razao', 'ie', 'logradouro', 'numero', 'complemento', 'bairro', 'cMun', 'municipio', 'cep'].forEach((k) => { const val = k === 'ie' ? c.IE : k === 'razao' ? c.nome : c[k]; if (val) f[k].value = val; }); S.sujo = true;
      mostra('#rCad', `✅ ${esc(c.nome)} · IE <b>${esc(c.IE)}</b> · situação ${c.situacao === '1' ? 'habilitada' : esc(c.situacao)}${c.regime ? ' · ' + esc(c.regime) : ''}. Confira os campos abaixo e clique em Salvar.`, c.situacao !== '1');
    } catch (er) { mostra('#rCad', '❌ ' + esc(er.message), true); }
  });
  $('#ffis').onsubmit = async (ev) => {
    ev.preventDefault(); const d = Object.fromEntries(new FormData(ev.target)); Object.keys(d).forEach((k) => (d[k] = String(d[k]).trim()));
    d.textos = String(d.textos || '').split('\n').map((t) => t.trim()).filter(Boolean).slice(0, 30);
    d.ie = soDig(d.ie); d.cep = soDig(d.cep); d.cMun = soDig(d.cMun); d.fone = soDig(d.fone); d.serie = String(Number(soDig(d.serie)) || 1); d.proximo = String(Number(soDig(d.proximo)) || 1); d.nfse_serie = String(Math.min(49999, Number(soDig(d.nfse_serie)) || 1)); d.nfse_proximo = String(Number(soDig(d.nfse_proximo)) || 1); d.nfse_desc = String(d.nfse_desc || '').replace(/\s+/g, ' ').trim();
    const falta = [['razao', 'razão social'], ['ie', 'Inscrição Estadual'], ['logradouro', 'logradouro'], ['numero', 'número'], ['bairro', 'bairro'], ['cMun', 'código do município'], ['municipio', 'município'], ['cep', 'CEP']].filter(([k]) => !d[k]);
    if (falta.length) return aviso('Preencha: ' + falta.map((x) => x[1]).join(', '), true);
    d.ambiente = '1';
    try { await ok(sb.from('company_settings').update({ nfe_config: d }).eq('id', 1)); S.empresa = { ...S.empresa, nfe_config: d }; aviso('Dados fiscais salvos.'); } catch (er) { falhou(er); }
  };
}
// ---------- Admin › Formação de preços ----------
// Regime tributário (os impostos de venda são calculados sozinhos) e os padrões que todos os produtos seguem.
const CAMPOS_PADRAO = [['custo_op', 'Custo operacional / reserva %'], ['comissao', 'Comissão %'], ['outros_v', 'Outros (venda) %'], ['enc_fin', 'Encargos financeiros %'], ['margem', 'Margem de lucro padrão %']];
const CAMPOS_ATACADO = [['custo_op_atac', 'Custo operacional / reserva %'], ['margem_atac', 'Margem de lucro %']];
function formPrecosAdmin(e) {
  const c = configPreco(e), v = (k) => String(c[k]).replace('.', ',');
  const inp = (k, rot) => `<div><label>${rot}</label><input name="${k}" inputmode="decimal" value="${v(k)}"></div>`;
  return `<div class="card"><h2 style="margin-top:0">Formação de preços · padrão para todos os produtos</h2>
  <p style="color:var(--muted);margin-top:0">Preço de venda = custo final ÷ (1 − (impostos + custos de venda + margem) ÷ 100), igual ao ERP. Os <b>impostos de venda</b> (PIS, Cofins, IR, CSLL, ICMS ou Simples) o sistema calcula sozinho pelo regime abaixo e pelo NCM/CSOSN de cada produto. O resto da coluna "Preço de venda" segue estes padrões; em cada produto só a margem pode mudar.</p>
  <form id="fpr">
    <h3>Impostos</h3>
    <div class="linha"><div style="flex:2 1 260px"><label>Regime tributário da HIGIVARO</label><select name="regime">${REGIMES.map(([k, t]) => `<option value="${k}" ${c.regime === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div id="boxSimples"><label>Alíquota efetiva do Simples %</label><input name="simples" inputmode="decimal" value="${v('simples')}"></div>
      <div id="boxIcms"><label>ICMS interno (Bahia) %</label><input name="icms" inputmode="decimal" value="${v('icms')}"></div></div>
    <h3>Coluna "Preço de venda" (vale para todos)</h3>
    <div class="linha">${CAMPOS_PADRAO.map(([k, r]) => inp(k, r)).join('')}</div>
    <h3>Atacado (a partir de ${ATACADO_MIN} unidades)</h3>
    <p style="color:var(--muted);font-size:13px;margin-top:0">Mesma conta do varejo, trocando só a reserva e a margem. Comissão, outros e encargos são os de cima.</p>
    <div class="linha">${CAMPOS_ATACADO.map(([k, r]) => inp(k, r)).join('')}</div>
    <h3>Coluna "Custo" (valor inicial de produto novo e entrada de nota)</h3>
    <div class="linha">${inp('frete', 'Frete %')}${inp('outros_c', 'Outros custos %')}</div>
    <p class="dica" id="exPreco"></p>
    <p style="color:var(--muted);font-size:13px">Mudar os padrões não altera o preço já gravado nos produtos: o novo cálculo aparece como sugestão ao abrir cada produto ou na próxima entrada de nota.</p>
    <div class="acoes"><button class="btn pri">Salvar padrões</button></div></form></div>`;
}
function ligarPrecosAdmin(e) {
  const fr = $('#fpr');
  const ler = () => { const d = Object.fromEntries(new FormData(fr)), pd = {}; ['simples', 'icms', 'frete', 'outros_c', ...CAMPOS_PADRAO.map((x) => x[0]), ...CAMPOS_ATACADO.map((x) => x[0])].forEach((k) => (pd[k] = num(d[k]))); return { regime: d.regime, pd }; };
  const exemplo = () => {
    const { regime, pd } = ler(); $('#boxSimples').hidden = regime !== 'SIMPLES'; $('#boxIcms').hidden = !['PRESUMIDO', 'REAL'].includes(regime);
    const cfg = configPreco({ ...e, tax_regime: regime, pricing_defaults: pd }), im = impostosVenda({ ncm: '', cst: '102' }, cfg);
    const f = { ...Object.fromEntries(Object.keys(CAMPOS_PRECO).map((k) => [k, 0])), frete: cfg.frete, outros_c: cfg.outros_c, custo_op: cfg.custo_op, comissao: cfg.comissao, outros_v: cfg.outros_v, enc_fin: cfg.enc_fin, margem: cfg.margem, ...im.valores };
    const r = calcPreco(100, f), ra = precoAtacadoFormado(100, f, cfg);
    $('#exPreco').innerHTML = r.fator > 0 ? `Exemplo: produto com custo de <b>R$ 100,00</b> → <b>varejo ${brl(r.preco)}</b> · <b>atacado ${ra.fator > 0 ? brl(ra.preco) : '—'}</b> · custo final ${brl(r.custoFinal)} · impostos de venda ${String(Math.round((im.valores.trib_fed + im.valores.pis + im.valores.cofins + im.valores.ir + im.valores.csll + im.valores.icms) * 100) / 100).replace('.', ',')}% · fator ${r.fator.toFixed(4).replace('.', ',')} · <b>preço sugerido ${brl(r.preco)}</b> · PMZ ${brl(r.pmz)}.<br><small>${esc(im.notas.join(' · '))}</small>` : '<b style="color:var(--red)">Impostos + custos de venda + margem chegam a 100% ou mais: não dá para formar preço.</b>';
  };
  fr.addEventListener('input', exemplo); fr.addEventListener('change', exemplo); exemplo();
  fr.onsubmit = async (ev) => {
    ev.preventDefault(); const { regime, pd } = ler();
    const upd = { tax_regime: regime, pricing_defaults: pd, default_margin_pct: pd.margem, default_freight_pct: pd.frete, default_other_pct: pd.outros_c, default_tax_pct: 0 };
    if (calcPreco(100, { ...pd, ...impostosVenda({}, configPreco({ ...e, ...upd })).valores }).fator <= 0) return aviso('Impostos + custos de venda + margem passam de 100%.', true);
    try { await ok(sb.from('company_settings').update(upd).eq('id', 1)); S.empresa = { ...S.empresa, ...upd }; aviso('Padrões salvos.'); } catch (err) { falhou(err); }
  };
}

// ---------- orçamento público (link para o cliente) ----------
// Fichas dos itens (FDS, ficha técnica, ANVISA) no orçamento: links para o cliente abrir ou baixar.
function fichasHtml(fichas, itens) {
  if (!Array.isArray(fichas) || !fichas.length) return '';
  const nome = Object.fromEntries((itens || []).map((i) => [i.code, i.description]));
  const porCod = {}; fichas.forEach((f) => (porCod[f.code] = porCod[f.code] || []).push(f));
  const rot = { fds: 'FDS', ficha: 'Ficha técnica', anvisa: 'ANVISA' };
  return `<div class="card"><h3 style="margin-top:0">📄 Fichas dos produtos</h3><p style="color:var(--muted);font-size:13px;margin-top:0">FDS (Ficha com Dados de Segurança) e ficha técnica publicadas pelo fabricante.</p>
    ${Object.entries(porCod).map(([cod, l]) => `<div class="doc-linha"><div><b>${esc(nome[cod] || cod)}</b><br><small>${l.map((f) => f.url ? `<a href="${esc(f.url)}" target="_blank" rel="noopener">${rot[f.tipo] || f.tipo}</a>` : `${rot[f.tipo] || f.tipo}${f.numero ? ' nº ' + esc(f.numero) : ''}`).join(' · ')}</small></div></div>`).join('')}</div>`;
}
async function telaOrcamentoPublico(id) {
  const d = await ok(sb.rpc('orcamento_publico', { p_id: id }));
  if (!d?.quote) { app.innerHTML = '<p class="vazio">Orçamento não encontrado.</p>'; return; }
  const q = d.quote, c = d.company || {};
  app.innerHTML = `<div class="card" style="display:flex;gap:12px;align-items:center"><img src="logo.png" style="width:60px"><div><b>${esc(c.name || 'HIGIVARO')}</b><br><small>${esc(c.phone || '')} ${esc(c.email || '')}</small></div></div>
  <h1>Orçamento nº ${esc(q.number)}</h1><div class="card"><b>${esc(q.client_name)}</b><br><small>${dataBR(q.date)} · atendido por ${esc(q.employee_name || '')} · ${hoje() > validadeOrc(q) ? '<b style="color:var(--red)">vencido em ' + dataBR(validadeOrc(q)) + '</b>' : 'válido até ' + dataBR(validadeOrc(q))}</small>${q.observations ? `<p>${esc(q.observations)}</p>` : ''}</div>
  ${tabelaItens(d.items, q.discount_percent)}
  <div class="acoes"><button class="btn azul" id="pdf">Baixar PDF</button>${c.phone ? `<a class="btn pri" target="_blank" href="https://wa.me/55${soDig(c.phone).replace(/^55/, '')}?text=${encodeURIComponent('Olá! Quero fechar o orçamento nº ' + q.number)}">Fechar pelo WhatsApp</a>` : ''}</div>
  ${c.observations_text ? `<p style="color:var(--muted)">${esc(c.observations_text)}</p>` : ''}
  ${fichasHtml(d.fichas, d.items)}`;
  $('#pdf').onclick = () => pdfDocumento('ORÇAMENTO', q, d.items, c).catch(falhou);
}

// ---------- Pedidos recorrentes (script 72, pedido do dono em 15/12/2026) ----------
// O banco gera o orçamento em rascunho sozinho, alguns dias antes da entrega, com o preço do dia, e avisa no celular.
const FREQ_RECORRENTE = [[7, 'Toda semana'], [14, 'A cada 2 semanas'], [15, 'A cada 15 dias'], [21, 'A cada 3 semanas'], [30, 'Todo mês (30 dias)'], [45, 'A cada 45 dias'], [60, 'A cada 2 meses'], [90, 'A cada 3 meses']];
const freqTexto = (d) => (FREQ_RECORRENTE.find((f) => f[0] === Number(d)) || [0, `A cada ${d} dias`])[1];
// Janela de criar/editar. r = pedido recorrente (ou {client_id, itens, ...} vindo do orçamento); nomes = {product_id: {description, unit}}.
async function dialogoRecorrente(r, nomes) {
  const itens = (r.itens || []).map((x) => ({ ...x }));
  const ops = FREQ_RECORRENTE.some((f) => f[0] === Number(r.a_cada_dias)) || !r.a_cada_dias ? FREQ_RECORRENTE : [[Number(r.a_cada_dias), freqTexto(r.a_cada_dias)], ...FREQ_RECORRENTE];
  const linhas = () => itens.map((x, k) => `<tr><td>${esc(nomes[x.id]?.description || 'produto removido')}<br><small style="color:var(--muted)">${esc(nomes[x.id]?.code || '')}${nomes[x.id]?.active === false ? ' · <b style="color:var(--red)">inativo (fica de fora)</b>' : ''}</small></td><td class="num"><input data-q="${k}" inputmode="numeric" value="${x.qtd}" style="width:70px"></td><td><button type="button" class="btn mini perigo" data-xi="${k}">✕</button></td></tr>`).join('') || '<tr><td colspan="3" class="vazio">Sem itens.</td></tr>';
  return dialogo(`<h2 style="margin-top:0">🔁 ${r.id ? 'Editar pedido recorrente' : 'Tornar recorrente'}</h2><p style="margin-top:0"><b>${esc(r.cliente || '')}</b></p>
    <p class="dica" style="margin-top:0">Alguns dias antes da entrega o sistema cria sozinho o orçamento em rascunho, com o <b>preço do dia</b>, e avisa no celular. O vendedor confere e confirma a venda.</p>
    <div class="linha"><div><label>Nome (opcional)</label><input id="rNome" value="${esc(r.nome || '')}" placeholder="Ex.: Limpeza mensal da escola"></div></div>
    <div class="linha"><div><label>Frequência</label><select id="rFreq">${ops.map(([d, t]) => `<option value="${d}" ${Number(r.a_cada_dias || 30) === d ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div><label>Próxima entrega</label><input id="rProx" type="date" value="${esc(r.proxima || somaDias(hoje(), Number(r.a_cada_dias || 30)))}"></div>
      <div style="flex:0 1 150px"><label>Gerar com antecedência</label><select id="rAnt">${[0, 1, 2, 3, 5, 7].map((d) => `<option value="${d}" ${Number(r.antecedencia ?? 2) === d ? 'selected' : ''}>${d === 0 ? 'no dia' : d + (d === 1 ? ' dia antes' : ' dias antes')}</option>`).join('')}</select></div></div>
    <div class="linha"><div><label>Informação para o orçamento (opcional)</label><input id="rObs" value="${esc(r.observacoes || '')}" placeholder="Ex.: entregar na secretaria"></div></div>
    <div class="tabela" style="margin-top:8px"><table><thead><tr><th>Produto</th><th class="num">Qtd</th><th></th></tr></thead><tbody id="rItens">${linhas()}</tbody></table></div>
    ${r.id ? `<label style="display:flex;gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="rAtivo" style="width:auto" ${r.ativo !== false ? 'checked' : ''}> Ativo (desmarque para pausar)</label>` : ''}`,
  r.id ? 'Salvar' : '🔁 Criar pedido recorrente', () => {
    const f = $('.fundo-dialogo:last-child');
    const its = itens.filter((x) => Number(x.qtd) > 0 && Number.isInteger(Number(x.qtd)));
    if (!its.length) { aviso('Deixe pelo menos um item com quantidade inteira.', true); return undefined; }
    const prox = $('#rProx', f).value; if (!prox || prox < hoje()) { aviso('A próxima entrega precisa ser hoje ou depois.', true); return undefined; }
    return { nome: $('#rNome', f).value.trim() || null, a_cada_dias: Number($('#rFreq', f).value), proxima: prox, antecedencia: Number($('#rAnt', f).value), observacoes: $('#rObs', f).value.trim() || null, itens: its.map((x) => ({ id: x.id, qtd: Number(x.qtd) })), ...(r.id ? { ativo: $('#rAtivo', f).checked } : {}) };
  }, () => {
    const f = $('.fundo-dialogo:last-child'); $('.dialogo', f).classList.add('largo');
    const ligar = () => {
      $$('[data-q]', f).forEach((i) => (i.onchange = () => { itens[i.dataset.q].qtd = num(i.value); }));
      $$('[data-xi]', f).forEach((b) => (b.onclick = () => { itens.splice(b.dataset.xi, 1); $('#rItens', f).innerHTML = linhas(); ligar(); }));
    };
    ligar();
  });
}
async function tornarRecorrente(q, itens) {
  if (!q.client_id) return aviso('Este orçamento não tem cliente cadastrado. Cadastre o cliente e escolha ele no orçamento para tornar recorrente.', true);
  const qtds = {}; itens.filter((i) => i.product_id).forEach((i) => (qtds[i.product_id] = (qtds[i.product_id] || 0) + Number(i.quantity)));
  const nomes = Object.fromEntries(itens.map((i) => [i.product_id, { description: i.description, code: i.code }]));
  const v = await dialogoRecorrente({ client_id: q.client_id, cliente: q.client_name, itens: Object.entries(qtds).map(([id, qtd]) => ({ id, qtd })), observacoes: null }, nomes);
  if (!v) return;
  try { await ok(sb.from('pedidos_recorrentes').insert({ ...v, client_id: q.client_id, payment_method: q.payment_method || null, freight_type: q.freight_type || null, criado_por: S.perfil?.full_name || null })); aviso(`Pedido recorrente criado. O próximo orçamento sai sozinho em ${dataBR(somaDias(v.proxima, -v.antecedencia))}.`); location.hash = '#/orcamentos/recorrentes'; } catch (e) { falhou(e); }
}
async function telaRecorrentes() {
  app.innerHTML = `${secao('orcamentos', '#/orcamentos/recorrentes')}
  <p class="dica">Para criar: abra um orçamento do cliente e toque em <b>🔁 Tornar recorrente</b>. Todo dia às 7h o sistema gera os orçamentos que chegaram na data (com a antecedência escolhida), com o preço do dia, e avisa no celular.</p>
  <div id="rec"><p class="vazio">Carregando…</p></div>`;
  const desenhar = async () => {
    const rs = await ok(sb.from('pedidos_recorrentes').select('*, clients(name,code)').order('ativo', { ascending: false }).order('proxima'));
    const ids = [...new Set(rs.flatMap((r) => r.itens.map((x) => x.id)))];
    const ps = ids.length ? await ok(sb.from('products').select('id,code,description,unit,price,price_wholesale,active').in('id', ids)) : [];
    const pm = Object.fromEntries(ps.map((p) => [p.id, p]));
    const estimar = (r) => r.itens.reduce((s, x) => { const p = pm[x.id]; if (!p || p.active === false) return s; return s + Number(x.qtd) * (Number(x.qtd) >= 6 && Number(p.price_wholesale) > 0 ? Number(p.price_wholesale) : Number(p.price)); }, 0);
    $('#rec').innerHTML = `<div class="tabela"><table><thead><tr><th>Cliente</th><th>Frequência</th><th>Próxima entrega</th><th class="num esconde-cel">Hoje daria</th><th class="esconde-cel">Último</th><th></th></tr></thead><tbody>
      ${rs.map((r, k) => `<tr${r.ativo ? '' : ' style="opacity:.55"'}><td><b>${esc(r.clients?.name || '—')}</b>${r.nome ? `<br><small>${esc(r.nome)}</small>` : ''}<br><small style="color:var(--muted)">${r.itens.length} ${r.itens.length === 1 ? 'item' : 'itens'}${r.ativo ? '' : ' · <b>pausado</b>'}</small></td>
        <td>${freqTexto(r.a_cada_dias)}</td><td>${dataBR(r.proxima)}<br><small style="color:var(--muted)">gera em ${dataBR(somaDias(r.proxima, -r.antecedencia))}</small></td>
        <td class="num esconde-cel">${brl(estimar(r))}</td><td class="esconde-cel">${r.ultima_quote ? `<a href="#/orcamento/${r.ultima_quote}">nº ${esc(r.ultimo_numero)}</a><br><small style="color:var(--muted)">${quandoBR(r.ultima_geracao)}</small>` : '—'}</td>
        <td style="white-space:nowrap"><button class="btn mini txt" data-ger="${k}" title="Gerar o orçamento agora">▶ Gerar agora</button><button class="btn mini" data-ed="${k}" title="Editar">✏️</button><button class="btn mini perigo" data-x="${k}" title="Apagar">🗑</button></td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Nenhum pedido recorrente ainda.</td></tr>'}</tbody></table></div>`;
    $$('[data-ger]').forEach((b) => (b.onclick = async () => { const r = rs[b.dataset.ger]; if (!await confirmar(`Gerar agora o orçamento de ${r.clients?.name || ''}?\nA próxima entrega passa a contar a partir de hoje.`, '▶ Gerar')) return; try { const n = await ok(sb.rpc('recorrentes_gerar', { p_id: r.id })); aviso(n ? 'Orçamento gerado em rascunho.' : 'Nada gerado: confira se os produtos ainda estão ativos.', !n); desenhar(); } catch (e) { falhou(e); } }));
    $$('[data-ed]').forEach((b) => (b.onclick = async () => { const r = rs[b.dataset.ed]; const v = await dialogoRecorrente({ ...r, cliente: r.clients?.name }, pm); if (!v) return; try { await ok(sb.from('pedidos_recorrentes').update(v).eq('id', r.id)); aviso('Pedido recorrente salvo.'); desenhar(); } catch (e) { falhou(e); } }));
    $$('[data-x]').forEach((b) => (b.onclick = async () => { const r = rs[b.dataset.x]; if (!await confirmar(`Apagar o pedido recorrente de ${r.clients?.name || ''}?\nOs orçamentos já gerados continuam.`, '🗑 Apagar')) return; try { await ok(sb.from('pedidos_recorrentes').delete().eq('id', r.id)); desenhar(); } catch (e) { falhou(e); } }));
  };
  desenhar().catch(falhou);
}
// ---------- Clientes sumidos (script 57, pedido do dono em 14/12/2026) ----------
// De quantos em quantos dias cada cliente costuma comprar e quem passou do costume. "Repetir última compra" abre um
// orçamento novo com os itens da última venda do cliente (o vendedor confere e salva).
// Clientes › Prospecção (script 78): empresas ativas da base da Receita num raio de até 400 km de Barreiras, importadas todo mês
// pelo workflow "Prospecção (Receita)". O vendedor trabalha a fila: Novo → Contatado → Interessado → Orçamento → Cliente.
const PORTE_PROSP = { MEI: 'MEI', ME: 'ME', EPP: 'EPP', DEMAIS: 'Demais portes' };
const ETAPAS_PROSP = { novo: ['Na fila', 'aberto'], contatado: ['Contatado', 'devolvida'], interessado: ['Interessado', 'recebido'], orcamento: ['Orçamento', 'recebido'], cliente: ['Cliente', 'recebido'], perdido: ['Sem interesse', 'vencido'], sem_resposta: ['Sem resposta', 'vencido'], nao_contatar: ['Não contatar', 'vencido'], removida: ['Removida', 'vencido'] };
const RESULTADOS_PROSP = [['nao_atendeu', '📵 Não atendeu / não respondeu', 3], ['contatado', '💬 Conversei, vou retornar', 7], ['interessado', '👍 Interessado', 2], ['orcamento', '🧾 Pediu orçamento', 1], ['cliente', '🎉 Virou cliente', 0], ['perdido', '👎 Não tem interesse', 0], ['nao_contatar', '🚫 Pediu para não contatar', 0], ['novo', '↩️ Voltar para a fila', 0], ['removida', '🗑️ Removida da lista', 0]];
const zapProsp = (f) => { const d = soDig(f); return d.length === 11 && d[2] === '9' ? 'https://wa.me/55' + d : ''; };
// Nome para mensagem: o fantasia (ou a razão sem LTDA/ME), com maiúsculas só no começo das palavras. Igual ao da função prospeccao-email.
function nomeProsp(e) {
  const ps = String(e.fantasia || e.razao || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  while (ps.length > 1 && /^(LTDA|ME|EPP|EIRELI|S\/?A|SS|MEI|SLU)\.?$/i.test(ps[ps.length - 1])) ps.pop();
  return ps.map((p, i) => { const l = p.toLocaleLowerCase('pt-BR'); if (i > 0 && ['de', 'da', 'do', 'das', 'dos', 'e', 'em'].includes(l)) return l; if (/^[A-Z0-9&]{2,4}$/.test(p) && !/[AEIOU]/.test(p)) return p; return l.charAt(0).toLocaleUpperCase('pt-BR') + l.slice(1); }).join(' ') || 'sua empresa';
}
// Mensagem de WhatsApp (texto aprovado pelo dono em 17/12): depois do e-mail, cita a proposta enviada; antes, apresenta a parceria.
function textoZapProsp(e, jaMandouEmail) {
  const n = nomeProsp(e);
  return jaMandouEmail
    ? `Olá, tudo bem? Aqui é da *HIGIVARO*, distribuidora de produtos de limpeza e higiene de Barreiras-BA.\n\nEnviamos para o e-mail da *${n}* uma proposta de parceria comercial, com a nossa apresentação em anexo. Conseguiram ver?\n\nTrabalhamos com mais de 1.500 itens, preço de atacado a partir de 6 unidades do mesmo item e entrega em Barreiras e região.\n\nSe quiserem, me passem os produtos que vocês mais usam que preparo um orçamento sem compromisso. 😊\n\nCatálogo: https://higivarooficial.github.io/catalogo.html`
    : `Olá, tudo bem? Aqui é da *HIGIVARO*, distribuidora de produtos de limpeza e higiene de Barreiras-BA. Gostaríamos de propor uma parceria comercial com a *${n}*: preço de atacado a partir de 6 unidades, entrega em Barreiras e região e reposição programada todo mês. Posso enviar nossa apresentação por aqui?`;
}
async function abrirZapProsp(e, fone) {
  const janela = window.open('', '_blank'); // abre já no toque (o celular bloqueia janela aberta depois de esperar o banco)
  let mandou = false;
  try { const h = await ok(sb.from('prospeccao_historico').select('id').eq('cnpj', e.cnpj).eq('resultado', 'email').limit(1)); mandou = h.length > 0; } catch { /* sem histórico: usa a apresentação */ }
  const url = zapProsp(fone) + '?text=' + encodeURIComponent(textoZapProsp(e, mandou));
  if (janela) janela.location.href = url; else location.href = url;
}
// Filtro de várias escolhas (lista com caixinhas). Vazio = todos. Ao mudar, chama aoMudar (com uma pequena espera para marcar vários).
function multiSel(id, todos, varios, opcoes, marcados = [], busca = false) {
  return `<details class="multi" id="${id}" data-todos="${esc(todos)}" data-varios="${esc(varios)}"><summary>${esc(todos)}</summary><div class="multi-op">
    ${busca ? '<input class="multi-busca" placeholder="Procurar…">' : ''}<div class="multi-lista">${opcoes.map(([v, t]) => `<label class="chk"><input type="checkbox" value="${esc(v)}"${marcados.includes(v) ? ' checked' : ''}> ${t}</label>`).join('')}</div>
    <div class="multi-rodape"><button type="button" class="btn mini" data-limpa>Limpar</button><button type="button" class="btn mini pri" data-fecha>OK</button></div></div></details>`;
}
const multiValores = (id) => $$(`#${id} .multi-lista input:checked`).map((i) => i.value);
function multiLigar(id, aoMudar) {
  const d = $('#' + id); if (!d) return;
  const resumo = () => { const v = $$('.multi-lista input:checked', d); d.querySelector('summary').textContent = !v.length ? d.dataset.todos : v.length === 1 ? v[0].parentElement.textContent.trim().split(' · ')[0] : v.length + ' ' + d.dataset.varios; d.classList.toggle('ativo', v.length > 0); };
  let t; const mudou = () => { resumo(); clearTimeout(t); t = setTimeout(aoMudar, 500); };
  d.onchange = (e) => { if (e.target.type === 'checkbox') mudou(); };
  d.querySelector('[data-limpa]').onclick = () => { $$('.multi-lista input', d).forEach((i) => (i.checked = false)); mudou(); };
  d.querySelector('[data-fecha]').onclick = () => d.removeAttribute('open');
  const b = d.querySelector('.multi-busca'); if (b) b.oninput = () => { const q = semAcento(b.value).trim(); $$('.multi-lista label', d).forEach((l) => (l.hidden = q && !semAcento(l.textContent).includes(q))); };
  d.ontoggle = () => { if (d.open) $$('details.multi[open]').forEach((o) => o !== d && o.removeAttribute('open')); };
  resumo();
}
document.addEventListener('click', (e) => { if (!e.target.closest('details.multi')) $$('details.multi[open]').forEach((o) => o.removeAttribute('open')); });
const ETAPAS_FILTRO = [['fila', 'Na fila (ainda não contatadas)'], ['retorno', 'Retornar hoje e atrasados'], ['contatado', 'Contatadas'], ['interessado', 'Interessadas'], ['orcamento', 'Com orçamento'], ['cliente', 'Viraram cliente'], ['sem_resposta', 'Sem resposta (voltam em 90 dias)'], ['perdido', 'Sem interesse'], ['nao_contatar', 'Não contatar']];
const PORTES_FILTRO = [['MEI', 'MEI'], ['ME', 'Microempresa (ME)'], ['EPP', 'Pequeno porte (EPP)'], ['DEMAIS', 'Médias e grandes']];
async function telaProspeccao(sub) {
  const rem = sub === '/removidas';
  app.innerHTML = `${secao('clientes', rem ? '#/clientes/prospeccao/removidas' : '#/clientes/prospeccao')}<div id="prResumo"><p class="vazio">Carregando…</p></div>
  <div class="linha pr-filtros">${multiSel('prEtapa', 'Todas as etapas', 'etapas', ETAPAS_FILTRO, ['fila'])}
  <select id="prKm"><option value="50">Até 50 km</option><option value="100">Até 100 km</option><option value="200">Até 200 km</option><option value="300">Até 300 km</option><option value="">Todo o raio (400 km)</option></select>
  <span id="prCidBox">${multiSel('prCid', 'Todas as cidades', 'cidades', [], [], true)}</span><span id="prRamoBox">${multiSel('prRamo', 'Todos os ramos', 'ramos', [])}</span>
  ${multiSel('prPorte', 'Todos os portes', 'portes', PORTES_FILTRO)}</div>
  <div class="linha pr-filtros"><input id="prBusca" placeholder="Buscar por nome, CNPJ ou bairro"><label class="chk"><input type="checkbox" id="prNova"> Só empresas novas</label><label class="chk"><input type="checkbox" id="prFone" checked> Só com telefone</label></div>
  <div id="prLista"></div>`;
  if (rem) { ['#prEtapa', '#prCidBox', '#prRamoBox'].forEach((s) => ($(s).hidden = true)); $('#prNova').closest('label').hidden = true; $('#prFone').checked = false; $('#prKm').value = '';
    $('#prResumo').innerHTML = '<p class="dica" style="margin-top:0">Empresas que você tirou da lista de prospecção. Elas não voltam sozinhas, nem quando a base da Receita é atualizada. Para trazer uma de volta, toque em <b>↩️ Voltar para a fila</b>.</p>'; }
  let resumo = null;
  const carregarResumo = async () => {
    if (rem) return;
    try { resumo = await ok(sb.rpc('prospeccao_resumo', { p_km: Number($('#prKm').value) || null })); } catch (e) { $('#prResumo').innerHTML = `<p class="vazio">${esc(e.message || e)}</p>`; return; }
    const et = resumo.etapas || {}, cfg = resumo.config || {};
    $('#prResumo').innerHTML = `<p class="dica" style="margin-top:0">${cfg.base ? `Empresas <b>ativas</b> da base da Receita de <b>${esc(String(cfg.base).split('-').reverse().join('/'))}</b> (importada em ${new Date(cfg.importado_em).toLocaleDateString('pt-BR')}), num raio de ${cfg.raio_km || 400} km de Barreiras, MEI incluído, só dos ramos que compram limpeza (prioridade 1 e 2) e transporte. Todo mês entram as novas; quem não foi atendido continua na fila; 3 tentativas sem resposta e a empresa volta para a fila em 90 dias.` : 'A primeira importação da base da Receita ainda não rodou (ela roda sozinha todo mês, ou à mão no GitHub: Actions › Prospecção (Receita)).'}${et.removida ? ` <a href="#/clientes/prospeccao/removidas">🗑️ ${et.removida} removida(s)</a>` : ''}</p>
    <div class="grade pr-cartoes"><div class="kpi"><small>Na fila</small><strong>${(et.novo || 0).toLocaleString('pt-BR')}</strong><small>${resumo.novas ? '🆕 ' + resumo.novas.toLocaleString('pt-BR') + ' empresas novas' : '&nbsp;'}</small></div>
    <div class="kpi clica" data-f="retorno"><small>Retornar hoje</small><strong>${resumo.retorno_hoje}</strong><small>${resumo.atrasados ? '⚠️ ' + resumo.atrasados + ' atrasado(s)' : 'nenhum atrasado'}</small></div>
    <div class="kpi clica" data-f="interessado"><small>Interessadas</small><strong>${et.interessado || 0}</strong><small>${et.orcamento || 0} com orçamento</small></div>
    <div class="kpi clica" data-f="cliente"><small>Viraram cliente</small><strong>${et.cliente || 0}</strong><small>${resumo.contatos_mes} contato(s) no mês</small></div></div>`;
    $$('#prResumo [data-f]').forEach((c) => (c.onclick = () => { $$('#prEtapa .multi-lista input').forEach((i) => (i.checked = i.value === c.dataset.f)); multiLigar('prEtapa', buscar); buscar(); }));
    const cidSel = multiValores('prCid'), ramoSel = multiValores('prRamo');
    $('#prCidBox').innerHTML = multiSel('prCid', 'Todas as cidades', 'cidades', (resumo.cidades || []).map((c) => [c.cidade + '|' + c.uf, `${esc(c.cidade)}-${esc(c.uf)} · ${c.km} km · ${c.n.toLocaleString('pt-BR')}`]), cidSel, true);
    $('#prRamoBox').innerHTML = multiSel('prRamo', 'Todos os ramos', 'ramos', (resumo.ramos || []).map((r) => [r.ramo, `${r.prioridade === 1 ? '⭐ ' : ''}${esc(r.ramo)} · ${r.n.toLocaleString('pt-BR')}`]), ramoSel);
    multiLigar('prCid', buscar); multiLigar('prRamo', buscar);
  };
  let pagina = 0, lista = [];
  const consulta = () => {
    const ets = rem ? ['removida'] : multiValores('prEtapa'), km = Number($('#prKm').value) || null, cids = multiValores('prCid'), ramos = multiValores('prRamo'), portes = multiValores('prPorte');
    const aspas = (v) => '"' + String(v).replace(/"/g, '') + '"';
    let q = sb.from('prospeccao_empresas').select('*', { count: 'exact' });
    if (!ets.length) q = q.neq('etapa', 'removida');
    else q = q.or(ets.map((et) => et === 'fila' ? 'and(etapa.eq.novo,ativa.is.true)' : et === 'retorno' ? `and(proximo_contato.lte.${hoje()},etapa.in.(contatado,interessado,orcamento))` : 'etapa.eq.' + et).join(','));
    if (km) q = q.lte('km', km);
    if (cids.length) { const porUf = {}; cids.forEach((c) => { const [cid, uf] = c.split('|'); (porUf[uf] = porUf[uf] || []).push(cid); }); q = q.or(Object.entries(porUf).map(([uf, cs]) => `and(uf.eq.${uf},cidade.in.(${cs.map(aspas).join(',')}))`).join(',')); }
    if (ramos.length) q = q.in('ramo', ramos);
    if (portes.length) q = q.or(portes.map((p) => p === 'MEI' ? 'mei.is.true' : `and(porte.eq.${p},mei.is.false)`).join(','));
    if ($('#prNova').checked) q = q.eq('nova', true);
    if ($('#prFone').checked) q = q.not('fone1', 'is', null);
    const t = $('#prBusca').value.replace(/[,()%*\\]/g, ' ').trim();
    if (t) { const d = soDig(t); q = d.length >= 5 && d.length === t.replace(/[\s./-]/g, '').length ? q.like('cnpj', d + '%') : q.or(`fantasia.ilike.*${t}*,razao.ilike.*${t}*,bairro.ilike.*${t}*`); }
    if (ets.length === 1 && ets[0] === 'retorno') q = q.order('proximo_contato').order('km');
    else if (ets.includes('fila')) q = q.order('km').order('prioridade').order('nova', { ascending: false }).order('cnpj');
    else q = q.order('etapa_em', { ascending: false, nullsFirst: false }).order('cnpj');
    return q.range(pagina * 50, pagina * 50 + 49);
  };
  const cartao = (e, k) => {
    const nome = e.fantasia || e.razao || 'Sem nome', [rot, cls] = ETAPAS_PROSP[e.etapa] || [e.etapa, ''], fones = [e.fone1, e.fone2].filter(Boolean);
    const end = [e.logradouro && [e.logradouro, e.numero].filter(Boolean).join(', '), e.complemento, e.bairro].filter(Boolean).join(' · ');
    const atras = e.proximo_contato && e.proximo_contato < hoje() && ['contatado', 'interessado', 'orcamento'].includes(e.etapa);
    const meses = Math.floor((new Date(hoje()) - new Date(e.entrou_em)) / 2592e6);
    return `<div class="card pr-emp"><div class="pr-topo"><div><b>${esc(nome)}</b>${e.nova ? ' <span class="selo aberto">🆕 nova</span>' : ''}${e.prioridade === 1 ? ' <span title="ramo que mais compra limpeza">⭐</span>' : ''}
      ${e.fantasia && e.razao && e.razao !== e.fantasia ? `<small style="color:var(--muted)">${esc(e.razao)}</small>` : ''}
      <small>${esc(e.ramo || '')}${e.cnae_desc ? ' · ' + esc(e.cnae_desc) : ''}</small></div><span class="selo ${cls}">${rot}${e.tentativas ? ' · ' + e.tentativas + 'ª tentativa' : ''}</span></div>
      <small>📍 ${esc(e.cidade)}-${esc(e.uf)} · ${e.km} km${end ? ' · ' + esc(end) : ''}${e.ativa ? '' : ' · <b>não aparece mais ativa na Receita</b>'}</small>
      <small style="color:var(--muted)">${[e.mei ? 'MEI' : PORTE_PROSP[e.porte], e.abertura && 'aberta em ' + dataBR(e.abertura), e.etapa === 'novo' && meses >= 1 && 'na fila há ' + meses + (meses === 1 ? ' mês' : ' meses')].filter(Boolean).join(' · ')}</small>
      ${e.proximo_contato && !['cliente', 'perdido', 'nao_contatar'].includes(e.etapa) ? `<small${atras ? ' style="color:var(--vermelho, #c0392b);font-weight:600"' : ''}>📅 ${e.etapa === 'sem_resposta' ? 'Volta para a fila em' : 'Retornar em'} ${dataBR(e.proximo_contato)}${atras ? ' (atrasado)' : ''}</small>` : ''}
      ${e.obs ? `<small>📝 ${esc(e.obs)}${e.responsavel ? ' — ' + esc(e.responsavel) : ''}</small>` : ''}
      <div class="acoes pr-acoes">${fones.map((f) => `<a class="btn" href="tel:${soDig(f)}">📞 ${esc(f)}</a>${zapProsp(f) ? `<button class="btn" data-zap="${k}" data-fone="${esc(f)}">WhatsApp</button>` : ''}`).join('')}${e.email ? `<button class="btn" data-mail="${k}">✉️ E-mail</button>` : ''}
        ${e.etapa === 'removida' ? `<button class="btn pri" data-volta="${k}">↩️ Voltar para a fila</button>` : `<button class="btn pri" data-reg="${k}">📝 Registrar contato</button>${e.client_id ? '' : pode('orcamentos') ? `<button class="btn" data-cli="${k}">➕ Cadastrar e orçar</button>` : ''}`}<button class="btn" data-hist="${k}">Histórico</button>${e.etapa === 'removida' ? '' : `<button class="btn perigo" data-rem="${k}">🗑️ Remover da lista</button>`}</div></div>`;
  };
  const desenhar = (total) => {
    $('#prLista').innerHTML = `<p class="dica">${total.toLocaleString('pt-BR')} empresa(s)${total > lista.length ? ' · mostrando ' + lista.length : ''}</p>${lista.map(cartao).join('') || '<p class="vazio">Nenhuma empresa com esses filtros.</p>'}${total > lista.length ? '<div class="acoes"><button class="btn" id="prMais">Mostrar mais 50</button></div>' : ''}`;
    if ($('#prMais')) $('#prMais').onclick = async () => { pagina++; try { const r = await consulta(); if (r.error) throw r.error; lista = lista.concat(r.data || []); desenhar(r.count ?? total); } catch (e) { falhou(e); } };
    $$('[data-reg]').forEach((b) => (b.onclick = () => registrarProsp(lista[b.dataset.reg], () => { carregarResumo(); buscar(true); }).catch(falhou)));
    $$('[data-cli]').forEach((b) => (b.onclick = () => clienteDaProsp(lista[b.dataset.cli]).catch(falhou)));
    $$('[data-hist]').forEach((b) => (b.onclick = () => historicoProsp(lista[b.dataset.hist]).catch(falhou)));
    $$('[data-zap]').forEach((b) => (b.onclick = () => abrirZapProsp(lista[b.dataset.zap], b.dataset.fone).catch(falhou)));
    $$('[data-mail]').forEach((b) => (b.onclick = () => emailProsp(lista[b.dataset.mail], () => { carregarResumo(); buscar(true); }).catch(falhou)));
    $$('[data-rem]').forEach((b) => (b.onclick = () => removerProsp(lista[b.dataset.rem], () => { carregarResumo(); buscar(true); }).catch(falhou)));
    $$('[data-volta]').forEach((b) => (b.onclick = async () => { try { await ok(sb.rpc('prospeccao_registrar', { p_cnpj: lista[b.dataset.volta].cnpj, p_resultado: 'novo', p_nota: null, p_proximo: null })); aviso('A empresa voltou para a fila.'); buscar(true); } catch (e) { falhou(e); } }));
  };
  const buscar = async (manter) => {
    const y = window.scrollY; pagina = 0;
    if (!manter) $('#prLista').innerHTML = '<p class="vazio">Buscando…</p>';
    try { const r = await consulta(); if (r.error) throw r.error; lista = r.data || []; desenhar(r.count ?? lista.length); if (manter) window.scrollTo(0, y); } catch (e) { $('#prLista').innerHTML = `<p class="vazio">${esc(e.message || e)}</p>`; }
  };
  let tb; $('#prBusca').oninput = () => { clearTimeout(tb); tb = setTimeout(() => buscar(), 300); };
  ['#prNova', '#prFone'].forEach((s) => ($(s).onchange = () => buscar()));
  multiLigar('prEtapa', buscar); multiLigar('prPorte', buscar);
  $('#prKm').onchange = () => { carregarResumo(); buscar(); };
  await carregarResumo(); buscar();
}
// E-mail de apresentação e parceria: o texto e o envio ficam na função prospeccao-email (Gmail da HIGIVARO).
async function emailProsp(e, depois) {
  aviso('Preparando o e-mail…');
  const { data: p, error } = await sb.functions.invoke('prospeccao-email', { body: { acao: 'previa', cnpj: e.cnpj } });
  if (error || !p?.ok) throw new Error(p?.motivo || error?.message || 'Não consegui preparar o e-mail.');
  const corpo = `<h2 style="margin-top:0">Enviar e-mail de apresentação?</h2>
    <p style="margin-top:0"><b>${esc(p.nome)}</b><br><small>Para: ${esc(p.para || '—')}</small></p>
    ${p.pode ? '' : `<p class="dica" style="margin:0 0 10px;color:var(--red)">${esc(p.motivo || 'Não dá para enviar.')}</p>`}
    ${p.pode && p.aviso ? `<p class="dica" style="margin:0 0 10px">⚠️ ${esc(p.aviso)}</p>` : ''}
    <div class="pr-mail"><b>${esc(p.assunto)}</b><div>${esc(p.texto)}</div></div>
    <p class="dica" style="margin:8px 0 0">Vai pelo Gmail da HIGIVARO, com a <a href="materiais/Apresentacao-HIGIVARO.pdf" target="_blank" rel="noopener">apresentação em PDF</a> anexada, e as respostas chegam lá. Depois do envio a empresa fica como <b>Contatado</b>, com retorno em 7 dias. Hoje já foram ${p.enviados_hoje} e-mail(s).</p>`;
  let enviado = null;
  let fundo, enviando = false;
  const enviar = async () => {
    if (enviando) return; enviando = true; const bOk = $('#dOk', fundo);
    {
      fundo.onclick = null; bOk.disabled = true; bOk.textContent = 'Enviando…'; const bC = $('#dCancela', fundo); if (bC) bC.disabled = true;
      const { data: x, error: e2 } = await sb.functions.invoke('prospeccao-email', { body: { acao: 'enviar', cnpj: e.cnpj } });
      const dlg = $('.dialogo', fundo);
      if (e2 || !x?.ok) {
        dlg.innerHTML = `<h2 style="margin-top:0">❌ O e-mail não foi enviado</h2><p>${esc(x?.motivo || e2?.message || 'Tente de novo.')}</p><div class="acoes"><button class="btn pri" id="dFim">OK</button></div>`;
      } else {
        enviado = x;
        dlg.innerHTML = `<h2 style="margin-top:0">✅ E-mail enviado</h2><p><b>${esc(p.nome)}</b><br><small>Para: ${esc(x.para)}</small></p>
          <p>Foi com a apresentação em PDF anexada. A empresa ficou como <b>Contatado</b> e o retorno está marcado para <b>${dataBR(x.proximo)}</b>.</p>${x.aviso ? `<p class="dica">${esc(x.aviso)}</p>` : ''}
          <div class="acoes"><button class="btn pri" id="dFim">OK</button></div>`;
      }
      $('#dFim', dlg).onclick = () => fundo._fechar();
    }
  };
  // ler() devolve undefined para a janela continuar aberta durante o envio e mostrar a confirmação até o OK.
  await dialogo(corpo, p.pode ? '✉️ Enviar agora' : 'Fechar', () => { if (!p.pode) return true; enviar(); return undefined; }, () => {
    fundo = $('.fundo-dialogo:last-child'); if (!p.pode) $('#dCancela', fundo)?.remove();
  });
  if (enviado) depois();
}
async function removerProsp(e, depois) {
  const r = await dialogo(`<h2 style="margin-top:0">Remover da lista</h2><p><b>${esc(e.fantasia || e.razao || '')}</b><br><small>${esc(e.cidade)}-${esc(e.uf)}</small></p>
    <label>Por quê?</label><select id="prMot"><option>Não compra produto de limpeza</option><option>Empresa fechada ou mudou de ramo</option><option>Telefone errado ou inexistente</option><option>Já é atendida por outra empresa do grupo</option><option>Duplicada</option><option>Outro motivo</option></select>
    <label>Anotação <small>(opcional)</small></label><textarea id="prMotTxt" rows="2"></textarea>
    <p class="dica" style="margin:6px 0 0">Ela vai para <b>Removidas da prospecção</b> e não volta sozinha. Dá para trazer de volta lá.</p>`, 'Remover',
    () => [$('#prMot').value, $('#prMotTxt').value.trim()].filter(Boolean).join(' — '));
  if (!r) return;
  await ok(sb.rpc('prospeccao_registrar', { p_cnpj: e.cnpj, p_resultado: 'removida', p_nota: r, p_proximo: null }));
  aviso('Removida da lista.');
  depois();
}
async function registrarProsp(e, depois) {
  const mais = (d) => { const x = new Date(hoje() + 'T12:00:00'); x.setDate(x.getDate() + d); return x.toISOString().slice(0, 10); };
  const r = await dialogo(`<h2 style="margin-top:0">Registrar contato</h2><p><b>${esc(e.fantasia || e.razao || '')}</b><br><small>${esc(e.cidade)}-${esc(e.uf)} · ${ETAPAS_PROSP[e.etapa]?.[0] || ''}${e.tentativas ? ' · ' + e.tentativas + ' tentativa(s) sem resposta' : ''}</small></p>
    <label>Como foi?</label><div class="pr-res">${RESULTADOS_PROSP.filter(([v]) => v !== 'removida' && (v !== 'novo' || e.etapa !== 'novo')).map(([v, t, d]) => `<label class="chk"><input type="radio" name="prRes" value="${v}" data-d="${d}"> ${t}</label>`).join('')}</div>
    <div id="prProxBox"><label>Próximo contato</label><input type="date" id="prProx"></div>
    <label>Anotação <small>(o que conversou, com quem falar, o que compram)</small></label><textarea id="prNota" rows="3">${esc(e.obs || '')}</textarea>
    <p class="dica" style="margin:6px 0 0">Na 3ª vez sem resposta a empresa vai para "Sem resposta" e volta para a fila sozinha em 90 dias.</p>`, 'Salvar',
    () => { const v = $('input[name="prRes"]:checked')?.value; if (!v) { aviso('Escolha como foi o contato.', true); return undefined; } return { v, prox: $('#prProx').value || null, nota: $('#prNota').value }; },
    () => { $$('input[name="prRes"]').forEach((i) => (i.onchange = () => { const d = Number(i.dataset.d); $('#prProxBox').hidden = !d; $('#prProx').value = d ? mais(d) : ''; })); $('#prProxBox').hidden = true; });
  if (!r) return;
  const res = await ok(sb.rpc('prospeccao_registrar', { p_cnpj: e.cnpj, p_resultado: r.v, p_nota: r.nota, p_proximo: r.prox }));
  aviso(res.etapa === 'sem_resposta' ? '3 tentativas sem resposta: volta para a fila em 90 dias.' : 'Contato registrado.');
  if (r.v === 'orcamento' && !e.client_id && pode('orcamentos') && await confirmar('Cadastrar a empresa como cliente e abrir o orçamento agora?')) return clienteDaProsp(e);
  depois();
}
async function clienteDaProsp(e) {
  const end = [[e.logradouro, e.numero].filter(Boolean).join(', '), e.complemento, e.bairro, e.cidade && e.cidade + '-' + e.uf, e.cep && 'CEP ' + e.cep].filter(Boolean).join(', ');
  const cli = await salvarCliente(null, { name: String(e.razao || e.fantasia || '').toUpperCase(), doc: formatarDoc(e.cnpj), phone: e.fone1 || null, email: e.email || null, address: end || null, notes: e.fantasia && e.razao !== e.fantasia ? 'Nome fantasia: ' + e.fantasia : null });
  await ok(sb.rpc('prospeccao_registrar', { p_cnpj: e.cnpj, p_resultado: 'orcamento', p_nota: null, p_proximo: null, p_client: cli.id }));
  aviso('Cliente ' + cli.code + ' cadastrado.');
  location.hash = '#/orcamento/novo?cliente=' + cli.code;
}
async function historicoProsp(e) {
  const hs = await ok(sb.from('prospeccao_historico').select('*').eq('cnpj', e.cnpj).order('feito_em', { ascending: false }).limit(50));
  const rot = { ...Object.fromEntries(RESULTADOS_PROSP.map(([v, t]) => [v, t])), email: '✉️ E-mail de apresentação' };
  await dialogo(`<h2 style="margin-top:0">Histórico</h2><p><b>${esc(e.fantasia || e.razao || '')}</b></p>${hs.length ? `<div class="tabela"><table><tbody>${hs.map((h) => `<tr><td style="white-space:nowrap"><small>${new Date(h.feito_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</small></td><td>${esc(rot[h.resultado] || h.resultado)}${h.nota ? `<br><small>${esc(h.nota)}</small>` : ''}<br><small style="color:var(--muted)">${esc(h.feito_por || '')}${h.proximo ? ' · retorno ' + dataBR(h.proximo) : ''}</small></td></tr>`).join('')}</tbody></table></div>` : '<p class="vazio">Nenhum contato registrado ainda.</p>'}`, 'Fechar', null, () => { const b = $('.fundo-dialogo:last-child #dCancela'); if (b) b.remove(); });
}
const SIT_RECOMPRA = { sumido: ['👋 Sumido', 'vencido'], atencao: ['⏳ Passou do dia', 'devolvida'], em_dia: ['✅ Em dia', 'recebido'], novo: ['🆕 Comprou 1 vez', 'aberto'] };
async function telaRecompra() {
  app.innerHTML = `${secao('vendas', '#/vendas/recompra')}
  <p class="dica" style="margin-top:0">Pelas vendas confirmadas, o sistema calcula de quantos em quantos dias cada cliente costuma comprar. <b>Sumido</b> = passou 1,5 vez esse intervalo sem comprar (ou comprou uma vez só e já faz 30 dias). Quem tem acesso a Vendas recebe o aviso no celular, uma vez por cliente.</p>
  <div class="linha"><input id="busca" placeholder="Buscar cliente (nome, código ou CPF/CNPJ)"><select id="sit" style="flex:0 1 240px"><option value="falta">Sumidos e passou do dia</option><option value="sumido">Só os sumidos</option><option value="">Todos os clientes</option></select></div>
  <div id="recResumo" class="rec-resumo"></div><div id="rec"><p class="vazio">Calculando…</p></div>`;
  let lista;
  try { lista = await ok(sb.rpc('clientes_recompra')); } catch (e) { $('#rec').innerHTML = `<p class="vazio">${esc(e.message || e)}</p>`; return; }
  $('#recResumo').innerHTML = Object.entries(SIT_RECOMPRA).map(([k, [r, cls]]) => `<span class="selo ${cls}">${r} · <b>${lista.filter((c) => c.situacao === k).length}</b></span>`).join(' ');
  const desenhar = () => {
    const t = semAcento($('#busca').value).trim(), s = $('#sit').value;
    const ls = lista.filter((c) => (s === 'falta' ? ['sumido', 'atencao'].includes(c.situacao) : !s || c.situacao === s) && (!t || semAcento(`${c.nome} ${c.code || ''} ${soDig(c.doc)}`).includes(t)));
    $('#rec').innerHTML = `<div class="tabela"><table><thead><tr><th>Cliente</th><th>Última compra</th><th class="esconde-cel">Costuma comprar</th><th class="num esconde-cel">Compras</th><th>Situação</th><th></th></tr></thead><tbody>
      ${ls.map((c, k) => `<tr><td><b>${esc(c.nome)}</b>${c.code ? ` <small style="color:var(--muted)">cód. ${c.code}</small>` : ''}${c.fone ? `<br><a href="tel:${soDig(c.fone)}">📞 ${esc(c.fone)}</a>` : ''}${c.produtos?.length ? `<br><small style="color:var(--muted)">Mais leva: ${esc(c.produtos.join(', '))}</small>` : ''}</td>
        <td>${dataBR(c.ultima)}<br><small>há ${c.dias_sem} ${c.dias_sem === 1 ? 'dia' : 'dias'}</small></td>
        <td class="esconde-cel">${c.intervalo ? `a cada ${c.intervalo} dias<br><small>previsto ${dataBR(c.previsto)}</small>` : '<small>comprou 1 vez</small>'}</td>
        <td class="num esconde-cel">${c.compras}<br><small>${brl(c.total)}</small></td>
        <td><span class="selo ${SIT_RECOMPRA[c.situacao]?.[1] || ''}">${SIT_RECOMPRA[c.situacao]?.[0] || esc(c.situacao)}</span>${c.intervalo ? `<br><small class="so-cel" style="color:var(--muted)">costuma a cada ${c.intervalo} dias</small>` : ''}</td>
        <td>${pode('orcamentos') ? `<button class="btn" data-rep="${k}" title="Novo orçamento com os itens da última compra deste cliente">🔁 Repetir última compra</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="vazio">Nenhum cliente nesta situação. 👍</td></tr>'}
      </tbody></table></div>`;
    $$('[data-rep]').forEach((b) => (b.onclick = () => repetirUltimaCompra(ls[b.dataset.rep]).catch(falhou)));
  };
  let tb; $('#busca').oninput = () => { clearTimeout(tb); tb = setTimeout(desenhar, 200); }; $('#sit').onchange = desenhar; desenhar();
}
async function repetirUltimaCompra(c) {
  let q = sb.from('sales').select('id,number,discount_percent,freight_type,payment_method,observations').eq('status', 'confirmada').eq('bonificacao', false);
  q = c.code ? q.eq('client_code', c.code) : soDig(c.doc) ? q.eq('client_doc', c.doc) : q.eq('client_name', c.nome);
  const v = (await ok(q.order('date', { ascending: false }).order('created_at', { ascending: false }).limit(1)))[0];
  if (!v) return aviso('Não achei a última venda deste cliente.', true);
  const itens = await ok(sb.from('sale_items').select('product_id,code,description,brand,unit,quantity,unit_price').eq('sale_id', v.id).order('description'));
  S.clonar = { itens: itens.map((i) => ({ ...i, quantity: Number(i.quantity), unit_price: Number(i.unit_price) })), origem: v.number, desconto: v.discount_percent, frete: v.freight_type, pagto: v.payment_method, obs: '' };
  location.hash = '#/orcamento/novo' + (c.code ? '?cliente=' + c.code : '');
}

// ---------- Contratos e atas das licitações ganhas (script 58, pedido do dono em 14/12/2026) ----------
// Ata/contrato com os itens ganhos (quantidade e preço registrados), os empenhos do órgão com o prazo de entrega e o saldo
// de cada item. O empenho vira orçamento (cliente = órgão, preço do contrato) e segue o caminho normal de venda e NF-e.
const HGV_CNPJ = '69959700000104';
const somaItensCt = (ct) => (ct.contrato_itens || []).reduce((s, i) => s + Number(i.quantidade) * Number(i.preco), 0);
function usoContrato(ct, fat = {}) {
  const preco = Object.fromEntries((ct.contrato_itens || []).map((i) => [i.id, Number(i.preco)]));
  const faturado = (ct.contrato_itens || []).reduce((s, i) => s + (fat[i.id] || 0) * Number(i.preco), 0);
  let empenhado = 0, entregue = 0;
  for (const e of ct.empenhos || []) {
    if (e.situacao === 'cancelado') continue;
    const v = (e.empenho_itens || []).reduce((s, x) => s + Number(x.quantidade) * (preco[x.contrato_item_id] || 0), 0);
    empenhado += v; if (e.situacao === 'entregue') entregue += v;
  }
  return { total: somaItensCt(ct), empenhado, entregue, faturado };
}
const pncpDaLicitacao = (l) => { if (!l) return null; let m = String(l.link_pncp || '').match(/editais\/(\d{14})\/(\d{4})\/(\d+)/); if (m) return { cnpj: m[1], ano: m[2], seq: m[3] }; m = String(l.chave || '').match(/^(\d{14})-\d+-0*(\d+)\/(\d{4})$/); return m ? { cnpj: m[1], ano: m[3], seq: m[2] } : null; };
const textoVigencia = (fim) => { if (!fim) return 'sem data de fim'; const d = -diasAtraso(fim); return d < 0 ? `terminou em ${dataBR(fim)}` : d === 0 ? 'termina hoje' : `até ${dataBR(fim)} (${d === 1 ? 'falta 1 dia' : 'faltam ' + d + ' dias'})`; };
async function telaContratos() {
  app.innerHTML = `${secao('licitacoes', '#/licitacoes/contratos')}
  <div class="linha" style="align-items:flex-end"><div style="flex:0 1 200px"><label>Mostrar</label><select id="ctSit"><option value="vigente">Vigentes</option><option value="encerrado">Encerrados</option><option value="">Todos</option></select></div>
    <div style="flex:0 0 auto"><button class="btn pri" id="novoCt">+ Novo contrato ou ata</button></div></div><div id="cts"><p class="vazio">Carregando…</p></div>`;
  let cts = [], fat = {};
  const desenhar = () => {
    const s = $('#ctSit').value, ls = cts.filter((c) => !s || c.situacao === s);
    $('#cts').innerHTML = ls.map((c) => {
      const u = usoContrato(c, fat), pct = u.total ? Math.min(100, u.faturado / u.total * 100) : 0, pEmp = u.total ? u.empenhado / u.total * 100 : 0;
      const abertos = (c.empenhos || []).filter((e) => e.situacao === 'aberto').sort((a, b) => String(a.prazo || '9').localeCompare(String(b.prazo || '9')));
      const prox = abertos[0], atras = abertos.filter((e) => e.prazo && diasAtraso(e.prazo) > 0).length;
      const fimPerto = c.fim && c.situacao === 'vigente' && -diasAtraso(c.fim) <= 30;
      return `<a class="card ct-card" href="#/licitacoes/contrato/${c.id}"><div class="ct-topo"><div><b>${c.tipo === 'ata' ? 'Ata' : 'Contrato'}${c.numero ? ' nº ' + esc(c.numero) : ''}</b> · ${esc(c.orgao)}<br><small style="color:${fimPerto ? 'var(--red)' : 'var(--muted)'}">Vigência ${textoVigencia(c.fim)}${c.processo ? ' · processo ' + esc(c.processo) : ''}</small></div>
        <div class="ct-valor"><small>Saldo a faturar</small><strong>${brl(u.total - u.faturado)}</strong><small>de ${brl(u.total)}</small></div></div>
        <div class="mei-barra" title="${pct.toFixed(0)}% faturado (NF-e)"><span style="width:${pct}%;background:var(--azul)"></span></div>
        <small>${pct.toFixed(0)}% faturado com NF-e · ${pEmp.toFixed(0)}% empenhado${abertos.length ? ` · <b style="color:${atras ? 'var(--red)' : 'inherit'}">${abertos.length} ${abertos.length === 1 ? 'empenho' : 'empenhos'} a entregar${prox?.prazo ? ' · ' + textoPrazo(prox.prazo).replace('Vencida há', 'atrasado').replace('Vence hoje', 'entrega hoje').replace('Faltam', 'faltam') : ''}</b>` : ''}</small></a>`;
    }).join('') || `<p class="vazio card">${cts.length ? 'Nenhum contrato nesta situação.' : 'Nenhum contrato ou ata ainda. Quando ganhar uma licitação, clique em <b>+ Novo contrato ou ata</b>.'}</p>`;
  };
  const carregar = async () => {
    const [c1, sd] = await Promise.all([ok(sb.from('contratos').select('*,contrato_itens(id,quantidade,preco),empenhos(id,numero,prazo,situacao,empenho_itens(contrato_item_id,quantidade))').order('fim', { ascending: true, nullsFirst: false }).limit(500)), ok(sb.rpc('contrato_saldos', { p_contrato: null }))]);
    cts = c1; fat = Object.fromEntries((sd?.itens || []).map((x) => [x.id, Number(x.faturado)]));
    desenhar();
  };
  $('#ctSit').onchange = desenhar;
  $('#novoCt').onclick = () => dialogoContrato(null).then((id) => { if (id) location.hash = '#/licitacoes/contrato/' + id; }).catch(falhou);
  await carregar();
}
// Novo contrato ou edição: pode puxar órgão, processo e objeto de uma licitação marcada como interesse/participando.
async function dialogoContrato(ct) {
  ct = ct || { tipo: 'ata', prazo_entrega_dias: 10 };
  const lics = await ok(sb.from('licitacoes').select('id,orgao,orgao_cnpj,numero,objeto,municipio,uf,chave,link_pncp,status').in('status', ['interesse', 'participando']).order('encerramento_proposta', { ascending: false, nullsFirst: false }).limit(300));
  if (ct.licitacao_id && !lics.some((l) => l.id === ct.licitacao_id)) { const l = await ok(sb.from('licitacoes').select('id,orgao,orgao_cnpj,numero,objeto,municipio,uf,chave,link_pncp,status').eq('id', ct.licitacao_id).maybeSingle()); if (l) lics.unshift(l); }
  const r = await dialogo(`<h2 style="margin-top:0">${ct.id ? 'Editar' : 'Novo'} contrato ou ata</h2>
    <label>Licitação de origem</label><select id="cLic"><option value="">— nenhuma / preencher à mão —</option>${lics.map((l) => `<option value="${l.id}" ${l.id === ct.licitacao_id ? 'selected' : ''}>#${l.id} · ${esc(String(l.orgao || '').slice(0, 60))}${l.numero ? ' · ' + esc(l.numero) : ''}</option>`).join('')}</select>
    <div class="linha"><div style="flex:0 1 170px"><label>Tipo</label><select id="cTipo"><option value="ata" ${ct.tipo === 'ata' ? 'selected' : ''}>Ata de registro de preços</option><option value="contrato" ${ct.tipo === 'contrato' ? 'selected' : ''}>Contrato</option></select></div><div><label>Número</label><input id="cNum" value="${esc(ct.numero || '')}" placeholder="Ex.: 012/2026"></div></div>
    <label>Órgão *</label><input id="cOrg" value="${esc(ct.orgao || '')}">
    <div class="linha"><div><label>CNPJ do órgão</label><input id="cCnpj" value="${esc(ct.orgao_cnpj || '')}" inputmode="numeric"></div><div><label>Processo / pregão</label><input id="cProc" value="${esc(ct.processo || '')}"></div></div>
    <label>Objeto</label><textarea id="cObj" rows="2">${esc(ct.objeto || '')}</textarea>
    <div class="linha"><div><label>Início da vigência</label><input id="cIni" type="date" value="${esc(ct.inicio || '')}"></div><div><label>Fim da vigência</label><input id="cFim" type="date" value="${esc(ct.fim || '')}"></div><div style="flex:0 1 160px"><label>Prazo de entrega (dias)</label><input id="cPrazo" inputmode="numeric" value="${ct.prazo_entrega_dias ?? 10}"></div></div>
    <label>Observação</label><textarea id="cObs" rows="2" placeholder="Ex.: entregar no almoxarifado central, falar com…">${esc(ct.observacao || '')}</textarea>`, ct.id ? 'Salvar' : 'Criar', () => {
    const v = { licitacao_id: Number($('#cLic').value) || null, tipo: $('#cTipo').value, numero: $('#cNum').value.trim() || null, orgao: $('#cOrg').value.trim().toUpperCase(), orgao_cnpj: formatarDoc(soDig($('#cCnpj').value)) || null,
      processo: $('#cProc').value.trim() || null, objeto: $('#cObj').value.trim() || null, inicio: $('#cIni').value || null, fim: $('#cFim').value || null, prazo_entrega_dias: Math.max(0, Math.min(365, parseInt($('#cPrazo').value, 10) || 0)), observacao: $('#cObs').value.trim() || null };
    if (!v.orgao) { aviso('Informe o órgão.', true); return undefined; }
    if (v.inicio && v.fim && v.fim < v.inicio) { aviso('O fim da vigência está antes do início.', true); return undefined; }
    return v;
  }, () => {
    $('#cLic').onchange = () => {
      const l = lics.find((x) => String(x.id) === $('#cLic').value); if (!l) return;
      const p = pncpDaLicitacao(l);
      $('#cOrg').value = String(l.orgao || '').toUpperCase(); if (p || l.orgao_cnpj) $('#cCnpj').value = formatarDoc(soDig(l.orgao_cnpj || p.cnpj));
      if (l.numero) $('#cProc').value = l.numero; if (l.objeto && !$('#cObj').value.trim()) $('#cObj').value = String(l.objeto).slice(0, 500);
    };
  });
  if (!r) return null;
  if (ct.id) { await ok(sb.from('contratos').update(r).eq('id', ct.id)); aviso('Contrato salvo.'); return ct.id; }
  const n = await ok(sb.from('contratos').insert({ ...r, criado_por: S.perfil.full_name }).select('id').single());
  aviso('Contrato criado. Agora inclua os itens ganhos.'); return n.id;
}
async function telaContrato(id) {
  const ct = await ok(sb.from('contratos').select('*').eq('id', id).maybeSingle());
  if (!ct) { app.innerHTML = '<p class="vazio">Contrato não encontrado.</p>'; return; }
  const [itens, emps, lic, sd] = await Promise.all([
    ok(sb.from('contrato_itens').select('*,products(code,description,unit)').eq('contrato_id', id).order('id')),
    ok(sb.from('empenhos').select('*,empenho_itens(id,contrato_item_id,quantidade)').eq('contrato_id', id).order('data', { ascending: false }).order('id', { ascending: false })),
    ct.licitacao_id ? ok(sb.from('licitacoes').select('id,orgao,numero,chave,link_pncp,link_origem').eq('id', ct.licitacao_id).maybeSingle()) : null,
    ok(sb.rpc('contrato_saldos', { p_contrato: Number(id) })),
  ]);
  const fat = Object.fromEntries((sd?.itens || []).map((x) => [x.id, Number(x.faturado)])), nfs = sd?.nfs || [];
  const nfsDoEmp = (eid) => nfs.filter((n) => n.empenho_id === eid);
  const nomeNF = (n) => `NF-e ${n.numero}${n.serie > 1 ? '/' + n.serie : ''}`;
  const pn = pncpDaLicitacao(lic);
  const uso = {}; itens.forEach((i) => (uso[i.id] = { emp: 0, ent: 0 }));
  emps.forEach((e) => { if (e.situacao === 'cancelado') return; e.empenho_itens.forEach((x) => { const u = uso[x.contrato_item_id]; if (!u) return; u.emp += Number(x.quantidade); if (e.situacao === 'entregue') u.ent += Number(x.quantidade); }); });
  const precoIt = Object.fromEntries(itens.map((i) => [i.id, Number(i.preco)]));
  const valorEmp = (e) => e.empenho_itens.reduce((s, x) => s + Number(x.quantidade) * (precoIt[x.contrato_item_id] || 0), 0);
  const u = usoContrato({ contrato_itens: itens, empenhos: emps }, fat);
  const qtd = (n) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
  app.innerHTML = `${barraVoltar(`${ct.tipo === 'ata' ? 'Ata' : 'Contrato'}${ct.numero ? ' nº ' + esc(ct.numero) : ''} ${ct.situacao === 'encerrado' ? '<span class="selo devolvida">encerrado</span>' : ''}`, '#/licitacoes/contratos')}
  <div class="card"><b>${esc(ct.orgao)}</b>${ct.orgao_cnpj ? ` <small style="color:var(--muted)">CNPJ ${esc(ct.orgao_cnpj)}</small>` : ''}<br>
    <small>Vigência ${ct.inicio ? 'de ' + dataBR(ct.inicio) + ' ' : ''}${textoVigencia(ct.fim)} · entrega em ${ct.prazo_entrega_dias} ${ct.prazo_entrega_dias === 1 ? 'dia' : 'dias'} do empenho${ct.processo ? ' · processo ' + esc(ct.processo) : ''}${lic ? ` · <a href="#/licitacoes/acompanhando">licitação #${lic.id}</a>` : ''}</small>
    ${ct.objeto ? `<p style="margin:8px 0 0">${esc(ct.objeto)}</p>` : ''}${ct.observacao ? `<p class="dica" style="margin:8px 0 0">📝 ${esc(ct.observacao)}</p>` : ''}
    <div class="acoes"><button class="btn" id="ctEdit">✎ Editar</button><button class="btn" id="ctSit">${ct.situacao === 'vigente' ? '🏁 Encerrar' : '↩ Reabrir'}</button>${pn ? `<a class="btn" target="_blank" rel="noopener" href="https://pncp.gov.br/app/editais/${pn.cnpj}/${pn.ano}/${pn.seq}">↗ Edital no PNCP</a>` : ''}${ehAdmin() ? '<button class="btn perigo" id="ctDel">Excluir</button>' : ''}</div></div>
  <div class="ct-resumo"><div class="card"><small>Valor do ${ct.tipo === 'ata' ? 'registro' : 'contrato'}</small><strong>${brl(u.total)}</strong></div><div class="card"><small>Empenhado</small><strong>${brl(u.empenhado)}</strong></div><div class="card"><small>Faturado (NF-e)</small><strong>${brl(u.faturado)}</strong></div><div class="card"><small>Saldo a faturar</small><strong style="color:var(--green-d)">${brl(u.total - u.faturado)}</strong><small>a empenhar: ${brl(u.total - u.empenhado)}</small></div></div>
  <h2>Itens ganhos</h2>
  <div class="acoes topo"><button class="btn" id="itNovo">+ Item</button>${pn ? '<button class="btn" id="itPncp">⬇ Buscar itens ganhos no PNCP</button>' : ''}</div>
  <div class="tabela"><table><thead><tr><th class="esconde-cel">Item</th><th>Descrição</th><th class="num">Registrado</th><th class="num">Preço</th><th class="num esconde-cel">Empenhado</th><th class="num esconde-cel">Faturado (NF)</th><th class="num">Saldo</th><th></th></tr></thead><tbody>
    ${itens.map((i) => { const f = fat[i.id] || 0, s = Number(i.quantidade) - f, aEmp = Number(i.quantidade) - uso[i.id].emp; return `<tr><td class="esconde-cel">${esc(i.item || '')}</td><td>${esc(i.descricao)}<br><small style="color:${i.product_id ? 'var(--muted)' : 'var(--red)'}">${i.product_id ? `produto ${esc(i.products?.code || '')} · ${esc(i.products?.description || '')}` : '⚠️ sem produto do sistema (vincule para baixar estoque e emitir NF-e)'}${i.marca ? ' · marca ' + esc(i.marca) : ''}${i.unidade ? ' · ' + esc(i.unidade) : ''}${(Number(i.fator) || 1) !== 1 ? ` · 1 ${esc(i.unidade || 'un.')} = ${qtd(i.fator)} ${esc(i.products?.unit || 'un.')} do produto` : ''}</small></td>
      <td class="num">${qtd(i.quantidade)}</td><td class="num">${brl(i.preco)}</td><td class="num esconde-cel">${qtd(uso[i.id].emp)}<br><small style="color:var(--muted)">a empenhar ${qtd(aEmp)}</small></td><td class="num esconde-cel">${qtd(f)}</td><td class="num"><b style="color:${s < 0 || s <= Number(i.quantidade) * 0.2 ? 'var(--red)' : 'inherit'}">${qtd(s)}</b><br><small>${s < 0 ? '⚠️ passou do registrado' : brl(s * Number(i.preco))}</small><small class="so-cel"><br>faturado ${qtd(f)}</small></td>
      <td class="lic-acoes"><button class="ic" data-it="${i.id}" title="Editar item">✎</button>${uso[i.id].emp || f ? '' : `<button class="ic lic-tira" data-itdel="${i.id}" title="Excluir item">✕</button>`}</td></tr>`; }).join('') || '<tr><td colspan="8" class="vazio">Nenhum item ainda.' + (pn ? ' Use <b>⬇ Buscar itens ganhos no PNCP</b> ou <b>+ Item</b>.' : ' Use <b>+ Item</b>.') + '</td></tr>'}
  </tbody></table></div>
  <h2>Empenhos (pedidos do órgão)</h2>
  <div class="acoes topo"><button class="btn pri" id="empNovo" ${itens.length && ct.situacao === 'vigente' ? '' : 'disabled'}>+ Novo empenho</button></div>
  <div class="tabela"><table><thead><tr><th>Empenho</th><th>Entrega</th><th class="num">Valor</th><th>Situação</th></tr></thead><tbody>
    ${emps.map((e) => `<tr><td><b>${esc(e.numero || 's/ nº')}</b><br><small style="color:var(--muted)">de ${dataBR(e.data)} · ${e.empenho_itens.map((x) => { const it = itens.find((i) => i.id === x.contrato_item_id); return `${qtd(x.quantidade)} ${esc(String(it?.descricao || '').slice(0, 30))}`; }).join('; ')}</small>${e.observacao ? `<br><small>📝 ${esc(e.observacao)}</small>` : ''}${nfsDoEmp(e.id).length ? `<br>${nfsDoEmp(e.id).map((n) => `<span class="selo recebido">🧾 ${nomeNF(n)}</span>`).join(' ')}` : ''}<div class="ct-acoes">${e.situacao !== 'cancelado' ? `<button class="btn" data-orc="${e.id}">${e.quote_id ? '📄 Ver orçamento' : '📝 Gerar orçamento'}</button>` : ''}${e.situacao === 'aberto' ? `<button class="btn" data-ent="${e.id}">✅ Entregue</button><button class="btn" data-canc="${e.id}">✕ Cancelar</button>` : ''}</div></td>
      <td>${e.situacao === 'entregue' ? `entregue ${dataBR(e.entregue_em)}` : e.prazo ? `${dataBR(e.prazo)}${e.situacao === 'aberto' ? `<br><small style="color:${diasAtraso(e.prazo) > 0 ? 'var(--red)' : 'var(--muted)'}">${textoPrazo(e.prazo).replace('Vencida há', 'atrasado').replace('Vence hoje', 'entrega hoje')}</small>` : ''}` : '—'}</td>
      <td class="num">${brl(valorEmp(e))}</td><td><span style="white-space:nowrap" class="selo ${e.situacao === 'entregue' ? 'recebido' : e.situacao === 'cancelado' ? 'devolvida' : diasAtraso(e.prazo || '9999-12-31') > 0 ? 'vencido' : 'aberto'}">${e.situacao === 'aberto' ? 'a entregar' : e.situacao}</span></td>
</tr>`).join('') || '<tr><td colspan="4" class="vazio">Nenhum empenho ainda. Quando o órgão pedir, clique em <b>+ Novo empenho</b>.</td></tr>'}
  </tbody></table></div>
  <h2>🧾 Notas fiscais do ${ct.tipo === 'ata' ? 'registro' : 'contrato'}</h2>
  <p class="dica" style="margin-top:0">O saldo de cada item baixa pela NF-e autorizada: entra sozinha a nota da venda gerada pelo orçamento de um empenho. Nota avulsa ou de venda feita fora do empenho: use <b>🔗 Vincular NF-e</b>. Nota cancelada deixa de contar.</p>
  <div class="acoes topo"><button class="btn" id="nfVinc">🔗 Vincular NF-e</button></div>
  <div class="tabela"><table><thead><tr><th>Nota</th><th class="esconde-cel">Itens</th><th class="num">Valor</th><th>Como entrou</th></tr></thead><tbody>
    ${nfs.map((n) => `<tr><td><b>${nomeNF(n)}</b><br><small style="color:var(--muted)">${n.emitida_em ? new Date(n.emitida_em).toLocaleDateString('pt-BR') : ''}</small></td><td class="esconde-cel"><small>${(n.itens || []).map((x) => `${qtd(x.qtd)} ${esc(String(x.descricao || '').slice(0, 28))}`).join('; ')}</small></td><td class="num">${brl(n.valor)}</td>
      <td>${n.origem === 'empenho' ? `pelo empenho ${esc(emps.find((e) => e.id === n.empenho_id)?.numero || '')}` : `vinculada à mão <button class="ic lic-tira" data-desv="${n.vinculo}" title="Tirar a nota do contrato">✕</button>`}</td></tr>`).join('') || '<tr><td colspan="4" class="vazio">Nenhuma NF-e ainda.</td></tr>'}
  </tbody></table></div>`;
  const recarregar = () => telaContrato(id).catch(falhou);
  $('#nfVinc').onclick = () => vincularNfContrato(ct, emps).then((r) => r && recarregar()).catch(falhou);
  $$('[data-desv]').forEach((b) => (b.onclick = async () => { if (!(await confirmar('Tirar esta nota do contrato?\nOs itens dela voltam para o saldo.', 'Tirar a nota'))) return; try { await ok(sb.from('contrato_nfe').delete().eq('id', b.dataset.desv)); recarregar(); } catch (e) { falhou(e); } }));
  $('#ctEdit').onclick = () => dialogoContrato(ct).then((r) => r && recarregar()).catch(falhou);
  $('#ctSit').onclick = async () => { const nova = ct.situacao === 'vigente' ? 'encerrado' : 'vigente'; if (nova === 'encerrado' && !(await confirmar('Encerrar este contrato?\nEle sai da lista de vigentes e para de avisar.', '🏁 Sim, encerrar'))) return; try { await ok(sb.from('contratos').update({ situacao: nova }).eq('id', id)); recarregar(); } catch (e) { falhou(e); } };
  if ($('#ctDel')) $('#ctDel').onclick = async () => { if (!(await confirmar('Excluir este contrato?\nOs itens e os empenhos dele também saem. Os orçamentos e as vendas gerados continuam.'))) return; try { await ok(sb.from('contratos').delete().eq('id', id)); location.hash = '#/licitacoes/contratos'; } catch (e) { falhou(e); } };
  $('#itNovo').onclick = () => dialogoItemContrato(id, null).then((r) => r && recarregar()).catch(falhou);
  $$('[data-it]').forEach((b) => (b.onclick = () => dialogoItemContrato(id, itens.find((i) => String(i.id) === b.dataset.it), uso[b.dataset.it]?.emp || 0).then((r) => r && recarregar()).catch(falhou)));
  $$('[data-itdel]').forEach((b) => (b.onclick = async () => { if (!(await confirmar('Excluir este item do contrato?'))) return; try { await ok(sb.from('contrato_itens').delete().eq('id', b.dataset.itdel)); recarregar(); } catch (e) { falhou(e); } }));
  if ($('#itPncp')) $('#itPncp').onclick = () => importarItensPncp(id, pn, itens).then((r) => r && recarregar()).catch(falhou);
  $('#empNovo').onclick = () => dialogoEmpenho(ct, itens, uso).then((r) => r && recarregar()).catch(falhou);
  $$('[data-ent]').forEach((b) => (b.onclick = async () => {
    const d = await dialogo(`<h2 style="margin-top:0">✅ Empenho entregue</h2><label>Data da entrega</label><input id="eData" type="date" value="${hoje()}">`, 'Marcar entregue', () => $('#eData').value || hoje());
    if (!d) return; try { await ok(sb.from('empenhos').update({ situacao: 'entregue', entregue_em: d }).eq('id', b.dataset.ent)); aviso('Empenho marcado como entregue.'); recarregar(); } catch (e) { falhou(e); }
  }));
  $$('[data-canc]').forEach((b) => (b.onclick = async () => { if (!(await confirmar('Cancelar este empenho?\nAs quantidades voltam para o saldo do contrato.'))) return; try { await ok(sb.from('empenhos').update({ situacao: 'cancelado' }).eq('id', b.dataset.canc)); recarregar(); } catch (e) { falhou(e); } }));
  $$('[data-orc]').forEach((b) => (b.onclick = () => { const e = emps.find((x) => String(x.id) === b.dataset.orc); if (e.quote_id) location.hash = '#/orcamento/' + e.quote_id; else orcamentoDoEmpenho(ct, itens, e).catch(falhou); }));
}
async function vincularNfContrato(ct, emps) {
  const cs = await ok(sb.rpc('contrato_nfs_candidatas', { p_contrato: ct.id }));
  if (!cs.length) return aviso(ct.orgao_cnpj ? 'Nenhuma NF-e autorizada para o CNPJ deste órgão que ainda não esteja no contrato.' : 'Nenhuma NF-e para vincular. Dica: informe o CNPJ do órgão no contrato.', true);
  const r = await dialogo(`<h2 style="margin-top:0">🔗 Vincular NF-e ao contrato</h2><p class="dica" style="margin-top:0">NF-e autorizadas${ct.orgao_cnpj ? ' para o CNPJ ' + esc(ct.orgao_cnpj) : ''} que ainda não contam para este contrato. Os itens ligados ao mesmo produto baixam o saldo.</p>
    <div class="tabela" style="max-height:45vh;overflow:auto"><table><tbody>${cs.map((n, k) => `<tr><td><input type="checkbox" data-nf="${k}"></td><td><b>NF-e ${n.numero}</b> · ${n.emitida_em ? new Date(n.emitida_em).toLocaleDateString('pt-BR') : ''}<br><small style="color:var(--muted)">${esc(n.cliente || '')} · ${n.itens} ${n.itens === 1 ? 'item' : 'itens'}</small></td><td class="num">${brl(n.valor)}</td></tr>`).join('')}</tbody></table></div>
    ${emps.length ? `<label>Empenho (opcional)</label><select id="nfEmp"><option value="">—</option>${emps.filter((e) => e.situacao !== 'cancelado').map((e) => `<option value="${e.id}">${esc(e.numero || 's/ nº')} de ${dataBR(e.data)}</option>`).join('')}</select>` : ''}`, 'Vincular', () => {
    const sel = $$('[data-nf]:checked').map((c) => cs[Number(c.dataset.nf)]);
    if (!sel.length) { aviso('Marque pelo menos uma nota.', true); return undefined; }
    return { sel, emp: Number($('#nfEmp')?.value) || null };
  });
  if (!r) return null;
  await ok(sb.from('contrato_nfe').insert(r.sel.map((n) => ({ contrato_id: ct.id, nfe_id: n.id, empenho_id: r.emp, vinculado_por: S.perfil.full_name }))));
  aviso(r.sel.length === 1 ? 'Nota vinculada.' : r.sel.length + ' notas vinculadas.'); return true;
}
async function dialogoItemContrato(ctId, it, empenhado = 0) {
  it = it || {}; let prod = it.product_id ? { id: it.product_id, code: it.products?.code, description: it.products?.description } : null;
  const r = await dialogo(`<h2 style="margin-top:0">${it.id ? 'Editar' : 'Novo'} item</h2>
    <div class="linha"><div style="flex:0 1 110px"><label>Item nº</label><input id="iNum" value="${esc(it.item || '')}"></div><div><label>Unidade</label><input id="iUn" value="${esc(it.unidade || '')}" placeholder="UN, CX, PCT…"></div><div><label>Marca ofertada</label><input id="iMarca" value="${esc(it.marca || '')}"></div></div>
    <label>Descrição *</label><textarea id="iDesc" rows="2">${esc(it.descricao || '')}</textarea>
    <div class="linha"><div><label>Quantidade registrada *</label><input id="iQtd" inputmode="decimal" value="${it.quantidade != null ? String(it.quantidade).replace('.', ',') : ''}"></div><div><label>Preço unitário (R$) *</label><input id="iPreco" inputmode="decimal" value="${it.preco != null ? String(it.preco).replace('.', ',') : ''}"></div></div>
    <label>Produto do sistema <small>(para baixar o estoque, emitir a NF-e e baixar o saldo pela nota)</small></label><div style="position:relative"><input id="iBusca" placeholder="Digite para buscar (ex.: detergente 500)"><div id="iSug"></div></div><p class="dica" id="iProd" style="margin:6px 0 0"></p>
    <div class="linha"><div style="flex:0 1 200px"><label>Unidades do produto em 1 do contrato</label><input id="iFator" inputmode="decimal" value="${String(it.fator ?? 1).replace('.', ',')}"></div><div style="flex:2 1 260px;align-self:flex-end"><small style="color:var(--muted)">Deixe 1 quando a unidade é a mesma. Ex.: contrato em caixa com 12 e produto vendido por unidade = 12 (o orçamento sai com 12× a quantidade e o preço ÷ 12).</small></div></div>`, 'Salvar', () => {
    const v = { item: $('#iNum').value.trim() || null, unidade: $('#iUn').value.trim().toUpperCase() || null, marca: $('#iMarca').value.trim() || null, descricao: $('#iDesc').value.trim(), quantidade: num($('#iQtd').value), preco: num($('#iPreco').value), product_id: prod?.id || null, fator: num($('#iFator').value) || 1 };
    if (!(v.fator > 0)) { aviso('As unidades do produto precisam ser maiores que zero.', true); return undefined; }
    if (!v.descricao || !(v.quantidade > 0)) { aviso('Informe a descrição e a quantidade.', true); return undefined; }
    if (v.quantidade < empenhado) { aviso(`Já foram empenhadas ${empenhado} unidades deste item.`, true); return undefined; }
    return v;
  }, () => {
    const mostra = () => ($('#iProd').innerHTML = prod ? `✔ Vinculado a <b>${esc(prod.code || '')} · ${esc(prod.description || '')}</b> <button type="button" class="btn" id="iTira">tirar</button>` : 'Nenhum produto vinculado.');
    const liga = () => { mostra(); if ($('#iTira')) $('#iTira').onclick = () => { prod = null; liga(); }; };
    liga(); let t;
    $('#iBusca').oninput = () => { clearTimeout(t); t = setTimeout(async () => {
      const termo = $('#iBusca').value; if (termo.trim().length < 2) return ($('#iSug').innerHTML = '');
      const ps = await buscarProdutos(termo, 15);
      $('#iSug').innerHTML = `<div class="sugestoes">${ps.map((p) => `<div data-p="${p.id}"><b>${esc(p.description)}</b><br><small>${esc(p.code)} · ${esc(p.brand || '')} · ${esc(p.unit || '')}</small></div>`).join('') || '<p class="vazio">Nada encontrado.</p>'}</div>`;
      $$('#iSug [data-p]').forEach((d) => (d.onclick = () => { const p = ps.find((x) => x.id === d.dataset.p); prod = { id: p.id, code: p.code, description: p.description }; if (!$('#iUn').value.trim()) $('#iUn').value = p.unit || ''; $('#iSug').innerHTML = ''; $('#iBusca').value = ''; liga(); }));
    }, 250); };
  });
  if (!r) return null;
  if (it.id) await ok(sb.from('contrato_itens').update(r).eq('id', it.id)); else await ok(sb.from('contrato_itens').insert({ ...r, contrato_id: ctId }));
  aviso('Item salvo.'); return true;
}
// PNCP: itens da compra e, para os que já têm resultado, o fornecedor vencedor. Os ganhos pela HIGIVARO vêm marcados.
async function importarItensPncp(ctId, pn, jaTem) {
  const base = `https://pncp.gov.br/api/pncp/v1/orgaos/${pn.cnpj}/compras/${pn.ano}/${pn.seq}/itens`;
  const itens = await carregando('Buscando os itens no PNCP…', async () => {
    const todos = [];
    for (let p = 1; p <= 10; p++) { const r = await fetch(`${base}?pagina=${p}&tamanhoPagina=500`); if (r.status === 204) break; if (!r.ok) throw new Error('PNCP indisponível agora (' + r.status + ')'); const l = await r.json(); todos.push(...l); if (l.length < 500) break; }
    const comRes = todos.filter((i) => i.temResultado);
    for (let k = 0; k < comRes.length; k += 8) await Promise.all(comRes.slice(k, k + 8).map(async (i) => {
      try { const r = await fetch(`${base}/${i.numeroItem}/resultados`); if (!r.ok) return; const rs = await r.json(); const g = (rs || []).find((x) => soDig(x.niFornecedor) === HGV_CNPJ && !x.dataCancelamento); if (g) i._ganho = { qtd: Number(g.quantidadeHomologada) || Number(i.quantidade), preco: Number(g.valorUnitarioHomologado) || 0 }; else if ((rs || []).length) i._outro = rs[0].nomeRazaoSocialFornecedor || 'outro fornecedor'; } catch { /* segue sem o resultado */ }
    }));
    return todos;
  });
  if (!itens.length) return aviso('O PNCP não tem itens publicados para esta compra.', true);
  const existentes = new Set(jaTem.map((i) => String(i.item || '')));
  const desc = (i) => String(i.descricao || '').replace(/^C[oó]digo[^\n]*\n/i, '').replace(/^Especifica[cç][aã]o:\s*/i, '').replace(/\nUnidade:[^\n]*$/i, '').replace(/\s+/g, ' ').trim().slice(0, 400);
  const ganhos = itens.filter((i) => i._ganho).length;
  const r = await dialogo(`<h2 style="margin-top:0">⬇ Itens da compra no PNCP</h2><p class="dica" style="margin-top:0">${ganhos ? `<b>${ganhos} ${ganhos === 1 ? 'item ganho' : 'itens ganhos'} pela HIGIVARO</b> já vêm marcados com a quantidade e o preço homologados.` : 'O PNCP ainda não mostra a HIGIVARO como vencedora de nenhum item (resultado não publicado). Marque os itens que ganhou e confira a quantidade e o preço.'}</p>
    <div class="tabela" style="max-height:55vh;overflow:auto"><table><thead><tr><th></th><th>Item</th><th>Descrição</th><th class="num">Qtd</th><th class="num">Preço</th></tr></thead><tbody>
    ${itens.map((i, k) => `<tr><td><input type="checkbox" data-k="${k}" ${i._ganho && !existentes.has(String(i.numeroItem)) ? 'checked' : ''} ${existentes.has(String(i.numeroItem)) ? 'disabled title="já está no contrato"' : ''}></td><td>${i.numeroItem}</td><td><small>${esc(desc(i).slice(0, 160))}</small><br><small style="color:${i._ganho ? 'var(--green-d)' : 'var(--muted)'}">${i._ganho ? '🏆 ganho pela HIGIVARO' : i._outro ? 'vencedor: ' + esc(String(i._outro).slice(0, 40)) : 'sem resultado publicado'} · ${esc(i.unidadeMedida || '')}</small></td>
      <td class="num"><input data-q="${k}" inputmode="decimal" style="width:90px" value="${String(i._ganho ? i._ganho.qtd : Number(i.quantidade)).replace('.', ',')}"></td><td class="num"><input data-v="${k}" inputmode="decimal" style="width:90px" value="${i._ganho ? String(i._ganho.preco).replace('.', ',') : Number(i.valorUnitarioEstimado) ? String(Number(i.valorUnitarioEstimado)).replace('.', ',') : ''}"></td></tr>`).join('')}
    </tbody></table></div>`, 'Incluir os marcados', () => {
    const sel = $$('[data-k]:checked').map((c) => { const k = Number(c.dataset.k), i = itens[k]; return { contrato_id: ctId, item: String(i.numeroItem), descricao: desc(i) || 'Item ' + i.numeroItem, unidade: String(i.unidadeMedida || '').toUpperCase().slice(0, 20) || null, quantidade: num($(`[data-q="${k}"]`).value), preco: num($(`[data-v="${k}"]`).value) }; });
    if (!sel.length) { aviso('Marque pelo menos um item.', true); return undefined; }
    if (sel.some((x) => !(x.quantidade > 0))) { aviso('Confira a quantidade dos itens marcados.', true); return undefined; }
    return sel;
  }, () => { const d = $('.fundo-dialogo:last-child .dialogo'); if (d) d.style.maxWidth = '900px'; });
  if (!r) return null;
  await ok(sb.from('contrato_itens').insert(r));
  aviso(`${r.length} ${r.length === 1 ? 'item incluído' : 'itens incluídos'}. Vincule cada um ao produto do sistema (✎).`); return true;
}
async function dialogoEmpenho(ct, itens, uso) {
  const qtd = (n) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
  const comSaldo = itens.filter((i) => Number(i.quantidade) - uso[i.id].emp > 0);
  if (!comSaldo.length) return aviso('Nenhum item tem saldo para empenhar.', true);
  const r = await dialogo(`<h2 style="margin-top:0">+ Novo empenho</h2>
    <div class="linha"><div><label>Nº do empenho / ordem de fornecimento</label><input id="eNum" placeholder="Ex.: 2026NE000123"></div><div style="flex:0 1 160px"><label>Data</label><input id="eData" type="date" value="${hoje()}"></div><div style="flex:0 1 160px"><label>Entregar até</label><input id="ePrazo" type="date" value="${somaDias(hoje(), ct.prazo_entrega_dias || 0)}"></div></div>
    <div class="tabela" style="max-height:45vh;overflow:auto"><table><thead><tr><th>Item</th><th class="num">Saldo</th><th class="num">Pedir</th></tr></thead><tbody>
      ${comSaldo.map((i) => `<tr><td>${esc(i.item ? i.item + ' · ' : '')}${esc(String(i.descricao).slice(0, 80))}<br><small style="color:var(--muted)">${brl(i.preco)} ${esc(i.unidade || '')}</small></td><td class="num">${qtd(Number(i.quantidade) - uso[i.id].emp)}</td><td class="num"><input data-eq="${i.id}" data-max="${Number(i.quantidade) - uso[i.id].emp}" inputmode="decimal" style="width:90px" placeholder="0"></td></tr>`).join('')}
    </tbody></table></div><p class="total" id="eTot" style="margin:8px 0 0"></p>
    <label>Observação</label><input id="eObs" placeholder="Ex.: entregar na Escola X">`, 'Salvar empenho', () => {
    const its = $$('[data-eq]').map((x) => ({ contrato_item_id: Number(x.dataset.eq), quantidade: num(x.value), max: Number(x.dataset.max) })).filter((x) => x.quantidade > 0);
    if (!its.length) { aviso('Informe a quantidade de pelo menos um item.', true); return undefined; }
    const passou = its.find((x) => x.quantidade > x.max + 1e-6); if (passou) { aviso('A quantidade passou do saldo do item.', true); return undefined; }
    return { numero: $('#eNum').value.trim() || null, data: $('#eData').value || hoje(), prazo: $('#ePrazo').value || null, observacao: $('#eObs').value.trim() || null, its };
  }, () => {
    const soma = () => ($('#eTot').textContent = 'Valor do empenho: ' + brl($$('[data-eq]').reduce((s, x) => s + num(x.value) * Number(itens.find((i) => i.id === Number(x.dataset.eq)).preco), 0)));
    $$('[data-eq]').forEach((x) => (x.oninput = soma)); soma();
    $('#eData').onchange = () => ($('#ePrazo').value = somaDias($('#eData').value || hoje(), ct.prazo_entrega_dias || 0));
  });
  if (!r) return null;
  const { its, ...cab } = r;
  const e = await ok(sb.from('empenhos').insert({ ...cab, contrato_id: ct.id, criado_por: S.perfil.full_name }).select('id').single());
  try { await ok(sb.from('empenho_itens').insert(its.map(({ max, ...x }) => ({ ...x, empenho_id: e.id })))); }
  catch (err) { await sb.from('empenhos').delete().eq('id', e.id); throw err; }
  aviso('Empenho salvo.'); return true;
}
// Empenho → orçamento: cliente = órgão (cadastra pelo CNPJ se ainda não existe), preço do contrato, frete CIF.
async function orcamentoDoEmpenho(ct, itens, e) {
  const its = e.empenho_itens.map((x) => ({ x, i: itens.find((i) => i.id === x.contrato_item_id) })).filter((y) => y.i);
  const sem = its.filter((y) => !y.i.product_id);
  if (sem.length && !(await confirmar(`Gerar o orçamento mesmo assim?\n${sem.length} ${sem.length === 1 ? 'item não está vinculado' : 'itens não estão vinculados'} a um produto do sistema (${sem.map((y) => String(y.i.descricao).slice(0, 30)).join('; ')}). Sem o vínculo, o estoque não baixa e a NF-e não sai.`, 'Gerar assim mesmo'))) return;
  const ids = its.map((y) => y.i.product_id).filter(Boolean);
  const ps = ids.length ? await ok(sb.from('products').select('id,code,description,brand,unit').in('id', ids)) : [];
  const pm = Object.fromEntries(ps.map((p) => [p.id, p]));
  const doc = soDig(ct.orgao_cnpj);
  const cli = await salvarCliente(null, doc ? { name: ct.orgao, doc: formatarDoc(doc) } : { name: ct.orgao });
  // Fator: 1 unidade do contrato = N unidades do produto (quantidade × N, preço ÷ N com 4 casas, como a NF-e aceita).
  const linhas = its.map(({ x, i }) => { const p = pm[i.product_id] || {}, f = Number(i.fator) || 1, qn = Number(x.quantidade) * f, pu = f === 1 ? Number(i.preco) : Math.round(Number(i.preco) / f * 10000) / 10000; return { product_id: i.product_id || null, code: p.code || i.item || '', description: p.description || i.descricao, brand: p.brand || i.marca || '', unit: p.unit || i.unidade || 'UN', quantity: qn, unit_price: pu, total: r2(Number(x.quantidade) * Number(i.preco)), ref_price: pu }; });
  const total = r2(linhas.reduce((s, l) => s + l.total, 0));
  const q = await ok(sb.from('quotes').insert({ client_id: cli.id, client_code: cli.code, client_name: ct.orgao, client_doc: doc ? formatarDoc(doc) : null, discount_percent: 0, total, items_count: linhas.length, status: 'finalizado', freight_type: 'CIF', payment_method: 'Transferência',
    observations: [`Empenho ${e.numero ? 'nº ' + e.numero : ''} de ${dataBR(e.data)}`, `${ct.tipo === 'ata' ? 'Ata' : 'Contrato'}${ct.numero ? ' nº ' + ct.numero : ''}`, ct.processo ? 'Processo ' + ct.processo : '', e.prazo ? 'Entrega até ' + dataBR(e.prazo) : ''].filter(Boolean).join(' · '),
    employee_name: S.perfil.full_name, employee_id: S.perfil.id }).select('id').single());
  await ok(sb.from('quote_items').insert(linhas.map((l) => ({ ...l, quote_id: q.id }))));
  await ok(sb.from('empenhos').update({ quote_id: q.id }).eq('id', e.id));
  aviso('Orçamento criado com os itens do empenho.'); location.hash = '#/orcamento/' + q.id;
}

// ---------- Fluxo de caixa (script 59, pedido do dono em 14/12/2026; só o administrador) ----------
// Saldo de hoje (o informado + o que entrou − o que saiu desde então) e, dia a dia, o que vai entrar (vendas a receber)
// e sair (despesas em aberto). Conta atrasada entra hoje; venda atrasada fica à parte (dá para marcar para contar).
async function telaCaixa() {
  if (!ehAdmin()) { app.innerHTML = '<p class="vazio">Acesso restrito ao administrador.</p>'; return; }
  app.innerHTML = `${abasFinanceiro('caixa')}<div class="linha" style="align-items:flex-end"><div style="flex:0 1 180px"><label>Próximos</label><select id="cxDias"><option value="30">30 dias</option><option value="60">60 dias</option><option value="90">90 dias</option></select></div>
    <div style="flex:0 0 auto"><button class="btn" id="cxSaldo">✎ Informar saldo do banco</button></div>
    <label class="cx-marca"><input type="checkbox" id="cxAtras"> contar as vendas atrasadas como se entrassem hoje</label></div><div id="cx"><p class="vazio">Calculando…</p></div>`;
  let d;
  const desenhar = () => {
    const h = d.hoje, contaAtras = $('#cxAtras').checked, temSaldo = d.saldo_hoje != null;
    const movs = d.movimentos.map((m) => ({ ...m, valor: Number(m.valor), atrasado: m.data < h }));
    const recAtras = movs.filter((m) => m.tipo === 'entrada' && m.atrasado), pagAtras = movs.filter((m) => m.tipo === 'saida' && m.atrasado);
    const dias = []; let saldo = temSaldo ? Number(d.saldo_hoje) : 0, menor = null;
    for (let i = 0; somaDias(h, i) <= d.ate; i++) {
      const dia = somaDias(h, i), doDia = movs.filter((m) => (m.atrasado ? i === 0 && (m.tipo === 'saida' || contaAtras) : m.data === dia));
      const ent = doDia.filter((m) => m.tipo === 'entrada').reduce((s, m) => s + m.valor, 0), sai = doDia.filter((m) => m.tipo === 'saida').reduce((s, m) => s + m.valor, 0);
      saldo = r2(saldo + ent - sai); dias.push({ dia, ent, sai, saldo, movs: doDia });
      if (!menor || saldo < menor.saldo) menor = { dia, saldo };
    }
    const totEnt = dias.reduce((s, x) => s + x.ent, 0), totSai = dias.reduce((s, x) => s + x.sai, 0), neg = dias.find((x) => x.saldo < -0.005);
    const soma = (l) => l.reduce((s, m) => s + m.valor, 0);
    $('#cx').innerHTML = `${temSaldo ? '' : '<p class="dica">💡 Informe o saldo de hoje do banco e do caixa em <b>✎ Informar saldo do banco</b>. Sem ele, a conta começa do zero e mostra só o que entra e o que sai.</p>'}
      <div class="ct-resumo cx-resumo"><div class="card"><small>${temSaldo ? 'Saldo hoje (estimado)' : 'Saldo inicial'}</small><strong>${brl(temSaldo ? d.saldo_hoje : 0)}</strong>${temSaldo ? `<small>${brl(d.saldo_informado)} em ${dataBR(d.data_saldo)}${Number(d.recebido_desde) || Number(d.pago_desde) ? ` + ${brl(d.recebido_desde)} recebido − ${brl(d.pago_desde)} pago` : ''}</small>` : ''}</div>
        <div class="card"><small>Vai entrar</small><strong style="color:var(--green-d)">${brl(totEnt)}</strong><small>vendas a receber</small></div>
        <div class="card"><small>Vai sair</small><strong style="color:var(--red)">${brl(totSai)}</strong><small>contas a pagar${pagAtras.length ? ', com as atrasadas' : ''}</small></div>
        <div class="card"><small>Saldo em ${dataBR(d.ate)}</small><strong style="color:${dias.at(-1).saldo < 0 ? 'var(--red)' : 'inherit'}">${brl(dias.at(-1).saldo)}</strong><small>menor: ${brl(menor.saldo)} em ${dataBR(menor.dia)}</small></div></div>
      ${neg ? `<div class="card cx-alerta">⚠️ <b>O saldo fica negativo em ${dataBR(neg.dia)}</b> (${brl(neg.saldo)}). Veja o que dá para receber antes ou adiar. O sistema avisa no seu celular quando isso estiver a 7 dias.</div>` : ''}
      ${recAtras.length || pagAtras.length ? `<div class="card cx-atras">${recAtras.length ? `<div>💰 <b>${recAtras.length} ${recAtras.length === 1 ? 'venda atrasada' : 'vendas atrasadas'}: ${brl(soma(recAtras))}</b> ${contaAtras ? '(contando hoje)' : '(não entram na conta)'} · <a href="#/financeiro/receber">cobrar</a></div>` : ''}${pagAtras.length ? `<div>🧾 <b>${pagAtras.length} ${pagAtras.length === 1 ? 'conta atrasada' : 'contas atrasadas'}: ${brl(soma(pagAtras))}</b> (entram hoje) · <a href="#/financeiro/despesas">ver</a></div>` : ''}</div>` : ''}
      <div class="card cx-graf"><b>Saldo dia a dia</b><div id="cxGraf"></div></div>
      <div class="tabela"><table><thead><tr><th>Dia</th><th class="num esconde-cel">Entra</th><th class="num esconde-cel">Sai</th><th class="num">Saldo</th></tr></thead><tbody>
        ${dias.filter((x, i) => i === 0 || x.movs.length).map((x) => `<tr class="cx-dia"><td><b>${dataBR(x.dia)}</b> <small style="color:var(--muted)">${new Date(x.dia + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short' })}${x.dia === h ? ' · hoje' : ''}</small>
          ${x.movs.length ? `<div class="cx-movs">${x.movs.map((m) => `<a href="${m.tipo === 'entrada' ? '#/venda/' + m.id : '#/financeiro/despesas'}">${m.tipo === 'entrada' ? '➕' : '➖'} ${esc(m.descricao)}${m.atrasado ? ` <span class="selo vencido">venceu ${dataBR(m.data)}</span>` : ''} · ${brl(m.valor)}</a>`).join('')}</div>` : ''}</td>
          <td class="num esconde-cel" style="color:var(--green-d)">${x.ent ? brl(x.ent) : ''}</td><td class="num esconde-cel" style="color:var(--red)">${x.sai ? brl(x.sai) : ''}</td><td class="num"><b style="color:${x.saldo < 0 ? 'var(--red)' : 'inherit'}">${brl(x.saldo)}</b></td></tr>`).join('')}
      </tbody></table></div>`;
    graficoSaldo($('#cxGraf'), dias);
  };
  const carregar = async () => {
    try { d = await ok(sb.rpc('fluxo_caixa', { p_dias: Number($('#cxDias').value) })); } catch (e) { $('#cx').innerHTML = `<p class="vazio">${esc(e.message || e)}</p>`; return; }
    desenhar();
  };
  $('#cxDias').onchange = carregar; $('#cxAtras').onchange = () => d && desenhar();
  $('#cxSaldo').onclick = async () => {
    const atual = S.empresa?.caixa_config || {};
    const r = await dialogo(`<h2 style="margin-top:0">Saldo do banco e do caixa</h2><p class="dica" style="margin-top:0">Some o que tem na conta da empresa e no caixa. Depois o sistema acompanha sozinho as vendas recebidas e as despesas pagas; informe de novo quando quiser acertar.</p>
      <div class="linha"><div><label>Saldo (R$)</label><input id="sValor" inputmode="decimal" value="${atual.saldo != null ? String(atual.saldo).replace('.', ',') : ''}" placeholder="0,00"></div><div><label>Em que dia</label><input id="sData" type="date" value="${hoje()}"></div></div>`, 'Salvar', () => {
      if (!$('#sValor').value.trim()) { aviso('Informe o saldo.', true); return undefined; }
      return { saldo: num($('#sValor').value), data: $('#sData').value || hoje() };
    });
    if (!r) return;
    try { await ok(sb.from('company_settings').update({ caixa_config: r }).eq('id', 1)); S.empresa = { ...(S.empresa || {}), caixa_config: r }; aviso('Saldo salvo.'); carregar(); } catch (e) { falhou(e); }
  };
  await carregar();
}
// Gráfico do saldo: uma linha (azul; vermelha abaixo de zero), linha do zero, e o valor do dia ao passar o dedo/mouse.
function graficoSaldo(el, dias) {
  const W = Math.max(300, Math.round(el.clientWidth || 720)), H = 220, ml = W < 500 ? 84 : 96, mr = 14, mt = 14, mb = 28, n = dias.length;
  const vals = dias.map((x) => x.saldo), mx = Math.max(0, ...vals), mn = Math.min(0, ...vals), faixa = mx - mn || 1;
  const X = (i) => ml + (n > 1 ? i / (n - 1) : 0) * (W - ml - mr), Y = (v) => mt + (mx - v) / faixa * (H - mt - mb), y0 = Y(0);
  const pts = dias.map((x, i) => `${X(i).toFixed(1)},${Y(x.saldo).toFixed(1)}`).join(' ');
  const marcas = [...new Set([0, Math.round((n - 1) / 2), n - 1])];
  el.innerHTML = `<div class="graf-saldo"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Saldo previsto dia a dia">
    <defs><clipPath id="cxAcima"><rect x="0" y="0" width="${W}" height="${y0}"/></clipPath><clipPath id="cxAbaixo"><rect x="0" y="${y0}" width="${W}" height="${H - y0}"/></clipPath></defs>
    ${mx > 0 ? `<line x1="${ml}" x2="${W - mr}" y1="${Y(mx)}" y2="${Y(mx)}" class="gs-grade"/><text x="${ml - 8}" y="${Y(mx) + 4}" class="gs-eixo" text-anchor="end">${brl(mx).replace(',00', '')}</text>` : ''}
    ${mn < 0 ? `<line x1="${ml}" x2="${W - mr}" y1="${Y(mn)}" y2="${Y(mn)}" class="gs-grade"/><text x="${ml - 8}" y="${Y(mn) + 4}" class="gs-eixo" text-anchor="end">${brl(mn).replace(',00', '')}</text>` : ''}
    <line x1="${ml}" x2="${W - mr}" y1="${y0}" y2="${y0}" class="gs-zero"/><text x="${ml - 8}" y="${y0 + 4}" class="gs-eixo" text-anchor="end">R$ 0</text>
    ${marcas.map((i) => `<text x="${X(i)}" y="${H - 8}" class="gs-eixo" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${dataBR(dias[i].dia).slice(0, 5)}</text>`).join('')}
    <polyline points="${pts}" class="gs-linha" clip-path="url(#cxAcima)"/><polyline points="${pts}" class="gs-linha neg" clip-path="url(#cxAbaixo)"/>
    <line class="gs-mira" y1="${mt}" y2="${H - mb}" hidden/><circle class="gs-ponto" r="5" hidden/>
    <rect x="${ml}" y="0" width="${W - ml - mr}" height="${H}" fill="transparent" class="gs-alvo"/></svg><div class="gs-dica" hidden></div></div>`;
  const svg = $('svg', el), mira = $('.gs-mira', el), ponto = $('.gs-ponto', el), dica = $('.gs-dica', el);
  const mover = (ev) => {
    const r = svg.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width * W;
    const i = Math.max(0, Math.min(n - 1, Math.round((x - ml) / ((W - ml - mr) / Math.max(1, n - 1))))), dd = dias[i];
    mira.setAttribute('x1', X(i)); mira.setAttribute('x2', X(i)); ponto.setAttribute('cx', X(i)); ponto.setAttribute('cy', Y(dd.saldo));
    ponto.classList.toggle('neg', dd.saldo < 0); mira.hidden = ponto.hidden = dica.hidden = false;
    dica.innerHTML = `<b>${dataBR(dd.dia)}</b><br>Saldo ${brl(dd.saldo)}${dd.ent ? `<br>+ ${brl(dd.ent)}` : ''}${dd.sai ? `<br>− ${brl(dd.sai)}` : ''}`;
    const px = X(i) / W * r.width; dica.style.left = Math.min(Math.max(px, 60), r.width - 60) + 'px';
  };
  const alvo = $('.gs-alvo', el);
  alvo.addEventListener('pointermove', mover); alvo.addEventListener('pointerdown', mover);
  alvo.addEventListener('pointerleave', () => { mira.hidden = ponto.hidden = dica.hidden = true; });
}

// ---------- Pedido pelo cliente (script 60, pedido do dono em 14/12/2026) ----------
// Link próprio de cada cliente (Clientes › cliente › 🔗 Link de pedido). O pedido entra como orçamento em rascunho.
async function dialogoLinkPedido(c) {
  const desenhar = async () => {
    const ls = await ok(sb.from('pedido_links').select('*').eq('client_id', c.id).eq('ativo', true).order('criado_em', { ascending: false }).limit(1));
    const l = ls[0], url = l ? location.origin + location.pathname + '#/p/' + l.token : '';
    const box = $('#lpBox'); if (!box) return;
    box.innerHTML = l ? `<p style="margin-top:0">O cliente abre este link no celular, escolhe os produtos e envia. O pedido chega como <b>orçamento em rascunho</b> (e avisa no celular de quem tem Orçamentos) para conferir estoque, frete e pagamento.</p>
      <input value="${esc(url)}" readonly onfocus="this.select()" style="width:100%">
      <div class="acoes"><button type="button" class="btn azul" id="lpCopia">📋 Copiar link</button><a class="btn" href="${esc(url)}" target="_blank" rel="noopener">Abrir</a><button type="button" class="btn" id="lpNovo" title="O link antigo para de funcionar">🔄 Trocar link</button><button type="button" class="btn perigo" id="lpDesliga">Desativar</button></div>
      <small style="color:var(--muted)">Criado em ${new Date(l.criado_em).toLocaleDateString('pt-BR')} · ${l.pedidos} ${l.pedidos === 1 ? 'pedido' : 'pedidos'}${l.ultimo_acesso ? ' · aberto pela última vez em ' + new Date(l.ultimo_acesso).toLocaleString('pt-BR').slice(0, 17) : ' · ainda não aberto'}</small>`
      : `<p style="margin-top:0">Gere um link para <b>${esc(c.name)}</b> fazer pedidos sozinho, com os preços de varejo e de atacado (a partir de 6 un. do item). O link não mostra estoque nem custo.</p><button type="button" class="btn pri" id="lpCria">🔗 Criar link de pedido</button>`;
    if ($('#lpCria')) $('#lpCria').onclick = () => criar().catch(falhou);
    if ($('#lpCopia')) $('#lpCopia').onclick = () => navigator.clipboard.writeText(url).then(() => aviso('Link copiado.'), () => aviso('Selecione o link e copie.', true));
    if ($('#lpNovo')) $('#lpNovo').onclick = () => criar(l.token).catch(falhou);
    if ($('#lpDesliga')) $('#lpDesliga').onclick = async () => { try { await ok(sb.from('pedido_links').update({ ativo: false }).eq('token', l.token)); aviso('Link desativado.'); desenhar(); } catch (e) { falhou(e); } };
  };
  const criar = async (antigo) => {
    if (antigo) await ok(sb.from('pedido_links').update({ ativo: false }).eq('token', antigo));
    await ok(sb.from('pedido_links').insert({ client_id: c.id, criado_por: S.perfil.full_name }));
    aviso(antigo ? 'Link trocado: o antigo parou de funcionar.' : 'Link criado.'); desenhar();
  };
  await dialogo(`<h2 style="margin-top:0">🔗 Link de pedido · ${esc(c.name)}</h2><div id="lpBox"><p class="vazio">Carregando…</p></div>`, 'Fechar', null, () => { const f = $('.fundo-dialogo:last-child'); const b = $('#dCancela', f); if (b) b.remove(); desenhar().catch(falhou); });
}
// Foto do produto ampliada (as fotos são as do catálogo, em fotos/<código>.jpg).
function verFotoProduto(p) {
  dialogo(`<img class="pc-foto-grande" src="fotos/${encodeURIComponent(p.codigo)}.jpg" alt="${esc(p.descricao)}"><h2 style="margin:8px 0 2px;font-size:17px">${esc(p.descricao)}</h2><small style="color:var(--muted)">${esc([p.marca, p.unidade, p.caixa].filter(Boolean).join(' · '))}</small>`, 'Fechar', null, () => { const f = $('.fundo-dialogo:last-child'); const b = $('#dCancela', f); if (b) b.remove(); });
}
// Página pública do link (sem login): catálogo com as fotos, carrinho guardado no aparelho e envio.
async function telaPedidoCliente(token) {
  document.title = 'Pedido · HIGIVARO';
  app.innerHTML = '<p class="vazio">Carregando o catálogo…</p>';
  let d;
  try { d = await ok(sb.rpc('pedido_catalogo', { p_token: token })); } catch { d = null; }
  if (!d) { app.innerHTML = '<div class="card pc-fim"><img src="logo.png" alt="HIGIVARO" style="width:120px"><h2>Link de pedido inválido ou desativado</h2><p>Peça um novo link para a HIGIVARO.</p></div>'; return; }
  const MIN = d.atacado_min || 6, chave = 'pedido_' + token;
  const prods = d.produtos, porId = Object.fromEntries(prods.map((p) => [p.id, p]));
  let car = {}; try { car = JSON.parse(localStorage.getItem(chave) || '{}'); } catch { car = {}; }
  Object.keys(car).forEach((k) => { if (!porId[k] || !(car[k] > 0)) delete car[k]; });
  const guardar = () => localStorage.setItem(chave, JSON.stringify(car));
  const preco = (p, q) => (q >= MIN && p.atacado > 0 ? p.atacado : p.varejo);
  const grupos = [...new Set(prods.map((p) => p.grupo))];
  let limite = 40;
  app.innerHTML = `<div class="pc-topo"><img src="logo.png" alt="HIGIVARO"><div><b>Pedido de ${esc(d.cliente)}</b><small>${esc(d.empresa?.nome || 'HIGIVARO')}${d.empresa?.fone ? ' · WhatsApp ' + esc(d.empresa.fone) : ''}</small></div></div>
    <p class="dica" style="margin:0 0 10px">Escolha os produtos e as quantidades e toque em <b>Revisar pedido</b>. A partir de <b>${MIN} unidades</b> do mesmo item vale o <b>preço de atacado</b>. A HIGIVARO confirma a disponibilidade, o frete e a forma de pagamento.</p>
    <div class="linha pc-filtros"><input id="pcBusca" placeholder="🔎 Buscar produto (ex.: detergente, papel)" autocomplete="off"><select id="pcGrupo"><option value="">Todas as categorias</option>${grupos.map((g) => `<option>${esc(g)}</option>`).join('')}</select></div>
    <div id="pcLista"></div><div id="pcMais"></div>
    <div class="pc-barra" id="pcBarra" hidden><span id="pcResumo"></span><button class="btn pri" id="pcRevisar">Revisar pedido</button></div>`;
  const resumo = () => {
    const ids = Object.keys(car), tot = ids.reduce((s, k) => s + car[k] * preco(porId[k], car[k]), 0);
    $('#pcBarra').hidden = !ids.length; $('#pcResumo').innerHTML = `<b>${ids.length} ${ids.length === 1 ? 'item' : 'itens'}</b> · ${brl(tot)}`;
  };
  const linha = (p) => { const q = car[p.id] || 0, at = q >= MIN && p.atacado > 0;
    return `<div class="pc-prod${q ? ' tem' : ''}" data-id="${p.id}"><button type="button" class="pc-foto" data-foto="${esc(p.codigo)}" aria-label="Ver foto"><img src="fotos/${encodeURIComponent(p.codigo)}.jpg" alt="" loading="lazy" onerror="this.parentNode.classList.add('sem')"></button><div class="pc-info"><b>${esc(p.descricao)}</b><small>${esc([p.marca, p.unidade, p.caixa].filter(Boolean).join(' · '))}</small>
      <span class="pc-preco">${brl(p.varejo)}${p.atacado > 0 ? ` <small class="${at ? 'pc-atac on' : 'pc-atac'}">${MIN}+ un.: ${brl(p.atacado)}</small>` : ''}</span></div>
      <div class="pc-qtd"><button type="button" data-m="-1" aria-label="Menos">−</button><input inputmode="numeric" value="${q || ''}" placeholder="0" aria-label="Quantidade"><button type="button" data-m="1" aria-label="Mais">+</button></div></div>`; };
  const ligar = () => $$('#pcLista .pc-prod').forEach((el) => { if (el._muda) return; const p = porId[el.dataset.id], inp = $('input', el);
    const muda = (q) => { q = Math.max(0, Math.min(99999, Math.floor(Number(q) || 0))); if (q) car[p.id] = q; else delete car[p.id]; guardar(); const novo = document.createElement('div'); novo.innerHTML = linha(p); el.replaceWith(novo.firstElementChild); ligar(); resumo(); };
    el._muda = muda; $$('[data-m]', el).forEach((b) => (b.onclick = () => muda((car[p.id] || 0) + Number(b.dataset.m)))); inp.onchange = () => muda(inp.value);
    $('.pc-foto', el).onclick = (ev) => { if (ev.currentTarget.classList.contains('sem')) return; verFotoProduto(p); }; });
  const desenhar = () => {
    const t = semAcento($('#pcBusca').value).trim().split(/\s+/).filter(Boolean), g = $('#pcGrupo').value;
    const ls = prods.filter((p) => (!g || p.grupo === g) && t.every((w) => semAcento(`${p.descricao} ${p.marca || ''} ${p.codigo}`).includes(w)));
    $('#pcLista').innerHTML = ls.slice(0, limite).map(linha).join('') || '<p class="vazio">Nenhum produto encontrado.</p>';
    $('#pcMais').innerHTML = ls.length > limite ? `<button class="btn" id="pcVerMais" style="width:100%">Mostrar mais (${ls.length - limite})</button>` : '';
    if ($('#pcVerMais')) $('#pcVerMais').onclick = () => { limite += 40; desenhar(); };
    ligar();
    resumo();
  };
  let tb; $('#pcBusca').oninput = () => { clearTimeout(tb); tb = setTimeout(() => { limite = 40; desenhar(); }, 200); };
  $('#pcGrupo').onchange = () => { limite = 40; desenhar(); };
  $('#pcRevisar').onclick = async () => {
    // Na revisão o cliente ainda muda a quantidade ou tira o item; o carrinho e a lista acompanham.
    const linhaRev = (k) => { const p = porId[k], q = car[k], v = preco(p, q);
      return `<div class="pc-rev" data-id="${k}"><div class="pc-info"><b>${esc(p.descricao)}</b><small>${brl(v)} cada${q >= MIN && p.atacado > 0 ? ' <span class="pc-atac on">atacado</span>' : p.atacado > 0 ? ` · ${MIN}+ un.: ${brl(p.atacado)}` : ''}</small></div>
        <div class="pc-rev-dir"><div class="pc-qtd"><button type="button" data-rm="-1" aria-label="Menos">−</button><input inputmode="numeric" value="${q}" aria-label="Quantidade"><button type="button" data-rm="1" aria-label="Mais">+</button></div>
        <div class="pc-rev-tot"><b>${brl(q * v)}</b><button type="button" class="pc-tira" data-tira>🗑 Remover</button></div></div></div>`; };
    const totRev = () => brl(Object.keys(car).reduce((s, k) => s + car[k] * preco(porId[k], car[k]), 0));
    const montarRev = () => {
      const box = $('#pcRevLista'); if (!box) return;
      const ids = Object.keys(car).sort((a, b) => porId[a].descricao.localeCompare(porId[b].descricao));
      if (!ids.length) { const f = box.closest('.fundo-dialogo'); if (f?._fechar) f._fechar(); return; }
      box.innerHTML = ids.map(linhaRev).join('');
      $('#pcRevTot').textContent = 'Total ' + totRev();
      $$('.pc-rev', box).forEach((el) => { const k = el.dataset.id, inp = $('input', el);
        const muda = (q) => { q = Math.max(0, Math.min(99999, Math.floor(Number(q) || 0))); if (q) car[k] = q; else delete car[k]; guardar(); resumo(); montarRev(); };
        $$('[data-rm]', el).forEach((b) => (b.onclick = () => muda((car[k] || 0) + Number(b.dataset.rm))));
        inp.onchange = () => muda(inp.value);
        $('[data-tira]', el).onclick = () => muda(0); });
    };
    const obs = await dialogo(`<h2 style="margin-top:0">Revisar pedido</h2><p style="color:var(--muted);font-size:13px;margin:-6px 0 8px">Ajuste as quantidades ou toque em 🗑 para tirar um item.</p>
      <div id="pcRevLista" class="pc-rev-lista"></div><p class="total" id="pcRevTot" style="margin:8px 0"></p>
      <label>Observação (opcional)</label><textarea id="pcObs" rows="2" maxlength="500" placeholder="Ex.: entregar pela manhã, pagar no boleto…"></textarea>
      <p style="color:var(--muted);font-size:13px;margin:6px 0 0">Os preços podem ser confirmados pela HIGIVARO. Frete e forma de pagamento são combinados depois.</p>`, '✅ Enviar pedido', () => (Object.keys(car).length ? $('#pcObs').value.trim() : undefined), montarRev);
    desenhar();
    const ids = Object.keys(car);
    if (obs === null) return;
    const b = $('#pcRevisar'); b.disabled = true;
    try {
      const r = await ok(sb.rpc('pedido_enviar', { p_token: token, p_itens: ids.map((k) => ({ id: k, qtd: car[k] })), p_obs: obs || null }));
      car = {}; guardar();
      app.innerHTML = `<div class="card pc-fim"><img src="logo.png" alt="HIGIVARO" style="width:120px"><h2>✅ Pedido enviado!</h2><p>Pedido nº <b>${esc(r.numero)}</b> · ${r.itens} ${r.itens === 1 ? 'item' : 'itens'} · ${brl(r.total)}</p><p>A HIGIVARO vai conferir e entrar em contato para confirmar a entrega e o pagamento.</p><button class="btn" onclick="location.reload()">Fazer outro pedido</button></div>`;
      window.scrollTo(0, 0);
    } catch (e) { b.disabled = false; aviso('Não foi possível enviar: ' + (e.message || e), true); }
  };
  desenhar();
}

// ---------- PDF ----------
let logoData, logoCor = [2, 32, 66];
async function carregarLogo() {
  if (logoData !== undefined) return logoData;
  // Reduz a logo para JPEG de 360 px: o PDF fica leve (bom para mandar no WhatsApp).
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = 'logo.png'; });
    // A logo é retangular (3:2): mantém a proporção e boa resolução.
    const cv = document.createElement('canvas'); cv.width = 900; cv.height = 600; const g = cv.getContext('2d');
    g.drawImage(img, 0, 0, 900, 600);
    // Cor do fundo da logo (média das bordas) para o cabeçalho emendar sem "caixa" visível.
    const px = [[4, 300], [895, 300], [450, 4], [450, 595]].map(([x, y]) => g.getImageData(x, y, 1, 1).data);
    logoCor = [0, 1, 2].map((k) => Math.round(px.reduce((s, p) => s + p[k], 0) / px.length));
    logoData = cv.toDataURL('image/jpeg', 0.92);
  } catch { logoData = null; }
  return logoData;
}
// Cabeçalho padrão dos PDFs: faixa na cor da logo, logo 3:2, contatos da empresa e título à direita.
function cabecalhoPdf(pdf, c, logo, titulo, linha2, linha3) {
  const M = 12, VERDE = [108, 197, 49];
  const txt = (t, x, y, o = {}) => { pdf.setFont('helvetica', o.b ? 'bold' : 'normal'); pdf.setFontSize(o.s || 9); pdf.setTextColor(...(o.c || [255, 255, 255])); pdf.text(String(t ?? ''), x, y, o.a ? { align: o.a } : undefined); };
  pdf.setFillColor(...logoCor); pdf.rect(0, 0, 210, 40, 'F');
  pdf.setFillColor(...VERDE); pdf.rect(0, 40, 210, 1.4, 'F');
  if (logo) pdf.addImage(logo, 'JPEG', M - 2, 7, 39, 26);
  const xEmp = logo ? M + 44 : M;
  if (logo) { pdf.setDrawColor(60, 95, 140); pdf.setLineWidth(0.3); pdf.line(xEmp - 3, 9, xEmp - 3, 33); }
  else txt(c.name || 'HIGIVARO', xEmp, 15, { s: 18, b: true });
  const contatos = [[c.cnpj && 'CNPJ', c.cnpj], ['WhatsApp', c.phone], ['E-mail', c.email], ['Site', 'higivarooficial.github.io'], [c.address && 'Endereço', c.address]].filter(([r, v]) => r && v);
  contatos.forEach(([r, v], k) => { txt(r.toUpperCase(), xEmp, 12.5 + k * 5.2, { s: 6, b: true, c: [130, 170, 210] }); txt(v, xEmp + 16, 12.5 + k * 5.2, { s: 8, c: [225, 236, 248] }); });
  txt(titulo, 210 - M, 15, { s: titulo.length > 18 ? 12.5 : 15, b: true, a: 'right' });
  if (linha2) txt(linha2, 210 - M, 23, { s: 13, b: true, c: VERDE, a: 'right' });
  if (linha3) txt(linha3, 210 - M, 29.5, { s: 8, c: [220, 232, 245], a: 'right' });
}
function rodapePdf(pdf, c) {
  const M = 12, n = pdf.internal.getNumberOfPages();
  for (let p = 1; p <= n; p++) {
    pdf.setPage(p); pdf.setDrawColor(223, 231, 240); pdf.setLineWidth(0.3); pdf.line(M, 284, 210 - M, 284);
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(7.5); pdf.setTextColor(47, 134, 222); pdf.text('HIGIVARO  •  Qualidade  •  Variedade  •  Confiança', M, 288.5);
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7); pdf.setTextColor(96, 114, 138); pdf.text('WhatsApp ' + (c.phone || '') + '   •   higivarooficial.github.io', M, 292.5);
    pdf.setFontSize(7.5); pdf.text(`Página ${p} de ${n}`, 210 - M, 290.5, { align: 'right' });
  }
}
// Relatório de contas a receber (o que está em aberto), agrupado por vencimento.
async function pdfReceber(vendas, filtro) {
  const c = S.empresa || {};
  const { jsPDF } = window.jspdf; const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const logo = await carregarLogo();
  const M = 12, L = 186, NAVY = [3, 35, 68], TINTA = [13, 42, 74], CINZA = [96, 114, 138], LINHA = [223, 231, 240], FUNDO = [244, 247, 251], VERMELHO = [200, 55, 55];
  const agora = new Date().toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).slice(0, 17).replace(',', ' às');
  cabecalhoPdf(pdf, c, logo, 'CONTAS A RECEBER', 'Em aberto', 'Gerado em ' + agora);
  const soma = (l) => l.reduce((s, v) => s + Number(v.total), 0);
  const venc = vendas.filter((v) => diasAtraso(v.due_date) > 0);
  // Quadros de resumo
  let y = 48; const w = (L - 9) / 4;
  [['Total em aberto', brl(soma(vendas)), TINTA], ['Vencido', brl(soma(venc)), VERMELHO], ['A vencer', brl(soma(vendas) - soma(venc)), TINTA], ['Vendas / clientes', `${vendas.length} / ${new Set(vendas.map((v) => v.client_code || v.client_name)).size}`, TINTA]].forEach(([r, v, cor], k) => {
    const x = M + k * (w + 3); pdf.setFillColor(...FUNDO); pdf.setDrawColor(...LINHA); pdf.roundedRect(x, y, w, 17, 2, 2, 'FD');
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(6.5); pdf.setTextColor(...CINZA); pdf.text(r.toUpperCase(), x + 4, y + 6);
    pdf.setFontSize(12); pdf.setTextColor(...cor); pdf.text(v, x + 4, y + 13);
  });
  y += 22;
  if (filtro) { pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8); pdf.setTextColor(...CINZA); pdf.text(filtro, M, y); y += 4; }
  pdf.autoTable({
    startY: y + 1, margin: { left: M, right: M, top: 20, bottom: 22 },
    head: [['Venda', 'Cód.', 'Cliente', 'Telefone', 'Emissão', 'Vencimento', 'Situação', 'Forma', 'Valor']],
    body: vendas.map((v) => [v.number, v.client_code || '', v.client_name, v.client_phone || '', dataBR(v.date), dataBR(v.due_date), textoPrazo(v.due_date), v.payment_method || '', brl(v.total)]),
    foot: [[{ content: `TOTAL EM ABERTO (${vendas.length} ${vendas.length === 1 ? 'venda' : 'vendas'})`, colSpan: 8, styles: { halign: 'right' } }, brl(soma(vendas))]],
    theme: 'plain',
    styles: { font: 'helvetica', fontSize: 7.8, cellPadding: { top: 2, bottom: 2, left: 1.6, right: 1.6 }, textColor: TINTA, lineColor: LINHA, lineWidth: { bottom: 0.2 }, valign: 'middle' },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.3, lineWidth: 0 },
    footStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9 },
    alternateRowStyles: { fillColor: [248, 250, 253] },
    columnStyles: { 0: { cellWidth: 13 }, 1: { cellWidth: 10, textColor: CINZA }, 3: { cellWidth: 25 }, 4: { cellWidth: 18.5 }, 5: { cellWidth: 19 }, 6: { cellWidth: 26 }, 7: { cellWidth: 17 }, 8: { cellWidth: 22, halign: 'right', fontStyle: 'bold' } },
    didParseCell: (d) => {
      if (d.section === 'body' && d.column.index === 6) { const t = String(d.cell.raw); d.cell.styles.fontStyle = 'bold'; d.cell.styles.textColor = t.startsWith('Vencida') ? VERMELHO : t.startsWith('Vence hoje') ? [190, 120, 0] : [60, 140, 30]; } if (d.section === 'head' && d.column.index === 8) d.cell.styles.halign = 'right'; },
    didDrawPage: (d) => { if (d.pageNumber > 1) { pdf.setFillColor(...NAVY); pdf.rect(0, 0, 210, 14, 'F'); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9); pdf.setTextColor(255, 255, 255); pdf.text('HIGIVARO  •  Contas a receber  •  ' + agora, M, 9); } },
  });
  if (!vendas.length) { pdf.setFont('helvetica', 'normal'); pdf.setFontSize(10); pdf.setTextColor(...CINZA); pdf.text('Nenhuma venda em aberto.', 105, y + 25, { align: 'center' }); }
  rodapePdf(pdf, c);
  pdf.save(`Contas-a-receber-${hoje()}.pdf`);
}

// PDF profissional (orçamento e venda): cabeçalho azul com logo, quadro do cliente, tabela listrada, totais em destaque e rodapé com página.
// Pix "copia e cola" (BR Code do Banco Central, padrão EMV) com a chave da empresa (CNPJ, conta Cora), o valor e a identificação
// do documento. Montado aqui, sem API e sem custo; a baixa continua pelo botão "Já recebi" (pedido do dono, 14/12/2026).
function pixCopiaCola({ chave, nome, cidade, valor, txid }) {
  const limpa = (t, n) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ]/g, '').toUpperCase().trim().slice(0, n);
  const f = (id, v) => id + String(v.length).padStart(2, '0') + v;
  const id = String(txid || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  const p = f('00', '01') + f('26', f('00', 'br.gov.bcb.pix') + f('01', chave)) + f('52', '0000') + f('53', '986') + (valor > 0 ? f('54', Number(valor).toFixed(2)) : '') +
    f('58', 'BR') + f('59', limpa(nome, 25) || 'HIGIVARO') + f('60', limpa(cidade, 15) || 'BARREIRAS') + f('62', f('05', id)) + '6304';
  let crc = 0xffff;
  for (let i = 0; i < p.length; i++) { crc ^= p.charCodeAt(i) << 8; for (let k = 0; k < 8; k++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff; }
  return p + crc.toString(16).toUpperCase().padStart(4, '0');
}
const pixChave = (c) => String((c || {}).pix_chave || (c || {}).cnpj || '').replace(/\D/g, '');
function pixDoc(c, valor, txid) {
  const chave = pixChave(c); if (!chave || !(valor > 0) || !window.qrcode) return null;
  const cc = pixCopiaCola({ chave, nome: 'HIGIVARO', cidade: 'Barreiras', valor, txid });
  const q = window.qrcode(0, 'M'); q.addData(cc); q.make();
  return { cc, q, png: q.createDataURL(8, 2), txid: String(txid).replace(/[^A-Za-z0-9]/g, '') };
}
// Janela do Pix de uma venda em aberto: QR Code, copia e cola e "Já recebi" (dá a baixa como Pix, hoje). Sem envio pelo sistema:
// quem manda para o cliente é o usuário (pedido do dono, 14/12/2026).
async function dialogoPix(v, aoReceber) {
  if (!S.empresa) S.empresa = await ok(sb.from('company_settings').select('*').eq('id', 1).maybeSingle());
  const px = pixDoc(S.empresa, Number(v.total), 'VENDA' + v.number);
  if (!px) return aviso('Não deu para montar o Pix: confira o CNPJ em Admin › Dados da empresa.', true);
  const r = await dialogo(`<div class="pix-dlg"><h2>💠 Pix da venda nº ${esc(v.number)}</h2><small>${esc(v.client_name || '')}</small>
      <div class="pix-valor">${brl(v.total)}</div><div class="pix-qr"><img src="${px.png}" alt="QR Code do Pix"></div>
      <small style="display:block">Recebedor: <b>HIGIVARO</b> · CNPJ ${esc(S.empresa.cnpj || '')} · identificação <b>${px.txid}</b></small>
      <div class="pix-cc">${esc(px.cc)}</div>
      <div class="pix-bts"><button class="btn" type="button" id="pxCopia">📋 Copiar código</button></div></div>`,
    aoReceber ? '✅ Já recebi' : 'Fechar', () => true, () => {
      $('#pxCopia').onclick = async () => { try { await navigator.clipboard.writeText(px.cc); aviso('Código Pix copiado.'); } catch { aviso('Não deu para copiar: segure o código e copie.', true); } };
    });
  if (r && aoReceber) await aoReceber();
}
// ---------- Proposta comercial em PDF (15/12/2026) ----------
// A partir do orçamento: capa com a apresentação da HIGIVARO, os itens com foto, totais, condições, fichas (FDS/ficha técnica) e contato.
// Os textos ficam em Admin › Empresa (proposta_config); em branco, usa os padrões abaixo.
const PROPOSTA_PADRAO = {
  apresentacao: 'A HIGIVARO é uma distribuidora de produtos de limpeza, higiene e descartáveis em Barreiras-BA. Atendemos empresas, escolas, clínicas, restaurantes, condomínios e órgãos públicos com marcas reconhecidas, estoque próprio e entrega rápida.',
  diferenciais: 'Mais de 1.000 produtos de limpeza, higiene e descartáveis\nEntrega própria em Barreiras e região\nPreço de atacado a partir de 6 unidades do item\nFichas técnicas e FDS dos produtos químicos\nAtendimento direto pelo WhatsApp',
  condicoes: '',
};
// Foto do produto (fotos/<código>.jpg) reduzida para o PDF ficar leve. null se não tiver.
const fotoPdfCache = {};
function fotoParaPdf(code) {
  if (code in fotoPdfCache) return fotoPdfCache[code];
  return (fotoPdfCache[code] = new Promise((fim) => {
    const i = new Image(); i.crossOrigin = 'anonymous';
    i.onload = () => { try { const t = 220, cv = document.createElement('canvas'); cv.width = t; cv.height = t; const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, t, t); const r = Math.min(t / i.width, t / i.height), w = i.width * r, h = i.height * r; g.drawImage(i, (t - w) / 2, (t - h) / 2, w, h); fim(cv.toDataURL('image/jpeg', 0.8)); } catch { fim(null); } };
    i.onerror = () => fim(null); i.src = 'fotos/' + encodeURIComponent(code) + '.jpg';
  }));
}
async function pdfProposta(q, itens) {
  const c = S.empresa || {}, cfg = { ...PROPOSTA_PADRAO, ...Object.fromEntries(Object.entries(c.proposta_config || {}).filter(([, v]) => String(v || '').trim())) };
  const { jsPDF } = window.jspdf; const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const [logo, fotos, docs] = await Promise.all([
    carregarLogo(),
    Promise.all(itens.map((i) => fotoParaPdf(i.code))),
    itens.some((i) => i.product_id) ? ok(sb.from('produto_documentos').select('product_id,tipo,url,numero,validade').in('product_id', itens.map((i) => i.product_id).filter(Boolean)).in('tipo', ['fds', 'ficha', 'anvisa'])).catch(() => []) : [],
  ]);
  const NAVY = [3, 35, 68], AZUL = [47, 134, 222], VERDE = [108, 197, 49], TINTA = [13, 42, 74], CINZA = [96, 114, 138], LINHA = [223, 231, 240], FUNDO = [244, 247, 251];
  const M = 12, L = 210 - M * 2, nf = (v) => String(Number(v)).replace('.', ',');
  const txt = (t, x, y, o = {}) => { pdf.setFont('helvetica', o.b ? 'bold' : 'normal'); pdf.setFontSize(o.s || 9); pdf.setTextColor(...(o.c || TINTA)); pdf.text(t, x, y, o.a ? { align: o.a } : undefined); };
  const bloco = (t, x, y, w, o = {}) => { pdf.setFont('helvetica', o.b ? 'bold' : 'normal'); pdf.setFontSize(o.s || 9.5); const ls = pdf.splitTextToSize(String(t || ''), w); pdf.setTextColor(...(o.c || TINTA)); pdf.text(ls, x, y, { lineHeightFactor: 1.35 }); return y + ls.length * (o.s || 9.5) * 0.3528 * 1.35; };
  const titulo = (t, y) => { pdf.setFillColor(...VERDE); pdf.rect(M, y - 4, 1.6, 5.5, 'F'); txt(t, M + 4, y, { s: 12, b: true, c: NAVY }); return y + 6; };
  const validade = validadeOrc(q);

  cabecalhoPdf(pdf, c, logo, 'PROPOSTA COMERCIAL', 'Nº ' + q.number, `Emissão: ${dataBR(q.date)} · Válida até ${dataBR(validade)}`);
  let y = 50;
  // Para quem
  pdf.setFillColor(...FUNDO); pdf.setDrawColor(...LINHA); pdf.setLineWidth(0.3); pdf.roundedRect(M, y, L, 22, 2.5, 2.5, 'FD');
  txt('PROPOSTA PARA', M + 5, y + 6, { s: 6.5, b: true, c: CINZA });
  txt(pdf.splitTextToSize(q.client_name || '—', L - 10)[0], M + 5, y + 12, { s: 13, b: true });
  txt([q.client_doc, q.client_phone, q.client_email].filter(Boolean).join('   •   ') || ' ', M + 5, y + 18, { s: 8.5, c: CINZA });
  y += 30;
  y = titulo('Quem somos', y); y = bloco(cfg.apresentacao, M, y, L) + 4;
  const difs = String(cfg.diferenciais || '').split('\n').map((s) => s.trim()).filter(Boolean);
  if (difs.length) {
    y = titulo('Por que a HIGIVARO', y);
    const col = Math.ceil(difs.length / 2), w = (L - 6) / 2;
    let yA = y, yB = y;
    difs.forEach((d, k) => { const esq = k < col, x = esq ? M : M + w + 6, yy = esq ? yA : yB; pdf.setFillColor(...VERDE); pdf.circle(x + 1.6, yy - 1.2, 1.2, 'F'); const ny = bloco(d, x + 5, yy, w - 6, { s: 9 }) + 1.5; if (esq) yA = ny; else yB = ny; });
    y = Math.max(yA, yB) + 3;
  }

  // Itens com foto
  y = titulo('Produtos', y + 2);
  const pct = Number(q.discount_percent || 0), bruto = itens.reduce((s, i) => s + Number(i.quantity) * Number(i.unit_price), 0);
  const FT = 14; // lado da foto em mm
  pdf.autoTable({
    startY: y, margin: { left: M, right: M, top: 22, bottom: 22 },
    head: [['', 'Produto', 'Qtd', 'Unitário', 'Total']], rowPageBreak: 'avoid',
    body: itens.map((i) => ['', i.description, nf(i.quantity), brl(i.unit_price), brl(Number(i.quantity) * Number(i.unit_price))]),
    theme: 'plain',
    styles: { font: 'helvetica', fontSize: 8.6, cellPadding: { top: 2, bottom: 2, left: 2, right: 2 }, textColor: TINTA, lineColor: LINHA, lineWidth: { bottom: 0.2 }, valign: 'middle', minCellHeight: FT + 3 },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.8, lineWidth: 0, minCellHeight: 0 },
    columnStyles: { 0: { cellWidth: FT + 4 }, 1: { valign: 'top', fontStyle: 'bold', cellPadding: { top: 3.2, bottom: 6, left: 2, right: 2 } }, 2: { cellWidth: 14, halign: 'right' }, 3: { cellWidth: 26, halign: 'right' }, 4: { cellWidth: 28, halign: 'right', fontStyle: 'bold' } },
    didParseCell: (d) => { if (d.section === 'head' && d.column.index >= 2) d.cell.styles.halign = 'right'; },
    didDrawCell: (d) => {
      if (d.section !== 'body' || d.row.index < 0) return;
      if (d.column.index === 1) { const i = itens[d.row.index]; if (i) txt([i.brand, i.unit, 'cód. ' + i.code].filter(Boolean).join(' · '), d.cell.x + 2, d.cell.y + d.cell.height - 3, { s: 7.3, c: CINZA }); }
      if (d.column.index === 0) { const f = fotos[d.row.index]; if (f) pdf.addImage(f, 'JPEG', d.cell.x + 2, d.cell.y + (d.cell.height - FT) / 2, FT, FT); else { pdf.setFillColor(...FUNDO); pdf.roundedRect(d.cell.x + 2, d.cell.y + (d.cell.height - FT) / 2, FT, FT, 1.5, 1.5, 'F'); } }
    },
    didDrawPage: (d) => { if (d.pageNumber > 1) { pdf.setFillColor(...NAVY); pdf.rect(0, 0, 210, 14, 'F'); txt(`${c.name || 'HIGIVARO'}  •  Proposta comercial Nº ${q.number}`, M, 9, { s: 9, b: true, c: [255, 255, 255] }); txt(q.client_name || '', 210 - M, 9, { s: 8, c: [220, 232, 245], a: 'right' }); } },
  });
  y = pdf.lastAutoTable.finalY + 6;

  // Totais
  if (y + 34 > 275) { pdf.addPage(); y = 22; }
  const xT = 210 - M - 78;
  txt('Subtotal', xT + 3, y + 5, { s: 9, c: CINZA }); txt(brl(bruto), 210 - M - 3, y + 5, { s: 9, a: 'right' });
  txt(`Desconto${pct ? ' (' + nf(pct) + '%)' : ''}`, xT + 3, y + 11, { s: 9, c: CINZA }); txt(pct ? '- ' + brl(bruto * pct / 100) : brl(0), 210 - M - 3, y + 11, { s: 9, a: 'right' });
  pdf.setFillColor(...NAVY); pdf.roundedRect(xT, y + 15, 78, 14, 2.5, 2.5, 'F');
  txt('TOTAL', xT + 4, y + 23.8, { s: 10, b: true, c: [255, 255, 255] }); txt(brl(bruto * (1 - pct / 100)), 210 - M - 4, y + 24.2, { s: 15, b: true, c: VERDE, a: 'right' });
  // Condições (esquerda dos totais)
  const cond = [
    'Pagamento: ' + (q.payment_method || 'a combinar') + '.',
    q.freight_type === 'CIF' ? 'Entrega: feita pela HIGIVARO, sem custo de frete.' : q.freight_type === 'FOB' ? `Frete por conta do cliente${q.freight_carrier ? ' (' + q.freight_carrier + (q.freight_value ? ' · ' + brl(q.freight_value) : '') + ')' : ''}.` : 'Entrega: a combinar.',
    `Validade da proposta: ${VALIDADE_ORC_DIAS} dias (até ${dataBR(validade)}).`,
    'Preço de atacado a partir de 6 unidades do mesmo item.',
    ...String(cfg.condicoes || '').split('\n').map((s) => s.trim()).filter(Boolean),
  ];
  let yc = y + 2; txt('CONDIÇÕES', M, yc + 2, { s: 6.5, b: true, c: CINZA }); yc += 6;
  cond.forEach((t) => { yc = bloco('• ' + t, M, yc, xT - M - 6, { s: 8.6 }) + 0.6; });
  y = Math.max(y + 34, yc) + 4;
  const obs = [q.observations, c.observations_text].filter(Boolean).join('\n');
  if (obs) { if (y + 14 > 275) { pdf.addPage(); y = 22; } txt('INFORMAÇÃO ADICIONAL', M, y, { s: 6.5, b: true, c: CINZA }); y = bloco(obs, M, y + 4.5, L, { s: 8.6 }) + 4; }

  // Fichas dos produtos (links clicáveis no PDF)
  const porProd = {}; docs.forEach((d) => (porProd[d.product_id] = porProd[d.product_id] || []).push(d));
  const comFicha = itens.filter((i) => porProd[i.product_id]);
  if (comFicha.length) {
    if (y + 20 > 275) { pdf.addPage(); y = 22; }
    y = titulo('Fichas dos produtos', y + 2);
    y = bloco('FDS (Ficha com Dados de Segurança) e ficha técnica publicadas pelo fabricante. Clique para abrir.', M, y, L, { s: 8.3, c: CINZA }) + 1;
    const rot = { fds: 'FDS', ficha: 'Ficha técnica', anvisa: 'ANVISA' };
    for (const i of comFicha) {
      if (y > 272) { pdf.addPage(); y = 22; }
      const nome = pdf.splitTextToSize(i.description, 110)[0]; txt(nome, M, y, { s: 8.5 });
      let x = M + 114;
      for (const d of porProd[i.product_id].sort((a, b) => a.tipo.localeCompare(b.tipo))) {
        const r = rot[d.tipo] + (d.tipo === 'anvisa' && d.numero ? ' ' + d.numero : '');
        pdf.setFont('helvetica', 'bold'); pdf.setFontSize(8.5); pdf.setTextColor(...AZUL);
        if (d.url) pdf.textWithLink(r, x, y, { url: d.url }); else pdf.text(r, x, y);
        x += pdf.getTextWidth(r) + 6;
      }
      y += 5.2;
    }
  }
  // Contato
  if (y + 24 > 278) { pdf.addPage(); y = 22; }
  y += 4; pdf.setFillColor(...FUNDO); pdf.setDrawColor(...LINHA); pdf.roundedRect(M, y, L, 20, 2.5, 2.5, 'FD');
  txt('Ficou com alguma dúvida ou quer fechar?', M + 5, y + 7.5, { s: 10.5, b: true, c: NAVY });
  txt(`Fale com ${q.employee_name ? q.employee_name.split(' ')[0] : 'a gente'} pelo WhatsApp ${c.phone || ''}${c.email ? '  •  ' + c.email : ''}`, M + 5, y + 14, { s: 9, c: TINTA });
  rodapePdf(pdf, c);
  pdf.save(`Proposta-HIGIVARO-${q.number}.pdf`);
}
async function pdfDocumento(titulo, doc, itens, empresa) {
  const c = empresa || S.empresa || {};
  const ehVenda = titulo !== 'ORÇAMENTO';
  const { jsPDF } = window.jspdf; const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const logo = await carregarLogo();
  const NAVY = [3, 35, 68], AZUL = [47, 134, 222], VERDE = [108, 197, 49], TINTA = [13, 42, 74], CINZA = [96, 114, 138], LINHA = [223, 231, 240], FUNDO = [244, 247, 251];
  const M = 12, L = 210 - M * 2, num = (v) => String(Number(v)).replace('.', ',');
  const cor = (fn, rgb) => pdf[fn](...rgb);
  const txt = (t, x, y, o = {}) => { pdf.setFont('helvetica', o.b ? 'bold' : 'normal'); pdf.setFontSize(o.s || 9); cor('setTextColor', o.c || TINTA); pdf.text(String(t ?? ''), x, y, o.a ? { align: o.a } : undefined); };
  const rotulo = (t, x, y) => txt(String(t).toUpperCase(), x, y, { s: 6.5, b: true, c: CINZA });

  cabecalhoPdf(pdf, c, logo, ehVenda ? 'PEDIDO DE VENDA' : 'ORÇAMENTO', 'Nº ' + doc.number, `Emissão: ${dataBR(doc.date)}${doc.time ? ' às ' + doc.time : ''}${ehVenda ? '' : ' · Válido até ' + dataBR(validadeOrc(doc))}`);

  // Quadro do cliente
  let y = 48;
  cor('setFillColor', FUNDO); cor('setDrawColor', LINHA); pdf.setLineWidth(0.3); pdf.roundedRect(M, y, L, 31, 2.5, 2.5, 'FD');
  rotulo(doc.client_code ? 'Cliente  •  código ' + doc.client_code : 'Cliente', M + 5, y + 6);
  txt(doc.client_name || '—', M + 5, y + 11.5, { s: 11.5, b: true });
  const col = [M + 5, M + 62, M + 118];
  rotulo('CPF / CNPJ', col[0], y + 18); txt(doc.client_doc || '—', col[0], y + 22.5, { s: 9 });
  rotulo('Telefone', col[1], y + 18); txt(doc.client_phone || '—', col[1], y + 22.5, { s: 9 });
  rotulo('E-mail', col[2], y + 18); txt(pdf.splitTextToSize(String(doc.client_email || '—').toLowerCase(), 62)[0], col[2], y + 22.5, { s: 9 });
  const extra = ehVenda ? [['Vendedor', doc.employee_name || '—'], ['Orçamento de origem', doc.quote_number ? 'Nº ' + doc.quote_number : '—'], doc.freight_type ? ['Frete', freteCurto(doc.freight_type)] : ['Situação', doc.status === 'devolvida' ? 'Devolvida' : 'Confirmada']]
    : [['Vendedor', doc.employee_name || '—'], doc.freight_type ? ['Frete', freteCurto(doc.freight_type)] : ['Validade da proposta', VALIDADE_ORC_DIAS + ' dias'], doc.price_table ? ['Tabela de preço', doc.price_table === 'atacado' ? 'Atacado' : 'Varejo'] : ['Itens', String(itens.length)]];
  extra.forEach(([r, v], k) => {
    rotulo(r, col[k], y + 27.5);
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(6.5); const w = pdf.getTextWidth(r.toUpperCase());
    txt(v, col[k] + w + 2, y + 27.5, { s: 7.5, b: true });
  });
  y += 37;

  // Tabela de itens
  const pct = Number(doc.discount_percent || 0);
  const bruto = itens.reduce((s, i) => s + Number(i.quantity) * Number(i.unit_price), 0);
  pdf.autoTable({
    startY: y, margin: { left: M, right: M, top: 22, bottom: 22 },
    head: [['#', 'Código', 'Descrição', 'Marca', 'Un.', 'Qtd', 'Unitário', 'Total']],
    body: itens.map((i, k) => [k + 1, i.code, i.description, i.brand || '', i.unit || '', num(i.quantity), brl(i.unit_price), brl(Number(i.quantity) * Number(i.unit_price))]),
    theme: 'plain',
    styles: { font: 'helvetica', fontSize: 8.3, cellPadding: { top: 2.2, bottom: 2.2, left: 2, right: 2 }, textColor: TINTA, lineColor: LINHA, lineWidth: { bottom: 0.2 }, valign: 'middle' },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.8, lineWidth: 0 },
    alternateRowStyles: { fillColor: [248, 250, 253] },
    columnStyles: { 0: { cellWidth: 8, halign: 'center', textColor: CINZA }, 1: { cellWidth: 15, textColor: CINZA }, 3: { cellWidth: 24, textColor: CINZA }, 4: { cellWidth: 10, halign: 'center' }, 5: { cellWidth: 12, halign: 'right' }, 6: { cellWidth: 24, halign: 'right' }, 7: { cellWidth: 26, halign: 'right', fontStyle: 'bold' } },
    didParseCell: (d) => { if (d.section === 'head' && d.column.index >= 5) d.cell.styles.halign = 'right'; if (d.section === 'head' && [0, 4].includes(d.column.index)) d.cell.styles.halign = 'center'; },
    didDrawPage: (d) => {
      if (d.pageNumber > 1) { cor('setFillColor', NAVY); pdf.rect(0, 0, 210, 14, 'F'); txt(`${c.name || 'HIGIVARO'}  •  ${ehVenda ? 'Pedido de venda' : 'Orçamento'} Nº ${doc.number}`, M, 9, { s: 9, b: true, c: [255, 255, 255] }); txt(doc.client_name || '', 210 - M, 9, { s: 8, c: [220, 232, 245], a: 'right' }); }
    },
  });
  y = pdf.lastAutoTable.finalY + 6;

  // Totais (direita) e condições (esquerda)
  const alturaBloco = 40 + (ehVenda ? 26 : 0);
  if (y + alturaBloco > 275) { pdf.addPage(); y = 22; }
  const xT = 210 - M - 78;
  txt('Subtotal', xT + 3, y + 5, { s: 9, c: CINZA }); txt(brl(bruto), 210 - M - 3, y + 5, { s: 9, a: 'right' });
  txt(`Desconto${pct ? ' (' + num(pct) + '%)' : ''}`, xT + 3, y + 11, { s: 9, c: CINZA }); txt(pct ? '- ' + brl(bruto * pct / 100) : brl(0), 210 - M - 3, y + 11, { s: 9, a: 'right', c: pct ? [200, 60, 60] : TINTA });
  cor('setFillColor', NAVY); pdf.roundedRect(xT, y + 15, 78, 14, 2.5, 2.5, 'F');
  txt('TOTAL', xT + 4, y + 23.8, { s: 10, b: true, c: [255, 255, 255] });
  txt(brl(bruto * (1 - pct / 100)), 210 - M - 4, y + 24.2, { s: 15, b: true, c: VERDE, a: 'right' });

  const lw = xT - M - 6;
  // Frete no documento: CIF não mostra valor (a entrega é da HIGIVARO); FOB mostra transportadora, valor e prazo (pagos pelo cliente).
  const condFrete = doc.freight_type === 'CIF' ? 'Frete CIF: entrega feita pela HIGIVARO, sem custo de frete para o cliente.'
    : doc.freight_type === 'FOB' ? (doc.freight_carrier ? `Frete FOB (pago pelo cliente): ${doc.freight_carrier} · ${brl(doc.freight_value)}${doc.freight_days ? ' · prazo ' + diasUteis(doc.freight_days) : ''}.` : 'Frete FOB: por conta do cliente (retira ou contrata o transporte).')
    : 'Entrega: combinada pelo WhatsApp ' + (c.phone || '') + '.';
  // Pagamento: a forma escolhida pelo cliente (venda: com vencimento ou "pago"; orçamento: a combinada no orçamento).
  const condPag = !doc.payment_method ? 'Pagamento: a combinar.'
    : ehVenda && doc.payment_status === 'recebido' ? `Pagamento: ${doc.payment_method} (pago${doc.received_at ? ' em ' + dataBR(doc.received_at) : ''}).`
    : ehVenda && doc.payment_status === 'aberto' ? `Pagamento: ${doc.payment_method}${doc.due_date ? ' · vencimento ' + dataBR(doc.due_date) : ''}.`
    : `Pagamento: ${doc.payment_method}.`;
  const cond = [condPag, condFrete, ehVenda ? 'Confira os produtos no recebimento.' : 'Preços válidos por 7 dias a partir da emissão.'];
  // Cada condição quebra em linhas dentro do quadro (nada passa da borda); o quadro cresce se precisar.
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8.3);
  const linhasCond = cond.map((t) => pdf.splitTextToSize(t, lw - 8)), nLin = linhasCond.reduce((s, l) => s + l.length, 0), hCond = Math.max(29, 9 + nLin * 4.4 + 2);
  cor('setFillColor', FUNDO); cor('setDrawColor', LINHA); pdf.roundedRect(M, y, lw, hCond, 2.5, 2.5, 'FD');
  rotulo('Condições', M + 4, y + 5.5);
  let yc = y + 11; linhasCond.forEach((ls) => ls.forEach((l) => { txt(l, M + 4, yc, { s: 8.3 }); yc += 4.4; }));
  y += Math.max(35, hCond + 6);

  // Pague com Pix: só quando a forma de pagamento marcada é Pix (pedido do dono, 14/12/2026), no orçamento e na venda ainda não paga
  // (QR com o valor total e a identificação do documento).
  const ehPix = String(doc.payment_method || '').trim().toLowerCase() === 'pix';
  const pagoJa = ehVenda && (doc.payment_status === 'recebido' || doc.status === 'devolvida' || doc.bonificacao);
  const px = !ehPix || pagoJa ? null : pixDoc(c, r2(bruto * (1 - pct / 100)), (ehVenda ? 'VENDA' : 'ORC') + doc.number);
  if (px) {
    if (y + 38 > 278) { pdf.addPage(); y = 22; }
    cor('setFillColor', [242, 249, 236]); cor('setDrawColor', VERDE); pdf.setLineWidth(0.5); pdf.roundedRect(M, y, L, 34, 2.5, 2.5, 'FD');
    // QR desenhado em vetor (nítido na impressão): fundo branco e um quadrado por módulo escuro.
    const n = px.q.getModuleCount(), lado = 28, mod = lado / (n + 2); pdf.setFillColor(255, 255, 255); pdf.rect(M + 3, y + 3, lado, lado, 'F'); pdf.setFillColor(0, 0, 0);
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (px.q.isDark(r, k)) pdf.rect(M + 3 + (k + 1) * mod, y + 3 + (r + 1) * mod, mod + 0.02, mod + 0.02, 'F');
    const xp = M + 36;
    txt('Pague com Pix', xp, y + 8, { s: 12, b: true, c: NAVY });
    txt('Aponte a câmera do app do banco para o QR Code ou use o Pix copia e cola abaixo.', xp, y + 13.5, { s: 8.3, c: CINZA });
    txt(`Valor: ${brl(r2(bruto * (1 - pct / 100)))}   •   Identificação: ${px.txid}   •   Recebedor: ${c.name || 'HIGIVARO'} · CNPJ ${c.cnpj || ''}`, xp, y + 18.5, { s: 8.3, b: true });
    pdf.setFont('courier', 'normal'); pdf.setFontSize(6.4); cor('setTextColor', TINTA);
    pdf.text(pdf.splitTextToSize(px.cc, L - 40), xp, y + 23.5);
    y += 40;
  }
  const obs = [doc.observations, c.observations_text].filter(Boolean).join('\n');
  if (obs) {
    const linhas = pdf.splitTextToSize(obs, L - 8);
    if (y + 10 + linhas.length * 4 > 275) { pdf.addPage(); y = 22; }
    rotulo('Observações e informações adicionais', M, y + 2); txt(linhas, M, y + 7, { s: 8.3 }); y += 9 + linhas.length * 4;
  }
  if (ehVenda) {
    // Assinaturas: cliente (recebimento) e vendedor, com nome embaixo e data.
    if (y + 40 > 278) { pdf.addPage(); y = 22; }
    txt('Declaro que recebi os produtos acima em perfeito estado e nas quantidades indicadas.', M, y + 6, { s: 8, c: CINZA });
    txt('Data do recebimento: ____ / ____ / ________', M, y + 12, { s: 8, c: CINZA });
    y += 30; const w = (L - 14) / 2; cor('setDrawColor', TINTA); pdf.setLineWidth(0.35);
    [[M, 'ASSINATURA DO CLIENTE', doc.client_name], [M + w + 14, 'ASSINATURA DO VENDEDOR', doc.employee_name]].forEach(([x, r, nome]) => {
      pdf.line(x, y, x + w, y);
      txt(r, x + w / 2, y + 4.5, { s: 6.8, b: true, c: CINZA, a: 'center' });
      txt(pdf.splitTextToSize(String(nome || ''), w)[0] || '', x + w / 2, y + 9, { s: 8.3, a: 'center' });
    });
  }

  // Rodapé com numeração em todas as páginas
  const n = pdf.internal.getNumberOfPages();
  for (let p = 1; p <= n; p++) {
    pdf.setPage(p);
    cor('setDrawColor', LINHA); pdf.setLineWidth(0.3); pdf.line(M, 284, 210 - M, 284);
    txt('HIGIVARO  •  Qualidade  •  Variedade  •  Confiança', M, 288.5, { s: 7.5, b: true, c: AZUL });
    txt('WhatsApp ' + (c.phone || '') + '   •   higivarooficial.github.io', M, 292.5, { s: 7, c: CINZA });
    txt(`Página ${p} de ${n}`, 210 - M, 290.5, { s: 7.5, c: CINZA, a: 'right' });
  }
  pdf.save(`${ehVenda ? 'Venda' : 'Orcamento'}-${doc.number}-${String(doc.client_name || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '-').slice(0, 30)}.pdf`);
}

// ---------- Pedido sem internet ----------
// Com internet, o sistema guarda no aparelho os produtos ativos (preços) e os clientes. Sem internet, o vendedor monta o pedido
// por esses dados; ele fica na fila do aparelho e, quando a internet volta, vira orçamento em rascunho (origem 'offline')
// para conferir estoque e preço antes de confirmar. Ao sair do sistema, os dados guardados e a fila do aparelho são apagados.
const OFF_DADOS = 'hgv_off_dados', OFF_FILA = 'hgv_off_pedidos', OFF_HORAS = 6;
const offLer = (k, pad) => { try { return JSON.parse(localStorage.getItem(k)) ?? pad; } catch { return pad; } };
const offGravar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const offFila = () => offLer(OFF_FILA, []);
const offDados = () => offLer(OFF_DADOS, null);
function offLimpar() { localStorage.removeItem(OFF_DADOS); localStorage.removeItem(OFF_FILA); }
async function offAtualizar(forcar = false) {
  if (!S.perfil || !pode('orcamentos') || !navigator.onLine) return;
  const d = offDados(); if (!forcar && d && d.uid === S.perfil.id && Date.now() - d.em < OFF_HORAS * 36e5) return;
  const [ps, cs] = await Promise.all([ok(sb.from('products').select('id,code,description,brand,unit,price,price_wholesale,stock').eq('active', true).order('description').limit(5000)), ok(sb.from('clients').select('id,code,name,doc,phone').order('name').limit(5000))]);
  const e = S.empresa || {};
  offGravar(OFF_DADOS, { em: Date.now(), uid: S.perfil.id, perfil: { id: S.perfil.id, full_name: S.perfil.full_name, role: S.perfil.role, permissions: S.perfil.permissions }, empresa: { name: e.name, phone: e.phone, email: e.email, cnpj: e.cnpj, address: e.address },
    produtos: ps.map((p) => [p.id, p.code, p.description, p.brand || '', p.unit || 'UN', Number(p.price) || 0, Number(p.price_wholesale) || 0, Number(p.stock) || 0]), clientes: cs.map((c) => [c.id, c.code, c.name, c.doc || '', c.phone || '']) });
}
const offPreco = (p, q) => (Number(q) >= ATACADO_MIN && p[6] > 0 ? p[6] : p[5]);
let offEnviando = false;
// Envia a fila: cada pedido vira orçamento em rascunho. Guarda o id do orçamento antes dos itens para não duplicar se cair no meio.
async function offEnviar(silencioso = false) {
  if (offEnviando || !navigator.onLine || !S.perfil) return 0;
  let fila = offFila(); if (!fila.length) return 0;
  offEnviando = true; let n = 0;
  try {
    for (const p of [...fila]) {
      const cli = p.cliente.id ? { id: p.cliente.id, code: p.cliente.code } : await salvarCliente(null, { name: p.cliente.name, doc: p.cliente.doc || null, phone: p.cliente.phone || null });
      const nAt = p.itens.filter((i) => i.atacado).length;
      if (!p.quote_id) {
        const q = await ok(sb.from('quotes').insert({ client_id: cli.id, client_code: cli.code, client_name: p.cliente.name, client_doc: p.cliente.doc || null, client_phone: p.cliente.phone || null,
          observations: (`Pedido feito sem internet em ${new Date(p.criado).toLocaleString('pt-BR', { timeZone: 'America/Bahia' }).slice(0, 17).replace(',', ' às')}. ` + (p.obs || '')).trim(),
          employee_name: p.vendedor.name, employee_id: p.vendedor.id, discount_percent: 0, total: p.total, items_count: p.itens.length, status: 'rascunho', origem: 'offline', price_table: nAt === p.itens.length ? 'atacado' : nAt === 0 ? 'varejo' : null }).select('id').single());
        p.quote_id = q.id; fila = offFila().map((x) => (x.uid === p.uid ? { ...x, quote_id: q.id } : x)); offGravar(OFF_FILA, fila);
      } else await ok(sb.from('quote_items').delete().eq('quote_id', p.quote_id));
      await ok(sb.from('quote_items').insert(p.itens.map((i) => ({ quote_id: p.quote_id, product_id: i.product_id, code: i.code, description: i.description, brand: i.brand, unit: i.unit, quantity: i.quantity, unit_price: i.unit_price, total: r2(i.quantity * i.unit_price), ref_price: i.unit_price }))));
      fila = offFila().filter((x) => x.uid !== p.uid); offGravar(OFF_FILA, fila); n++;
    }
  } catch (e) { if (!silencioso) throw e; }
  finally { offEnviando = false; }
  if (n) aviso(`📶 ${n} pedido(s) feito(s) sem internet ${n > 1 ? 'viraram orçamentos' : 'virou orçamento'} em rascunho. Confira em Orçamentos em aberto.`);
  return n;
}
window.addEventListener('online', () => { if (!S.user) { if (location.hash === '#/pedido-offline' && offDados()) location.reload(); return; } offEnviar(true).then(() => { if (location.hash === '#/pedido-offline') telaPedidoOffline(); }); });
window.addEventListener('offline', () => { if (location.hash === '#/pedido-offline') telaPedidoOffline(); });
// Tela "Pedido sem internet": funciona com e sem conexão (só com os dados guardados no aparelho).
async function telaPedidoOffline() {
  const d = offDados(), on = navigator.onLine, fila = offFila();
  if (!d) { app.innerHTML = `<div class="card"><h2 style="margin-top:0">📴 Pedido sem internet</h2><p class="vazio">${on ? 'Guardando os produtos e clientes neste aparelho…' : 'Este aparelho ainda não guardou os produtos e clientes. Abra o sistema uma vez com internet.'}</p></div>`; if (on) { await offAtualizar(true); return telaPedidoOffline(); } return; }
  const it = [];
  const ps = d.produtos, cs = d.clientes;
  app.innerHTML = `${on ? barraVoltar('📴 Pedido sem internet', '#/orcamentos') : '<h2 style="margin:4px 0 10px">📴 Pedido sem internet</h2>'}
    <p class="${on ? 'dica' : 'aviso-inline'}" style="margin-top:0">${on ? '📶 Com internet agora.' : '📴 Sem internet.'} Produtos e preços guardados em ${new Date(d.em).toLocaleString('pt-BR').slice(0, 17).replace(',', ' às')} (${ps.length} produtos, ${cs.length} clientes). O pedido fica no aparelho e vira orçamento em rascunho quando a internet voltar.</p>
    ${fila.length ? `<div class="card"><h3 style="margin-top:0">Fila do aparelho (${fila.length})</h3><div class="tabela"><table><tbody>${fila.map((p) => `<tr><td><b>${esc(p.cliente.name)}</b><br><small>${new Date(p.criado).toLocaleString('pt-BR').slice(0, 17).replace(',', ' às')} · ${p.itens.length} item(ns)${p.quote_id ? ' · enviando…' : ''}</small></td><td class="num">${brl(p.total)}</td><td style="width:1%"><button type="button" class="btn perigo" data-apaga="${p.uid}" style="padding:6px 10px">Apagar</button></td></tr>`).join('')}</tbody></table></div>
      <div class="acoes" style="margin-top:8px">${on ? '<button type="button" class="btn pri" id="offEnv">📶 Enviar agora</button>' : '<span class="dica" style="margin:0">Envia sozinho quando a internet voltar.</span>'}</div></div>` : ''}
    <div class="card"><h3 style="margin-top:0">Novo pedido</h3>
      <label>Cliente</label><input id="offCli" list="offCliL" placeholder="Digite o nome ou o código do cliente" autocomplete="off"><datalist id="offCliL">${cs.map((c) => `<option value="${esc(c[1] + ' · ' + c[2])}">`).join('')}</datalist>
      <div id="offNovo" hidden><p class="dica">Cliente novo: será cadastrado quando o pedido for enviado.</p><div class="linha"><div><label>CPF ou CNPJ</label><input id="offDoc" inputmode="numeric"></div><div><label>Telefone / WhatsApp</label><input id="offFone" inputmode="tel"></div></div></div>
      <label>Produto</label><input id="offBusca" placeholder="Buscar produto por nome, marca ou código" autocomplete="off"><div id="offRes" class="off-res"></div>
      <div class="tabela" style="margin-top:8px"><table><thead><tr><th>Produto</th><th style="width:90px">Qtd.</th><th class="num">Unit.</th><th class="num">Total</th><th></th></tr></thead><tbody id="offItens"></tbody></table></div>
      <p style="text-align:right;margin:8px 0"><b>Total: <span id="offTot">R$ 0,00</span></b></p>
      <label>Observações</label><textarea id="offObs" rows="2" placeholder="Ex.: entregar amanhã cedo, pagamento no Pix"></textarea>
      <div class="acoes"><button type="button" class="btn pri" id="offSalva">💾 Guardar pedido</button>${!on ? '<button type="button" class="btn" id="offRecarrega">🔄 Tentar conectar</button>' : ''}</div></div>`;
  const cliEsc = () => { const v = $('#offCli').value.trim(), m = v.match(/^(\d+) · /); return m ? cs.find((c) => String(c[1]) === m[1]) : null; };
  $('#offCli').oninput = () => { $('#offNovo').hidden = !$('#offCli').value.trim() || !!cliEsc(); };
  const desenhar = () => {
    $('#offItens').innerHTML = it.map((i, k) => `<tr><td>${esc(i.description)}${i.brand ? ` <small style="color:var(--muted)">${esc(i.brand)}</small>` : ''}${i.atacado ? ' <span class="selo" style="font-size:11px">atacado</span>' : ''}</td><td><input type="number" min="1" step="1" value="${i.quantity}" data-q="${k}" style="padding:6px"></td><td class="num">${brl(i.unit_price)}</td><td class="num">${brl(r2(i.quantity * i.unit_price))}</td><td><button type="button" class="btn" data-x="${k}" style="padding:4px 9px">✕</button></td></tr>`).join('') || '<tr><td colspan="5" class="vazio">Nenhum produto.</td></tr>';
    $('#offTot').textContent = brl(r2(it.reduce((s, i) => s + i.quantity * i.unit_price, 0)));
    $$('#offItens [data-q]').forEach((e) => (e.onchange = () => { const i = it[e.dataset.q], q = Math.max(1, Math.round(Number(e.value) || 1)); i.quantity = q; i.unit_price = offPreco(i._p, q); i.atacado = q >= ATACADO_MIN && i._p[6] > 0; desenhar(); }));
    $$('#offItens [data-x]').forEach((e) => (e.onclick = () => { it.splice(Number(e.dataset.x), 1); desenhar(); }));
  };
  $('#offBusca').oninput = () => {
    const ws = semAcento($('#offBusca').value).split(/\s+/).filter(Boolean);
    const r = ws.length ? ps.filter((p) => { const t = semAcento(p[2] + ' ' + p[3] + ' ' + p[1]); return ws.every((w) => t.includes(w)); }).slice(0, 15) : [];
    $('#offRes').innerHTML = r.map((p) => `<button type="button" class="off-op" data-p="${esc(p[0])}"><b>${esc(p[2])}</b> <small>${esc(p[3])} · cód. ${esc(p[1])}${p[7] <= 0 ? ' · sem estoque' : ''}</small><span>${brl(p[5])}${p[6] > 0 ? ` <small>· 6+ ${brl(p[6])}</small>` : ''}</span></button>`).join('') || (ws.length ? '<p class="vazio" style="margin:6px 0">Nenhum produto.</p>' : '');
    $$('#offRes [data-p]').forEach((b) => (b.onclick = () => { const p = ps.find((x) => x[0] === b.dataset.p), ja = it.find((i) => i.product_id === p[0]);
      if (ja) { ja.quantity++; ja.unit_price = offPreco(p, ja.quantity); ja.atacado = ja.quantity >= ATACADO_MIN && p[6] > 0; } else it.push({ _p: p, product_id: p[0], code: p[1], description: p[2], brand: p[3], unit: p[4], quantity: 1, unit_price: p[5], atacado: false });
      $('#offBusca').value = ''; $('#offRes').innerHTML = ''; desenhar(); $('#offBusca').focus(); }));
  };
  desenhar();
  $('#offSalva').onclick = () => {
    const nome = $('#offCli').value.trim(), c = cliEsc();
    if (!nome) return aviso('Escolha ou digite o cliente.', true);
    if (!it.length) return aviso('Adicione ao menos um produto.', true);
    const cliente = c ? { id: c[0], code: c[1], name: c[2], doc: c[3], phone: c[4] } : { name: nome.toUpperCase(), doc: $('#offDoc').value.trim() ? formatarDoc(soDig($('#offDoc').value)) : '', phone: $('#offFone').value.trim() };
    const p = { uid: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()), criado: new Date().toISOString(), cliente, obs: $('#offObs').value.trim(), vendedor: { id: d.perfil.id, name: d.perfil.full_name },
      itens: it.map(({ _p, ...i }) => i), total: r2(it.reduce((s, i) => s + i.quantity * i.unit_price, 0)) };
    if (!offGravar(OFF_FILA, offFila().concat(p))) return aviso('Não deu para guardar no aparelho (memória cheia).', true);
    aviso('Pedido guardado no aparelho.' + (navigator.onLine ? ' Enviando…' : ' Ele será enviado quando a internet voltar.'));
    if (navigator.onLine && S.user) offEnviar().then(() => telaPedidoOffline()).catch((e) => { falhou(e); telaPedidoOffline(); }); else telaPedidoOffline();
  };
  if ($('#offRecarrega')) $('#offRecarrega').onclick = () => location.reload();
  if ($('#offEnv')) $('#offEnv').onclick = () => offEnviar().then(() => telaPedidoOffline()).catch(falhou);
  $$('[data-apaga]').forEach((b) => (b.onclick = async () => { if (!(await confirmar('Apagar este pedido da fila do aparelho? Ele não será enviado.'))) return; offGravar(OFF_FILA, offFila().filter((x) => x.uid !== b.dataset.apaga)); telaPedidoOffline(); }));
}
// Sem internet: abre direto a tela do pedido com o perfil guardado (sem menu, porque as outras telas precisam da internet).
function abrirModoOffline() {
  const d = offDados(); if (!d) return false;
  S.perfil = S.perfil || d.perfil; S.empresa = S.empresa || d.empresa;
  $('#topo').hidden = false; $('#menu').innerHTML = '<span class="dica" style="margin:0;padding:4px 10px">📴 Sem internet</span>';
  if (location.hash !== '#/pedido-offline') history.replaceState(null, '', '#/pedido-offline');
  telaPedidoOffline().catch(falhou); return true;
}

rotear();
