// Função "chat-licitacoes" (Supabase Edge Function), T.I. 13/12/2026, pedido do dono: monitoramento do chat dos pregões.
// Só LÊ a página PÚBLICA do processo na plataforma, como qualquer visitante: sem login da empresa, sem certificado,
// sem captcha, e nunca manda mensagem, lance nem documento.
// Plataformas que dá para ler: Portal de Compras Públicas, BLL, BNC e Licitanet.
// Compras.gov.br não: a sala pública de lá exige captcha (e a T.I. não resolve captcha).
//   { acao: "rotina" } -> pg_cron a cada 5 min, seg a sáb, 7h às 19h55 (script 52), sem login: lê os processos marcados
//       "Monitorar chat", grava as mensagens novas em public.licitacoes_chat e manda e-mail aos administradores
//       (assunto com ⚠️ quando a mensagem cita uma palavra-chave; ou só essas, se o administrador escolher). Na primeira leitura de um processo só guarda, sem e-mail.
//   { acao: "verificar", id } -> botão "Verificar agora" da tela (usuário logado com acesso a Licitações).
//   { acao: "teste_push" } -> botão "Enviar teste" (usuário logado): manda uma notificação para os aparelhos dele.
// E-mail pelo Gmail da HIGIVARO (segredos GMAIL_USER e GMAIL_APP_PASSWORD, os mesmos da função boas-vindas).
// Notificação no navegador e no celular (Web Push, script 53): segredo VAPID_KEYS, criado pelo workflow "Chaves de notificação".
import { createClient } from "jsr:@supabase/supabase-js@2";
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
// e o e-mail sai com ⚠️ e a palavra no assunto. aviso "todas" = e-mail a cada mensagem nova; "palavras" = só quando citar uma palavra-chave.
type CfgChat = { ultima?: string; destaques?: string[]; aviso?: "todas" | "palavras" };
const palavrasDe = (cfg: CfgChat) => (cfg.destaques?.length ? cfg.destaques : DESTAQUE_PADRAO).map((p) => String(p).trim()).filter(Boolean);
const MAX_POR_RODADA = 40;

// ---------- leitura das plataformas (início) ----------
type Msg = { chave: string; autor: string | null; mensagem: string; enviada_em: string | null; item: string | null };
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export function plataformaChat(url: string): { id: string; nome: string; ok: boolean } {
  const u = String(url || "");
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

// Portal de Compras Públicas: a página (Next.js) já vem com as 50 últimas mensagens em "initialData.mensagens".
export function mensagensPCP(html: string): Omit<Msg, "chave">[] {
  const partes = [...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)].map((m) => JSON.parse(m[1]) as string).join("");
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
export function mensagensBLL(json: string): Omit<Msg, "chave">[] {
  const h = String((JSON.parse(json) as { html?: string }).html || "");
  return [...h.matchAll(/<td class="datetimesecwidth">\s*([\d/]+\s+[\d:]+)\s*<\/td>\s*<td>([\s\S]*?)<\/td>/g)].map((m) => {
    const [d, hr] = m[1].trim().split(/\s+/), [dd, mm, aa] = d.split("/");
    return { autor: null, mensagem: texto(m[2]), item: null, enviada_em: `${aa}-${mm}-${dd}T${hr}-03:00` };
  }).filter((m) => m.mensagem);
}

// Licitanet: a página da sessão (Inertia) traz as 20 últimas mensagens em data-page › props.disputeRoom.messages.
export function mensagensLicitanet(html: string): { lista: Msg[]; situacao: string | null } {
  const m = html.match(/data-page="([^"]*)"/);
  if (!m) throw new Error("a página da sessão não trouxe o chat (confira o link)");
  const sala = (JSON.parse(entidades(m[1])) as { props?: { disputeRoom?: { status?: string; messages?: { data?: Record<string, unknown>[] } } } }).props?.disputeRoom;
  const lista = (sala?.messages?.data || []).filter((x) => x.message).map((x) => ({
    chave: `ln:${x.id}`, autor: (x.author as string) || null, mensagem: texto(String(x.message)),
    item: (x.batchCaption as string) || null, enviada_em: (x.createdAt as string) || null,
  }));
  return { lista, situacao: sala?.status || null };
}

export async function lerChat(url: string): Promise<Msg[]> {
  const p = plataformaChat(url);
  if (p.id === "comprasgov") throw new Error("o Compras.gov.br exige captcha para ver o chat: acompanhe por lá");
  if (!p.ok) throw new Error("plataforma ainda não suportada (só Portal de Compras Públicas, BLL, BNC e Licitanet)");
  if (p.id === "pcp") return await comChave(mensagensPCP(await baixar(url)), "pcp");
  if (p.id === "bll") {
    // Na sala de disputa (BatchList) o param1 do link já é o código do processo; na página do processo, o código vem no botão de mensagens.
    const u = new URL(url), origem = u.origin;
    const cod = /\/BatchList/i.test(u.pathname) && u.searchParams.get("param1") ? u.searchParams.get("param1")! : codigoBLL(await baixar(url));
    const j = await baixar(`${origem}/BatchList/GetProcessMessageView?param1=${encodeURIComponent(cod)}`, { "X-Requested-With": "XMLHttpRequest", Accept: "application/json" });
    return await comChave(mensagensBLL(j), "bll");
  }
  const id = url.match(/(?:sessao|sala-disputa)\/(\d+)/i)![1];
  return mensagensLicitanet(await baixar(`https://licitanet.com.br/sessao/${id}`)).lista;
}
// ---------- leitura das plataformas (fim) ----------

const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
const citadas = (texto: string, palavras: string[]) => { const t = semAcento(texto); return palavras.filter((p) => t.includes(semAcento(p))); };
type Lic = { id: number; orgao: string | null; numero: string | null; objeto: string | null; uf: string | null; municipio: string | null; chat_url: string; chat_verificado_em: string | null; chat_novas: number };

async function verificar(a: ReturnType<typeof adm>, l: Lic, destaques: string[]) {
  const agora = new Date().toISOString();
  try {
    const msgs = await lerChat(l.chat_url);
    const linhas = msgs.map((m) => ({ licitacao_id: l.id, msg_chave: m.chave, autor: m.autor, mensagem: m.mensagem.slice(0, 8000), item: m.item, enviada_em: m.enviada_em,
      destaque: citadas(m.mensagem, destaques).length > 0 }));
    const { data: novas, error } = linhas.length
      ? await a.from("licitacoes_chat").upsert(linhas, { onConflict: "licitacao_id,msg_chave", ignoreDuplicates: true }).select("autor,mensagem,item,enviada_em,destaque")
      : { data: [], error: null };
    if (error) throw new Error(error.message);
    const primeira = !l.chat_verificado_em, n = primeira ? 0 : (novas || []).length;
    await a.from("licitacoes").update({ chat_verificado_em: agora, chat_erro: null, chat_novas: (l.chat_novas || 0) + n }).eq("id", l.id);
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
// Só as palavras-chave: avisa apenas as mensagens que citam alguma; sem nenhuma, não avisa.
const filtrarAviso = (todos: Bloco[], cfg: CfgChat) => {
  const pal = palavrasDe(cfg);
  return cfg.aviso === "palavras" ? todos.map((b) => ({ ...b, novas: b.novas.filter((m) => citadas(m.mensagem, pal).length) })).filter((b) => b.novas.length) : todos;
};

async function avisar(a: ReturnType<typeof adm>, todos: Bloco[], cfg: CfgChat) {
  const pal = palavrasDe(cfg), blocos = filtrarAviso(todos, cfg);
  const user = Deno.env.get("GMAIL_USER"), pass = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!user || !pass || !blocos.length) return "sem e-mail";
  const { data: admins } = await a.from("profiles").select("email").eq("role", "admin").eq("active", true);
  const para = [...new Set([user, ...(admins || []).map((x: { email: string }) => x.email).filter(Boolean)])];
  const total = blocos.reduce((s, b) => s + b.novas.length, 0);
  const achadas = [...new Set(blocos.flatMap((b) => b.novas.flatMap((m) => citadas(m.mensagem, pal))))], citada = achadas.length > 0;
  const corpo = blocos.map(({ l, novas }) => {
    const ordem = [...novas].sort((x, y) => String(x.enviada_em).localeCompare(String(y.enviada_em))).slice(-30);
    return `<div style="margin:0 0 18px"><div style="font-weight:700">#${l.id} · ${esc(l.orgao || "")}${l.numero ? " · nº " + esc(l.numero) : ""}</div>
      <div style="font-size:12px;color:#60728a;margin-bottom:6px">${esc(l.municipio || "")}${l.uf ? "/" + esc(l.uf) : ""} · ${esc(String(l.objeto || "").slice(0, 140))}</div>
      ${novas.length > ordem.length ? `<div style="font-size:12px;color:#60728a">(${novas.length - ordem.length} mais antigas no sistema)</div>` : ""}
      ${ordem.map((m) => { const c = citadas(m.mensagem, pal); return `<div style="padding:8px 10px;margin:4px 0;border-radius:8px;${c.length ? "background:#fff3cd;border:1px solid #f0c36d" : "background:#f4f7fb;border:1px solid #dfe7f0"}">
        <div style="font-size:12px;color:#60728a">${dhBR(m.enviada_em)}${m.autor ? " · <b>" + esc(m.autor) + "</b>" : ""}${m.item ? " · " + esc(m.item) : ""}${c.length ? ' · <b style="color:#a15c00">cita: ' + esc(c.join(", ")) + "</b>" : ""}</div>
        <div style="white-space:pre-wrap">${esc(m.mensagem)}</div></div>`; }).join("")}
      <a href="${esc(l.chat_url)}" style="font-size:13px;color:#2f86de">Abrir o processo na plataforma</a></div>`;
  }).join("");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;background:#f4f7fb;padding:24px"><div style="max-width:620px;margin:0 auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #dfe7f0">
    <div style="background:#032344;padding:20px 24px;color:#fff"><div style="font-size:22px;font-weight:800">HIGI<span style="color:#6cc531">VARO</span></div><div style="font-size:12px;color:#b9cde4">Licitações · chat dos pregões</div></div>
    <div style="height:4px;background:#6cc531"></div><div style="padding:24px;color:#0d2a4a;font-size:14px;line-height:1.5">
    ${citada ? `<p style="padding:10px 12px;background:#fff3cd;border:1px solid #f0c36d;border-radius:8px;color:#7a4a00"><b>⚠️ Palavra-chave citada no chat: ${esc(achadas.join(", "))}.</b> Confira na plataforma e responda dentro do prazo, se for o caso.</p>` : ""}
    ${corpo}<p style="font-size:12px;color:#60728a">O sistema só lê o chat público; responder, mandar documento ou lance é sempre pela plataforma, com o login da empresa.</p>
    <p style="margin-top:16px"><a href="${SITE}#/licitacoes/chat" style="background:#6cc531;color:#082a00;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:700">Abrir o Monitoramento de chat</a></p></div></div></div>`;
  const smtp = new SMTPClient({ connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: user, password: pass } } });
  await smtp.send({ from: `Sistema HIGIVARO <${user}>`, to: para, subject: `${citada ? `⚠️ Chat cita ${achadas.slice(0, 3).join(", ")}` : "💬 Chat do pregão"}: ${total} mensage${total === 1 ? "m nova" : "ns novas"}${blocos.length === 1 ? ` · #${blocos[0].l.id} ${blocos[0].l.orgao || ""}`.slice(0, 90) : ` em ${blocos.length} processos`}`,
    html, content: `Mensagens novas no chat dos pregões. Veja em ${SITE}#/licitacoes/chat` });
  await smtp.close();
  return "enviado para " + para.length;
}

// ---------- notificação no navegador e no celular (Web Push) ----------
type Aviso = { titulo: string; corpo: string; url: string; tag: string };
let servidorPush: webpush.ApplicationServer | null | undefined;
async function pushServidor() {
  if (servidorPush !== undefined) return servidorPush;
  const k = Deno.env.get("VAPID_KEYS");
  if (!k) return (servidorPush = null);
  const vapidKeys = await webpush.importVapidKeys(JSON.parse(k), { extractable: false });
  return (servidorPush = await webpush.ApplicationServer.new({ contactInformation: SITE, vapidKeys }));
}
// Manda os avisos para os aparelhos (de um usuário só, ou de todos os usuários ativos). Aparelho desativado (404/410) sai da lista.
async function enviarPush(a: ReturnType<typeof adm>, avisos: Aviso[], soUsuario?: string) {
  const srv = await pushServidor();
  if (!srv) return "push sem chaves";
  if (!avisos.length) return "nada a avisar";
  let q = a.from("push_inscricoes").select("id,user_id,endpoint,p256dh,auth,falhas");
  if (soUsuario) q = q.eq("user_id", soUsuario);
  const [{ data: subs }, { data: ativos }] = await Promise.all([q, a.from("profiles").select("id").eq("active", true)]);
  const ok = new Set((ativos || []).map((x: { id: string }) => x.id)), vistos = new Set<string>();
  let enviados = 0, falhas = 0;
  for (const s of (subs || []) as { id: number; user_id: string; endpoint: string; p256dh: string; auth: string; falhas: number }[]) {
    if (!ok.has(s.user_id) || vistos.has(s.endpoint)) continue;
    vistos.add(s.endpoint);
    const alvo = srv.subscribe({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } });
    try {
      for (const av of avisos) await alvo.pushTextMessage(JSON.stringify(av), { urgency: webpush.Urgency.High, ttl: 6 * 3600, topic: av.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) });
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
  const pal = palavrasDe(cfg);
  return filtrarAviso(todos, cfg).map(({ l, novas }) => {
    const ordem = [...novas].sort((x, y) => String(y.enviada_em).localeCompare(String(x.enviada_em)));
    const achadas = [...new Set(ordem.flatMap((m) => citadas(m.mensagem, pal)))];
    const principal = ordem.find((m) => citadas(m.mensagem, pal).length) || ordem[0];
    const quem = `#${l.id} ${l.orgao || ""}`.slice(0, 60);
    return {
      titulo: achadas.length ? `⚠️ Chat cita ${achadas.slice(0, 3).join(", ")} · ${quem}` : `💬 ${novas.length === 1 ? "Mensagem nova" : novas.length + " mensagens novas"} · ${quem}`,
      corpo: `${principal.autor ? principal.autor + ": " : ""}${principal.mensagem}`.slice(0, 220),
      url: `${SITE}#/licitacoes/chat`, tag: `chat-${l.id}`,
    };
  });
}

const CAMPOS = "id,orgao,numero,objeto,uf,municipio,chat_url,chat_verificado_em,chat_novas";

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
    const r = await verificar(a, l, palavrasDe(cfg));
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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const pedido = await req.json().catch(() => ({}));
    if (pedido.acao === "rotina") return await rotina();
    if (pedido.acao === "teste_push") {
      const usuario = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
      const { data: u } = await usuario.auth.getUser();
      if (!u?.user) return resp({ ok: false, motivo: "faça login no sistema" }, 401);
      const r = await enviarPush(adm(), [{ titulo: "🔔 Notificações ligadas", corpo: "Este aparelho vai receber os avisos do chat dos pregões do Sistema HIGIVARO.", url: `${SITE}#/licitacoes/chat`, tag: "teste" }], u.user.id);
      return resp({ ok: r.startsWith("push: ") && !r.startsWith("push: 0"), motivo: r });
    }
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
      const r = await verificar(a, l as Lic, palavrasDe((emp?.licitacoes_chat || {}) as CfgChat));
      if (r.erro) return resp({ ok: false, motivo: r.erro });
      return resp({ ok: true, lidas: r.lidas, novas: r.novas.length, primeira: r.primeira, guardadas: r.guardadas });
    }
    return resp({ ok: false, motivo: "ação desconhecida" }, 400);
  } catch (e) {
    return resp({ ok: false, motivo: String((e as Error).message || e) }, 500);
  }
});
