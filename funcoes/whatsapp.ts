// Função "whatsapp" (Supabase Edge Function), T.I. 22/12/2026, pedido do dono: o botão WhatsApp da Prospecção manda a
// mensagem pelo próprio sistema, pela API oficial do WhatsApp (Meta, "Cloud API"), para o número do cadastro da prospecção.
// Mensagem para quem ainda não conversou com a empresa só sai por MODELO aprovado na Meta (o texto não muda aqui);
// o nome da empresa vai no {{1}}. Regras no banco (script 105): número do cadastro e celular, nunca "Não contatar"/"Removida",
// 1 a cada 90 dias por número, 30 por dia; quem responde SAIR vira "Não contatar" (a mensagem não cita isso, pedido do dono).
// Sem resposta em 2 h: 1 lembrete pelo modelo "prospeccao_lembrete" (rotina do agendador, das 8h às 18h, segunda a sábado).
//
// Quatro entradas:
//   * tela do sistema (com login): { acao: 'previa' | 'enviar', cnpj, fone };
//   * agendador (pg_cron, cabeçalho x-rotina com o segredo do script 99): { acao: 'lembretes' };
//   * GET da Meta para confirmar o webhook (hub.verify_token = segredo WHATSAPP_VERIFY_TOKEN);
//   * POST da Meta com mensagens recebidas e situação das enviadas (assinatura X-Hub-Signature-256 com WHATSAPP_APP_SECRET).
// Segredos no Supabase (nunca no repositório): WHATSAPP_TOKEN, WHATSAPP_PHONE_ID, WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN.
// Opcionais: WHATSAPP_MODELO_APRESENTACAO, WHATSAPP_MODELO_POS_EMAIL, WHATSAPP_MODELO_LEMBRETE (nomes dos modelos), WHATSAPP_API_VERSAO.
import { createClient } from "jsr:@supabase/supabase-js@2.120.1";

const cors = {
  "Access-Control-Allow-Origin": "https://higivarooficial.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const env = (n: string) => (Deno.env.get(n) || "").trim();

const MINUSCULAS = new Set(["de", "da", "do", "das", "dos", "e", "em"]);
const SIGLAS = /^(LTDA|ME|EPP|EIRELI|S\/?A|SS|MEI|SLU)\.?$/i;
// Igual ao da prospeccao-email: "RESTAURANTE SABOR DO OESTE LTDA" -> "Restaurante Sabor do Oeste"
export function nomeBonito(fantasia?: string | null, razao?: string | null) {
  const ps = String(fantasia || razao || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  while (ps.length > 1 && SIGLAS.test(ps[ps.length - 1])) ps.pop();
  return ps.map((p, i) => {
    const l = p.toLocaleLowerCase("pt-BR");
    if (i > 0 && MINUSCULAS.has(l)) return l;
    if (/^[A-Z0-9&]{2,4}$/.test(p) && !/[AEIOU]/.test(p)) return p;
    return l.charAt(0).toLocaleUpperCase("pt-BR") + l.slice(1);
  }).join(" ") || "sua empresa";
}

// Nome com artigo, para a frase ficar natural: "o Hotel Oeste", "a Padaria Bom Pão" (sem saber, "a", de "a empresa").
const MASCULINOS = new Set(["abrigo", "acougue", "armazem", "armazém", "asilo", "atacadao", "atacadão", "atelie", "ateliê", "açougue", "bar", "bercario", "berçario", "berçário", "bistro", "bistrô", "boteco", "buffet", "cafe", "café", "camping", "centro", "clube", "colegio", "colégio", "condominio", "condomínio", "consultorio", "consultório", "deposito", "depósito", "edificio", "edifício", "educandario", "educandário", "emporio", "empório", "escritorio", "escritório", "estacionamento", "estudio", "estúdio", "frigorifico", "frigorífico", "galpao", "galpão", "grupo", "hospital", "hostel", "hotel", "instituto", "laboratorio", "laboratório", "lar", "lava-jato", "mercadinho", "mercado", "minimercado", "motel", "parque", "pet", "posto", "pub", "quiosque", "residencial", "restaurante", "salao", "salão", "shopping", "sindicato", "spa", "studio", "supermercado"]);
export function comArtigo(nome: string) {
  if (nome === "sua empresa") return "a sua empresa";
  const p = nome.split(" ")[0].toLocaleLowerCase("pt-BR");
  return (MASCULINOS.has(p) ? "o " : "a ") + nome;
}

// Os três modelos, com o mesmo texto que o dono cadastra na Meta (TI/whatsapp-meta-passo-a-passo.md). O {{1}} recebe o nome
// com artigo ("o Hotel Oeste"). Texto de conversa, sem negrito, lista nem "responda SIM" (pedido do dono, 22/12: menos robô).
// Variável de modelo não aceita quebra de linha, tab nem mais de 4 espaços seguidos.
export const MODELOS = {
  apresentacao: {
    nome: () => env("WHATSAPP_MODELO_APRESENTACAO") || "prospeccao_apresentacao",
    texto: (n: string) => `Oi, tudo bem? Aqui é da HIGIVARO, distribuidora de produtos de limpeza e higiene de Barreiras-BA. Estamos atendendo empresas da região e seria um prazer ter ${n} entre os nossos clientes. São mais de 1.500 itens, com entrega direto aí e condições facilitadas no boleto. Posso te mandar nosso catálogo para você dar uma olhada? Se preferir, é só me passar a lista do que vocês mais usam que eu monto um orçamento sem compromisso.`,
  },
  pos_email: {
    nome: () => env("WHATSAPP_MODELO_POS_EMAIL") || "prospeccao_pos_email",
    texto: (n: string) => `Oi, tudo bem? Aqui é da HIGIVARO, distribuidora de produtos de limpeza e higiene de Barreiras-BA. Mandei por e-mail uma proposta de parceria para ${n}, com a nossa apresentação. Conseguiu dar uma olhada? Se quiser, me passa os produtos que vocês mais usam que eu monto um orçamento sem compromisso.`,
  },
  lembrete: {
    nome: () => env("WHATSAPP_MODELO_LEMBRETE") || "prospeccao_lembrete",
    texto: (n: string) => `Oi de novo! Sei que a rotina é corrida, então vou ser breve 🙂 Se ${n} precisar repor produto de limpeza, papel ou descartável, eu monto um orçamento rapidinho com o que vocês já usam, sem compromisso. Quando tiver um tempinho, é só me chamar por aqui.`,
  },
};
const paraVariavel = (s: string) => s.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim().slice(0, 60);

// Assinatura do webhook: HMAC-SHA256 do corpo cru com o App Secret, comparada em tempo constante.
export async function assinaturaOk(corpo: Uint8Array<ArrayBuffer>, cabecalho: string | null, segredo: string) {
  if (!segredo || !cabecalho?.startsWith("sha256=")) return false;
  const chave = await crypto.subtle.importKey("raw", new TextEncoder().encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", chave, corpo));
  const hex = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  const veio = cabecalho.slice(7).toLowerCase();
  if (veio.length !== hex.length) return false;
  let dif = 0;
  for (let i = 0; i < hex.length; i++) dif |= hex.charCodeAt(i) ^ veio.charCodeAt(i);
  return dif === 0;
}

// Texto de uma mensagem recebida (texto, botão, resposta de lista; mídia vira a descrição).
export function textoRecebido(m: Record<string, any>) {
  if (m.type === "text") return String(m.text?.body || "");
  if (m.type === "button") return String(m.button?.text || "");
  if (m.type === "interactive") return String(m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || "");
  const leg = m[m.type]?.caption;
  return `(${m.type || "mensagem"}${leg ? ": " + leg : ""})`;
}

// Envia um modelo com o nome da empresa no {{1}}. Devolve o id da mensagem ou o motivo da recusa.
async function enviarModelo(fone: string, modelo: string, nome: string): Promise<{ id?: string; motivo?: string }> {
  const r = await fetch(`https://graph.facebook.com/${env("WHATSAPP_API_VERSAO") || "v23.0"}/${env("WHATSAPP_PHONE_ID")}/messages`, {
    method: "POST",
    headers: { Authorization: "Bearer " + env("WHATSAPP_TOKEN"), "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp", recipient_type: "individual", to: fone, type: "template",
      template: { name: modelo, language: { code: "pt_BR" }, components: [{ type: "body", parameters: [{ type: "text", text: paraVariavel(comArtigo(nome)) }] }] },
    }),
  });
  const j = await r.json().catch(() => ({}));
  const id = j?.messages?.[0]?.id;
  if (r.ok && id) return { id };
  const er = j?.error || {};
  const det = er.error_data?.details || er.message || "erro " + r.status;
  const dica = er.code === 132001 ? " (o modelo ainda não foi aprovado na Meta ou o nome está diferente)"
    : er.code === 131030 ? " (número de teste: só manda para números cadastrados na Meta)"
    : er.code === 190 ? " (a chave de acesso venceu: gere outra na Meta)" : "";
  return { motivo: "O WhatsApp recusou: " + String(det).slice(0, 200) + dica };
}

// Rotinas do agendador (pg_cron): só valem com o segredo que o banco manda no cabeçalho x-rotina (script 99).
let segredoRotina: string | null = null;
async function rotinaOk(req: Request) {
  const h = req.headers.get("x-rotina") || "";
  if (h.length < 32) return false;
  if (!segredoRotina) {
    const { data } = await createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY")).from("segredo_rotina").select("valor").eq("id", 1).maybeSingle();
    segredoRotina = (data as { valor?: string } | null)?.valor || null;
  }
  if (!segredoRotina || h.length !== segredoRotina.length) return false;
  let d = 0;
  for (let i = 0; i < h.length; i++) d |= h.charCodeAt(i) ^ segredoRotina.charCodeAt(i);
  return d === 0;
}

// Lembrete de 2 h para quem não respondeu (o banco escolhe quem: whatsapp_lembretes_pendentes).
async function lembretes() {
  if (!env("WHATSAPP_TOKEN") || !env("WHATSAPP_PHONE_ID")) return resp({ ok: true, enviados: 0, motivo: "WhatsApp não configurado" });
  const servico = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  const { data: ps, error } = await servico.rpc("whatsapp_lembretes_pendentes");
  if (error) return resp({ ok: false, motivo: error.message }, 500);
  let enviados = 0, falhas = 0;
  for (const p of ps || []) {
    const nome = nomeBonito(p.fantasia, p.razao), mod = MODELOS.lembrete;
    const r = await enviarModelo(p.fone, mod.nome(), nome);
    const { error: e2 } = await servico.rpc("whatsapp_lembrete_registrar", { p_origem: p.id, p_wa_id: r.id || null, p_modelo: mod.nome(), p_texto: mod.texto(comArtigo(nome)), p_erro: r.motivo || null });
    if (e2) console.error("whatsapp_lembrete_registrar", e2.message);
    if (r.id) enviados++; else falhas++;
  }
  return resp({ ok: true, enviados, falhas });
}

const SITUACAO: Record<string, string> = { delivered: "entregue", read: "lida", failed: "falhou" };

async function webhook(req: Request) {
  const corpo = new Uint8Array(await req.arrayBuffer());
  if (!(await assinaturaOk(corpo, req.headers.get("x-hub-signature-256"), env("WHATSAPP_APP_SECRET")))) return new Response("assinatura inválida", { status: 401 });
  const servico = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  const meuNumero = env("WHATSAPP_PHONE_ID");
  let dados: any;
  try { dados = JSON.parse(new TextDecoder().decode(corpo)); } catch { return new Response("ok"); }
  for (const ent of dados?.entry || []) {
    for (const ch of ent?.changes || []) {
      const v = ch?.value || {};
      if (meuNumero && v.metadata?.phone_number_id && v.metadata.phone_number_id !== meuNumero) continue; // outro número da conta
      for (const m of v.messages || []) {
        const { error } = await servico.rpc("whatsapp_receber", { p_fone: String(m.from || ""), p_wa_id: String(m.id || ""), p_texto: textoRecebido(m).slice(0, 2000) });
        if (error) console.error("whatsapp_receber", error.message);
      }
      for (const s of v.statuses || []) {
        const sit = SITUACAO[s.status];
        if (!sit) continue;
        const erro = s.errors?.[0] ? `${s.errors[0].code || ""} ${s.errors[0].title || ""} ${s.errors[0].error_data?.details || ""}`.trim() : null;
        const { error } = await servico.rpc("whatsapp_situacao", { p_wa_id: String(s.id || ""), p_situacao: sit, p_erro: erro });
        if (error) console.error("whatsapp_situacao", error.message);
      }
    }
  }
  return new Response("ok"); // a Meta reenvia se não receber 200
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  // Confirmação do webhook pela Meta.
  if (req.method === "GET") {
    const u = new URL(req.url), tk = env("WHATSAPP_VERIFY_TOKEN");
    if (tk && u.searchParams.get("hub.mode") === "subscribe" && u.searchParams.get("hub.verify_token") === tk) return new Response(u.searchParams.get("hub.challenge") || "");
    return new Response("não autorizado", { status: 403 });
  }
  if (req.method !== "POST") return new Response("método não permitido", { status: 405 });
  if (req.headers.get("x-hub-signature-256")) return webhook(req);
  if (req.headers.get("x-rotina")) {
    if (!(await rotinaOk(req))) return resp({ ok: false, motivo: "rotina sem o segredo do agendador" }, 403);
    const b = await req.json().catch(() => ({}));
    return b?.acao === "lembretes" ? lembretes() : resp({ ok: false, motivo: "ação inválida" });
  }
  try {
    const usuario = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
    const { data: u } = await usuario.auth.getUser();
    if (!u?.user) return resp({ ok: false, motivo: "faça login no sistema" }, 401);
    const b = await req.json();
    const cnpj = String(b.cnpj || "").replace(/\D/g, "");
    if (cnpj.length !== 14) return resp({ ok: false, motivo: "CNPJ inválido" });
    const { data: c, error } = await usuario.rpc("prospeccao_zap_checar", { p_cnpj: cnpj, p_fone: String(b.fone || "") });
    if (error) return resp({ ok: false, motivo: error.message });
    const nome = nomeBonito(c.fantasia, c.razao), mod = c.mandou_email ? MODELOS.pos_email : MODELOS.apresentacao;
    const texto = mod.texto(comArtigo(nome));
    const configurado = !!(env("WHATSAPP_TOKEN") && env("WHATSAPP_PHONE_ID"));
    if (b.acao === "previa") return resp({ ok: true, configurado, pode: c.ok, motivo: c.motivo, para: c.fone, nome, texto, enviados_hoje: c.enviados_hoje, limite: c.limite });
    if (b.acao !== "enviar") return resp({ ok: false, motivo: "ação inválida" });
    if (!configurado) return resp({ ok: false, motivo: "O WhatsApp da empresa ainda não está ligado ao sistema (falta a conta da Meta)." });
    if (!c.ok) return resp({ ok: false, motivo: c.motivo });
    const r = await enviarModelo(c.fone, mod.nome(), nome);
    if (!r.id) return resp({ ok: false, motivo: r.motivo });
    const id = r.id;
    const { data: reg, error: e2 } = await usuario.rpc("prospeccao_zap_registrar", { p_cnpj: cnpj, p_fone: c.fone, p_wa_id: id, p_modelo: mod.nome(), p_texto: texto });
    if (e2) return resp({ ok: true, para: c.fone, aviso: "Mensagem enviada, mas não consegui registrar no histórico: " + e2.message });
    return resp({ ok: true, para: c.fone, proximo: reg?.proximo });
  } catch (e) {
    return resp({ ok: false, motivo: String((e as Error)?.message || e).slice(0, 300) });
  }
});
