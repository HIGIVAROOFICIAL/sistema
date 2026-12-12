// Função "documentos" (Supabase Edge Function), T.I. 11/12/2026, pedido do dono: módulo Documentação.
// Guarda as certidões da HIGIVARO no Storage (bucket privado "documentos", tabela public.documentos; script 48).
//   { acao: "rotina" }  -> chamada todo dia às 7h pelo pg_cron (script 48), sem login:
//      1) renova sozinho o que não tem captcha, quando faltam 10 dias ou menos (ou nunca teve), só da empresa (CNPJ):
//         - CND estadual (SEFAZ-BA);
//         - consulta consolidada de PJ do TCU, que numa consulta só cobre licitantes inidôneos (TCU), improbidade (CNJ),
//           CEIS e CNEP (CGU): um PDF só, registrado em cada um desses tipos;
//      2) manda e-mail aos administradores sobre o que vence (10, 5, 2, 1 e 0 dias antes; vencido: a cada 7 dias).
//      Não depende de quem chama: só renova o que está para vencer e manda no máximo um e-mail por dia.
//   { acao: "emitir_cnd_ba" | "emitir_tcu" } -> botão "Emitir agora" da tela (usuário logado com acesso à Documentação).
// As outras (Receita, TST, Caixa, TJBA, prefeitura, TCU contas irregulares) têm captcha: a T.I. renova pelo navegador do Claude com o dono.
// Pessoa física: nada automático (a T.I. não guarda nem digita CPF).
// E-mail pelo Gmail da HIGIVARO (segredos GMAIL_USER e GMAIL_APP_PASSWORD, os mesmos da função boas-vindas).
import { createClient } from "jsr:@supabase/supabase-js@2";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

const CNPJ = "69959700000104", CNPJ_FMT = "69.959.700/0001-04";
const SITE = "https://higivarooficial.github.io/sistema/";
const cors = {
  "Access-Control-Allow-Origin": "https://higivarooficial.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const adm = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const hojeBA = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const somaDias = (d: string, n: number) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const dias = (d: string, h: string) => Math.round((new Date(d + "T12:00:00Z").getTime() - new Date(h + "T12:00:00Z").getTime()) / 864e5);
const dataBR = (d: string) => d ? d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(0, 4) : "";

// Os mesmos tipos da tela (app.js, TIPOS_DOC).
const TIPOS: Record<string, [string, string]> = {
  cnd_estadual: ["CND Estadual (SEFAZ-BA)", "https://servicos.sefaz.ba.gov.br/sistemas/DSCRE/Modulos/Publico/EmissaoCertidao.aspx"],
  cnd_federal: ["CND Federal (Receita/PGFN)", "https://servicos.receitafederal.gov.br/servico/certidoes/"],
  cndt: ["CNDT Trabalhista (TST)", "https://cndt-certidao.tst.jus.br/"],
  crf_fgts: ["CRF do FGTS (Caixa)", "https://consulta-crf.caixa.gov.br/consultacrf/pages/consultaEmpregador.jsf"],
  cnd_municipal: ["CND Municipal (Prefeitura de Barreiras)", "https://gpi19.cloud.el.com.br/ServerExec/acessoBase/?idPortal=1AFF9FECC742DED8980F1F08BA1323B9"],
  boletim_economico: ["Boletim de Atividade Econômica (Prefeitura)", "https://gpi19.cloud.el.com.br/ServerExec/acessoBase/?idPortal=1AFF9FECC742DED8980F1F08BA1323B9"],
  boletim_imobiliario: ["Boletim Imobiliário (Prefeitura)", "https://gpi19.cloud.el.com.br/ServerExec/acessoBase/?idPortal=1AFF9FECC742DED8980F1F08BA1323B9"],
  cartao_cnpj: ["Cartão CNPJ (Receita)", "https://solucoes.receita.fazenda.gov.br/Servicos/cnpjreva/Cnpjreva_Solicitacao.asp"],
  ccmei: ["CCMEI (Certificado do MEI)", "https://www.gov.br/empresas-e-negocios/pt-br/empreendedor/servicos-para-mei/emissao-de-comprovante-ccmei"],
  falencia: ["Falência e recuperação judicial (TJBA)", "https://portalcertidoes.tjba.jus.br/#/primeirograu"],
  insolvencia: ["Insolvência civil (TJBA)", "https://portalcertidoes.tjba.jus.br/#/primeirograu"],
  improbidade: ["Improbidade administrativa (CNJ)", "https://www.cnj.jus.br/improbidade_adm/consultar_requerido.php"],
  ceis_cnep: ["Consulta CEIS/CNEP (CGU)", "https://portaldatransparencia.gov.br/sancoes/consulta"],
  tcu_consolidada: ["Consulta consolidada de pessoa jurídica (TCU)", "https://certidoes-apf.apps.tcu.gov.br/"],
  tcu_inidoneos: ["Licitantes inidôneos (TCU)", "https://certidoes.apps.tcu.gov.br/emitir-certidao-inidoneos"],
  tcu_contas_irregulares: ["Contas julgadas irregulares (TCU)", "https://certidoes.apps.tcu.gov.br/emitir-certidao-contas-julgadas-irregulares"],
  outro: ["Outro documento", ""],
};
const nomeDoc = (d: { tipo: string; nome?: string | null; titular?: string }) => (d.tipo === "outro" && d.nome ? d.nome : (TIPOS[d.tipo]?.[0] || d.tipo)) + (d.titular === "pf" ? " (pessoa física)" : "");

// ---------- CND estadual (mesma leitura da função cnd-ba) ----------
const BASE = "https://servicos.sefaz.ba.gov.br/sistemas/DSCRE";
const PAGINA = BASE + "/Modulos/Publico/EmissaoCertidao.aspx";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
const latin1 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s; };
async function inflar(b: Uint8Array): Promise<Uint8Array> {
  const st = new Blob([b]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(st).arrayBuffer());
}
async function textoPdf(b: Uint8Array): Promise<string> {
  const s = latin1(b); let i = 0, txt = "";
  while ((i = s.indexOf("stream", i)) >= 0) {
    let ini = i + 6; if (s[ini] === "\r") ini++; if (s[ini] === "\n") ini++;
    const fim = s.indexOf("endstream", ini); if (fim < 0) break;
    const dic = s.slice(Math.max(0, i - 300), i);
    try {
      const d = /FlateDecode/.test(dic) ? latin1(await inflar(b.subarray(ini, fim))) : s.slice(ini, fim);
      txt += (d.match(/\((?:\\.|[^\\)])*\)/g) || []).map((x) => x.slice(1, -1)).join("") + "\n";
    } catch { /* imagem/fonte */ }
    i = fim + 9;
  }
  return txt.replace(/\\([()\\])/g, "$1");
}
const cookiesDe = (r: Response) => (r.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]);
const campo = (t: string, n: string) => (t.match(new RegExp('name="' + n.replace(/\$/g, "\\$") + '"[^>]*value="([^"]*)"')) || [])[1] || "";

// Emite a CND estadual da HIGIVARO, guarda o PDF e registra. Devolve o registro (ou o motivo de não ter saído).
async function emitirCndBA(quem: string) {
  const g = await fetch(PAGINA, { headers: { "User-Agent": UA } });
  if (!g.ok) return { ok: false, motivo: "site da SEFAZ-BA respondeu " + g.status };
  let ck = cookiesDe(g); const t = await g.text();
  const body = new URLSearchParams({
    __EVENTTARGET: "ctl00$PHConteudo$btnImprimir", __EVENTARGUMENT: "",
    __VIEWSTATE: campo(t, "__VIEWSTATE"), __VIEWSTATEGENERATOR: campo(t, "__VIEWSTATEGENERATOR"), __EVENTVALIDATION: campo(t, "__EVENTVALIDATION"),
    "ctl00$PHConteudo$TxtNumInscricaoEstadual": "", "ctl00$PHConteudo$TxtNumCNPJ": CNPJ_FMT, "ctl00$PHConteudo$TxtNumCPF": "",
  });
  const p = await fetch(PAGINA, { method: "POST", headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded", Cookie: ck.join("; "), Referer: PAGINA }, body, redirect: "manual" });
  ck = [...ck, ...cookiesDe(p)]; const html = await p.text();
  if (!/Relatorio\.aspx/.test(html)) {
    const msg = (html.match(/PHConteudo_div_mensagem[^>]*>([\s\S]{0,1500}?)<\/div>/) || [])[1] || "";
    return { ok: false, motivo: "a SEFAZ-BA não emitiu: " + msg.replace(/<[^>]+>/g, " ").replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n))).replace(/\s+/g, " ").trim().slice(0, 300) };
  }
  const r = await fetch(BASE + "/Relatorios/Relatorio.aspx", { headers: { "User-Agent": UA, Cookie: ck.join("; "), Referer: PAGINA } });
  if (!(r.headers.get("content-type") || "").includes("pdf")) return { ok: false, motivo: "a SEFAZ-BA não gerou o PDF da certidão" };
  const pdf = new Uint8Array(await r.arrayBuffer()), tx = await textoPdf(pdf);
  if (!tx.includes(CNPJ_FMT)) return { ok: false, motivo: "a certidão devolvida não é do CNPJ da HIGIVARO" };
  const situacao = /Positiva com Efeito de Negativa/i.test(tx) ? "positiva_efeito_negativa" : /Certid.o Negativa/i.test(tx) ? "negativa" : /Certid.o Positiva/i.test(tx) ? "positiva" : "";
  const numero = (tx.match(/Certid.o N.:\s*(\d+)/) || [])[1] || "";
  const em = (tx.match(/Emiss.o:\s*(\d{2})\/(\d{2})\/(\d{4})/) || []);
  const emissao = em.length ? `${em[3]}-${em[2]}-${em[1]}` : hojeBA();
  const validade = somaDias(emissao, Number((tx.match(/v.lida por (\d+) dias/) || [])[1]) || 60);
  const caminho = `pj/cnd_estadual/${emissao}-${numero || Date.now()}.pdf`;
  const a = adm();
  const up = await a.storage.from("documentos").upload(caminho, pdf, { contentType: "application/pdf", upsert: true });
  if (up.error) return { ok: false, motivo: "não consegui guardar o PDF: " + up.error.message };
  const { data, error } = await a.from("documentos").insert({ titular: "pj", tipo: "cnd_estadual", numero, situacao, emissao, validade, arquivo: caminho, origem: "automatica", enviado_por: quem }).select().single();
  if (error) return { ok: false, motivo: "não consegui registrar: " + error.message };
  return { ok: true, documento: data };
}

// ---------- Consulta consolidada de pessoa jurídica (TCU), API pública sem captcha ----------
// Devolve a situação de cada cadastro (JSON) e o PDF oficial (mesmo endereço, pedindo application/pdf).
const TCU_API = "https://certidoes-apf.apps.tcu.gov.br/api/rest/publico/certidoes/" + CNPJ;
const TCU_TIPO: Record<string, string> = { "Inidôneos": "tcu_inidoneos", CNIA: "improbidade", CEIS: "ceis_cnep", CNEP: "ceis_cnep" };
const TIPOS_TCU = ["tcu_consolidada", "tcu_inidoneos", "improbidade", "ceis_cnep"];
// 11/12/2026: SEFAZ-BA e TCU recusam conexões do Supabase ("No route to host", até em sa-east-1). Quem renova é a tarefa
// "Renovar certidões" do app do Claude no PC (TI/CERTIDOES-AUTOMATICAS.md). Aqui fica só o aviso por e-mail.
const RENOVA_NA_NUVEM = false;
const VALIDADE_TCU = 30; // a consulta não tem validade impressa; editais costumam aceitar até 30 dias
type Cad = { tipo: string; descricao?: string; situacao: string };
const situacaoTcu = (s: string) => s === "NADA_CONSTA" ? "negativa" : /INDISPON|ERRO|FALHA/i.test(s) ? null : "positiva";
// precisa: os tipos a registrar (a rotina passa só os que estão vencendo; o botão passa todos).
async function emitirTcu(quem: string, precisa = TIPOS_TCU) {
  const j = await fetch(TCU_API, { headers: { accept: "application/json", "User-Agent": UA } });
  if (!j.ok) return { ok: false, motivo: "o TCU respondeu " + j.status };
  const lista: Cad[] = (await j.json())?.certidoes || [];
  if (!lista.length) return { ok: false, motivo: "o TCU não devolveu as consultas" };
  const fora = lista.filter((c) => !situacaoTcu(c.situacao)).map((c) => c.descricao || c.tipo);
  // Cada tipo do módulo só é registrado se todos os cadastros dele responderam (se o CNJ estiver fora, tenta de novo amanhã).
  const sit = new Map<string, string>();
  const junta = (t: string, cs: Cad[]) => { if (cs.length && cs.every((c) => situacaoTcu(c.situacao))) sit.set(t, cs.some((c) => situacaoTcu(c.situacao) === "positiva") ? "positiva" : "negativa"); };
  junta("tcu_consolidada", lista);
  for (const t of new Set(Object.values(TCU_TIPO))) junta(t, lista.filter((c) => TCU_TIPO[c.tipo] === t));
  const registrar = precisa.filter((t) => sit.has(t));
  if (!registrar.length) return { ok: false, motivo: "fora do ar no momento: " + fora.join(", ") };
  const p = await fetch(TCU_API, { headers: { accept: "application/pdf,application/json", "X-Slow-Request": "true", "User-Agent": UA } });
  if (!(p.headers.get("content-type") || "").includes("pdf")) return { ok: false, motivo: "o TCU não gerou o PDF" };
  const pdf = new Uint8Array(await p.arrayBuffer());
  const emissao = hojeBA(), caminho = `pj/tcu_consolidada/${emissao}-${Date.now()}.pdf`, a = adm();
  const up = await a.storage.from("documentos").upload(caminho, pdf, { contentType: "application/pdf", upsert: true });
  if (up.error) return { ok: false, motivo: "não consegui guardar o PDF: " + up.error.message };
  const obs = "Consulta consolidada de PJ do TCU" + (fora.length ? " (fora do ar na hora: " + fora.join(", ") + ")" : "");
  const { error } = await a.from("documentos").insert(registrar.map((tipo) => ({ titular: "pj", tipo, situacao: sit.get(tipo), emissao, validade: somaDias(emissao, VALIDADE_TCU), arquivo: caminho, origem: "automatica", enviado_por: quem, obs })));
  if (error) return { ok: false, motivo: "não consegui registrar: " + error.message };
  return { ok: true, registrados: registrar, fora, positivas: registrar.filter((t) => sit.get(t) === "positiva") };
}

// ---------- Certidões com captcha de IMAGEM: o sistema mostra o captcha e o usuário digita (a função só faz a ponte) ----------
// CNDT (TST): API do próprio site, sem sessão: GET /api/captcha -> { token, imagem (jpeg base64) };
// POST /api/certidao { cpfCnpj, tokenDesafio, resposta } -> PDF (ou 400/422 { erro }).
const TST = "https://cndt-certidao.tst.jus.br";
async function captchaCndt() {
  const r = await fetch(TST + "/api/captcha", { headers: { "User-Agent": UA, accept: "application/json" } });
  if (!r.ok) return { ok: false, motivo: "o TST respondeu " + r.status };
  const c = await r.json();
  return { ok: true, token: c.token, imagem: "data:image/jpeg;base64," + c.imagem };
}
async function emitirCndt(quem: string, token: string, resposta: string) {
  if (!token || !resposta) return { ok: false, motivo: "digite o captcha" };
  const r = await fetch(TST + "/api/certidao", { method: "POST", headers: { "User-Agent": UA, "Content-Type": "application/json", Referer: TST + "/gerarCertidao", Origin: TST },
    body: JSON.stringify({ cpfCnpj: CNPJ_FMT, tokenDesafio: token, resposta: String(resposta).trim(), email: null }) });
  if (!(r.headers.get("content-type") || "").includes("pdf")) {
    const j = await r.json().catch(() => ({}));
    return { ok: false, captcha: true, motivo: j.erro || "o TST não emitiu (" + r.status + ")" };
  }
  const pdf = new Uint8Array(await r.arrayBuffer()), tx = (await textoPdf(pdf)).replace(/\s+/g, " ");
  const data = (re: RegExp) => { const m = tx.match(re); return m ? `${m[3]}-${m[2]}-${m[1]}` : ""; };
  const emissao = data(/Expedi..o:\s*(\d{2})\/(\d{2})\/(\d{4})/i) || hojeBA();
  const validade = data(/Validade:\s*(\d{2})\/(\d{2})\/(\d{4})/i) || somaDias(emissao, 180);
  const situacao = /POSITIVA.{0,40}EFEITO.{0,10}NEGATIVA/i.test(tx) ? "positiva_efeito_negativa" : /CERTID.O NEGATIVA/i.test(tx) ? "negativa" : /CERTID.O POSITIVA/i.test(tx) ? "positiva" : null;
  const numero = (tx.match(/Certid.o n.:?\s*([\d./-]+)/i) || [])[1] || null;
  return await guardar("cndt", pdf, { situacao, numero, emissao, validade, quem, obs: "TST, emitida pelo sistema (captcha digitado pelo usuário)" });
}
async function guardar(tipo: string, pdf: Uint8Array, d: { situacao: string | null; numero: string | null; emissao: string; validade: string; quem: string; obs: string }) {
  const caminho = `pj/${tipo}/${d.emissao}-${Date.now()}.pdf`, a = adm();
  const up = await a.storage.from("documentos").upload(caminho, pdf, { contentType: "application/pdf" });
  if (up.error) return { ok: false, motivo: "não consegui guardar o PDF: " + up.error.message };
  const { data, error } = await a.from("documentos").insert({ titular: "pj", tipo, situacao: d.situacao, numero: d.numero, emissao: d.emissao, validade: d.validade, arquivo: caminho, origem: "manual", enviado_por: d.quem, obs: d.obs }).select().single();
  if (error) return { ok: false, motivo: "não consegui registrar: " + error.message };
  return { ok: true, documento: data };
}

// Documento atual de cada tipo (o último enviado).
async function atuais() {
  const { data } = await adm().from("documentos").select("*").order("created_at", { ascending: false }).limit(1000);
  const m = new Map<string, Record<string, string>>();
  for (const d of data || []) { const k = (d.titular || "pj") + "|" + d.tipo + "|" + (d.nome || ""); if (!m.has(k)) m.set(k, d); }
  return [...m.values()];
}

async function rotina() {
  const h = hojeBA(), log: string[] = [];
  // 1) O que não tem captcha: renova se falta pouco (ou se nunca teve).
  const antes = (await atuais()).filter((d) => (d.titular || "pj") === "pj");
  const vencendo = (t: string) => { const d = antes.find((x) => x.tipo === t); return !d || !d.validade || dias(d.validade, h) <= 10; };
  const falhas: string[] = [];
  if (RENOVA_NA_NUVEM && vencendo("cnd_estadual")) {
    const r = await emitirCndBA("rotina automática").catch((e) => ({ ok: false, motivo: "site da SEFAZ-BA fora do ar (" + String(e?.message || e).slice(0, 120) + ")" }));
    if (r.ok) log.push("CND estadual renovada"); else { falhas.push("CND estadual: " + (r.motivo || "falhou")); log.push(falhas.at(-1)!); }
  }
  const tcu = TIPOS_TCU.filter(vencendo);
  if (RENOVA_NA_NUVEM && tcu.length) {
    const r = await emitirTcu("rotina automática", tcu).catch((e) => ({ ok: false, motivo: "site do TCU fora do ar (" + String(e?.message || e).slice(0, 120) + ")" } as Awaited<ReturnType<typeof emitirTcu>>));
    if (r.ok) log.push("TCU/CNJ/CGU renovados: " + r.registrados!.join(", ") + (r.fora?.length ? " (fora do ar: " + r.fora.join(", ") + ")" : ""));
    else log.push("TCU/CNJ/CGU: " + r.motivo);
    // fora do ar por um dia não é motivo de e-mail; só avisa se o que falta já está a 5 dias ou menos (ou vencido).
    const urgente = tcu.filter((t) => !(r.registrados || []).includes(t)).filter((t) => { const d = antes.find((x) => x.tipo === t); return !d || !d.validade || dias(d.validade, h) <= 5; });
    if (urgente.length) falhas.push("consulta do TCU (" + urgente.map((t) => TIPOS[t][0]).join(", ") + "): " + (r.ok ? "fora do ar: " + r.fora!.join(", ") : r.motivo));
  }
  // 2) Aviso por e-mail (no máximo um por dia).
  const docs = await atuais();
  const avisar = docs.filter((d) => d.validade).map((d) => ({ ...d, dias: dias(d.validade, h) }))
    .filter((d) => [10, 5, 2, 1, 0].includes(d.dias) || (d.dias < 0 && -d.dias % 7 === 0));
  const posit = docs.filter((d) => d.situacao === "positiva" && d.origem === "automatica" && d.emissao === h && (d.titular || "pj") === "pj");
  if (!avisar.length && !falhas.length && !posit.length) return resp({ ok: true, log, email: "nada a avisar" });
  const a = adm();
  const { data: ja } = await a.from("documentos_avisos").select("dia").eq("dia", h).maybeSingle();
  if (ja) return resp({ ok: true, log, email: "já avisado hoje" });
  const user = Deno.env.get("GMAIL_USER"), pass = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!user || !pass) return resp({ ok: false, log, motivo: "e-mail não configurado" }, 503);
  const { data: admins } = await a.from("profiles").select("email").eq("role", "admin").eq("active", true);
  const para = [...new Set([user, ...(admins || []).map((x) => x.email).filter(Boolean)])];
  const linhas = avisar.sort((x, y) => x.dias - y.dias).map((d) => {
    const link = TIPOS[d.tipo]?.[1];
    return `<li style="margin:6px 0"><b>${esc(nomeDoc(d))}</b>: ${d.dias < 0 ? `<b style="color:#c0392b">venceu em ${dataBR(d.validade)}</b>` : d.dias === 0 ? `<b style="color:#c0392b">vence hoje</b>` : `vence em ${dataBR(d.validade)} (faltam ${d.dias} dias)`}${(d.tipo === "cnd_estadual" || TIPOS_TCU.includes(d.tipo)) && (d.titular || "pj") === "pj" ? " · a tarefa do Claude no PC renova sozinha (o app precisa estar aberto)" : link ? ` · <a href="${link}">emitir no site oficial</a>` : ""}</li>`;
  }).join("");
  const corpo = `${linhas ? `<p>Documentos da HIGIVARO que precisam de atenção:</p><ul style="padding-left:18px">${linhas}</ul>` : ""}
    ${falhas.length ? `<p style="padding:10px 12px;background:#fff8e6;border:1px solid #f3dca3;border-radius:8px;color:#7a5a00">A renovação automática não deu certo:<br>${falhas.map(esc).join("<br>")}</p>` : ""}
    ${posit.length ? `<p style="padding:10px 12px;background:#fdecea;border:1px solid #f5c6c0;border-radius:8px;color:#8a1f11">Renovada hoje e saiu <b>POSITIVA</b> (há pendência): ${posit.map((d) => esc(nomeDoc(d))).join(", ")}.</p>` : ""}
    <p>Para renovar, peça à T.I. no Claude ("renova as certidões") ou emita no site oficial e envie o PDF em <b>Documentação</b> no sistema.</p>
    <p style="margin-top:16px"><a href="${SITE}#/documentacao" style="background:#6cc531;color:#082a00;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:700">Abrir a Documentação</a></p>`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;background:#f4f7fb;padding:24px"><div style="max-width:560px;margin:0 auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #dfe7f0">
    <div style="background:#032344;padding:20px 24px;color:#fff"><div style="font-size:22px;font-weight:800">HIGI<span style="color:#6cc531">VARO</span></div><div style="font-size:12px;color:#b9cde4">Documentação da empresa</div></div>
    <div style="height:4px;background:#6cc531"></div><div style="padding:24px;color:#0d2a4a;font-size:15px;line-height:1.55"><h2 style="margin:0 0 12px;font-size:20px">📁 Certidões e documentos</h2>${corpo}</div></div></div>`;
  const smtp = new SMTPClient({ connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: user, password: pass } } });
  await smtp.send({ from: `Sistema HIGIVARO <${user}>`, to: para, subject: `📁 Documentação: ${avisar.length ? avisar.length + " documento(s) vencendo" : posit.length ? "certidão positiva" : "renovação automática falhou"}`, html, content: "Veja os documentos em " + SITE + "#/documentacao" });
  await smtp.close();
  await a.from("documentos_avisos").insert({ dia: h, itens: avisar.map((d) => ({ tipo: d.tipo, nome: d.nome, validade: d.validade, dias: d.dias })) });
  return resp({ ok: true, log, email: "enviado para " + para.length });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const pedido = await req.json().catch(() => ({}));
    if (pedido.acao === "rotina") return await rotina();
    if (["emitir_cnd_ba", "emitir_tcu", "captcha", "emitir_captcha"].includes(pedido.acao)) {
      const usuario = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
      const { data: u } = await usuario.auth.getUser();
      if (!u?.user) return resp({ ok: false, motivo: "faça login no sistema" }, 401);
      const { data: pode } = await usuario.rpc("tem_acesso", { p_area: "documentacao" });
      if (!pode) return resp({ ok: false, motivo: "sem acesso à Documentação" }, 403);
      const { data: p } = await adm().from("profiles").select("full_name").eq("id", u.user.id).maybeSingle();
      const quem = p?.full_name || "usuário";
      if (pedido.acao === "captcha" || pedido.acao === "emitir_captcha") {
        if (pedido.tipo !== "cndt") return resp({ ok: false, motivo: "esta certidão não tem captcha pelo sistema" }, 400);
        return resp(pedido.acao === "captcha" ? await captchaCndt() : await emitirCndt(quem, pedido.token, pedido.resposta));
      }
      return resp(pedido.acao === "emitir_tcu" ? await emitirTcu(quem) : await emitirCndBA(quem));
    }
    return resp({ ok: false, motivo: "ação desconhecida" }, 400);
  } catch (e) {
    return resp({ ok: false, motivo: String((e as Error)?.message || e) }, 500);
  }
});
