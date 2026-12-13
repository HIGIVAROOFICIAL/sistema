// Supabase Edge Function: avisos — notificações no celular/navegador (Web Push) da operação (pedido do dono, 14/12/2026).
// Chamada pelo pg_cron (script 54) a cada 30 min, das 7h às 23h30 (Bahia), com { acao: "rotina" }; verify_jwt desligado
// (só manda o que está vencendo e nunca repete: cada aviso fica marcado em public.avisos_enviados).
//
// 1) Prazo de proposta das licitações marcadas como interesse ou participando: faltando 3 dias, 1 dia e 2 horas
//    (quem tem acesso a Licitações).
// 2) Uma vez por dia, a partir das 8h:
//    - 💰 vendas a prazo que venceram sem pagamento (cada venda avisa uma vez; às segundas, o resumo de todas as atrasadas)
//      e contas a pagar de hoje (só administrador) — quem tem acesso ao Financeiro;
//    - 📄 certidões vencendo em 10, 5, 2, 1 e 0 dias (às segundas, também as vencidas) — quem tem acesso à Documentação;
//    - 📦 produto vendido nos últimos 90 dias que ficou com 5 unidades ou menos (avisa de novo só depois de repor) e
//      ⏳ lote com saldo a 30 e a 7 dias da validade ou vencido — quem tem acesso a Produtos.
//    - 📊 teto do MEI: faturamento do ano em 70%, 80%, 90%, 100% e 120% do teto (uma vez cada) — quem tem acesso ao Financeiro.
// Os aparelhos são os de public.push_inscricoes (botão 🔔 Ativar do sistema). A chave do servidor é o segredo VAPID_KEYS.
import { createClient } from "jsr:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5";

const SITE = "https://higivarooficial.github.io/sistema/";
const cors = {
  "Access-Control-Allow-Origin": "https://higivarooficial.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const adm = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
type Adm = ReturnType<typeof adm>;
type Aviso = { titulo: string; corpo: string; url: string; tag: string; prio?: "urgente" | "alta" | "normal" | null };

// ---------- datas na hora da Bahia (UTC-3, sem horário de verão) ----------
const localBA = (d = new Date()) => d.toLocaleString("sv-SE", { timeZone: "America/Bahia" }).replace(" ", "T"); // 2026-12-14T08:30:00
const hojeBA = () => localBA().slice(0, 10);
const somaDias = (dia: string, n: number) => new Date(Date.parse(dia + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const difDias = (a: string, b: string) => Math.round((Date.parse(a + "T12:00:00Z") - Date.parse(b + "T12:00:00Z")) / 864e5);
const dataBR = (d: string) => d.slice(8, 10) + "/" + d.slice(5, 7);
const brl = (v: number) => "R$ " + Number(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const curto = (s: unknown, n = 40) => { const t = String(s ?? "").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };

// ---------- quem recebe: a mesma regra de public.tem_acesso ----------
type Perfil = { id: string; role: string | null; active: boolean; access_status: string | null; permissions: string[] | null };
const EXPLICITAS = ["editar_produtos", "emitir_nfe", "documentacao"];
const temAcesso = (p: Perfil, area: string) => p.active && p.access_status === "liberado" &&
  (p.role === "admin" || (EXPLICITAS.includes(area) ? Array.isArray(p.permissions) && p.permissions.includes(area) : !Array.isArray(p.permissions) || p.permissions.includes(area)));

// ---------- avisos já mandados ----------
async function jaMandados(a: Adm, chaves: string[]) {
  const feitos = new Set<string>();
  for (let i = 0; i < chaves.length; i += 200) {
    const { data, error } = await a.from("avisos_enviados").select("chave").in("chave", chaves.slice(i, i + 200));
    if (error) throw new Error(error.message);
    (data || []).forEach((x: { chave: string }) => feitos.add(x.chave));
  }
  return feitos;
}
async function marcar(a: Adm, chaves: string[]) {
  if (!chaves.length) return;
  const { error } = await a.from("avisos_enviados").upsert(chaves.map((chave) => ({ chave })), { onConflict: "chave", ignoreDuplicates: true });
  if (error) throw new Error(error.message);
}

// ---------- envio (Web Push) ----------
let servidorPush: webpush.ApplicationServer | null | undefined;
async function pushServidor() {
  if (servidorPush !== undefined) return servidorPush;
  const k = Deno.env.get("VAPID_KEYS");
  if (!k) return (servidorPush = null);
  const vapidKeys = await webpush.importVapidKeys(JSON.parse(k), { extractable: false });
  return (servidorPush = await webpush.ApplicationServer.new({ contactInformation: SITE, vapidKeys }));
}
type Inscricao = { id: number; user_id: string; endpoint: string; p256dh: string; auth: string; falhas: number };
// Manda os avisos para os aparelhos das pessoas da lista. Aparelho desativado (404/410) sai da lista.
async function enviar(a: Adm, inscricoes: Inscricao[], usuarios: string[], avisos: Aviso[]) {
  const srv = await pushServidor();
  if (!srv) throw new Error("falta o segredo VAPID_KEYS");
  const quem = new Set(usuarios), vistos = new Set<string>();
  let enviados = 0;
  for (const s of inscricoes) {
    if (!quem.has(s.user_id) || vistos.has(s.endpoint) || s.falhas < 0) continue;
    vistos.add(s.endpoint);
    const alvo = srv.subscribe({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } });
    try {
      for (const av of avisos) await alvo.pushTextMessage(JSON.stringify(av), { urgency: av.prio === "urgente" || av.prio === "alta" ? webpush.Urgency.High : webpush.Urgency.Normal,
        ttl: 12 * 3600, topic: av.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) });
      enviados++;
      await a.from("push_inscricoes").update({ usada_em: new Date().toISOString(), falhas: 0 }).eq("id", s.id);
    } catch (e) {
      const st = (e as { response?: Response }).response?.status;
      if (st === 404 || st === 410 || s.falhas >= 20) { await a.from("push_inscricoes").delete().eq("id", s.id); s.falhas = -1; }
      else { s.falhas++; await a.from("push_inscricoes").update({ falhas: s.falhas }).eq("id", s.id); }
    }
  }
  return enviados;
}

// ---------- 1) prazo de proposta ----------
const ETAPAS = [["2h", 2.5 * 3600e3], ["24h", 24 * 3600e3], ["72h", 72 * 3600e3]] as const;
function quandoFecha(ms: number, enc: string) {
  const hora = enc.slice(11, 16), dia = enc.slice(0, 10), hoje = hojeBA();
  if (ms < 3 * 3600e3) { const min = Math.max(1, Math.round(ms / 60e3)); return min < 60 ? `em ${min} min (${hora})` : `em ${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")} (${hora})`; }
  const d = difDias(dia, hoje);
  return d === 0 ? `hoje às ${hora}` : d === 1 ? `amanhã às ${hora}` : `em ${d} dias (${dataBR(dia)} às ${hora})`;
}
async function prazos(a: Adm): Promise<{ avisos: Aviso[]; chaves: string[] }> {
  const agora = localBA(), ate = localBA(new Date(Date.now() + 72 * 3600e3));
  const { data, error } = await a.from("licitacoes").select("id,orgao,numero,municipio,uf,encerramento_proposta")
    .in("status", ["interesse", "participando"]).gt("encerramento_proposta", agora).lte("encerramento_proposta", ate).order("encerramento_proposta");
  if (error) throw new Error(error.message);
  const lista = (data || []).map((l: { id: number; orgao: string | null; numero: string | null; municipio: string | null; uf: string | null; encerramento_proposta: string }) => {
    const enc = String(l.encerramento_proposta).replace(" ", "T").slice(0, 19), ms = Date.parse(enc + "-03:00") - Date.now();
    const etapa = ETAPAS.find(([, lim]) => ms <= lim)?.[0];
    return { l, enc, ms, chave: etapa ? `prazo:${l.id}:${etapa}` : "" };
  }).filter((x) => x.chave && x.ms > 0);
  const feitos = await jaMandados(a, lista.map((x) => x.chave));
  const novos = lista.filter((x) => !feitos.has(x.chave));
  return {
    chaves: novos.map((x) => x.chave),
    avisos: novos.map(({ l, enc, ms }) => ({
      prio: ms <= 24 * 3600e3 ? "urgente" : "alta",
      titulo: `⏰ Proposta fecha ${quandoFecha(ms, enc)} · #${l.id}`,
      corpo: `${curto(l.orgao, 70)}${l.numero ? " · nº " + l.numero : ""}${l.municipio ? " · " + l.municipio + (l.uf ? "/" + l.uf : "") : ""}`,
      url: `${SITE}#/licitacoes/acompanhando`, tag: `prazo-${l.id}`,
    })),
  };
}

// ---------- 2) resumo do dia ----------
type Grupo = { area: string; soAdmin?: boolean; avisos: Aviso[]; chaves: string[] };
async function financeiro(a: Adm, hoje: string, segunda: boolean): Promise<Grupo[]> {
  const [{ data: atrasadas, error: e1 }, { data: pagar, error: e2 }] = await Promise.all([
    a.from("sales").select("id,number,client_name,total,due_date").eq("status", "confirmada").eq("payment_status", "aberto").lt("due_date", hoje).order("due_date").limit(1000),
    a.from("expenses").select("id,description,supplier,amount,due_date").eq("status", "aberto").lte("due_date", hoje).limit(1000),
  ]);
  if (e1 || e2) throw new Error((e1 || e2)!.message);
  const at = (atrasadas || []) as { id: string; number: number | null; client_name: string | null; total: number; due_date: string }[];
  const feitos = await jaMandados(a, at.map((v) => `atraso:${v.id}`));
  const novas = at.filter((v) => !feitos.has(`atraso:${v.id}`));
  const grupos: Grupo[] = [];
  const mostrar = segunda ? at : novas;
  if (mostrar.length) {
    const total = mostrar.reduce((s, v) => s + Number(v.total || 0), 0);
    const nomes = mostrar.slice(0, 3).map((v) => `${curto(v.client_name || "cliente", 28)} (${brl(v.total)}, venceu ${dataBR(v.due_date)})`).join("; ");
    grupos.push({ area: "financeiro", chaves: novas.map((v) => `atraso:${v.id}`), avisos: [{
      prio: "alta", url: `${SITE}#/financeiro/receber`, tag: "atrasos",
      titulo: segunda ? `💰 ${plural(at.length, "venda a prazo atrasada", "vendas a prazo atrasadas")} · ${brl(total)}` : `💰 ${plural(novas.length, "venda venceu", "vendas venceram")} sem pagamento · ${brl(total)}`,
      corpo: nomes + (mostrar.length > 3 ? ` e mais ${mostrar.length - 3}` : ""),
    }] });
  }
  const pg = (pagar || []) as { id: string; description: string | null; supplier: string | null; amount: number; due_date: string }[];
  const deHoje = pg.filter((x) => x.due_date === hoje), vencidas = pg.filter((x) => x.due_date < hoje);
  if (deHoje.length) {
    grupos.push({ area: "financeiro", soAdmin: true, chaves: [], avisos: [{
      prio: "alta", url: `${SITE}#/financeiro/despesas`, tag: "pagar-hoje",
      titulo: `🧾 ${plural(deHoje.length, "conta a pagar hoje", "contas a pagar hoje")} · ${brl(deHoje.reduce((s, x) => s + Number(x.amount || 0), 0))}`,
      corpo: deHoje.slice(0, 3).map((x) => `${curto(x.supplier || x.description || "conta", 30)} (${brl(x.amount)})`).join("; ") + (deHoje.length > 3 ? ` e mais ${deHoje.length - 3}` : "")
        + (vencidas.length ? ` · ${plural(vencidas.length, "atrasada", "atrasadas")}: ${brl(vencidas.reduce((s, x) => s + Number(x.amount || 0), 0))}` : ""),
    }] });
  }
  return grupos;
}

const TIPOS_DOC: Record<string, string> = {
  cnd_estadual: "CND Estadual", cnd_federal: "CND Federal", cndt: "CNDT Trabalhista", crf_fgts: "CRF do FGTS", cnd_municipal: "CND Municipal",
  boletim_economico: "Boletim Econômico", boletim_imobiliario: "Boletim Imobiliário", cartao_cnpj: "Cartão CNPJ", ccmei: "CCMEI", falencia: "Falência (TJBA)",
  insolvencia: "Insolvência (TJBA)", improbidade: "Improbidade (CNJ)", ceis_cnep: "CEIS/CNEP", tcu_consolidada: "Consulta TCU", tcu_inidoneos: "Inidôneos (TCU)",
  tcu_contas_irregulares: "Contas irregulares (TCU)",
};
async function certidoes(a: Adm, hoje: string, segunda: boolean): Promise<Grupo[]> {
  const { data, error } = await a.from("documentos").select("titular,tipo,nome,validade,created_at").order("created_at", { ascending: false }).limit(2000);
  if (error) throw new Error(error.message);
  const atual = new Map<string, { titular: string; tipo: string; nome: string | null; validade: string | null }>();
  for (const d of (data || []) as { titular: string; tipo: string; nome: string | null; validade: string | null }[]) {
    const k = `${d.titular}:${d.tipo}:${d.tipo === "outro" ? d.nome || "" : ""}`;
    if (!atual.has(k)) atual.set(k, d);
  }
  const itens = [...atual.values()].filter((d) => d.validade).map((d) => ({ d, dias: difDias(String(d.validade).slice(0, 10), hoje) }));
  const vencendo = itens.filter((x) => [10, 5, 2, 1, 0].includes(x.dias)), vencidas = itens.filter((x) => x.dias < 0);
  if (!vencendo.length && !(segunda && vencidas.length)) return [];
  const nome = (d: { tipo: string; nome: string | null; titular: string }) => (d.tipo === "outro" && d.nome ? d.nome : TIPOS_DOC[d.tipo] || d.tipo) + (d.titular === "pf" ? " (PF)" : "");
  const quando = (n: number) => n === 0 ? "vence hoje" : n === 1 ? "vence amanhã" : `vence em ${n} dias`;
  const partes = vencendo.sort((x, y) => x.dias - y.dias).map((x) => `${nome(x.d)} ${quando(x.dias)}`);
  if (segunda && vencidas.length) partes.push(`vencidas: ${vencidas.map((x) => nome(x.d)).join(", ")}`);
  const urg = vencendo.some((x) => x.dias <= 2);
  return [{ area: "documentacao", chaves: [], avisos: [{
    prio: urg ? "urgente" : "alta", url: `${SITE}#/documentacao`, tag: "certidoes",
    titulo: vencendo.length ? `📄 ${plural(vencendo.length, "certidão vencendo", "certidões vencendo")}` : `📄 ${plural(vencidas.length, "certidão vencida", "certidões vencidas")}`,
    corpo: partes.join("; ").slice(0, 230),
  }] }];
}

async function estoque(a: Adm, hoje: string): Promise<Grupo[]> {
  const desde = somaDias(hoje, -90);
  const { data: vendidos, error: e1 } = await a.from("sale_items").select("product_id,sales!inner(date,status)").eq("sales.status", "confirmada").gte("sales.date", desde).not("product_id", "is", null).limit(20000);
  if (e1) throw new Error(e1.message);
  const ids = [...new Set((vendidos || []).map((x: { product_id: string }) => x.product_id))];
  const baixos: { id: string; code: string | null; description: string; stock: number }[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await a.from("products").select("id,code,description,stock").in("id", ids.slice(i, i + 200)).eq("active", true).lte("stock", 5);
    if (error) throw new Error(error.message);
    baixos.push(...(data || []));
  }
  // Produto que já avisou e foi reposto volta a poder avisar.
  const { data: marcados } = await a.from("avisos_enviados").select("chave").like("chave", "estoque:%");
  const agora = new Set(baixos.map((p) => `estoque:${p.id}`));
  const repostos = (marcados || []).map((x: { chave: string }) => x.chave).filter((k: string) => !agora.has(k));
  for (let i = 0; i < repostos.length; i += 200) await a.from("avisos_enviados").delete().in("chave", repostos.slice(i, i + 200));
  const feitos = await jaMandados(a, [...agora]);
  const novos = baixos.filter((p) => !feitos.has(`estoque:${p.id}`)).sort((x, y) => Number(x.stock) - Number(y.stock));
  if (!novos.length) return [];
  const zerados = novos.filter((p) => Number(p.stock) <= 0).length;
  return [{ area: "produtos", chaves: novos.map((p) => `estoque:${p.id}`), avisos: [{
    prio: zerados ? "alta" : "normal", url: `${SITE}#/produtos/estoque`, tag: "estoque",
    titulo: `📦 ${plural(novos.length, "produto acabando", "produtos acabando")}${zerados ? ` (${zerados} sem estoque)` : ""}`,
    corpo: novos.slice(0, 4).map((p) => `${curto(p.description, 32)} (${Number(p.stock)})`).join("; ") + (novos.length > 4 ? ` e mais ${novos.length - 4}` : ""),
  }] }];
}

async function validade(a: Adm, hoje: string): Promise<Grupo[]> {
  const { data, error } = await a.from("lotes").select("id,lote,validade,saldo,products(description)").gt("saldo", 0).not("validade", "is", null).lte("validade", somaDias(hoje, 30)).order("validade").limit(500);
  if (error) throw new Error(error.message);
  const lista = ((data || []) as unknown as { id: string; lote: string | null; validade: string; saldo: number; products: { description: string } | null }[]).map((l) => {
    const dias = difDias(String(l.validade).slice(0, 10), hoje);
    return { l, dias, chave: `validade:${l.id}:${dias < 0 ? "vencido" : dias <= 7 ? "7" : "30"}` };
  });
  const feitos = await jaMandados(a, lista.map((x) => x.chave));
  const novos = lista.filter((x) => !feitos.has(x.chave));
  if (!novos.length) return [];
  const venc = novos.filter((x) => x.dias < 0).length, em7 = novos.filter((x) => x.dias >= 0 && x.dias <= 7).length;
  const quando = (n: number) => n < 0 ? "vencido" : n === 0 ? "vence hoje" : `vence ${dataBR(somaDias(hoje, n))}`;
  return [{ area: "produtos", chaves: novos.map((x) => x.chave), avisos: [{
    prio: venc || em7 ? "alta" : "normal", url: `${SITE}#/produtos/validade`, tag: "validade",
    titulo: `⏳ ${plural(novos.length, "lote perto da validade", "lotes perto da validade")}${venc ? ` (${venc} vencido${venc === 1 ? "" : "s"})` : ""}`,
    corpo: novos.slice(0, 4).map((x) => `${curto(x.l.products?.description || "produto", 30)} (${Number(x.l.saldo)} un, ${quando(x.dias)})`).join("; ") + (novos.length > 4 ? ` e mais ${novos.length - 4}` : ""),
  }] }];
}

// Teto do MEI (script 55): avisa uma vez quando o faturamento do ano passa de 70%, 80%, 90%, 100% e 120% do teto.
const FAIXAS_MEI = [70, 80, 90, 100, 120];
async function tetoMei(a: Adm, hoje: string): Promise<Grupo[]> {
  const ano = Number(hoje.slice(0, 4));
  const { data, error } = await a.rpc("mei_faturamento_calc", { p_ano: ano });
  if (error) throw new Error(error.message);
  const teto = Number(data?.teto || 0), total = Number(data?.total || 0);
  if (!teto) return [];
  const pct = total / teto * 100, passou = FAIXAS_MEI.filter((f) => pct >= f);
  if (!passou.length) return [];
  const chaves = passou.map((f) => `mei:${ano}:${f}`), feitos = await jaMandados(a, chaves);
  const novas = chaves.filter((k) => !feitos.has(k));
  if (!novas.length) return [];
  const faixa = passou[passou.length - 1], falta = teto - total;
  return [{ area: "financeiro", chaves: novas, avisos: [{
    prio: faixa >= 90 ? "urgente" : "alta", url: `${SITE}#/financeiro/mei`, tag: "teto-mei",
    titulo: faixa >= 100 ? `🚨 Faturamento passou do teto do MEI (${pct.toFixed(0)}%)` : `📊 Faturamento em ${pct.toFixed(0)}% do teto do MEI`,
    corpo: `${ano}: ${brl(total)} de ${brl(teto)}. ` + (falta > 0 ? `Ainda pode faturar ${brl(falta)}.` : faixa >= 120 ? "Mais de 20% acima: fale com o contador já." : `Passou ${brl(-falta)}; até 20% acima o MEI segue até 31/12. Fale com o contador.`),
  }] }];
}

// ---------- rodada ----------
async function rotina() {
  const a = adm();
  // Proteção: no máximo uma rodada a cada 10 minutos, chame quem chamar.
  const marca = `rodada:${new Date(Math.floor(Date.now() / 600e3) * 600e3).toISOString().slice(0, 16)}`;
  if ((await jaMandados(a, [marca])).size) return resp({ ok: true, motivo: "rodou há pouco" });
  await marcar(a, [marca]);
  const hoje = hojeBA(), hora = Number(localBA().slice(11, 13)), segunda = new Date(hoje + "T12:00:00Z").getUTCDay() === 1;
  const grupos: Grupo[] = [], log: Record<string, unknown> = {};
  try { const p = await prazos(a); if (p.avisos.length) grupos.push({ area: "licitacoes", ...p }); log.prazos = p.avisos.length; } catch (e) { log.prazos = "erro: " + (e as Error).message; }
  const chaveDia = `diario:${hoje}`;
  if (hora >= 8 && !(await jaMandados(a, [chaveDia])).size) {
    await marcar(a, [chaveDia]);
    for (const [nome, fn] of [["financeiro", () => financeiro(a, hoje, segunda)], ["certidoes", () => certidoes(a, hoje, segunda)], ["estoque", () => estoque(a, hoje)], ["validade", () => validade(a, hoje)], ["mei", () => tetoMei(a, hoje)]] as const) {
      try { const g = await fn(); grupos.push(...g); log[nome] = g.length; } catch (e) { log[nome] = "erro: " + (e as Error).message; }
    }
    // Limpeza: marcas com mais de 120 dias (as de estoque ficam até o produto ser reposto).
    await a.from("avisos_enviados").delete().lt("criado_em", new Date(Date.now() - 120 * 864e5).toISOString()).not("chave", "like", "estoque:%");
  }
  if (!grupos.length) return resp({ ok: true, log, enviados: 0 });
  const [{ data: perfis }, { data: inscr }] = await Promise.all([
    a.from("profiles").select("id,role,active,access_status,permissions"), a.from("push_inscricoes").select("id,user_id,endpoint,p256dh,auth,falhas")]);
  const ps = (perfis || []) as Perfil[], insc = (inscr || []) as Inscricao[];
  let enviados = 0;
  for (const g of grupos) {
    const quem = ps.filter((p) => temAcesso(p, g.area) && (!g.soAdmin || p.role === "admin")).map((p) => p.id);
    try { enviados += await enviar(a, insc, quem, g.avisos); } catch (e) { log.envio = "erro: " + (e as Error).message; continue; }
    await marcar(a, g.chaves); // só marca depois de enviar: se o envio falhar, tenta na próxima rodada
  }
  return resp({ ok: true, log, avisos: grupos.reduce((s, g) => s + g.avisos.length, 0), enviados });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const pedido = await req.json().catch(() => ({}));
    if (pedido.acao === "rotina") return await rotina();
    return resp({ ok: false, motivo: "ação desconhecida" }, 400);
  } catch (e) {
    return resp({ ok: false, motivo: String((e as Error).message || e) }, 500);
  }
});
