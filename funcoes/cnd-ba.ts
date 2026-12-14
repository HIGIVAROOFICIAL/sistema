// Função "cnd-ba" (Supabase Edge Function), T.I. 05/12/2026, pedido do dono: certidão de débitos tributários da SEFAZ-BA
// para a análise de crédito. Recebe { doc } (CNPJ ou CPF), emite a certidão no site público da SEFAZ-BA
// (formulário sem captcha e sem login), lê o PDF e devolve o resultado:
//   situacao: "negativa" | "positiva_efeito_negativa" | "positiva" | "nao_emitida"
//   numero, emissao (dd/mm/aaaa hh:mm), razao, validade_dias
// "nao_emitida" = a SEFAZ não gerou a certidão (pela regra dela, isso acontece quando há débito ou falta cadastro).
// Erro de rede/site fora do ar volta ok:false (a tela não trava a venda por isso).
// A tela chama com ?forceFunctionRegion=sa-east-1 (São Paulo): o site da SEFAZ-BA não aceita conexão de fora do Brasil.
// Cada passo tem limite de 20 s, para a falha aparecer logo em vez de pendurar a tela.
// Só usuários logados e liberados no sistema usam esta função. Não guarda nada: quem grava é a tela (rpc credito_registrar_cnd).
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "https://higivarooficial.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const BASE = "https://servicos.sefaz.ba.gov.br/sistemas/DSCRE";
const PAGINA = BASE + "/Modulos/Publico/EmissaoCertidao.aspx";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
const limite = () => AbortSignal.timeout(20000);

const latin1 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s; };
async function inflar(b: Uint8Array): Promise<Uint8Array> {
  const st = new Blob([b]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(st).arrayBuffer());
}
// Texto do PDF: descomprime cada stream e junta o que está entre parênteses (Tj/TJ).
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
  // o PDF vem em latin1 (WinAnsi): "Ã" etc. já ficam certos; tira as barras de escape
  return txt.replace(/\\([()\\])/g, "$1");
}
const cookiesDe = (r: Response) => (r.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]);
const campo = (t: string, n: string) => (t.match(new RegExp('name="' + n.replace(/\$/g, "\\$") + '"[^>]*value="([^"]*)"')) || [])[1] || "";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const usuario = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
    const { data: u } = await usuario.auth.getUser();
    if (!u?.user) return resp({ ok: false, motivo: "faça login no sistema" }, 401);
    const { data: liberado } = await usuario.rpc("eh_liberado");
    if (!liberado) return resp({ ok: false, motivo: "acesso ainda não liberado pelo administrador" }, 403);

    const doc = String((await req.json()).doc || "").replace(/\D/g, "");
    if (doc.length !== 14 && doc.length !== 11) return resp({ ok: false, motivo: "CPF/CNPJ inválido" });
    const fmt = doc.length === 14 ? doc.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : doc.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");

    const g = await fetch(PAGINA, { headers: { "User-Agent": UA }, signal: limite() });
    if (!g.ok) return resp({ ok: false, motivo: "site da SEFAZ-BA respondeu " + g.status });
    let ck = cookiesDe(g); const t = await g.text();
    const body = new URLSearchParams({
      __EVENTTARGET: "ctl00$PHConteudo$btnImprimir", __EVENTARGUMENT: "",
      __VIEWSTATE: campo(t, "__VIEWSTATE"), __VIEWSTATEGENERATOR: campo(t, "__VIEWSTATEGENERATOR"), __EVENTVALIDATION: campo(t, "__EVENTVALIDATION"),
      "ctl00$PHConteudo$TxtNumInscricaoEstadual": "",
      "ctl00$PHConteudo$TxtNumCNPJ": doc.length === 14 ? fmt : "",
      "ctl00$PHConteudo$TxtNumCPF": doc.length === 11 ? fmt : "",
    });
    const p = await fetch(PAGINA, { method: "POST", headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded", Cookie: ck.join("; "), Referer: PAGINA }, body, redirect: "manual", signal: limite() });
    ck = [...ck, ...cookiesDe(p)]; const html = await p.text();
    if (!/Relatorio\.aspx/.test(html)) {
      const msg = (html.match(/PHConteudo_div_mensagem[^>]*>([\s\S]{0,1500}?)<\/div>/) || [])[1] || "";
      const limpo = msg.replace(/<[^>]+>/g, " ").replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n))).replace(/\s+/g, " ").trim();
      return resp({ ok: true, situacao: "nao_emitida", mensagem: limpo.slice(0, 300) });
    }
    const r = await fetch(BASE + "/Relatorios/Relatorio.aspx", { headers: { "User-Agent": UA, Cookie: ck.join("; "), Referer: PAGINA }, signal: limite() });
    if (!(r.headers.get("content-type") || "").includes("pdf")) return resp({ ok: true, situacao: "nao_emitida", mensagem: "a SEFAZ-BA não gerou o PDF da certidão" });
    const tx = await textoPdf(new Uint8Array(await r.arrayBuffer()));
    if (!tx.includes(fmt)) return resp({ ok: false, motivo: "a certidão devolvida não é deste CPF/CNPJ" });
    const situacao = /Positiva com Efeito de Negativa/i.test(tx) ? "positiva_efeito_negativa" : /Certid.o Negativa/i.test(tx) ? "negativa" : /Certid.o Positiva/i.test(tx) ? "positiva" : "nao_emitida";
    return resp({
      ok: true, situacao,
      numero: (tx.match(/Certid.o N.:\s*(\d+)/) || [])[1] || "",
      emissao: (tx.match(/Emiss.o:\s*(\d{2}\/\d{2}\/\d{4} \d{2}:\d{2})/) || [])[1] || "",
      razao: (tx.match(/RAZ.O SOCIAL(.*?)INSCRI/) || [])[1] || "",
      validade_dias: Number((tx.match(/v.lida por (\d+) dias/) || [])[1]) || 60,
    });
  } catch (e) {
    const m = String((e as Error)?.message || e);
    if ((e as Error)?.name === "TimeoutError" || /timed out|connect/i.test(m)) return resp({ ok: false, motivo: "o site da SEFAZ-BA não respondeu (fora do ar ou lento)" });
    return resp({ ok: false, motivo: m.slice(0, 200) });
  }
});
