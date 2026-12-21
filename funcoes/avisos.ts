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
//    - 👋 clientes sumidos (script 57): cliente que passou 1,5 vez o intervalo de costume sem comprar (ou comprou uma vez só
//      e já faz 30 dias); avisa uma vez por cliente até ele comprar de novo — quem tem acesso a Vendas.
//    - 📑 contratos e atas (script 58): empenho com entrega em 5, 2, 1 e 0 dias ou atrasado; vigência terminando em 60, 30
//      e 7 dias ou terminada — quem tem acesso a Licitações.
//    - 💸 fluxo de caixa (script 59): se o saldo previsto fica negativo nos próximos 7 dias — só o administrador.
// 3) Pedido novo pelo link do cliente (script 60): o banco chama { acao: "pedido", id } na hora; avisa uma vez quem tem
//    acesso a Orçamentos (só vale para orçamento de origem "cliente" criado há menos de 15 minutos).
//    Desde 15/12/2026 (script 72) também o pedido recorrente que o banco gera sozinho (origem "recorrente").
//    Desde 20/12/2026 (script 93) também o pedido de orçamento feito no site (origem "site").
//    Desde 20/12/2026 (script 89) o aviso diz o dia de entrega que o cliente escolheu; e { acao: "remarcou", id } avisa
//    quem tem Vendas quando o cliente remarca uma entrega pelo link (só se remarcou há menos de 15 minutos; uma vez por remarcação).
// 5) Aparelho novo (script 87), só o administrador, a cada rodada: alguém entrou de um navegador ou aparelho que ainda
//    não tinha usado (public.aparelhos_novos marca para não repetir).
// 6) Reclamações (script 88), uma vez por dia com o resumo: reclamação aberta que passou do prazo (cada uma avisa uma vez;
//    mudar o prazo avisa de novo) — quem tem acesso a Clientes.
// 4) Crédito (script 63), só o administrador: alertas da vigilância diária (CNPJ baixado, processo de cobrança novo,
//    CEIS/CNEP, dívida ativa da União), limite ajustado automaticamente e ficha cadastral recebida, na rodada seguinte.
// 7) Lote 6 (script 92), no resumo do dia: alertas da ANVISA (Produtos), novidades das regras fiscais (Financeiro) e eventos
//    da região que entraram na janela de aviso (Vendas). Cada um avisa uma vez.
// Os aparelhos são os de public.push_inscricoes (botão 🔔 Ativar do sistema). A chave do servidor é o segredo VAPID_KEYS.
import { createClient } from "jsr:@supabase/supabase-js@2.120.1";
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

// Clientes sumidos (script 57): avisa uma vez por cliente e por "última compra" (comprou de novo, pode avisar de novo).
type Recompra = { chave: string; nome: string; compras: number; ultima: string; dias_sem: number; intervalo: number | null; situacao: string };
async function recompra(a: Adm): Promise<Grupo[]> {
  const { data, error } = await a.rpc("clientes_recompra_calc");
  if (error) throw new Error(error.message);
  const sumidos = ((data || []) as Recompra[]).filter((c) => c.situacao === "sumido");
  const chave = (c: Recompra) => `sumido:${c.chave}:${c.ultima}`.slice(0, 200);
  const feitos = await jaMandados(a, sumidos.map(chave));
  const novos = sumidos.filter((c) => !feitos.has(chave(c)));
  if (!novos.length) return [];
  return [{ area: "vendas", chaves: novos.map(chave), avisos: [{
    prio: "normal", url: `${SITE}#/vendas/recompra`, tag: "sumidos",
    titulo: `👋 ${plural(novos.length, "cliente sumido", "clientes sumidos")}: hora de chamar`,
    corpo: novos.slice(0, 3).map((c) => `${curto(c.nome, 28)} (${c.dias_sem} dias sem comprar${c.intervalo ? `, costuma a cada ${c.intervalo}` : ", comprou 1 vez"})`).join("; ") + (novos.length > 3 ? ` e mais ${novos.length - 3}` : ""),
  }] }];
}

// Contratos e atas (script 58): prazo de entrega dos empenhos e fim da vigência.
async function contratos(a: Adm, hoje: string): Promise<Grupo[]> {
  const [{ data: emps, error: e1 }, { data: cts, error: e2 }] = await Promise.all([
    a.from("empenhos").select("id,numero,prazo,contratos!inner(id,orgao,numero,situacao)").eq("situacao", "aberto").not("prazo", "is", null).lte("prazo", somaDias(hoje, 5)).limit(500),
    a.from("contratos").select("id,orgao,numero,tipo,fim").eq("situacao", "vigente").not("fim", "is", null).lte("fim", somaDias(hoje, 60)).limit(500),
  ]);
  if (e1 || e2) throw new Error((e1 || e2)!.message);
  type Emp = { id: number; numero: string | null; prazo: string; contratos: { id: number; orgao: string; numero: string | null } };
  const le = ((emps || []) as unknown as Emp[]).map((e) => { const d = difDias(String(e.prazo).slice(0, 10), hoje); return { e, d, chave: `empenho:${e.id}:${d < 0 ? "atrasado" : d === 0 ? "0" : d === 1 ? "1" : d <= 2 ? "2" : "5"}` }; });
  type Ct = { id: number; orgao: string; numero: string | null; tipo: string; fim: string };
  const lc = ((cts || []) as Ct[]).map((c) => { const d = difDias(String(c.fim).slice(0, 10), hoje); return { c, d, chave: `contrato:${c.id}:${d < 0 ? "fim" : d <= 7 ? "7" : d <= 30 ? "30" : "60"}` }; });
  const feitos = await jaMandados(a, [...le, ...lc].map((x) => x.chave));
  const ne = le.filter((x) => !feitos.has(x.chave)).sort((x, y) => x.d - y.d), nc = lc.filter((x) => !feitos.has(x.chave)).sort((x, y) => x.d - y.d);
  const grupos: Grupo[] = [];
  const quando = (d: number) => d < 0 ? `atrasado ${-d} ${d === -1 ? "dia" : "dias"}` : d === 0 ? "entrega hoje" : d === 1 ? "entrega amanhã" : `entrega em ${d} dias`;
  if (ne.length) grupos.push({ area: "licitacoes", chaves: ne.map((x) => x.chave), avisos: [{
    prio: ne.some((x) => x.d <= 1) ? "urgente" : "alta", url: `${SITE}#/licitacoes/contratos`, tag: "empenhos",
    titulo: `📦 ${plural(ne.length, "empenho para entregar", "empenhos para entregar")}${ne.some((x) => x.d < 0) ? " (com atraso)" : ""}`,
    corpo: ne.slice(0, 3).map((x) => `${curto(x.e.contratos?.orgao, 30)}${x.e.numero ? " · empenho " + x.e.numero : ""}: ${quando(x.d)}`).join("; ") + (ne.length > 3 ? ` e mais ${ne.length - 3}` : ""),
  }] });
  if (nc.length) grupos.push({ area: "licitacoes", chaves: nc.map((x) => x.chave), avisos: [{
    prio: "normal", url: `${SITE}#/licitacoes/contratos`, tag: "vigencia",
    titulo: `📑 ${plural(nc.length, "contrato/ata terminando", "contratos/atas terminando")}`,
    corpo: nc.slice(0, 3).map((x) => `${curto(x.c.orgao, 30)}${x.c.numero ? " · " + x.c.numero : ""}: ${x.d < 0 ? "vigência terminou" : x.d === 0 ? "termina hoje" : `termina em ${x.d} dias (${dataBR(String(x.c.fim))})`}`).join("; ") + (nc.length > 3 ? ` e mais ${nc.length - 3}` : ""),
  }] });
  return grupos;
}

// Fluxo de caixa (script 59): saldo de hoje + a receber − a pagar, dia a dia, nos próximos 7 dias.
// Conta a pagar atrasada entra hoje; venda atrasada não entra (não dá para contar com ela).
async function caixa(a: Adm, hoje: string): Promise<Grupo[]> {
  const { data, error } = await a.rpc("fluxo_caixa_calc", { p_dias: 7 });
  if (error) throw new Error(error.message);
  if (data?.saldo_hoje == null) return [];
  const movs = (data.movimentos || []) as { tipo: string; data: string; valor: number }[];
  let saldo = Number(data.saldo_hoje);
  for (let i = 0; i <= 7; i++) {
    const dia = somaDias(hoje, i);
    for (const m of movs) {
      const d = String(m.data).slice(0, 10);
      if (m.tipo === "saida" && (d === dia || (i === 0 && d < hoje))) saldo -= Number(m.valor || 0);
      if (m.tipo === "entrada" && d === dia) saldo += Number(m.valor || 0);
    }
    if (saldo < -0.005) {
      const chave = `caixa:${dia}`;
      if ((await jaMandados(a, [chave])).size) return [];
      return [{ area: "financeiro", soAdmin: true, chaves: [chave], avisos: [{
        prio: i <= 2 ? "urgente" : "alta", url: `${SITE}#/financeiro/caixa`, tag: "caixa",
        titulo: `💸 Caixa fica negativo ${i === 0 ? "hoje" : i === 1 ? "amanhã" : "em " + dataBR(dia)}`,
        corpo: `Saldo previsto: ${brl(saldo)}. Veja o que dá para receber antes ou adiar no Fluxo de caixa.`,
      }] }];
    }
  }
  return [];
}

// ---------- 4) crédito (script 63): alertas da vigilância, PGFN e fichas; segunda: limites sugeridos ----------
async function creditoAlertas(a: Adm): Promise<{ grupos: Grupo[]; ids: number[] }> {
  const { data, error } = await a.from("credito_alertas").select("id,tipo,texto,clients(name)").eq("avisado", false).order("id").limit(50);
  if (error) throw new Error(error.message);
  // deno-lint-ignore no-explicit-any
  const ls = (data || []) as any[];
  if (!ls.length) return { grupos: [], ids: [] };
  const grave = ls.some((x) => !["ficha", "limite", "protesto_lembrete"].includes(x.tipo));
  const linhas = ls.map((x) => `${curto(x.clients?.name, 28)}: ${x.texto}`);
  return { ids: ls.map((x) => x.id), grupos: [{ area: "vendas", soAdmin: true, chaves: [], avisos: [{
    prio: grave ? "alta" : "normal", url: `${SITE}#/clientes/credito`, tag: "credito",
    titulo: ls.length === 1 ? (ls[0].tipo === "ficha" ? "📝 Ficha cadastral de crédito" : ls[0].tipo === "ficha_conf" ? "📝 Ficha de crédito com divergência" : ls[0].tipo === "protesto_lembrete" ? "🔎 Pesquisar protesto de novo" : ls[0].tipo === "tendencia" ? "📉 Cliente pagando cada vez mais tarde" : ls[0].tipo === "protesto" ? "🛡️ Protesto em cartório" : ls[0].tipo === "limite" ? "💳 Limite de crédito ajustado" : "🛡️ Alerta de crédito") : `🛡️ ${plural(ls.length, "alerta", "alertas")} de crédito`,
    corpo: linhas.slice(0, 3).join(" · ") + (linhas.length > 3 ? ` · e mais ${linhas.length - 3}` : ""),
  }] }] };
}

// ---------- 5) aparelho novo (script 87): alguém entrou de um navegador ou aparelho que ainda não tinha usado ----------
function rotuloUA(ua: string | null) {
  const u = String(ua || "");
  if (!u) return "um aparelho não identificado";
  const nav = /Edg\//.test(u) ? "Edge" : /OPR\//.test(u) ? "Opera" : /SamsungBrowser/.test(u) ? "Samsung Internet" : /CriOS|Chrome\//.test(u) ? "Chrome" : /FxiOS|Firefox\//.test(u) ? "Firefox" : /Safari\//.test(u) ? "Safari" : "navegador";
  const so = /iPhone/.test(u) ? "iPhone" : /iPad/.test(u) ? "iPad" : /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows" : /CrOS/.test(u) ? "Chromebook" : /Mac OS X|Macintosh/.test(u) ? "Mac" : /Linux/.test(u) ? "Linux" : "";
  return `${nav}${so ? " no " + so : ""}`;
}
async function aparelhosNovos(a: Adm): Promise<Grupo[]> {
  const { data, error } = await a.rpc("aparelhos_novos");
  if (error) throw new Error(error.message);
  const ls = (data || []) as { usuario: string | null; navegador: string | null; ip: string | null; entrou_em: string }[];
  if (!ls.length) return [];
  const hoje = hojeBA();
  return [{ area: "financeiro", soAdmin: true, chaves: [], avisos: ls.slice(0, 5).map((x) => {
    const quando = localBA(new Date(x.entrou_em)), dia = quando.slice(0, 10);
    return { prio: "alta" as const, url: `${SITE}#/admin/aparelhos`, tag: `aparelho-${Date.parse(x.entrou_em)}`,
      titulo: "📱 Entrada em aparelho novo",
      corpo: `${curto(x.usuario || "Um usuário", 30)} entrou pelo ${rotuloUA(x.navegador)} ${dia === hoje ? "hoje" : "em " + dataBR(dia)} às ${quando.slice(11, 16)}${x.ip ? " (IP " + x.ip + ")" : ""}. Não reconhece? Desconecte em Admin › Aparelhos conectados.` };
  }) }];
}

// ---------- 6) reclamações (SAC) atrasadas ----------
async function reclamacoes(a: Adm): Promise<Grupo[]> {
  const { data, error } = await a.rpc("reclamacoes_atrasadas");
  if (error) throw new Error(error.message);
  const ls = (data || []) as { id: number; cliente: string; descricao: string; prazo: string }[];
  if (!ls.length) return [];
  const um = ls[0];
  return [{ area: "clientes", chaves: [], avisos: [{ prio: "alta" as const, url: `${SITE}#/clientes/sac`, tag: `sac-${hojeBA()}`,
    titulo: ls.length === 1 ? "📣 Reclamação atrasada" : `📣 ${ls.length} reclamações atrasadas`,
    corpo: ls.length === 1 ? `${curto(um.cliente, 40)}: ${curto(um.descricao, 70)} (prazo ${dataBR(um.prazo)}). Resolva em Clientes › Reclamações.`
      : ls.slice(0, 3).map((x) => curto(x.cliente, 28)).join(", ") + (ls.length > 3 ? ` e mais ${ls.length - 3}` : "") + ". Veja em Clientes › Reclamações." }] }];
}

// ANVISA (script 92): produto com registro/notificação cancelado, vencido, vencendo ou não encontrado na conferência semanal.
// Avisa uma vez por produto e situação (mudou a situação, avisa de novo).
const SIT_ANVISA: Record<string, string> = { cancelado: "cancelado na ANVISA", vencido: "registro vencido", vencendo: "registro vencendo", nao_encontrado: "não achado na ANVISA" };
async function anvisa(a: Adm): Promise<Grupo[]> {
  const { data, error } = await a.from("anvisa_alertas").select("product_id,numero,situacao,vencimento,products(description,stock)").neq("situacao", "ok").limit(500);
  if (error) throw new Error(error.message);
  const lista = ((data || []) as unknown as { product_id: string; numero: string; situacao: string; vencimento: string | null; products: { description: string; stock: number } | null }[])
    .map((x) => ({ x, chave: `anvisa:${x.product_id}:${x.numero}:${x.situacao}` }));
  const feitos = await jaMandados(a, lista.map((y) => y.chave));
  const novos = lista.filter((y) => !feitos.has(y.chave));
  if (!novos.length) return [];
  const grave = novos.filter((y) => y.x.situacao === "cancelado").length;
  return [{ area: "produtos", chaves: novos.map((y) => y.chave), avisos: [{
    prio: grave ? "urgente" : "alta", url: `${SITE}#/produtos/anvisa`, tag: "anvisa",
    titulo: grave ? `🚫 ${plural(grave, "produto cancelado", "produtos cancelados")} na ANVISA` : `🧪 ${plural(novos.length, "alerta", "alertas")} da ANVISA`,
    corpo: novos.slice(0, 3).map((y) => `${curto(y.x.products?.description || "produto", 30)}: ${SIT_ANVISA[y.x.situacao] || y.x.situacao}`).join("; ") + (novos.length > 3 ? ` e mais ${novos.length - 3}` : "") + ". Confira antes de vender.",
  }] }];
}

// Vigia fiscal (script 92): novidade das regras da NF-e, NFS-e e da Receita (a primeira carga entra como já avisada).
async function vigia(a: Adm): Promise<Grupo[]> {
  const { data, error } = await a.from("vigia_fiscal").select("chave,titulo,relevancia,para_nos").eq("avisado", false).neq("relevancia", "baixa").limit(100);
  if (error) throw new Error(error.message);
  const ls = (data || []) as { chave: string; titulo: string; relevancia: string; para_nos: string | null }[];
  // Prazos que o vigia leu nas novidades (script 97): avisa 3 dias antes e no dia.
  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10), ate = new Date(Date.parse(hoje + "T12:00:00Z") + 3 * 864e5).toISOString().slice(0, 10);
  const { data: pz } = await a.from("vigia_aplicacoes").select("id,descricao,data").eq("tipo", "prazo").eq("situacao", "aplicado").gte("data", hoje).lte("data", ate);
  const prazos = ((pz || []) as { id: number; descricao: string; data: string }[]).map((x) => ({ ...x, k: `vigia-prazo:${x.id}:${x.data === hoje ? "dia" : "antes"}` }));
  const pzFeitos = prazos.length ? await jaMandados(a, prazos.map((x) => x.k)) : new Set<string>();
  const pzNovos = prazos.filter((x) => !pzFeitos.has(x.k));
  const gPrazo: Grupo[] = pzNovos.length ? [{ area: "financeiro", chaves: pzNovos.map((x) => x.k), avisos: pzNovos.map((x) => ({
    prio: "alta", url: `${SITE}#/financeiro/vigia`, tag: "vigia-prazo-" + x.id,
    titulo: x.data === hoje ? `⏰ Prazo fiscal HOJE: ${curto(x.descricao, 40)}` : `⏰ Prazo fiscal em ${x.data.split("-").reverse().join("/")}`,
    corpo: curto(x.descricao, 140),
  })) }] : [];
  // Depois que o vigia aplica algo no sistema, a novidade avisa de novo (chave com ":ap").
  const kv = (x: { chave: string; para_nos: string | null }) => `vigia:${x.chave}${(x.para_nos || "").includes("✅ Aplicado") ? ":ap" : ""}`;
  if (!ls.length) return gPrazo;
  const feitos = await jaMandados(a, ls.map((x) => kv(x)));
  if (feitos.size) await a.from("vigia_fiscal").update({ avisado: true }).in("chave", ls.filter((x) => feitos.has(kv(x))).map((x) => x.chave));
  const novos = ls.filter((x) => !feitos.has(kv(x)));
  if (!novos.length) return gPrazo;
  const alta = novos.filter((x) => x.relevancia === "alta");
  const um = (alta[0] || novos[0]);
  return [{ area: "financeiro", chaves: novos.map((x) => kv(x)), avisos: [{
    prio: alta.length ? "alta" : "normal", url: `${SITE}#/financeiro/vigia`, tag: "vigia-fiscal",
    titulo: novos.length === 1 ? `🧾 Regra fiscal nova: ${curto(um.titulo, 45)}` : `🧾 ${novos.length} novidades nas regras fiscais`,
    corpo: novos.length === 1 ? curto(um.para_nos || "", 140) : novos.slice(0, 3).map((x) => curto(x.titulo, 40)).join("; ") + (novos.length > 3 ? ` e mais ${novos.length - 3}` : "") + ". Veja o que muda para a HIGIVARO.",
  }] }, ...gPrazo];
}

// Eventos da região (script 92): avisa uma vez por evento e ano, quando entra na janela de "avisar_dias" antes do início.
async function eventos(a: Adm, hoje: string): Promise<Grupo[]> {
  const { data, error } = await a.from("eventos_regiao").select("id,nome,inicio,fim,local,avisar_dias,produtos,publico,recorrente_anual").eq("ativo", true);
  if (error) throw new Error(error.message);
  const ano = Number(hoje.slice(0, 4));
  const lista = ((data || []) as { id: number; nome: string; inicio: string; fim: string | null; local: string | null; avisar_dias: number; produtos: string | null; publico: string | null; recorrente_anual: boolean }[]).map((e) => {
    const dur = e.fim ? difDias(e.fim, e.inicio) : 0;
    let ini = e.inicio;
    if (e.recorrente_anual && difDias(somaDias(e.inicio, dur), hoje) < 0) { // já passou: a mesma data neste ano ou no próximo
      ini = [ano, ano + 1].map((y) => String(y) + e.inicio.slice(4)).find((c) => difDias(somaDias(c, dur), hoje) >= 0) || e.inicio;
    }
    return { e, ini, faltam: difDias(ini, hoje), chave: `evento:${e.id}:${ini.slice(0, 4)}` };
  }).filter((x) => x.faltam >= 0 && x.faltam <= x.e.avisar_dias);
  const feitos = await jaMandados(a, lista.map((x) => x.chave));
  const novos = lista.filter((x) => !feitos.has(x.chave));
  return novos.map((x) => ({ area: "vendas", chaves: [x.chave], avisos: [{
    prio: "normal" as const, url: `${SITE}#/vendas/oportunidades`, tag: `evento-${x.e.id}`,
    titulo: `📅 ${x.e.nome} em ${x.faltam} dia${x.faltam === 1 ? "" : "s"} (${dataBR(x.ini)})`,
    corpo: curto(`Ofereça ${x.e.produtos || "descartáveis e limpeza"} para ${x.e.publico || "organizadores e buffets"}.`, 160),
  }] }));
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
  try { const g = await aparelhosNovos(a); grupos.push(...g); log.aparelhos = g.length ? g[0].avisos.length : 0; } catch (e) { log.aparelhos = "erro: " + (e as Error).message; }
  let idsCredito: number[] = [];
  try { const c = await creditoAlertas(a); grupos.push(...c.grupos); idsCredito = c.ids; log.credito = c.ids.length; } catch (e) { log.credito = "erro: " + (e as Error).message; }
  const chaveDia = `diario:${hoje}`;
  if (hora >= 8 && !(await jaMandados(a, [chaveDia])).size) {
    await marcar(a, [chaveDia]);
    for (const [nome, fn] of [["financeiro", () => financeiro(a, hoje, segunda)], ["certidoes", () => certidoes(a, hoje, segunda)], ["estoque", () => estoque(a, hoje)], ["validade", () => validade(a, hoje)], ["mei", () => tetoMei(a, hoje)], ["sumidos", () => recompra(a)], ["contratos", () => contratos(a, hoje)], ["caixa", () => caixa(a, hoje)], ["sac", () => reclamacoes(a)], ["anvisa", () => anvisa(a)], ["vigia", () => vigia(a)], ["eventos", () => eventos(a, hoje)]] as const) {
      try { const g = await fn(); grupos.push(...g); log[nome] = g.length; } catch (e) { log[nome] = "erro: " + (e as Error).message; }
    }
    // Limpeza: marcas com mais de 120 dias (as de estoque ficam até o produto ser reposto).
    await a.from("avisos_enviados").delete().lt("criado_em", new Date(Date.now() - 120 * 864e5).toISOString()).not("chave", "like", "estoque:%");
  }
  if (!grupos.length) return resp({ ok: true, log, enviados: 0 });
  const enviados = await distribuir(a, grupos, log);
  if (idsCredito.length && !log.envio) await a.from("credito_alertas").update({ avisado: true }).in("id", idsCredito);
  return resp({ ok: true, log, avisos: grupos.reduce((s, g) => s + g.avisos.length, 0), enviados });
}

// Manda cada grupo para os aparelhos de quem tem acesso à área e marca as chaves.
async function distribuir(a: Adm, grupos: Grupo[], log: Record<string, unknown>) {
  const [{ data: perfis }, { data: inscr }] = await Promise.all([
    a.from("profiles").select("id,role,active,access_status,permissions"), a.from("push_inscricoes").select("id,user_id,endpoint,p256dh,auth,falhas")]);
  const ps = (perfis || []) as Perfil[], insc = (inscr || []) as Inscricao[];
  let enviados = 0;
  for (const g of grupos) {
    const quem = ps.filter((p) => temAcesso(p, g.area) && (!g.soAdmin || p.role === "admin")).map((p) => p.id);
    try { enviados += await enviar(a, insc, quem, g.avisos); } catch (e) { log.envio = "erro: " + (e as Error).message; continue; }
    await marcar(a, g.chaves); // só marca depois de enviar: se o envio falhar, tenta na próxima rodada
  }
  return enviados;
}

// ---------- 3) pedido novo pelo link do cliente ----------
async function pedidoNovo(id: unknown) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return resp({ ok: false, motivo: "pedido inválido" }, 400);
  const a = adm(), chave = `pedido:${id}`;
  const { data: q, error } = await a.from("quotes").select("id,number,client_name,total,items_count,origem,created_at,entrega_data,entrega_periodo").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!q || !["cliente", "recorrente", "site"].includes(q.origem) || Date.now() - Date.parse(q.created_at) > 15 * 60e3) return resp({ ok: true, motivo: "nada a avisar" });
  if ((await jaMandados(a, [chave])).size) return resp({ ok: true, motivo: "já avisado" });
  const { data: itens } = await a.from("quote_items").select("description").eq("quote_id", id).order("total", { ascending: false }).limit(3);
  const nomes = (itens || []).map((i: { description: string }) => curto(i.description, 26)).join(", ");
  const log: Record<string, unknown> = {};
  const enviados = await distribuir(a, [{ area: "orcamentos", chaves: [chave], avisos: [{
    prio: "alta", url: `${SITE}#/orcamento/${id}`, tag: `pedido-${q.number}`,
    titulo: q.origem === "recorrente" ? `🔁 Pedido recorrente gerado · ${brl(q.total)}` : q.origem === "site" ? `🌐 Pedido novo pelo site · ${brl(q.total)}` : `🛒 Pedido novo pelo link · ${brl(q.total)}`,
    corpo: `${curto(q.client_name, 40)}: ${plural(Number(q.items_count) || 0, "item", "itens")}${nomes ? " (" + nomes + (Number(q.items_count) > 3 ? "…" : "") + ")" : ""}. Orçamento nº ${q.number} em rascunho para conferir.${q.entrega_data ? " Entrega desejada: " + diaPeriodo(q.entrega_data, q.entrega_periodo) + "." : ""}`,
  }] }], log);
  return resp({ ok: true, enviados, log });
}

// ---------- 3b) entrega remarcada pelo cliente no link (script 89) ----------
const PERIODOS: Record<string, string> = { manha: "manhã", tarde: "tarde", qualquer: "qualquer horário" };
function diaPeriodo(d: string, p: string | null) {
  const [, m, dd] = String(d).slice(0, 10).split("-");
  return `${dd}/${m} (${PERIODOS[p || "qualquer"] || "qualquer horário"})`;
}
async function remarcou(id: unknown) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return resp({ ok: false, motivo: "entrega inválida" }, 400);
  const a = adm();
  const { data: e, error } = await a.from("entregas").select("id,prevista,periodo,agendada_cliente_em,remarcacoes,sales(id,number,client_name)").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!e || !e.agendada_cliente_em || Date.now() - Date.parse(e.agendada_cliente_em) > 15 * 60e3) return resp({ ok: true, motivo: "nada a avisar" });
  const chave = `remarcou:${id}:${e.remarcacoes}`;
  if ((await jaMandados(a, [chave])).size) return resp({ ok: true, motivo: "já avisado" });
  const s = (e as unknown as { sales: { id: string; number: string; client_name: string } | null }).sales;
  const log: Record<string, unknown> = {};
  const enviados = await distribuir(a, [{ area: "vendas", chaves: [chave], avisos: [{
    prio: "alta", url: `${SITE}#/logistica/entregas`, tag: `remarcou-${id}`,
    titulo: `📅 Entrega remarcada pelo cliente`,
    corpo: `${curto(s?.client_name || "Cliente", 40)}: venda nº ${s?.number ?? "?"} agora para ${diaPeriodo(e.prevista, e.periodo)}.`,
  }] }], log);
  return resp({ ok: true, enviados, log });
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
    const pedido = await req.json().catch(() => ({}));
    if (pedido.acao === "rotina") return (await rotinaOk(req)) ? await rotina() : semSegredo();
    if (pedido.acao === "pedido") return await pedidoNovo(pedido.id);
    if (pedido.acao === "remarcou") return await remarcou(pedido.id);
    return resp({ ok: false, motivo: "ação desconhecida" }, 400);
  } catch (e) {
    return resp({ ok: false, motivo: String((e as Error).message || e) }, 500);
  }
});
