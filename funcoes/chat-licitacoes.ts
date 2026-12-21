// Função "chat-licitacoes" (Supabase Edge Function), T.I. 13/12/2026, pedido do dono: monitoramento do chat dos pregões.
// Só LÊ a página PÚBLICA do processo na plataforma, como qualquer visitante: sem login da empresa, sem certificado,
// sem captcha, e nunca manda mensagem, lance nem documento.
// Plataformas que dá para ler: Portal de Compras Públicas, BLL, BNC e Licitanet.
// Compras.gov.br não: a sala pública de lá exige captcha (e a T.I. não resolve captcha).
//   { acao: "rotina" } -> pg_cron a cada 5 min, seg a sáb, 7h às 19h55 (script 52), sem login: lê os processos marcados
//       "Monitorar chat", grava as mensagens novas em public.licitacoes_chat e manda e-mail aos administradores
//       (assunto com ⚠️ quando a mensagem cita uma palavra-chave; ou só essas, se o administrador escolher). Na primeira leitura de um processo só guarda, sem e-mail.
//   { acao: "verificar", id } -> botão "Verificar agora" da tela (usuário logado com acesso a Licitações).
// Processo incluído só pelo link (fonte "manual"): a cada leitura o sistema preenche órgão, número, objeto, município, UF,
// modalidade, valor e fase a partir da própria página da plataforma.
// Cada palavra-chave tem prioridade (urgente, importante, atenção): a mensagem fica com a cor da maior prioridade citada.
//   { acao: "teste_aviso" } -> workflow "Teste de notificação": aviso de mensagem fictícia (marcada TESTE) para os aparelhos dos administradores.
//   { acao: "teste_push" } -> botão "Enviar teste" (usuário logado): manda uma notificação para os aparelhos dele.
// E-mail pelo Gmail da HIGIVARO (segredos GMAIL_USER e GMAIL_APP_PASSWORD, os mesmos da função boas-vindas).
// Notificação no navegador e no celular (Web Push, script 53): segredo VAPID_KEYS, criado pelo workflow "Chaves de notificação".
import { createClient } from "jsr:@supabase/supabase-js@2.120.1";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import * as webpush from "jsr:@negrel/webpush@0.5";

const SITE = "https://higivarooficial.github.io/sistema/";
const cors = {
  "Access-Control-Allow-Origin": "https://higivarooficial.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const adm = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const DESTAQUE_PADRAO = ["HIGIVARO", "69.959.700", "69959700"];
// Palavras-chave do chat (tela Monitoramento de chat, só o administrador edita): a mensagem que cita uma delas fica em destaque
// e o aviso sai com a prioridade e a palavra no título. aviso "todas" = a cada mensagem nova; "palavras" = só quando citar
// uma palavra-chave; "urgentes" = só quando citar uma palavra urgente.
type Prio = "urgente" | "alta" | "normal";
type CfgChat = { ultima?: string; destaques?: string[]; prioridades?: Record<string, Prio>; aviso?: "todas" | "palavras" | "urgentes" };
const PRIO: Record<Prio, { n: number; rot: string; ic: string; cor: string; fundo: string; borda: string }> = {
  urgente: { n: 3, rot: "URGENTE", ic: "🔴", cor: "#8a1f11", fundo: "#fdecea", borda: "#f5c6c0" },
  alta: { n: 2, rot: "Importante", ic: "🟠", cor: "#7a4a00", fundo: "#fff3cd", borda: "#f0c36d" },
  normal: { n: 1, rot: "Atenção", ic: "🔵", cor: "#0a3a6b", fundo: "#e8f2fd", borda: "#c5ddf7" },
};
const palavrasDe = (cfg: CfgChat) => (cfg.destaques?.length ? cfg.destaques : DESTAQUE_PADRAO).map((p) => String(p).trim()).filter(Boolean);
const MAX_POR_RODADA = 40;

// ---------- leitura das plataformas (início) ----------
type Msg = { chave: string; autor: string | null; mensagem: string; enviada_em: string | null; item: string | null };
// Dados do processo lidos da página da plataforma (para quem incluiu o processo só pelo link).
export type Info = { orgao?: string | null; numero?: string | null; objeto?: string | null; municipio?: string | null; uf?: string | null; modalidade?: string | null; situacao?: string | null; valor_estimado?: number | null };
const UFS = new Set("AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" "));
// DDD do telefone do órgão -> UF (a BLL/BNC não mostra o estado, mas mostra o telefone).
const DDD_UF: Record<string, string> = {};
for (const [uf, ddds] of Object.entries({ SP: "11 12 13 14 15 16 17 18 19", RJ: "21 22 24", ES: "27 28", MG: "31 32 33 34 35 37 38", PR: "41 42 43 44 45 46", SC: "47 48 49",
  RS: "51 53 54 55", DF: "61", GO: "62 64", TO: "63", MT: "65 66", MS: "67", AC: "68", RO: "69", BA: "71 73 74 75 77", SE: "79", PE: "81 87", AL: "82", PB: "83",
  RN: "84", CE: "85 88", PI: "86 89", PA: "91 93 94", AM: "92 97", RR: "95", AP: "96", MA: "98 99" })) for (const d of ddds.split(" ")) DDD_UF[d] = uf;
const MINUSC = new Set(["de", "da", "do", "das", "dos", "e"]);
const titulo = (t: string) => t.toLowerCase().split(/\s+/).map((w, i) => (i && MINUSC.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");
// "MUNICÍPIO DE SÃO SEBASTIÃO DO OESTE-MG" -> município "São Sebastião do Oeste", UF "MG".
export function localDe(nome: string | null | undefined): { municipio: string | null; uf: string | null } {
  let n = String(nome || "").trim(), uf: string | null = null;
  const m = n.match(/\s*[-–/]\s*([A-Za-z]{2})$/);
  if (m && UFS.has(m[1].toUpperCase())) { uf = m[1].toUpperCase(); n = n.slice(0, m.index).trim(); }
  const mun = n.replace(/^(PREFEITURA MUNICIPAL D[EOA]|PREFEITURA D[EOA]|MUNIC[IÍ]PIO D[EOA]|C[AÂ]MARA MUNICIPAL D[EOA]|FUNDO MUNICIPAL DE SA[UÚ]DE D[EOA])\s+/i, "");
  return { municipio: mun !== n && mun ? titulo(mun) : null, uf };
}
const valorBR = (v: unknown) => { const t = String(v ?? "").replace(/[^\d,.-]/g, ""); if (!t) return null; const n = Number(t.replace(/\./g, "").replace(",", ".")); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null; };
const dataBR = (iso: string | null | undefined) => { const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : ""; };
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export function plataformaChat(url: string): { id: string; nome: string; ok: boolean } {
  // Confere o domínio de verdade (não só o texto): a função só busca páginas das plataformas conhecidas, por https.
  let host = "", caminho = "";
  try { const x = new URL(String(url || "")); if (x.protocol === "https:") { host = x.hostname.toLowerCase(); caminho = x.pathname + x.search; } } catch { /* link inválido */ }
  const de = (d: string) => host === d || host.endsWith("." + d);
  const u = host ? host + caminho : "";
  if (host && !["portaldecompraspublicas.com.br", "bllcompras.com", "bnccompras.com", "licitanet.com.br", "comprasnet.gov.br", "compras.gov.br", "serpro.gov.br"].some(de)) return { id: "", nome: "", ok: false };
  if (/portaldecompraspublicas\.com\.br\/processos\//i.test(u)) return { id: "pcp", nome: "Portal de Compras Públicas", ok: true };
  // BLL e BNC: página do processo (Process/ProcessView) ou sala de disputa com os lotes (BatchList).
  if (/bllcompras\.com\/(Process\/ProcessView|BatchList)/i.test(u)) return { id: "bll", nome: "BLL", ok: true };
  if (/bnccompras\.com\/(Process\/ProcessView|BatchList)/i.test(u)) return { id: "bll", nome: "BNC", ok: true };
  // Licitanet: sala pública (licitanet.com.br/sessao/N) ou link do portal (portal.licitanet.com.br/sala-disputa/N), mesmo número.
  if (/licitanet\.com\.br\/(sessao|sala-disputa)\/\d+/i.test(u)) return { id: "licitanet", nome: "Licitanet", ok: true };
  if (/comprasnet|compras\.gov\.br|cnetmobile/i.test(u)) return { id: "comprasgov", nome: "Compras.gov.br", ok: false };
  return { id: "", nome: "", ok: false };
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export const entidades = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (t, e: string) =>
  e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()] ?? t);
const texto = (h: string) => entidades(String(h || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")).replace(/[ \t\r\f\v]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();

async function baixar(url: string, extra: Record<string, string> = {}): Promise<string> {
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "pt-BR,pt;q=0.9", ...extra }, signal: AbortSignal.timeout(25000) });
  if (r.status === 403 || r.status === 429) throw new Error(`a plataforma bloqueou a leitura (HTTP ${r.status})`);
  if (!r.ok) throw new Error(`a plataforma respondeu HTTP ${r.status}`);
  return await r.text();
}

// Pega o JSON (objeto ou lista) que começa na posição p do texto, contando chaves e colchetes fora das aspas.
function jsonEm(t: string, p: number): unknown {
  let n = 0, aspas = false;
  for (let i = p; i < t.length; i++) {
    const c = t[i];
    if (aspas) { if (c === "\\") i++; else if (c === '"') aspas = false; continue; }
    if (c === '"') aspas = true;
    else if (c === "[" || c === "{") n++;
    else if ((c === "]" || c === "}") && --n === 0) return JSON.parse(t.slice(p, i + 1));
  }
  throw new Error("não deu para ler o chat da página");
}

async function sha(s: string) {
  const b = new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s)));
  return [...b.slice(0, 12)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
// Plataformas sem código por mensagem: a chave é o conteúdo (data + autor + texto) e a ordem entre mensagens iguais.
async function comChave(lista: Omit<Msg, "chave">[], prefixo: string): Promise<Msg[]> {
  const vistos = new Map<string, number>(), saida: Msg[] = [];
  for (const m of [...lista].reverse()) { // da mais antiga para a mais nova, para a ordem não mudar quando chega mensagem nova
    const base = `${m.enviada_em}|${m.autor ?? ""}|${m.mensagem}`, k = (vistos.get(base) || 0) + 1;
    vistos.set(base, k);
    saida.push({ ...m, chave: `${prefixo}:${await sha(base)}:${k}` });
  }
  return saida.reverse();
}

const dadosNext = (html: string) => [...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)].map((m) => JSON.parse(m[1]) as string).join("");
// Portal de Compras Públicas: dados do processo em "process" (número, comprador, cidade, resumo do objeto).
export function infoPCP(html: string, url: string): Info {
  const t = dadosNext(html), i = t.indexOf('"process":{');
  if (i < 0) return {};
  const p = jsonEm(t, i + '"process":'.length) as Record<string, unknown>;
  const cidade = String(p.cidadeEstadoComprador || "").split("/")[0].trim() || null;
  const st = (p.statusProcesso as { descricao?: string } | undefined)?.descricao;
  return { orgao: (p.razaoSocialComprador as string) || null, numero: (p.numeroProcesso as string) || null, objeto: (p.resumo as string) || null,
    municipio: cidade, uf: (url.match(/\/processos\/([A-Z]{2})\//i)?.[1] || "").toUpperCase() || null, modalidade: (p.tipoLicitacao as string) || null,
    situacao: [st, p.dataHoraAbertura ? "disputa " + dataBR(p.dataHoraAbertura as string) : ""].filter(Boolean).join(" · ") || null };
}
// Portal de Compras Públicas: a página (Next.js) já vem com as 50 últimas mensagens em "initialData.mensagens".
export function mensagensPCP(html: string): Omit<Msg, "chave">[] {
  const partes = dadosNext(html);
  const i = partes.indexOf('"mensagens":[');
  if (i < 0) throw new Error("a página do processo não trouxe o chat (confira o link)");
  const lista = jsonEm(partes, i + '"mensagens":'.length) as { apelido?: string; dataHoraFrase?: string; frase?: string }[];
  return lista.filter((m) => m.frase).map((m) => ({
    autor: m.apelido || null, mensagem: texto(m.frase!), item: null,
    enviada_em: m.dataHoraFrase ? m.dataHoraFrase.slice(0, 19) + "-03:00" : null,
  }));
}

// BLL e BNC (mesmo sistema): a página do processo tem o botão "Mensagens do processo" com um código; a lista vem em JSON com uma tabela.
export function codigoBLL(html: string): string {
  const m = html.match(/GetProcessMessageView',\s*\['([^']+)'/);
  if (!m) throw new Error("a página do processo não trouxe o chat (confira o link)");
  return m[1];
}
// BLL e BNC: os campos do processo ficam em inputs desabilitados (Organization, Number, Modality, Status...) e o objeto num textarea.
export function infoBLL(html: string): Info {
  const campo = (id: string) => { const m = html.match(new RegExp(`id="${id}"[^>]*value="([^"]*)"`)); return m ? entidades(m[1]).trim() || null : null; };
  const obj = html.match(/id="ProductOrService"[^>]*>([\s\S]*?)<\/textarea>/);
  const orgao = campo("Organization"), local = localDe(orgao), disputa = campo("DisputeStart"), fase = campo("Status");
  if (!local.uf) local.uf = DDD_UF[String(campo("OrgPhone") || "").replace(/\D/g, "").replace(/^0/, "").slice(0, 2)] || null;
  return { orgao, numero: campo("Number"), objeto: obj ? texto(obj[1]) || null : null, ...local, modalidade: campo("Modality"),
    valor_estimado: valorBR(campo("TotalBaseValue")), situacao: [fase ? "fase: " + fase : "", disputa ? "disputa " + disputa : ""].filter(Boolean).join(" · ") || null };
}
export function mensagensBLL(json: string): Omit<Msg, "chave">[] {
  const h = String((JSON.parse(json) as { html?: string }).html || "");
  return [...h.matchAll(/<td class="datetimesecwidth">\s*([\d/]+\s+[\d:]+)\s*<\/td>\s*<td>([\s\S]*?)<\/td>/g)].map((m) => {
    const [d, hr] = m[1].trim().split(/\s+/), [dd, mm, aa] = d.split("/");
    return { autor: null, mensagem: texto(m[2]), item: null, enviada_em: `${aa}-${mm}-${dd}T${hr}-03:00` };
  }).filter((m) => m.mensagem);
}

// Licitanet: a página da sessão (Inertia) traz as 20 últimas mensagens em data-page › props.disputeRoom.messages.
export function mensagensLicitanet(html: string): { lista: Msg[]; situacao: string | null; info: Info } {
  const m = html.match(/data-page="([^"]*)"/);
  if (!m) throw new Error("a página da sessão não trouxe o chat (confira o link)");
  type Sala = { status?: string; number?: string; description?: string; buyer?: string; disputeModeText?: string; typeBidText?: string; startDate?: string; estimatedValueMask?: string; messages?: { data?: Record<string, unknown>[] } };
  const sala = (JSON.parse(entidades(m[1])) as { props?: { disputeRoom?: Sala } }).props?.disputeRoom;
  const lista = (sala?.messages?.data || []).filter((x) => x.message).map((x) => ({
    chave: `ln:${x.id}`, autor: (x.author as string) || null, mensagem: texto(String(x.message)),
    item: (x.batchCaption as string) || null, enviada_em: (x.createdAt as string) || null,
  }));
  const info: Info = sala ? { orgao: sala.buyer || null, numero: sala.number || null, objeto: sala.description || null, ...localDe(sala.buyer),
    modalidade: sala.disputeModeText ? titulo(sala.disputeModeText) : null, valor_estimado: valorBR(sala.estimatedValueMask),
    situacao: [sala.status, sala.startDate ? "disputa " + dataBR(sala.startDate) : ""].filter(Boolean).join(" · ") || null } : {};
  return { lista, situacao: sala?.status || null, info };
}

export async function lerChat(url: string): Promise<{ lista: Msg[]; info: Info }> {
  const p = plataformaChat(url);
  if (p.id === "comprasgov") throw new Error("o Compras.gov.br exige captcha para ver o chat: acompanhe por lá");
  if (!p.ok) throw new Error("plataforma ainda não suportada (só Portal de Compras Públicas, BLL, BNC e Licitanet)");
  if (p.id === "pcp") { const h = await baixar(url); return { lista: await comChave(mensagensPCP(h), "pcp"), info: infoPCP(h, url) }; }
  if (p.id === "bll") {
    // Sala de disputa (BatchList) ou página do processo: o param1 abre a página do processo, que tem os dados e o código das mensagens.
    const u = new URL(url), origem = u.origin, param = u.searchParams.get("param1");
    const h = await baixar(param ? `${origem}/Process/ProcessView?param1=${encodeURIComponent(param)}` : url);
    let cod: string; try { cod = codigoBLL(h); } catch (e) { if (!param) throw e; cod = param; }
    const j = await baixar(`${origem}/BatchList/GetProcessMessageView?param1=${encodeURIComponent(cod)}`, { "X-Requested-With": "XMLHttpRequest", Accept: "application/json" });
    return { lista: await comChave(mensagensBLL(j), "bll"), info: infoBLL(h) };
  }
  const id = url.match(/(?:sessao|sala-disputa)\/(\d+)/i)![1];
  const r = mensagensLicitanet(await baixar(`https://licitanet.com.br/sessao/${id}`));
  return { lista: r.lista, info: r.info };
}
// ---------- leitura das plataformas (fim) ----------

const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
const citadas = (texto: string, palavras: string[]) => { const t = semAcento(texto); return palavras.filter((p) => t.includes(semAcento(p))); };
// Código IBGE do município (para a distância de Barreiras aparecer na tela), pela API pública do IBGE.
async function codigoIBGE(municipio: string, uf: string): Promise<string | null> {
  try {
    const r = await fetch(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${uf}/municipios?view=nivelado`, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) return null;
    const alvo = semAcento(municipio).replace(/[^A-Z ]/g, "").trim();
    const m = ((await r.json()) as { "municipio-id": number; "municipio-nome": string }[]).find((x) => semAcento(x["municipio-nome"]).replace(/[^A-Z ]/g, "").trim() === alvo);
    return m ? String(m["municipio-id"]) : null;
  } catch { return null; }
}
const prioDe = (cfg: CfgChat, palavra: string): Prio => cfg.prioridades?.[palavra] || "alta";
// Palavras citadas e a maior prioridade entre elas (null = não cita nenhuma).
function analisar(texto: string, cfg: CfgChat): { palavras: string[]; prio: Prio | null } {
  const palavras = citadas(texto, palavrasDe(cfg));
  const prio = palavras.map((p) => prioDe(cfg, p)).sort((a, b) => PRIO[b].n - PRIO[a].n)[0] || null;
  return { palavras, prio };
}
const maiorPrio = (lista: (Prio | null)[]) => (lista.filter(Boolean) as Prio[]).sort((a, b) => PRIO[b].n - PRIO[a].n)[0] || null;
type Lic = { id: number; fonte?: string | null; codigo_ibge?: string | null; orgao: string | null; numero: string | null; objeto: string | null; uf: string | null; municipio: string | null; chat_url: string; chat_verificado_em: string | null; chat_novas: number };

async function verificar(a: ReturnType<typeof adm>, l: Lic, cfg: CfgChat) {
  const agora = new Date().toISOString();
  try {
    const { lista: msgs, info } = await lerChat(l.chat_url);
    const linhas = msgs.map((m) => ({ licitacao_id: l.id, msg_chave: m.chave, autor: m.autor, mensagem: m.mensagem.slice(0, 8000), item: m.item, enviada_em: m.enviada_em,
      destaque: citadas(m.mensagem, palavrasDe(cfg)).length > 0 }));
    const { data: novas, error } = linhas.length
      ? await a.from("licitacoes_chat").upsert(linhas, { onConflict: "licitacao_id,msg_chave", ignoreDuplicates: true }).select("autor,mensagem,item,enviada_em,destaque")
      : { data: [], error: null };
    if (error) throw new Error(error.message);
    const primeira = !l.chat_verificado_em, n = primeira ? 0 : (novas || []).length;
    // Incluído só pelo link: completa os dados do processo com o que a plataforma mostra.
    const dados = l.fonte === "manual" ? Object.fromEntries(Object.entries(info).filter(([, v]) => v !== null && v !== undefined && v !== "")) : {};
    if (dados.objeto) dados.objeto = String(dados.objeto).slice(0, 4000);
    if (l.fonte === "manual" && !l.codigo_ibge && dados.municipio && dados.uf) { const c = await codigoIBGE(String(dados.municipio), String(dados.uf)); if (c) dados.codigo_ibge = c; }
    await a.from("licitacoes").update({ ...dados, chat_verificado_em: agora, chat_erro: null, chat_novas: (l.chat_novas || 0) + n }).eq("id", l.id);
    Object.assign(l, dados);
    return { id: l.id, lidas: msgs.length, novas: primeira ? [] : (novas || []), primeira, guardadas: (novas || []).length };
  } catch (e) {
    const erro = String((e as Error).message || e).slice(0, 300);
    await a.from("licitacoes").update({ chat_verificado_em: agora, chat_erro: erro }).eq("id", l.id);
    return { id: l.id, erro, novas: [] as never[] };
  }
}

const dhBR = (s: string | null) => s ? new Date(s).toLocaleString("pt-BR", { timeZone: "America/Bahia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
type Nova = { autor: string | null; mensagem: string; item: string | null; enviada_em: string | null; destaque: boolean };

type Bloco = { l: Lic; novas: Nova[] };
// "palavras": avisa só as mensagens que citam uma palavra-chave; "urgentes": só as que citam uma palavra urgente; sem nenhuma, não avisa.
const filtrarAviso = (todos: Bloco[], cfg: CfgChat) => {
  if (cfg.aviso !== "palavras" && cfg.aviso !== "urgentes") return todos;
  const passa = (m: Nova) => { const p = analisar(m.mensagem, cfg).prio; return cfg.aviso === "urgentes" ? p === "urgente" : !!p; };
  return todos.map((b) => ({ ...b, novas: b.novas.filter(passa) })).filter((b) => b.novas.length);
};

async function avisar(a: ReturnType<typeof adm>, todos: Bloco[], cfg: CfgChat) {
  const blocos = filtrarAviso(todos, cfg);
  const user = Deno.env.get("GMAIL_USER"), pass = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!user || !pass || !blocos.length) return "sem e-mail";
  const { data: admins } = await a.from("profiles").select("email").eq("role", "admin").eq("active", true);
  const para = [...new Set([user, ...(admins || []).map((x: { email: string }) => x.email).filter(Boolean)])];
  const total = blocos.reduce((s, b) => s + b.novas.length, 0);
  const todas = blocos.flatMap((b) => b.novas.map((m) => analisar(m.mensagem, cfg)));
  const achadas = [...new Set(todas.flatMap((x) => x.palavras))], topo = maiorPrio(todas.map((x) => x.prio));
  const corpo = blocos.map(({ l, novas }) => {
    const ordem = [...novas].sort((x, y) => String(x.enviada_em).localeCompare(String(y.enviada_em))).slice(-30);
    return `<div style="margin:0 0 18px"><div style="font-weight:700">#${l.id} · ${esc(l.orgao || "")}${l.numero ? " · nº " + esc(l.numero) : ""}</div>
      <div style="font-size:12px;color:#60728a;margin-bottom:6px">${esc(l.municipio || "")}${l.uf ? "/" + esc(l.uf) : ""} · ${esc(String(l.objeto || "").slice(0, 140))}</div>
      ${novas.length > ordem.length ? `<div style="font-size:12px;color:#60728a">(${novas.length - ordem.length} mais antigas no sistema)</div>` : ""}
      ${ordem.map((m) => { const c = analisar(m.mensagem, cfg), P = c.prio ? PRIO[c.prio] : null; return `<div style="padding:8px 10px;margin:4px 0;border-radius:8px;${P ? `background:${P.fundo};border:1px solid ${P.borda}` : "background:#f4f7fb;border:1px solid #dfe7f0"}">
        <div style="font-size:12px;color:#60728a">${dhBR(m.enviada_em)}${m.autor ? " · <b>" + esc(m.autor) + "</b>" : ""}${m.item ? " · " + esc(m.item) : ""}${P ? ` · <b style="color:${P.cor}">${P.ic} ${P.rot}: ${esc(c.palavras.join(", "))}</b>` : ""}</div>
        <div style="white-space:pre-wrap">${esc(m.mensagem)}</div></div>`; }).join("")}
      <a href="${esc(l.chat_url)}" style="font-size:13px;color:#2f86de">Abrir o processo na plataforma</a></div>`;
  }).join("");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;background:#f4f7fb;padding:24px"><div style="max-width:620px;margin:0 auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #dfe7f0">
    <div style="background:#032344;padding:20px 24px;color:#fff"><div style="font-size:22px;font-weight:800">HIGI<span style="color:#6cc531">VARO</span></div><div style="font-size:12px;color:#b9cde4">Licitações · chat dos pregões</div></div>
    <div style="height:4px;background:#6cc531"></div><div style="padding:24px;color:#0d2a4a;font-size:14px;line-height:1.5">
    ${topo ? `<p style="padding:10px 12px;background:${PRIO[topo].fundo};border:1px solid ${PRIO[topo].borda};border-radius:8px;color:${PRIO[topo].cor}"><b>${PRIO[topo].ic} ${PRIO[topo].rot}: palavra-chave citada no chat (${esc(achadas.join(", "))}).</b> Confira na plataforma e responda dentro do prazo, se for o caso.</p>` : ""}
    ${corpo}<p style="font-size:12px;color:#60728a">O sistema só lê o chat público; responder, mandar documento ou lance é sempre pela plataforma, com o login da empresa.</p>
    <p style="margin-top:16px"><a href="${SITE}#/licitacoes/chat" style="background:#6cc531;color:#082a00;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:700">Abrir o Monitoramento de chat</a></p></div></div></div>`;
  const smtp = new SMTPClient({ connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: user, password: pass } } });
  await smtp.send({ from: `Sistema HIGIVARO <${user}>`, to: para, subject: `${topo ? `${PRIO[topo].ic} ${topo === "urgente" ? "URGENTE: chat" : "Chat"} cita ${achadas.slice(0, 3).join(", ")}` : "💬 Chat do pregão"}: ${total} mensage${total === 1 ? "m nova" : "ns novas"}${blocos.length === 1 ? ` · #${blocos[0].l.id} ${blocos[0].l.orgao || ""}`.slice(0, 90) : ` em ${blocos.length} processos`}`,
    html, content: `Mensagens novas no chat dos pregões. Veja em ${SITE}#/licitacoes/chat` });
  await smtp.close();
  return "enviado para " + para.length;
}

// ---------- notificação no navegador e no celular (Web Push) ----------
type Aviso = { titulo: string; corpo: string; url: string; tag: string; prio?: Prio | null };
let servidorPush: webpush.ApplicationServer | null | undefined;
async function pushServidor() {
  if (servidorPush !== undefined) return servidorPush;
  const k = Deno.env.get("VAPID_KEYS");
  if (!k) return (servidorPush = null);
  const vapidKeys = await webpush.importVapidKeys(JSON.parse(k), { extractable: false });
  return (servidorPush = await webpush.ApplicationServer.new({ contactInformation: SITE, vapidKeys }));
}
// Manda os avisos para os aparelhos (de um usuário só, ou de todos os usuários ativos). Aparelho desativado (404/410) sai da lista.
async function enviarPush(a: ReturnType<typeof adm>, avisos: Aviso[], soUsuario?: string | string[]) {
  const srv = await pushServidor();
  if (!srv) return "push sem chaves";
  if (!avisos.length) return "nada a avisar";
  let q = a.from("push_inscricoes").select("id,user_id,endpoint,p256dh,auth,falhas");
  if (Array.isArray(soUsuario)) q = q.in("user_id", soUsuario.length ? soUsuario : ["-"]);
  else if (soUsuario) q = q.eq("user_id", soUsuario);
  const [{ data: subs }, { data: ativos }] = await Promise.all([q, a.from("profiles").select("id").eq("active", true)]);
  const ok = new Set((ativos || []).map((x: { id: string }) => x.id)), vistos = new Set<string>();
  let enviados = 0, falhas = 0;
  for (const s of (subs || []) as { id: number; user_id: string; endpoint: string; p256dh: string; auth: string; falhas: number }[]) {
    if (!ok.has(s.user_id) || vistos.has(s.endpoint)) continue;
    vistos.add(s.endpoint);
    const alvo = srv.subscribe({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } });
    try {
      for (const av of avisos) await alvo.pushTextMessage(JSON.stringify(av), { urgency: av.prio === "normal" || !av.prio ? webpush.Urgency.Normal : webpush.Urgency.High, ttl: 6 * 3600, topic: av.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) });
      enviados++;
      await a.from("push_inscricoes").update({ usada_em: new Date().toISOString(), falhas: 0 }).eq("id", s.id);
    } catch (e) {
      falhas++;
      const st = (e as { response?: Response }).response?.status;
      if (st === 404 || st === 410 || s.falhas >= 20) await a.from("push_inscricoes").delete().eq("id", s.id);
      else await a.from("push_inscricoes").update({ falhas: s.falhas + 1 }).eq("id", s.id);
    }
  }
  return `push: ${enviados} aparelho(s)${falhas ? `, ${falhas} falha(s)` : ""}`;
}
// Um aviso por processo: título com a palavra-chave citada (se houver) e a mensagem mais recente no corpo.
function avisosChat(todos: Bloco[], cfg: CfgChat): Aviso[] {
  return filtrarAviso(todos, cfg).map(({ l, novas }) => {
    const ordem = [...novas].sort((x, y) => String(y.enviada_em).localeCompare(String(x.enviada_em))).map((m) => ({ m, a: analisar(m.mensagem, cfg) }));
    const topo = maiorPrio(ordem.map((x) => x.a.prio)), achadas = [...new Set(ordem.flatMap((x) => x.a.palavras))];
    const principal = (ordem.find((x) => x.a.prio === topo && topo) || ordem[0]).m;
    const quem = `#${l.id} ${l.orgao || ""}`.slice(0, 60);
    return { prio: topo,
      titulo: topo ? `${PRIO[topo].ic} ${PRIO[topo].rot} · cita ${achadas.slice(0, 3).join(", ")} · ${quem}` : `💬 ${novas.length === 1 ? "Mensagem nova" : novas.length + " mensagens novas"} · ${quem}`,
      corpo: `${principal.autor ? principal.autor + ": " : ""}${principal.mensagem}`.slice(0, 220),
      url: `${SITE}#/licitacoes/chat`, tag: `chat-${l.id}`,
    };
  });
}

const CAMPOS = "id,fonte,codigo_ibge,orgao,numero,objeto,uf,municipio,chat_url,chat_verificado_em,chat_novas";

async function rotina() {
  const a = adm();
  const { data: emp } = await a.from("company_settings").select("licitacoes_chat").eq("id", 1).single();
  const cfg = (emp?.licitacoes_chat || {}) as CfgChat;
  // Proteção: no máximo uma rodada a cada 2 minutos, chame quem chamar.
  if (cfg.ultima && Date.now() - new Date(cfg.ultima).getTime() < 120e3) return resp({ ok: true, motivo: "rodou há pouco" });
  await a.from("company_settings").update({ licitacoes_chat: { ...cfg, ultima: new Date().toISOString() } }).eq("id", 1);
  const { data: lics } = await a.from("licitacoes").select(CAMPOS).eq("chat_ativo", true).in("status", ["interesse", "participando"]).not("chat_url", "is", null)
    .order("chat_verificado_em", { ascending: true, nullsFirst: true }).limit(MAX_POR_RODADA);
  const blocos: { l: Lic; novas: Nova[] }[] = [], log: unknown[] = [];
  for (const l of (lics || []) as Lic[]) {
    const r = await verificar(a, l, cfg);
    log.push({ id: l.id, lidas: r.lidas, novas: r.novas.length, erro: r.erro });
    if (r.novas.length) blocos.push({ l, novas: r.novas as Nova[] });
    await new Promise((s) => setTimeout(s, 800));
  }
  let email = "nada novo", push = "nada novo";
  if (blocos.length) {
    try { push = await enviarPush(a, avisosChat(blocos, cfg)); } catch (e) { push = "falhou: " + String((e as Error).message || e); }
    try { email = await avisar(a, blocos, cfg); } catch (e) { email = "falhou: " + String((e as Error).message || e); }
  }
  return resp({ ok: true, processos: log.length, log, email, push });
}

// Teste pedido pela T.I. (workflow "Teste de notificação"): só roda se o banco tiver company_settings.licitacoes_chat.teste_pedido
// gravado há menos de 10 min (quem grava é o workflow, com o token do Supabase); usa uma vez e apaga. Manda um aviso no formato real
// de mensagem de processo, marcado como TESTE, só para os aparelhos dos administradores.
async function testeAviso() {
  const a = adm();
  const { data: emp } = await a.from("company_settings").select("licitacoes_chat").eq("id", 1).single();
  const cfg = (emp?.licitacoes_chat || {}) as CfgChat & { teste_pedido?: string };
  if (!cfg.teste_pedido || Date.now() - new Date(cfg.teste_pedido).getTime() > 600e3) return resp({ ok: false, motivo: "teste não pedido" }, 403);
  const { teste_pedido: _, ...resto } = cfg;
  await a.from("company_settings").update({ licitacoes_chat: resto }).eq("id", 1);
  const { data: lic } = await a.from("licitacoes").select(CAMPOS).eq("chat_ativo", true).not("chat_url", "is", null).order("id", { ascending: false }).limit(1).maybeSingle();
  const l = (lic || { id: 0, orgao: "Processo de teste", numero: null, objeto: null, uf: null, municipio: null, chat_url: "", chat_verificado_em: null, chat_novas: 0 }) as Lic;
  const pal = palavrasDe(cfg), urg = pal.find((p) => prioDe(cfg, p) === "urgente") || pal[0] || "HIGIVARO";
  const nova: Nova = { autor: "Pregoeiro", item: "1", enviada_em: new Date().toISOString(), destaque: true,
    mensagem: `[TESTE DO SISTEMA, pode ignorar] Sr. fornecedor ${urg}, favor enviar a proposta ajustada do item 1 em até 2 horas.` };
  const avisos = avisosChat([{ l, novas: [nova] }], { ...cfg, aviso: "todas" }).map((x) => ({ ...x, titulo: "TESTE · " + x.titulo, tag: "teste-chat" }));
  const { data: adms } = await a.from("profiles").select("id").eq("role", "admin").eq("active", true);
  const r = await enviarPush(a, avisos, (adms || []).map((x: { id: string }) => x.id));
  return resp({ ok: r.startsWith("push: ") && !r.startsWith("push: 0"), motivo: r, processo: l.id, titulo: avisos[0]?.titulo });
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
    if (pedido.acao === "teste_push") {
      const usuario = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
      const { data: u } = await usuario.auth.getUser();
      if (!u?.user) return resp({ ok: false, motivo: "faça login no sistema" }, 401);
      const r = await enviarPush(adm(), [{ titulo: "🔔 Notificações ligadas", corpo: "Este aparelho vai receber os avisos do chat dos pregões do Sistema HIGIVARO.", url: `${SITE}#/licitacoes/chat`, tag: "teste" }], u.user.id);
      return resp({ ok: r.startsWith("push: ") && !r.startsWith("push: 0"), motivo: r });
    }
    if (pedido.acao === "teste_aviso") return await testeAviso();
    if (pedido.acao === "verificar") {
      const usuario = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
      const { data: u } = await usuario.auth.getUser();
      if (!u?.user) return resp({ ok: false, motivo: "faça login no sistema" }, 401);
      const { data: pode } = await usuario.rpc("tem_acesso", { p_area: "licitacoes" });
      if (!pode) return resp({ ok: false, motivo: "sem acesso a Licitações" }, 403);
      const a = adm();
      const { data: l } = await a.from("licitacoes").select(CAMPOS).eq("id", Number(pedido.id) || 0).maybeSingle();
      if (!l?.chat_url) return resp({ ok: false, motivo: "cole antes o link do processo na plataforma" }, 400);
      if (l.chat_verificado_em && Date.now() - new Date(l.chat_verificado_em).getTime() < 20e3) return resp({ ok: true, motivo: "verificado agora há pouco" });
      const { data: emp } = await a.from("company_settings").select("licitacoes_chat").eq("id", 1).single();
      const r = await verificar(a, l as Lic, (emp?.licitacoes_chat || {}) as CfgChat);
      if (r.erro) return resp({ ok: false, motivo: r.erro });
      return resp({ ok: true, lidas: r.lidas, novas: r.novas.length, primeira: r.primeira, guardadas: r.guardadas });
    }
    return resp({ ok: false, motivo: "ação desconhecida" }, 400);
  } catch (e) {
    return resp({ ok: false, motivo: String((e as Error).message || e) }, 500);
  }
});
