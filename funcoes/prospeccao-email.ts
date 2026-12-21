// Função "prospeccao-email" (Supabase Edge Function), T.I. 17/12/2026, pedido do dono: o botão ✉️ E-mail da Prospecção
// manda sozinho o e-mail de apresentação e parceria comercial, sem o usuário abrir o e-mail nem escrever nada.
// Envio pelo Gmail da HIGIVARO (segredos GMAIL_USER e GMAIL_APP_PASSWORD, os mesmos da boas-vindas); as respostas
// chegam na caixa da empresa. Regras no banco (script 79): 1 por empresa a cada 90 dias, 30 por dia, nunca para
// "Não contatar"/"Removida" (desde o 83, passar de 30 no dia só avisa). Recebe { acao: 'previa' | 'enviar', cnpj }. O e-mail vai para o endereço do cadastro
// (desde o 103, o e-mail de contato que o usuário gravou na prospecção, se houver; com o nome, o assunto leva "aos cuidados de")
// (nunca um vindo do pedido) e o texto é sempre este (aprovado pelo dono).
import { createClient } from "jsr:@supabase/supabase-js@2.120.1";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

const cors = {
  "Access-Control-Allow-Origin": "https://higivarooficial.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

const CATALOGO = "https://higivarooficial.github.io/catalogo.html";
// Apresentação em PDF (8 páginas, sem CNPJ) anexada a todo e-mail; fica no próprio site do sistema.
const PDF_URL = "https://higivarooficial.github.io/sistema/materiais/Apresentacao-HIGIVARO.pdf", PDF_NOME = "Apresentacao HIGIVARO.pdf";
const ZAP = "(75) 99802-8600", ZAP_LINK = "https://wa.me/5575998028600";
const MINUSCULAS = new Set(["de", "da", "do", "das", "dos", "e", "em"]);
const SIGLAS = /^(LTDA|ME|EPP|EIRELI|S\/?A|SS|MEI|SLU)\.?$/i;

// "RESTAURANTE SABOR DO OESTE LTDA" -> "Restaurante Sabor do Oeste"
export function nomeBonito(fantasia?: string | null, razao?: string | null) {
  const base = String(fantasia || razao || "").replace(/\s+/g, " ").trim();
  const ps = base.split(" ").filter(Boolean);
  while (ps.length > 1 && SIGLAS.test(ps[ps.length - 1])) ps.pop();
  return ps.map((p, i) => {
    const l = p.toLocaleLowerCase("pt-BR");
    if (i > 0 && MINUSCULAS.has(l)) return l;
    if (/^[A-Z0-9&]{2,4}$/.test(p) && !/[AEIOU]/.test(p)) return p; // siglas sem vogal (ex.: "JRC")
    return l.charAt(0).toLocaleUpperCase("pt-BR") + l.slice(1);
  }).join(" ") || "sua empresa";
}

export function montarEmail(nome: string, contato?: string | null) {
  // Contato (script 103): a pessoa que a empresa indicou. Vai no assunto ("aos cuidados de") e na saudação.
  const ac = String(contato || "").replace(/[\r\n<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  const assunto = `Proposta de parceria HIGIVARO para ${nome}` + (ac ? ` - aos cuidados de ${ac}` : "");
  const itens = [
    "preço de atacado a partir de 6 unidades do mesmo item;",
    "atendimento direto, com orçamento rápido pelo WhatsApp;",
    "reposição programada: montamos um pedido recorrente com o que vocês usam todo mês;",
    "entrega em Barreiras, em toda a Bahia e para todo o Brasil.",
  ];
  const texto = `Olá, ${ac || "equipe " + nome}!

Somos a HIGIVARO, distribuidora de produtos de limpeza e higiene de Barreiras-BA, e gostaríamos de propor uma parceria comercial com ${ac ? "a " + nome : "vocês"}.

Temos mais de 1.500 itens para empresas: papel higiênico e papel toalha, sabonetes, detergentes, desinfetantes, sacos de lixo, descartáveis e muito mais.

Na parceria, vocês contam com:
${itens.map((i) => "• " + i).join("\n")}

Segue em anexo a nossa apresentação. Que tal conversarmos? Responda este e-mail ou chame no WhatsApp que preparamos um orçamento sem compromisso.

Catálogo completo: ${CATALOGO}
WhatsApp: ${ZAP}

Um abraço,
Equipe HIGIVARO
Barreiras-BA`;
  const n = esc(nome);
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;background:#f4f7fb;padding:24px">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #dfe7f0">
    <div style="background:#012047;padding:20px 24px;color:#fff"><div style="font-size:22px;font-weight:800">HIGI<span style="color:#6cc531">VARO</span></div>
      <div style="font-size:12px;color:#b9cde4">Distribuidora de produtos de limpeza e higiene</div></div>
    <div style="height:4px;background:#6cc531"></div>
    <div style="padding:24px;color:#0d2a4a;font-size:15px;line-height:1.6">
      <p style="margin:0 0 12px">Olá, ${ac ? `<b>${esc(ac)}</b>` : `equipe <b>${n}</b>`}!</p>
      <p style="margin:0 0 12px">Somos a HIGIVARO, distribuidora de produtos de limpeza e higiene de Barreiras-BA, e gostaríamos de propor uma <b>parceria comercial</b> com ${ac ? "a " + n : "vocês"}.</p>
      <p style="margin:0 0 12px">Temos mais de 1.500 itens para empresas: papel higiênico e papel toalha, sabonetes, detergentes, desinfetantes, sacos de lixo, descartáveis e muito mais.</p>
      <p style="margin:0 0 6px">Na parceria, vocês contam com:</p>
      <ul style="margin:0 0 14px;padding-left:20px">${itens.map((i) => `<li style="margin-bottom:4px">${esc(i)}</li>`).join("")}</ul>
      <p style="margin:0 0 18px">Segue em anexo a nossa apresentação. Que tal conversarmos? Responda este e-mail ou chame no WhatsApp que preparamos um orçamento sem compromisso.</p>
      <p style="margin:0 0 18px"><a href="${CATALOGO}" style="display:inline-block;background:#6cc531;color:#0b2a05;font-weight:700;text-decoration:none;padding:11px 18px;border-radius:10px">Ver o catálogo completo</a>
        &nbsp;<a href="${ZAP_LINK}" style="display:inline-block;color:#012047;font-weight:700;text-decoration:none;padding:11px 6px">WhatsApp ${ZAP}</a></p>
      <p style="margin:0">Um abraço,<br><b>Equipe HIGIVARO</b><br><span style="color:#60728a">Barreiras-BA</span></p>
    </div>
  </div></div>`;
  return { assunto, texto, html };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const usuario = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
    const { data: u } = await usuario.auth.getUser();
    if (!u?.user) return resp({ ok: false, motivo: "faça login no sistema" }, 401);
    const b = await req.json();
    const cnpj = String(b.cnpj || "").replace(/\D/g, "");
    if (cnpj.length !== 14) return resp({ ok: false, motivo: "CNPJ inválido" });
    const { data: c, error } = await usuario.rpc("prospeccao_email_checar", { p_cnpj: cnpj });
    if (error) return resp({ ok: false, motivo: error.message });
    const nome = nomeBonito(c.fantasia, c.razao);
    const email = montarEmail(nome, c.contato);
    if (b.acao === "previa") return resp({ ok: true, pode: c.ok, motivo: c.motivo, aviso: c.aviso, para: c.email, email_receita: c.email_receita, contato: c.contato || "", nome, assunto: email.assunto, texto: email.texto, enviados_hoje: c.enviados_hoje, limite: c.limite });
    if (b.acao !== "enviar") return resp({ ok: false, motivo: "ação inválida" });
    if (!c.ok) return resp({ ok: false, motivo: c.motivo });
    const user = Deno.env.get("GMAIL_USER"), pass = Deno.env.get("GMAIL_APP_PASSWORD");
    if (!user || !pass) return resp({ ok: false, motivo: "O e-mail da empresa não está configurado no Supabase." });
    const para = String(c.email).trim();
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/i.test(para)) return resp({ ok: false, motivo: "O e-mail de destino parece inválido." });
    const pdf = await fetch(PDF_URL);
    if (!pdf.ok) return resp({ ok: false, motivo: "Não consegui baixar a apresentação em PDF (" + pdf.status + "). Tente de novo." });
    const anexo = new Uint8Array(await pdf.arrayBuffer());
    const smtp = new SMTPClient({ connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: user, password: pass } } });
    try {
      await smtp.send({ from: `HIGIVARO <${user}>`, to: para, replyTo: user, subject: email.assunto, content: email.texto, html: email.html,
        attachments: [{ filename: PDF_NOME, content: anexo, encoding: "binary", contentType: "application/pdf" }] });
    } finally {
      try { await smtp.close(); } catch { /* já fechado */ }
    }
    const { data: reg, error: e2 } = await usuario.rpc("prospeccao_email_registrar", { p_cnpj: cnpj, p_para: para });
    if (e2) return resp({ ok: true, aviso: "E-mail enviado, mas não consegui registrar no histórico: " + e2.message });
    return resp({ ok: true, para, proximo: reg?.proximo });
  } catch (e) {
    return resp({ ok: false, motivo: String((e as Error)?.message || e).slice(0, 300) });
  }
});
