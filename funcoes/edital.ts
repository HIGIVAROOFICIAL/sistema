// Função "edital" (Supabase Edge Function), T.I. 15/12/2026, pedido do dono: perguntas sobre o edital respondidas pela IA do Google
// (Gemini, faixa grátis), só com base no edital. Decisão do dono: vai para o Google SOMENTE o texto (ou o PDF) do edital, nada da empresa.
// Recebe { pergunta, fontes: [{ nome, paginas: [texto da página, ...] }] } ou { pergunta, pdf: { nome, base64 } } (edital escaneado).
// Devolve { ok, resposta, encontrado, citacoes: [{ doc, pagina, item, trecho }] }. Quem confere se cada trecho existe mesmo no
// edital é a tela (descarta o que não achar). Chave: segredo GEMINI_API_KEY nas Edge Functions (o dono cadastra; nunca no código).
// Modelo: segredo opcional GEMINI_MODELO (padrão gemini-flash-latest, com reserva gemini-2.5-flash). Não grava nada e não guarda o texto.
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "https://higivarooficial.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const INSTRUCAO = `Você é analista de licitações públicas no Brasil. Responda à pergunta usando SOMENTE o edital fornecido (texto ou PDF).
Regras obrigatórias:
- Não use conhecimento de fora do edital, não presuma e não complete com o que "costuma" ser exigido.
- Toda afirmação da resposta precisa de pelo menos uma citação. A citação é um trecho COPIADO LITERALMENTE do edital (de 1 a 3 frases, sem mudar palavras, sem resumir), com o nome do documento, a página e o número do item/subitem/alínea onde está.
- Se o edital não trouxer a resposta, diga exatamente "Não encontrei no edital." com encontrado=false e nenhuma citação.
- Se houver regras diferentes no edital e no termo de referência, mostre as duas com as citações.
- Responda em português do Brasil, curto e direto, em tópicos quando forem vários itens.`;

const ESQUEMA = {
  type: "OBJECT",
  properties: {
    resposta: { type: "STRING" },
    encontrado: { type: "BOOLEAN" },
    citacoes: { type: "ARRAY", items: { type: "OBJECT", properties: { doc: { type: "STRING" }, pagina: { type: "INTEGER" }, item: { type: "STRING" }, trecho: { type: "STRING" } }, required: ["pagina", "trecho"] } },
  },
  required: ["resposta", "encontrado", "citacoes"],
};

async function gemini(chave: string, modelo: string, partes: unknown[]) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": chave },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: INSTRUCAO }] },
      contents: [{ role: "user", parts: partes }],
      generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: ESQUEMA },
    }),
    signal: AbortSignal.timeout(120000),
  });
  return r;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const usuario = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
    const { data: u } = await usuario.auth.getUser();
    if (!u?.user) return resp({ ok: false, motivo: "faça login no sistema" }, 401);
    const { data: pode } = await usuario.rpc("tem_acesso", { p_area: "licitacoes" });
    if (!pode) return resp({ ok: false, motivo: "sem acesso a Licitações" }, 403);

    const chave = Deno.env.get("GEMINI_API_KEY");
    const b = await req.json();
    if (b.acao === "status") return resp({ ok: true, chave: !!chave });
    if (!chave) return resp({ ok: false, motivo: "sem_chave" });
    const pergunta = String(b.pergunta || "").trim().slice(0, 1000);
    if (pergunta.length < 3) return resp({ ok: false, motivo: "escreva a pergunta" });

    const partes: unknown[] = [];
    if (b.pdf?.base64) {
      if (String(b.pdf.base64).length > 14_000_000) return resp({ ok: false, motivo: "PDF grande demais para a IA (mais de 10 MB)" });
      partes.push({ text: `Documento: ${String(b.pdf.nome || "Edital").slice(0, 120)}` });
      partes.push({ inlineData: { mimeType: "application/pdf", data: String(b.pdf.base64) } });
    } else {
      const fontes = Array.isArray(b.fontes) ? b.fontes.slice(0, 12) : [];
      let txt = "", tam = 0;
      for (const f of fontes) {
        const nome = String(f.nome || "Edital").slice(0, 120);
        (Array.isArray(f.paginas) ? f.paginas : []).forEach((p: unknown, i: number) => { const s = `\n[${nome} · página ${i + 1}]\n${String(p || "")}`; tam += s.length; if (tam < 2_500_000) txt += s; });
      }
      if (!txt.trim()) return resp({ ok: false, motivo: "o edital veio sem texto" });
      partes.push({ text: "EDITAL (texto extraído, com a marcação de documento e página antes de cada página):\n" + txt });
    }
    partes.push({ text: "PERGUNTA: " + pergunta });

    const modelo = Deno.env.get("GEMINI_MODELO") || "gemini-flash-latest";
    let r = await gemini(chave, modelo, partes);
    if (r.status === 404 && modelo !== "gemini-2.5-flash") r = await gemini(chave, "gemini-2.5-flash", partes);
    if (r.status === 429) return resp({ ok: false, motivo: "limite", texto: "O limite grátis do Google acabou por agora. Tente mais tarde; a busca no edital continua funcionando." });
    if (r.status === 400 || r.status === 403) { const e = await r.json().catch(() => ({})); return resp({ ok: false, motivo: "google", texto: "O Google recusou: " + String(e?.error?.message || r.status).slice(0, 200) }); }
    if (!r.ok) return resp({ ok: false, motivo: "google", texto: "O Google respondeu " + r.status + ". Tente de novo." });
    const j = await r.json();
    const cand = j?.candidates?.[0], bruto = cand?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || "";
    let out: { resposta?: string; encontrado?: boolean; citacoes?: unknown[] } = {};
    try { out = JSON.parse(bruto); } catch { return resp({ ok: false, motivo: "google", texto: "A IA não devolveu no formato esperado. Tente perguntar de outro jeito." }); }
    return resp({ ok: true, resposta: String(out.resposta || ""), encontrado: !!out.encontrado, citacoes: Array.isArray(out.citacoes) ? out.citacoes.slice(0, 20) : [], modelo: j?.modelVersion || modelo });
  } catch (e) {
    return resp({ ok: false, motivo: "erro", texto: String((e as Error)?.message || e).slice(0, 200) }, 500);
  }
});
