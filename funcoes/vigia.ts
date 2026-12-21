// Vigia fiscal que LÊ e APLICA (script 97, 21/12/2026, pedido do dono: "precisa ser lida pelo sistema e aplicada o que é necessário").
// Chamada pelo banco (vigia_gravar, quando o workflow grava novidade, e o cron "vigia-ia" de hora em hora), sem login.
// Para cada novidade ainda não lida (no máximo 3 por chamada): baixa a fonte oficial (só gov.br e o Portal da NF-e), manda o texto
// público para a IA (Gemini) e recebe o que muda para a HIGIVARO: parâmetros (salário mínimo do ano e teto do MEI), prazos e tarefas
// da T.I. Cada valor só vale com o trecho conferido no texto da fonte; as travas finais estão em vigia_aplicar (script 97).
// Nada da empresa vai para o Google além dos valores que o sistema já usa (salário mínimo e teto), para a IA comparar.
import { createClient } from "jsr:@supabase/supabase-js@2.120.1";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";

// Modelos do Gemini: o Google aposenta os antigos (em 21/12/2026 o 2.5 já não valia para a nossa chave: erro 404). A função pergunta à
// API quais existem (guarda 6 h) e usa o flash mais novo, depois o flash-lite; o segredo GEMINI_MODELO, se houver, vem primeiro.
let MODELOS_G: { t: number; flash: string[]; pro: string[] } | null = null;
async function modelosGemini(chave: string) {
  if (MODELOS_G && Date.now() - MODELOS_G.t < 6 * 3600e3) return MODELOS_G;
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { headers: { "x-goog-api-key": chave }, signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    const ns = ((j?.models || []) as { name?: string; supportedGenerationMethods?: string[] }[]).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent")).map((m) => String(m.name || "").replace(/^models\//, ""));
    const ver = (n: string) => Number(n.match(/^gemini-(\d+(?:\.\d+)?)/)?.[1] || 0) - (/preview/.test(n) ? 0.01 : 0), ord = (a: string, b: string) => ver(b) - ver(a);
    const de = (re: RegExp) => ns.filter((n) => re.test(n)).sort(ord);
    const flash = de(/^gemini-\d+(\.\d+)?-flash(-preview[\w-]*)?$/), lite = de(/^gemini-\d+(\.\d+)?-flash-lite(-preview[\w-]*)?$/), pro = de(/^gemini-\d+(\.\d+)?-pro(-preview[\w-]*)?$/);
    if (flash.length || lite.length) MODELOS_G = { t: Date.now(), flash: [...new Set([...flash.slice(0, 2), ...lite.slice(0, 1), "gemini-flash-latest"])], pro: [...new Set([...pro.slice(0, 2), "gemini-pro-latest"])] };
  } catch { /* usa a lista fixa */ }
  return MODELOS_G || { t: 0, flash: ["gemini-flash-latest", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-flash-lite-latest"], pro: ["gemini-pro-latest", "gemini-3.5-pro"] };
}
// Raciocínio: só os modelos 2.x recebem o orçamento (os 3.x e os "latest" usam o padrão deles).
const pensarCfg = (m: string, budget?: number): Record<string, unknown> => (budget === undefined || /latest/.test(m) || Number(m.match(/^gemini-(\d+)/)?.[1] || 3) >= 3 ? {} : { thinkingConfig: { thinkingBudget: budget } });

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const resp = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const HOSTS = ["www.gov.br", "gov.br", "www.nfe.fazenda.gov.br"];
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36";

const INSTRUCAO = `Você é contador e acompanha regras fiscais para a HIGIVARO: MEI (microempreendedor individual) do COMÉRCIO em Barreiras-BA, distribuidora de produtos de limpeza e higiene, que emite NF-e modelo 55 (programa próprio) e às vezes NFS-e pelo emissor nacional.
Recebe o texto de UMA novidade oficial (notícia da Receita Federal, nota técnica da NF-e ou página da NFS-e) e os valores que o sistema da empresa usa hoje.
Responda:
- para_nos: 1 ou 2 frases simples, em português do Brasil, dizendo o que muda na prática para a HIGIVARO como MEI (ou "Não muda nada para o MEI" quando for o caso). Se só importar caso ela saia do MEI, diga isso.
- relevancia: "alta" (muda valor, prazo ou obrigação do MEI, ou a nota fiscal que ela emite), "media" (acompanhar), "baixa" (não afeta).
- parametros: SOMENTE quando o texto trouxer o NOVO valor de um destes: "salario_minimo" (salário mínimo nacional de um ano, que define o DAS-MEI; informe o ano) ou "teto_mei" (limite de faturamento anual do MEI, em reais, já aprovado em lei; proposta ou projeto em tramitação NÃO conta). Nunca deduza nem calcule.
- prazos: datas-limite de obrigações que valem para a HIGIVARO como MEI (DAS, DASN-SIMEI, regularização, opção etc.), no formato AAAA-MM-DD. Não inclua prazos que só valem para outras empresas.
- tarefas_ti: mudanças técnicas no leiaute/validação da NF-e modelo 55 ou da NFS-e nacional que o programa da empresa precisa acompanhar, com a data em que passa a valer (AAAA-MM-DD) se o texto disser.
Regras obrigatórias:
- Cada item precisa do "trecho": cópia LITERAL de até 300 caracteres do texto recebido que comprova o valor ou a data. Sem trecho literal, não inclua.
- Não invente nada. Números no Brasil: ponto separa milhar e vírgula separa centavos.`;
const ESQUEMA = {
  type: "OBJECT", required: ["para_nos", "relevancia"],
  properties: {
    para_nos: { type: "STRING" }, relevancia: { type: "STRING" },
    parametros: { type: "ARRAY", items: { type: "OBJECT", required: ["nome", "valor", "trecho"], properties: { nome: { type: "STRING" }, ano: { type: "INTEGER" }, valor: { type: "NUMBER" }, trecho: { type: "STRING" } } } },
    prazos: { type: "ARRAY", items: { type: "OBJECT", required: ["data", "o_que", "trecho"], properties: { data: { type: "STRING" }, o_que: { type: "STRING" }, trecho: { type: "STRING" } } } },
    tarefas_ti: { type: "ARRAY", items: { type: "OBJECT", required: ["o_que", "trecho"], properties: { o_que: { type: "STRING" }, a_partir_de: { type: "STRING" }, trecho: { type: "STRING" } } } },
  },
};

const nrm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();
// Só o miolo da notícia (indexOf, sem regex pesada: a função tem pouco tempo de CPU).
const textoHtml = (h: string) => {
  let k = h.indexOf('id="parent-fieldname-text"'); if (k < 0) k = h.indexOf("<article"); if (k < 0) k = h.indexOf("<main");
  const corpo = h.slice(Math.max(0, k), Math.max(0, k) + 120000);
  return corpo.replace(/<(script|style)[^>]*>[^<]*<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/p>|<\/li>|<\/h\d>/gi, "\n").replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/[ \t]+/g, " ").replace(/\n\s+/g, "\n").trim();
};

type Fonte = { texto: string; pdf?: string; erro?: string };
async function baixar(link: string | null): Promise<Fonte | null> {
  if (!link) return null;
  let u: URL; try { u = new URL(link); } catch { return null; }
  if (u.protocol !== "https:" || !HOSTS.includes(u.hostname)) return null;
  try {
    const r = await fetch(u, { headers: { "User-Agent": UA, "Accept-Language": "pt-BR" }, signal: AbortSignal.timeout(25000), redirect: "follow" });
    if (!r.ok) return { texto: "", erro: "fonte " + r.status };
    const tipo = r.headers.get("content-type") || "", b = new Uint8Array(await r.arrayBuffer());
    if (tipo.includes("pdf") || (b[0] === 0x25 && b[1] === 0x50)) {
      if (b.length > 6_000_000) return { texto: "", erro: "PDF grande demais" };
      return { texto: "", pdf: encodeBase64(b) };
    }
    return { texto: textoHtml(new TextDecoder().decode(b)).slice(0, 60000) };
  } catch (e) { return { texto: "", erro: "fonte " + String((e as Error)?.name || e).slice(0, 60) }; }
}

async function gemini(chave: string, partes: unknown[]) {
  const modelos = [...new Set([Deno.env.get("GEMINI_MODELO"), ...(await modelosGemini(chave)).flash].filter(Boolean) as string[])];
  let ultimo = "";
  for (const m of modelos) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": chave }, signal: AbortSignal.timeout(60000),
      body: JSON.stringify({ systemInstruction: { parts: [{ text: INSTRUCAO }] }, contents: [{ role: "user", parts: partes }],
        generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: ESQUEMA, ...pensarCfg(m, 1024) } }),
    }).catch((e) => { ultimo = String(e?.name || e); return null; });
    if (!r) continue;
    if (r.ok) { const j = await r.json(); const t = j?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || ""; return { r: JSON.parse(t), modelo: j?.modelVersion || m }; }
    const det = await r.json().catch(() => ({}));
    ultimo = `google ${r.status} (${m}): ${String(det?.error?.message || "").slice(0, 140)}`; if (![404, 429, 500, 502, 503, 504].includes(r.status)) break;
  }
  throw new Error(ultimo || "a IA não respondeu");
}

type Item = { chave: string; fonte: string; titulo: string; resumo: string | null; link: string | null; data: string | null };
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
    if (!(await rotinaOk(req))) return semSegredo();
    const a = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const chave = Deno.env.get("GEMINI_API_KEY");
    const { data, error } = await a.from("vigia_fiscal").select("chave,fonte,titulo,resumo,link,data").is("analisado_em", null).neq("relevancia", "baixa").order("criado_em").limit(3);
    if (error) throw new Error(error.message);
    const ls = (data || []) as Item[];
    if (!ls.length) return resp({ ok: true, lidos: 0 });
    if (!chave) return resp({ ok: false, motivo: "sem_chave", pendentes: ls.length });
    const { data: emp } = await a.from("company_settings").select("mei_config").eq("id", 1).single();
    const cfg = (emp?.mei_config || {}) as { teto_anual?: number; salario_minimo?: Record<string, number> };
    const atuais = `VALORES QUE O SISTEMA USA HOJE: salário mínimo por ano ${JSON.stringify(cfg.salario_minimo || {})} (sem o ano, o sistema usa 2025 = 1518 e 2026 = 1621); teto anual do MEI R$ ${cfg.teto_anual || 81000}.`;
    const inicio = Date.now(), saida: unknown[] = [];
    for (const it of ls) {
      if (Date.now() - inicio > 90000) break;
      const f = await baixar(it.link);
      const cab = `NOVIDADE (${it.fonte === "nfe" ? "Portal da NF-e" : it.fonte === "nfse" ? "NFS-e nacional" : "Receita Federal"}): ${it.titulo}${it.data ? ` · ${it.data}` : ""}${it.resumo ? `\nResumo: ${it.resumo}` : ""}`;
      const partes: unknown[] = [{ text: cab }];
      if (f?.pdf) partes.push({ inlineData: { mimeType: "application/pdf", data: f.pdf } });
      else if (f?.texto) partes.push({ text: "TEXTO DA FONTE:\n" + f.texto });
      partes.push({ text: atuais });
      try {
        const g = await gemini(chave, partes);
        // Trecho conferido no texto (no PDF a IA leu o arquivo: confere no título/resumo ou aceita como veio, marcado).
        const base = nrm(`${it.titulo} ${it.resumo || ""} ${f?.texto || ""}`), achou = (t: unknown) => { const n = nrm(String(t || "")); return n.length >= 8 && base.includes(n.slice(0, 160)); };
        const r = g.r as { para_nos?: string; relevancia?: string; parametros?: Record<string, unknown>[]; prazos?: Record<string, unknown>[]; tarefas_ti?: Record<string, unknown>[] };
        const conferido = (x: Record<string, unknown>) => achou(x.trecho) || (!!f?.pdf && it.fonte !== "receita");
        // Parâmetro (muda valor no sistema) só com o trecho achado no texto e com o número escrito nele.
        const parametros = (r.parametros || []).filter((x) => achou(x.trecho) && ["salario_minimo", "teto_mei"].includes(String(x.nome))
          && nrm(String(x.trecho)).replace(/\s/g, "").includes(String(Math.round(Number(x.valor))).slice(0, 3)));
        const res = await a.rpc("vigia_aplicar", { p: { chave: it.chave, para_nos: String(r.para_nos || "").slice(0, 600), relevancia: r.relevancia, modelo: g.modelo,
          parametros, prazos: (r.prazos || []).filter(conferido), tarefas_ti: (r.tarefas_ti || []).filter(conferido), fonte_lida: !!(f?.texto || f?.pdf) } });
        if (res.error) throw new Error(res.error.message);
        saida.push({ ok: true, fonte_lida: !!(f?.texto || f?.pdf), fonte_erro: f?.erro, ...(res.data as Record<string, unknown>) });
      } catch (e) {
        const m = String((e as Error).message || e).slice(0, 200);
        await a.rpc("vigia_tentou", { p_chave: it.chave, p_motivo: m });
        saida.push({ ok: false, erro: m, fonte_lida: !!(f?.texto || f?.pdf), fonte_erro: f?.erro });
      }
    }
    return resp({ ok: true, lidos: saida.length, saida });
  } catch (e) {
    return resp({ ok: false, motivo: String((e as Error).message || e) }, 500);
  }
});
