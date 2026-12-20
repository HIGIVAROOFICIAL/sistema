// Função "nf-email" (Supabase Edge Function), T.I. 20/12/2026, lote 2 (item 61 escolhido pelo dono): assim que a NF-e ou a
// NFS-e é autorizada, o sistema manda ao cliente o DANFE (PDF) e o XML da nota, pelo Gmail da HIGIVARO (segredos GMAIL_USER e
// GMAIL_APP_PASSWORD, os mesmos da boas-vindas). Também serve para reenviar pelo botão ✉️ da lista de notas.
// Travas: só quem tem "Emitir NF-e"; a nota é lida no banco (status autorizada, ambiente de produção); o XML vem do banco;
// o e-mail é SEMPRE o do cadastro do cliente (venda da nota ou CPF/CNPJ da nota), nunca um que venha no pedido; envio
// automático só uma vez por nota e só nas primeiras 24 horas; reenvio pelo botão, no máximo a cada 2 minutos.
// Recebe { id, pdf (base64 do DANFE gerado na tela), reenviar?: boolean }.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

const cors = {
  "Access-Control-Allow-Origin": "https://higivarooficial.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const brl = (v: unknown) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const ZAP = "(75) 99802-8600";
const EMAIL_OK = /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/i;

function modelo(titulo: string, corpo: string) {
  return `<div style="font-family:Arial,Helvetica,sans-serif;background:#f4f7fb;padding:24px">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #dfe7f0">
    <div style="background:#032344;padding:20px 24px;color:#fff"><div style="font-size:22px;font-weight:800">HIGI<span style="color:#6cc531">VARO</span></div>
      <div style="font-size:12px;color:#b9cde4">Distribuidora de produtos de limpeza</div></div>
    <div style="height:4px;background:#6cc531"></div>
    <div style="padding:24px;color:#0d2a4a;font-size:15px;line-height:1.55"><h2 style="margin:0 0 12px;font-size:20px">${titulo}</h2>${corpo}</div>
    <div style="padding:14px 24px;background:#f4f7fb;color:#60728a;font-size:12px">HIGIVARO • Qualidade • Variedade • Confiança • WhatsApp ${ZAP}</div>
  </div></div>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const usuario = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
    const { data: u } = await usuario.auth.getUser();
    if (!u?.user) return resp({ ok: false, motivo: "faça login no sistema" }, 401);
    const { data: pode } = await usuario.rpc("tem_acesso", { p_area: "emitir_nfe" });
    if (!pode) return resp({ ok: false, motivo: "sem permissão (precisa de Emitir NF-e)" }, 403);
    const adm = createClient(url, svc);

    const p = await req.json();
    const { data: n } = await adm.from("nfe").select("id,modelo,ambiente,status,numero,serie,chave,valor,cliente,cliente_doc,sale_id,xml,emitida_em,email_cliente_em").eq("id", String(p.id || "")).maybeSingle();
    if (!n) return resp({ ok: false, motivo: "nota não encontrada" });
    if (n.status !== "autorizada") return resp({ ok: false, motivo: "só nota autorizada vai para o cliente" });
    if (n.ambiente !== "1") return resp({ ok: false, motivo: "nota de teste (homologação) não é enviada ao cliente" });
    const reenviar = p.reenviar === true;
    if (!reenviar) {
      if (n.email_cliente_em) return resp({ ok: true, ja: true, motivo: "já enviada" });
      if (Date.now() - new Date(n.emitida_em).getTime() > 24 * 3600e3) return resp({ ok: false, motivo: "nota com mais de 24 horas: use o botão de reenviar" });
    } else if (n.email_cliente_em && Date.now() - new Date(n.email_cliente_em).getTime() < 120e3) {
      return resp({ ok: false, motivo: "acabou de ser enviada; espere 2 minutos para reenviar" });
    }

    // E-mail do cadastro: cliente da venda; sem venda (ou sem e-mail nela), o cadastro com o mesmo CPF/CNPJ da nota.
    let email = "", cliente: { name?: string; email?: string } | null = null;
    if (n.sale_id) {
      const { data: v } = await adm.from("sales").select("client_code").eq("id", n.sale_id).maybeSingle();
      if (v?.client_code != null) { const { data: c } = await adm.from("clients").select("name,email").eq("code", v.client_code).maybeSingle(); cliente = c; }
    }
    const dig = String(n.cliente_doc || "").replace(/\D/g, "");
    if (!cliente?.email && (dig.length === 11 || dig.length === 14)) {
      const fmt = dig.length === 11 ? dig.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : dig.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
      const { data: cs } = await adm.from("clients").select("name,email").or(`doc.eq.${dig},doc.eq.${fmt}`).not("email", "is", null).limit(1);
      if (cs?.length) cliente = cs[0];
    }
    email = String(cliente?.email || "").trim().toLowerCase();
    const registra = (campos: Record<string, unknown>) => adm.from("nfe").update(campos).eq("id", n.id);
    if (!email) { await registra({ email_cliente_erro: "cliente sem e-mail no cadastro" }); return resp({ ok: false, sem_email: true, motivo: "o cliente não tem e-mail no cadastro" }); }
    if (!EMAIL_OK.test(email)) { await registra({ email_cliente_erro: "e-mail do cadastro inválido: " + email }); return resp({ ok: false, motivo: "o e-mail do cadastro parece inválido (" + email + ")" }); }

    const user = Deno.env.get("GMAIL_USER"), pass = Deno.env.get("GMAIL_APP_PASSWORD");
    if (!user || !pass) return resp({ ok: false, motivo: "o e-mail da empresa não está configurado no Supabase" });
    const servico = n.modelo === "nfse", nf = servico ? "NFS-e" : "NF-e";
    const pdfB64 = String(p.pdf || "").replace(/^data:[^,]*,/, "");
    const pdf = pdfB64 ? Uint8Array.from(atob(pdfB64), (c) => c.charCodeAt(0)) : null;
    if (pdf && (pdf.length > 4_000_000 || String.fromCharCode(...pdf.slice(0, 4)) !== "%PDF")) return resp({ ok: false, motivo: "o PDF da nota veio com problema" });
    const anexos: { filename: string; content: Uint8Array; encoding: "binary"; contentType: string }[] = [];
    if (pdf) anexos.push({ filename: `${servico ? "DANFSe" : "DANFE"}-${n.numero ?? ""}.pdf`, content: pdf, encoding: "binary", contentType: "application/pdf" });
    if (n.xml) anexos.push({ filename: `${servico ? "NFSe" : "NFe"}${n.chave || n.numero}.xml`, content: new TextEncoder().encode(n.xml), encoding: "binary", contentType: "application/xml" });

    const nome = String(cliente?.name || n.cliente || "").trim();
    const linha = (r: string, v: unknown) => v ? `<tr><td style="padding:4px 12px 4px 0;color:#60728a">${r}</td><td style="padding:4px 0"><b>${esc(v)}</b></td></tr>` : "";
    const corpo = `<p>Olá${nome ? ", " + esc(nome) : ""}!</p><p>Segue a ${servico ? "nota fiscal de serviço" : "nota fiscal"} da sua compra na HIGIVARO.</p>
      <table style="font-size:14px;border-collapse:collapse">${linha(nf, `nº ${n.numero ?? ""}${n.serie ? " · série " + n.serie : ""}`)}${linha("Valor", brl(n.valor))}${linha("Chave de acesso", n.chave)}</table>
      <p style="margin-top:16px">Em anexo: ${pdf ? `o ${servico ? "DANFSe" : "DANFE"} (PDF) e ` : ""}o arquivo XML. Guarde o XML: ele é a nota fiscal válida.</p>
      ${servico ? "" : `<p style="font-size:13px;color:#60728a">Você pode consultar a nota no portal da NF-e com a chave de acesso.</p>`}
      <p>Qualquer dúvida, fale com a gente no WhatsApp ${ZAP}. Obrigado pela preferência!</p>`;
    const smtp = new SMTPClient({ connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: user, password: pass } } });
    try {
      await smtp.send({ from: `HIGIVARO <${user}>`, to: email, replyTo: user, subject: `${nf} nº ${n.numero ?? ""} · HIGIVARO · ${brl(n.valor)}`,
        html: modelo(`Sua ${nf} chegou`, corpo), content: `Segue a ${nf} nº ${n.numero ?? ""} da HIGIVARO (${brl(n.valor)}). Chave: ${n.chave || ""}. Dúvidas: WhatsApp ${ZAP}.`, attachments: anexos });
    } catch (e) {
      await registra({ email_cliente_erro: String((e as Error)?.message || e).slice(0, 300) });
      throw e;
    } finally {
      try { await smtp.close(); } catch { /* já fechado */ }
    }
    await registra({ email_cliente_para: email, email_cliente_em: new Date().toISOString(), email_cliente_erro: null });
    return resp({ ok: true, para: email });
  } catch (e) {
    return resp({ ok: false, motivo: String((e as Error)?.message || e).slice(0, 300) });
  }
});
