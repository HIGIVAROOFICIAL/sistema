// Função "credito" (script 63): vigilância de crédito e CEIS/CNEP.
//
// { acao: "vigiar" }  chamada pelo pg_cron todo dia às 10h20 (Bahia), com x-region sa-east-1 (a API do CNJ só responde
//                     a servidores no Brasil). Reconsulta até 25 clientes acompanhados que não foram conferidos há 6 dias:
//                     Receita (situação do CNPJ), Justiça (CNJ, processos como réu nos últimos 3 anos) e CEIS/CNEP.
//                     O banco (credito_vigia_gravar) compara com o que havia e cria os alertas; a função avisos manda no celular.
// { acao: "ceis", client_id?, doc }  chamada pela tela (precisa de login): consulta CEIS/CNEP agora.
// { acao: "status" }  diz se a chave do Portal da Transparência foi cadastrada.
// { acao: "socios", doc, client_id? }  (tela, com login) sócios do CNPJ na Justiça e no CEIS/CNEP (script 67).
// { acao: "ficha", id, forcar? }  conferência da ficha cadastral (script 64): o banco chama quando a ficha chega (sem login,
//                     só vale para ficha enviada há menos de 15 minutos e ainda não conferida); com login dá para conferir de novo.
// A chave da API do Portal da Transparência fica só no segredo PORTAL_TRANSPARENCIA_CHAVE das Edge Functions
// (o dono pede em portaldatransparencia.gov.br/api-de-dados/cadastrar-email e cadastra no painel do Supabase).
// verify_jwt desligado (lista SEM_JWT do workflow): "vigiar" só mexe nos clientes vencidos de conferência; as outras ações
// conferem o login aqui dentro.
import { createClient } from "jsr:@supabase/supabase-js@2.120.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const resp = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const adm = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const chave = () => (Deno.env.get("PORTAL_TRANSPARENCIA_CHAVE") || "").trim();
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const so = (t: unknown) => String(t ?? "").replace(/\D/g, "");

async function getJson(url: string, cab: Record<string, string> = {}, tempo = 20000) {
  const r = await fetch(url, { headers: { Accept: "application/json", ...cab }, signal: AbortSignal.timeout(tempo) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return await r.json();
}

// Porte do CNPJ (script 66): MEI, ME (código 1), EPP (3) ou DEMAIS (5).
const porteDe = (mei: boolean, cod: unknown) => mei ? "MEI" : ({ 1: "ME", 3: "EPP", 5: "DEMAIS" } as Record<number, string>)[Number(cod)] || "";
// Receita: BrasilAPI e, se falhar, CNPJ.ws (dados públicos).
async function receita(cnpj: string) {
  try {
    const d = await getJson(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`);
    return { situacao: String(d.descricao_situacao_cadastral || "").toLowerCase(), abertura: d.data_inicio_atividade || null, nome: d.razao_social || "",
      porte: porteDe(d.opcao_pelo_mei === true, d.codigo_porte), natureza_cod: String(d.codigo_natureza_juridica || ""), natureza: d.natureza_juridica || "",
      // deno-lint-ignore no-explicit-any
      socios: ((d.qsa || []) as any[]).filter((q) => Number(q.identificador_de_socio) === 2).map((q) => ({ nome: String(q.nome_socio || "").trim(), qualificacao: String(q.qualificacao_socio || "").trim(), mascara: String(q.cnpj_cpf_do_socio || "") })) };
  } catch { /* tenta a outra */ }
  try {
    const d = await getJson(`https://publica.cnpj.ws/cnpj/${cnpj}`);
    const e = d.estabelecimento || {};
    return { situacao: String(e.situacao_cadastral || "").toLowerCase(), abertura: e.data_inicio_atividade || null, nome: d.razao_social || "",
      porte: porteDe(d.simples?.mei === "Sim", d.porte?.id), natureza_cod: String(d.natureza_juridica?.id || "").replace(/\D/g, ""), natureza: d.natureza_juridica?.descricao || "",
      // deno-lint-ignore no-explicit-any
      socios: ((d.socios || []) as any[]).filter((q) => /f.sica/i.test(String(q.tipo || ""))).map((q) => ({ nome: String(q.nome || "").trim(), qualificacao: String(q.qualificacao_socio?.descricao || "").trim(), mascara: String(q.cpf_cnpj_socio || "") })) };
  } catch { return null; }
}

// Justiça: mesma regra da tela (app.js, consultaJudicial).
const COBRANCA = /EXECU|MONIT|CUMPRIMENTO DE SENTEN|COBRAN|FAL[EÊ]NCIA|INSOLV|RECUPERA[CÇ][AÃ]O JUDICIAL|BUSCA E APREENS|DESPEJO/i;
const semAcento = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "");
const normNome = (t: string) => " " + semAcento(t).toUpperCase().replace(/[^A-Z0-9 ]/g, " ") + " ";
const nomeChave = (t: string) => normNome(t).replace(/ (LTDA|ME|EPP|EIRELI|S ?A|MEI|SS|SOCIEDADE EMPRESARIA LIMITADA) /g, " ").replace(/ (LTDA|ME|EPP|EIRELI|S ?A|MEI) /g, " ").replace(/\s+/g, "");
type Proc = { processo: string; classe: string; tribunal: string; orgao: string; data: string; link: string; cobranca: boolean };
async function justica(nome: string) {
  const alvo = nomeChave(nome);
  if (alvo.length < 6) return null;
  const desde = new Date(Date.now() - 3 * 365 * 864e5).toISOString().slice(0, 10), procs = new Map<string, Proc>();
  for (let pg = 1; pg <= 5; pg++) {
    // deno-lint-ignore no-explicit-any
    const d: any = await getJson(`https://comunicaapi.pje.jus.br/api/v1/comunicacao?nomeParte=${encodeURIComponent(nome.trim())}&itensPorPagina=100&pagina=${pg}`);
    const its = d.items || [];
    // deno-lint-ignore no-explicit-any
    its.forEach((i: any) => {
      if (String(i.data_disponibilizacao || "") < desde) return;
      // deno-lint-ignore no-explicit-any
      if (!(i.destinatarios || []).some((x: any) => x.polo === "P" && nomeChave(x.nome || "") === alvo)) return;
      const k = i.numero_processo;
      if (!k || procs.has(k)) return;
      procs.set(k, { processo: i.numeroprocessocommascara || k, classe: i.nomeClasse || "", tribunal: i.siglaTribunal || "", orgao: i.nomeOrgao || "", data: i.data_disponibilizacao, link: i.link || "", cobranca: COBRANCA.test(i.nomeClasse || "") });
    });
    if (its.length < 100) break;
    await espera(800);
  }
  const lista = [...procs.values()].sort((a, b) => (a.cobranca === b.cobranca ? String(b.data).localeCompare(String(a.data)) : a.cobranca ? -1 : 1));
  return { cobrancas: lista.filter((p) => p.cobranca).length, outros: lista.filter((p) => !p.cobranca).length, processos: lista.slice(0, 30) };
}

// CEIS/CNEP (Portal da Transparência). Confere o documento de cada registro (a API pode ignorar um filtro e devolver outros).
const dataBr = (t: string) => { const m = String(t || "").match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : String(t || "").slice(0, 10); };
async function ceisCnep(doc: string) {
  const k = chave();
  if (!k) return null;
  const hoje = new Date().toISOString().slice(0, 10), detalhes: Record<string, unknown>[] = [];
  for (const cad of ["ceis", "cnep"]) {
    // deno-lint-ignore no-explicit-any
    const d: any = await getJson(`https://api.portaldatransparencia.gov.br/api-de-dados/${cad}?codigoSancionado=${doc}&pagina=1`, { "chave-api-dados": k });
    // deno-lint-ignore no-explicit-any
    for (const i of (Array.isArray(d) ? d : []) as any[]) {
      const docs = JSON.stringify([i.sancionado, i.pessoa]).match(/\d[\d./-]{10,18}\d/g) || [];
      if (!docs.some((x) => so(x) === doc || (doc.length === 14 && so(x).slice(0, 8) === doc.slice(0, 8) && so(x).length === 14))) continue;
      const fim = dataBr(i.dataFimSancao);
      if (fim && fim >= "1900-01-01" && fim < hoje) continue; // já terminou
      detalhes.push({ cadastro: cad.toUpperCase(), tipo: i.tipoSancao?.descricaoResumida || i.tipoSancao?.descricaoPortal || "", orgao: i.orgaoSancionador?.nome || "",
        uf: i.orgaoSancionador?.siglaUf || "", inicio: dataBr(i.dataInicioSancao), fim: fim || null, processo: i.numeroProcesso || "" });
    }
    await espera(700);
  }
  return { qtd: detalhes.length, detalhes: detalhes.slice(0, 20) };
}

// ---------- ficha cadastral (script 64) ----------
const palavras = (t: string) => normNome(t).trim().split(/\s+/).filter((w) => w.length > 1 && !["DA", "DE", "DO", "DAS", "DOS", "E"].includes(w));
const mesmoNome = (a: string, b: string) => { const x = palavras(a), y = palavras(b); return x.length >= 2 && y.length >= 2 && x[0] === y[0] && x[x.length - 1] === y[y.length - 1]; };
async function conferirFicha(id: number, forcar: boolean) {
  const a = adm();
  const { data: fi, error } = await a.rpc("credito_ficha_para_conferir", { p_ficha: id, p_forcar: forcar });
  if (error) throw error;
  if (!fi) return { ok: false, motivo: "nada a conferir" };
  const d = fi.dados || {}, doc = String(fi.doc || ""), resp = String(d.responsavel || "").trim();
  const receitaR: Record<string, unknown> = { divergencias: [] as string[], avisos: [] as string[], conferidos: [] as string[] };
  const div = receitaR.divergencias as string[], avs = receitaR.avisos as string[], okk = receitaR.conferidos as string[];
  if (doc.length === 14) {
    // deno-lint-ignore no-explicit-any
    let r: any = null;
    try { r = await getJson(`https://brasilapi.com.br/api/cnpj/v1/${doc}`); } catch { r = null; }
    if (r) {
      const sit = String(r.descricao_situacao_cadastral || "").toLowerCase();
      if (sit && sit !== "ativa") div.push(`CNPJ com situação ${sit.toUpperCase()} na Receita`);
      // deno-lint-ignore no-explicit-any
      const socios = ((r.qsa || []) as any[]).map((q) => String(q.nome_socio || ""));
      if (resp) {
        const socio = socios.some((n) => mesmoNome(n, resp)) || (!socios.length && mesmoNome(String(r.razao_social || ""), resp)) ||
          (!socios.length && palavras(resp).every((w) => palavras(String(r.razao_social || "")).includes(w)));
        receitaR.socio = socios.length || socio ? socio : null;
        if (socio) okk.push("o responsável é sócio ou dono da empresa");
        else if (socios.length) avs.push(`o responsável (${resp}) não está no quadro de sócios: confirme se pode assinar pela empresa`);
      }
      const cidade = String(r.municipio || "").trim();
      if (cidade && d.endereco) {
        if (normNome(d.endereco).includes(normNome(cidade).trim())) okk.push(`endereço em ${cidade}-${r.uf || ""}, como no CNPJ`);
        else div.push(`o endereço de entrega não é em ${cidade}-${r.uf || ""} (cidade do CNPJ)`);
      }
      const fones = [r.ddd_telefone_1, r.ddd_telefone_2].map((t) => so(t).slice(-8)).filter((t) => t.length === 8);
      if (fones.length && d.fone) (fones.includes(so(d.fone).slice(-8)) ? okk : avs).push(fones.includes(so(d.fone).slice(-8)) ? "telefone igual ao do CNPJ" : "telefone diferente do cadastrado no CNPJ (normal se for celular do comprador)");
      if (r.email && d.email) (String(r.email).toLowerCase() === String(d.email).toLowerCase() ? okk : avs).push(String(r.email).toLowerCase() === String(d.email).toLowerCase() ? "e-mail igual ao do CNPJ" : "e-mail diferente do cadastrado no CNPJ");
      const ano = Number(String(d.desde || "").match(/(19|20)\d{2}/)?.[0] || 0), abre = Number(String(r.data_inicio_atividade || "").slice(0, 4));
      if (ano && abre) (ano < abre - 1 ? div : okk).push(ano < abre - 1 ? `diz que funciona desde ${ano}, mas o CNPJ foi aberto em ${abre}` : `funciona desde ${abre} (confere)`);
      receitaR.cidade = cidade; receitaR.abertura = r.data_inicio_atividade || null;
    } else avs.push("Receita indisponível agora: confira de novo depois");
  }
  const responsavel: Record<string, unknown> = {};
  if (palavras(resp).length >= 2) {
    try { const j = await justica(resp); if (j) Object.assign(responsavel, { jud_cobrancas: j.cobrancas, jud_outros: j.outros, processos: j.processos.slice(0, 10) }); }
    catch { responsavel.jud_erro = "Justiça (CNJ) indisponível agora"; }
  }
  const cpf = so(d.cpf_responsavel);
  if (cpf.length === 11 && chave()) {
    try { const c = await ceisCnep(cpf); if (c) Object.assign(responsavel, { ceis_qtd: c.qtd, ceis: c.detalhes }); } catch { responsavel.ceis_erro = "CEIS/CNEP indisponível agora"; }
  }
  const { error: e2 } = await a.rpc("credito_ficha_conferencia", { p_ficha: id, p: { receita: receitaR, responsavel, em: new Date().toISOString() } });
  if (e2) throw e2;
  return { ok: true, divergencias: div.length, avisos: avs.length };
}

// ---------- sócios (script 67) ----------
// CEIS/CNEP pelo nome do sócio; só vale o registro com o mesmo nome e, quando a Receita mostra, os 6 dígitos do meio do CPF.
async function ceisPorNome(nome: string, mascara: string) {
  const k = chave();
  if (!k) return null;
  const meio = so(mascara).length === 6 ? so(mascara) : "", alvo = normNome(nome).trim(), hoje = new Date().toISOString().slice(0, 10);
  const detalhes: Record<string, unknown>[] = [];
  for (const cad of ["ceis", "cnep"]) {
    // deno-lint-ignore no-explicit-any
    const d: any = await getJson(`https://api.portaldatransparencia.gov.br/api-de-dados/${cad}?nomeSancionado=${encodeURIComponent(nome)}&pagina=1`, { "chave-api-dados": k });
    // deno-lint-ignore no-explicit-any
    for (const i of (Array.isArray(d) ? d : []) as any[]) {
      const nomes = [i.sancionado?.nome, i.pessoa?.nome, i.nomeInformadoOrgaoSancionador].map((x) => normNome(String(x || "")).trim());
      if (!nomes.includes(alvo)) continue;
      if (meio) {
        const docs = (JSON.stringify([i.sancionado, i.pessoa]).match(/[\d*][\d*.\-/]{9,17}[\d*]/g) || []).map((x) => x.replace(/[^\d*]/g, ""));
        if (!docs.some((x) => x.length === 11 && x.slice(3, 9) === meio)) continue;
      }
      const fim = dataBr(i.dataFimSancao);
      if (fim && fim >= "1900-01-01" && fim < hoje) continue;
      detalhes.push({ cadastro: cad.toUpperCase(), tipo: i.tipoSancao?.descricaoResumida || "", orgao: i.orgaoSancionador?.nome || "", inicio: dataBr(i.dataInicioSancao), fim: fim || null });
    }
    await espera(700);
  }
  return { qtd: detalhes.length, detalhes: detalhes.slice(0, 10) };
}
// Consulta até 5 sócios pessoa física: Justiça (cobranças pelo nome) e CEIS/CNEP. Devolve null se a Receita não respondeu.
async function consultarSocios(cnpj: string, limiteMs = 60000) {
  const r = await receita(cnpj);
  if (!r || !("socios" in r)) return null;
  const inicio = Date.now(), lista: Record<string, unknown>[] = [];
  for (const sc of (r.socios || []).filter((x) => palavras(x.nome).length >= 2).slice(0, 5)) {
    const item: Record<string, unknown> = { nome: sc.nome, qualificacao: sc.qualificacao };
    if (Date.now() - inicio < limiteMs) {
      try { const j = await justica(sc.nome); if (j) Object.assign(item, { jud_cobrancas: j.cobrancas, jud_outros: j.outros, processos: j.processos.filter((x) => x.cobranca).slice(0, 5) }); } catch { item.jud_erro = true; }
      try { const c = await ceisPorNome(sc.nome, sc.mascara); if (c) Object.assign(item, { ceis_qtd: c.qtd, ceis: c.detalhes }); } catch { item.ceis_erro = true; }
    }
    lista.push(item);
  }
  return lista;
}

async function vigiar() {
  const a = adm(), inicio = Date.now(), log = { conferidos: 0, alertas: 0, falhas: 0, sem_chave_ceis: !chave() };
  const { data: lista, error } = await a.rpc("credito_vigiar_lista", { p_qtd: 25 });
  if (error) throw error;
  for (const c of (lista || []) as { client_id: string; nome: string; doc: string; socios_em: string | null }[]) {
    if (Date.now() - inicio > 110000) break; // a função tem tempo limitado; o resto fica para amanhã
    const p: Record<string, unknown> = { vigia: true };
    let nome = c.nome || "";
    try {
      if (c.doc.length === 14) {
        const r = await receita(c.doc);
        if (r) {
          p.cnpj = { situacao: r.situacao, abertura: r.abertura }; if (r.nome) nome = r.nome;
          if (r.porte || r.natureza_cod) await a.rpc("credito_registrar_porte", { p_client: c.client_id, p_porte: r.porte, p_natureza_cod: r.natureza_cod, p_natureza: r.natureza });
        }
      }
      try { const j = await justica(nome); if (j) p.jud = j; } catch { log.falhas++; }
      try { const s = await ceisCnep(c.doc); if (s) p.ceis = s; } catch { log.falhas++; }
      const { data: n, error: e2 } = await a.rpc("credito_vigia_gravar", { p_client: c.client_id, p });
      if (e2) throw e2;
      // sócios: a cada 30 dias, se ainda sobra tempo
      if (c.doc.length === 14 && Date.now() - inicio < 70000 && (!c.socios_em || Date.now() - new Date(c.socios_em).getTime() > 30 * 864e5)) {
        const ls = await consultarSocios(c.doc, 25000);
        if (ls) { const { data: ns } = await a.rpc("credito_registrar_socios", { p_client: c.client_id, p: ls }); log.alertas += Number(ns) || 0; }
      }
      log.conferidos++; log.alertas += Number(n) || 0;
    } catch { log.falhas++; }
    await espera(500);
  }
  // diagnóstico: a chave do CEIS/CNEP funciona? a SEFAZ-BA responde desta região? (só "ok" ou o código do erro)
  const teste: Record<string, string> = {};
  if (chave()) {
    try { await getJson(`https://api.portaldatransparencia.gov.br/api-de-dados/ceis?codigoSancionado=69959700000104&pagina=1`, { "chave-api-dados": chave() }, 15000); teste.ceis = "ok"; }
    catch (e) { teste.ceis = String((e as Error)?.name === "TimeoutError" ? "sem resposta" : (e as Error)?.message || e).slice(0, 40); }
  }
  try { const r = await fetch("https://servicos.sefaz.ba.gov.br/sistemas/DSCRE/Modulos/Publico/EmissaoCertidao.aspx", { signal: AbortSignal.timeout(15000) }); teste.sefaz = r.ok ? "ok" : "HTTP " + r.status; await r.body?.cancel(); }
  catch (e) { teste.sefaz = (e as Error)?.name === "TimeoutError" ? "sem resposta" : "sem conexão"; }
  return resp({ ok: true, ...log, teste, regiao: Deno.env.get("SB_REGION") || null });
}

// Rotinas do agendador (pg_cron): só valem com o segredo que o banco manda no cabeçalho x-rotina (script 99).
let segredoRotina: string | null = null;
async function rotinaOk(req: Request): Promise<boolean> {
  const h = req.headers.get("x-rotina") || "";
  if (h.length < 32) return false;
  if (!segredoRotina) {
    const { data } = await createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!).from("segredo_rotina").select("valor").eq("id", 1).maybeSingle();
    segredoRotina = (data as { valor?: string } | null)?.valor || null;
  }
  if (!segredoRotina || h.length !== segredoRotina.length) return false;
  let d = 0;
  for (let i = 0; i < h.length; i++) d |= h.charCodeAt(i) ^ segredoRotina.charCodeAt(i);
  return d === 0;
}
const semSegredo = () => new Response(JSON.stringify({ ok: false, motivo: "rotina sem o segredo do agendador" }), { status: 403, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    // deno-lint-ignore no-explicit-any
    const pedido: any = await req.json().catch(() => ({}));
    if (pedido.acao === "vigiar") return (await rotinaOk(req)) ? await vigiar() : semSegredo();
    const idFicha = Number(pedido.id);
    if (pedido.acao === "ficha" && !pedido.forcar) return resp(Number.isInteger(idFicha) && idFicha > 0 ? await conferirFicha(idFicha, false) : { ok: false, motivo: "id inválido" });
    // daqui em diante: só quem entrou no sistema
    const usuario = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
    const { data: u } = await usuario.auth.getUser();
    if (!u?.user) return resp({ ok: false, motivo: "faça login" }, 401);
    const { data: liberado } = await usuario.rpc("eh_liberado");
    if (!liberado) return resp({ ok: false, motivo: "sem acesso" }, 403);
    if (pedido.acao === "status") return resp({ ok: true, ceis_chave: !!chave() });
    if (pedido.acao === "ficha") return resp(Number.isInteger(idFicha) && idFicha > 0 ? await conferirFicha(idFicha, true) : { ok: false, motivo: "id inválido" });
    if (pedido.acao === "socios") {
      const doc = so(pedido.doc);
      if (doc.length !== 14) return resp({ ok: false, motivo: "só para CNPJ" });
      const ls = await consultarSocios(doc);
      if (!ls) return resp({ ok: false, motivo: "Receita indisponível agora" });
      if (pedido.client_id && /^[0-9a-f-]{36}$/i.test(String(pedido.client_id))) {
        const { error } = await adm().rpc("credito_registrar_socios", { p_client: pedido.client_id, p: ls });
        if (error) throw error;
      }
      return resp({ ok: true, socios: ls });
    }
    if (pedido.acao === "ceis") {
      const doc = so(pedido.doc);
      if (doc.length !== 11 && doc.length !== 14) return resp({ ok: false, motivo: "CPF/CNPJ inválido" }, 400);
      if (!chave()) return resp({ ok: false, motivo: "sem_chave" });
      let s;
      try { s = await ceisCnep(doc); }
      catch (e) {
        const m = String((e as Error)?.message || e);
        return resp({ ok: false, motivo: /HTTP 40[13]/.test(m) ? "a chave do Portal da Transparência foi recusada: confira o segredo PORTAL_TRANSPARENCIA_CHAVE" : /timed out|Timeout|connect/i.test(m) ? "o Portal da Transparência não respondeu" : "Portal da Transparência: " + m.slice(0, 100) });
      }
      if (pedido.client_id && /^[0-9a-f-]{36}$/i.test(String(pedido.client_id)) && s) {
        const { error } = await adm().rpc("credito_vigia_gravar", { p_client: pedido.client_id, p: { ceis: s } });
        if (error) throw error;
      }
      return resp({ ok: true, ...s });
    }
    return resp({ ok: false, motivo: "ação desconhecida" }, 400);
  } catch (e) {
    return resp({ ok: false, motivo: String((e as Error)?.message || e).slice(0, 200) }, 500);
  }
});
