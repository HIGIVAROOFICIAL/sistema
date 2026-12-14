// Função "credito" (script 63): vigilância de crédito e CEIS/CNEP.
//
// { acao: "vigiar" }  chamada pelo pg_cron todo dia às 10h20 (Bahia), com x-region sa-east-1 (a API do CNJ só responde
//                     a servidores no Brasil). Reconsulta até 25 clientes acompanhados que não foram conferidos há 6 dias:
//                     Receita (situação do CNPJ), Justiça (CNJ, processos como réu nos últimos 3 anos) e CEIS/CNEP.
//                     O banco (credito_vigia_gravar) compara com o que havia e cria os alertas; a função avisos manda no celular.
// { acao: "ceis", client_id?, doc }  chamada pela tela (precisa de login): consulta CEIS/CNEP agora.
// { acao: "status" }  diz se a chave do Portal da Transparência foi cadastrada.
// A chave da API do Portal da Transparência fica só no segredo PORTAL_TRANSPARENCIA_CHAVE das Edge Functions
// (o dono pede em portaldatransparencia.gov.br/api-de-dados/cadastrar-email e cadastra no painel do Supabase).
// verify_jwt desligado (lista SEM_JWT do workflow): "vigiar" só mexe nos clientes vencidos de conferência; as outras ações
// conferem o login aqui dentro.
import { createClient } from "jsr:@supabase/supabase-js@2";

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

// Receita: BrasilAPI e, se falhar, CNPJ.ws (dados públicos).
async function receita(cnpj: string) {
  try {
    const d = await getJson(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`);
    return { situacao: String(d.descricao_situacao_cadastral || "").toLowerCase(), abertura: d.data_inicio_atividade || null, nome: d.razao_social || "" };
  } catch { /* tenta a outra */ }
  try {
    const d = await getJson(`https://publica.cnpj.ws/cnpj/${cnpj}`);
    const e = d.estabelecimento || {};
    return { situacao: String(e.situacao_cadastral || "").toLowerCase(), abertura: e.data_inicio_atividade || null, nome: d.razao_social || "" };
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

async function vigiar() {
  const a = adm(), inicio = Date.now(), log = { conferidos: 0, alertas: 0, falhas: 0, sem_chave_ceis: !chave() };
  const { data: lista, error } = await a.rpc("credito_vigiar_lista", { p_qtd: 25 });
  if (error) throw error;
  for (const c of (lista || []) as { client_id: string; nome: string; doc: string }[]) {
    if (Date.now() - inicio > 110000) break; // a função tem tempo limitado; o resto fica para amanhã
    const p: Record<string, unknown> = { vigia: true };
    let nome = c.nome || "";
    try {
      if (c.doc.length === 14) {
        const r = await receita(c.doc);
        if (r) { p.cnpj = { situacao: r.situacao, abertura: r.abertura }; if (r.nome) nome = r.nome; }
      }
      try { const j = await justica(nome); if (j) p.jud = j; } catch { log.falhas++; }
      try { const s = await ceisCnep(c.doc); if (s) p.ceis = s; } catch { log.falhas++; }
      const { data: n, error: e2 } = await a.rpc("credito_vigia_gravar", { p_client: c.client_id, p });
      if (e2) throw e2;
      log.conferidos++; log.alertas += Number(n) || 0;
    } catch { log.falhas++; }
    await espera(500);
  }
  return resp({ ok: true, ...log });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    // deno-lint-ignore no-explicit-any
    const pedido: any = await req.json().catch(() => ({}));
    if (pedido.acao === "vigiar") return await vigiar();
    // daqui em diante: só quem entrou no sistema
    const usuario = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
    const { data: u } = await usuario.auth.getUser();
    if (!u?.user) return resp({ ok: false, motivo: "faça login" }, 401);
    const { data: liberado } = await usuario.rpc("eh_liberado");
    if (!liberado) return resp({ ok: false, motivo: "sem acesso" }, 403);
    if (pedido.acao === "status") return resp({ ok: true, ceis_chave: !!chave() });
    if (pedido.acao === "ceis") {
      const doc = so(pedido.doc);
      if (doc.length !== 11 && doc.length !== 14) return resp({ ok: false, motivo: "CPF/CNPJ inválido" }, 400);
      if (!chave()) return resp({ ok: false, motivo: "sem_chave" });
      const s = await ceisCnep(doc);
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
