// Função "edital" (Supabase Edge Function), T.I. 15/12/2026, pedido do dono: perguntas sobre o edital respondidas pela IA do Google
// (Gemini, faixa grátis), só com base no edital. Decisão do dono: vai para o Google SOMENTE o texto (ou o PDF) do edital, nada da empresa.
// Recebe { pergunta, fontes: [{ nome, paginas: [texto da página, ...] }] } ou { pergunta, pdf: { nome, base64 } } (edital escaneado).
// Devolve { ok, resposta, encontrado, citacoes: [{ doc, pagina, item, trecho }] }. Quem confere se cada trecho existe mesmo no
// edital é a tela (descarta o que não achar). Chave: segredo GEMINI_API_KEY nas Edge Functions (o dono cadastra; nunca no código).
// Modelo: segredo opcional GEMINI_MODELO (padrão gemini-flash-latest, com reserva gemini-2.5-flash). Não grava nada e não guarda o texto.
// 17/12/2026, decisão do dono: contrato e ata de órgão público (documento público) também podem ir ao Gemini, como segunda leitura
// do leitor de contrato. { acao: "contrato", pdf: { nome, base64 } } ou { acao: "contrato", fontes } devolve a tabela de itens transcrita.
// A tela cruza com a leitura do scanner, o OCR e a conta quantidade × preço = total; o que não bater fica para o usuário conferir.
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

const INSTRUCAO_CONTRATO = `Você transcreve contratos e atas de registro de preços de órgãos públicos do Brasil (documentos públicos), muitas vezes escaneados.
Copie a tabela de itens EXATAMENTE como está no documento, item por item e na ordem: número do item, descrição completa (juntando as linhas quebradas da mesma célula), unidade, marca/fabricante/modelo, quantidade, preço unitário e valor total do item, e o CNPJ do fornecedor daquele item quando o documento tiver mais de um fornecedor.
Regras obrigatórias:
- Corrija SOMENTE erros evidentes de digitalização (letra trocada pelo scanner) para a palavra que está escrita no papel. Não reescreva, não resuma, não traduza, não padronize e não complete.
- Marca e modelo exatamente como escritos.
- Números exatamente como no documento (no Brasil o ponto separa milhar e a vírgula separa centavos: converta para número).
- O que não estiver legível fica vazio (ou 0). Nunca adivinhe.
- Traga também, se estiverem no documento: número do contrato/ata, órgão contratante e CNPJ, objeto, início e fim da vigência (AAAA-MM-DD) e valor total.`;
const ESQUEMA_CONTRATO = {
  type: "OBJECT",
  properties: {
    itens: { type: "ARRAY", items: { type: "OBJECT", properties: { item: { type: "STRING" }, descricao: { type: "STRING" }, unidade: { type: "STRING" }, marca: { type: "STRING" }, quantidade: { type: "NUMBER" }, preco_unitario: { type: "NUMBER" }, total: { type: "NUMBER" }, fornecedor_cnpj: { type: "STRING" } }, required: ["item", "descricao", "quantidade", "preco_unitario"] } },
    numero: { type: "STRING" }, orgao: { type: "STRING" }, orgao_cnpj: { type: "STRING" }, objeto: { type: "STRING" },
    vigencia_inicio: { type: "STRING" }, vigencia_fim: { type: "STRING" }, valor_total: { type: "NUMBER" },
  },
  required: ["itens"],
};

async function gemini(chave: string, modelo: string, partes: unknown[], ms: number, pensar = false, contrato = false) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": chave },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: contrato ? INSTRUCAO_CONTRATO : INSTRUCAO }] },
      contents: [{ role: "user", parts: partes }],
      // Sem "raciocínio" longo: com o edital inteiro ele passava de 1 minuto (o 2º teste do dono deu tempo esgotado).
      generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: contrato ? ESQUEMA_CONTRATO : ESQUEMA, ...(pensar ? {} : { thinkingConfig: { thinkingBudget: 0 } }) },
    }),
    signal: AbortSignal.timeout(ms),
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
    const contrato = b.acao === "contrato";
    const pergunta = contrato ? "Transcreva a tabela de itens e os dados do contrato/ata." : String(b.pergunta || "").trim().slice(0, 1000);
    if (pergunta.length < 3) return resp({ ok: false, motivo: "escreva a pergunta" });

    const partes: unknown[] = [];
    if (b.pdf?.base64) {
      if (String(b.pdf.base64).length > 14_000_000) return resp({ ok: false, motivo: "PDF grande demais para a IA (mais de 10 MB)" });
      partes.push({ text: `Documento: ${String(b.pdf.nome || (contrato ? "Contrato" : "Edital")).slice(0, 120)}` });
      partes.push({ inlineData: { mimeType: "application/pdf", data: String(b.pdf.base64) } });
    } else {
      const fontes = Array.isArray(b.fontes) ? b.fontes.slice(0, 12) : [];
      let txt = "", tam = 0;
      for (const f of fontes) {
        const nome = String(f.nome || "Edital").slice(0, 120);
        (Array.isArray(f.paginas) ? f.paginas : []).forEach((p: unknown, i: number) => { const s = `\n[${nome} · página ${i + 1}]\n${String(p || "")}`; tam += s.length; if (tam < 2_500_000) txt += s; });
      }
      if (!txt.trim()) return resp({ ok: false, motivo: "o edital veio sem texto" });
      partes.push({ text: (contrato ? "CONTRATO/ATA" : "EDITAL") + " (texto extraído, com a marcação de documento e página antes de cada página):\n" + txt });
    }
    if (!contrato) partes.push({ text: "PERGUNTA: " + pergunta });

    // Google ocupado (503/500), modelo inexistente (404) ou limite do modelo (429, que é por modelo): tenta o próximo modelo.
    // A função tem até 150 s no total: cada tentativa usa só o tempo que sobra.
    const modelos = [...new Set([Deno.env.get("GEMINI_MODELO"), "gemini-2.5-flash", "gemini-flash-latest", "gemini-2.5-flash-lite"].filter(Boolean) as string[])];
    const inicio = Date.now(); let r: Response | null = null, modelo = modelos[0], limite = false, estourou = false;
    for (const m of modelos) {
      const resta = 135000 - (Date.now() - inicio); if (resta < 15000) break;
      modelo = m;
      try { r = await gemini(chave, m, partes, resta, false, contrato); } catch (e) { r = null; if ((e as Error)?.name === "TimeoutError") { estourou = true; break; } continue; }
      if (r.status === 400) { const t = await r.clone().text(); if (/thinking/i.test(t)) { try { r = await gemini(chave, m, partes, Math.max(15000, 135000 - (Date.now() - inicio)), true, contrato); } catch { r = null; continue; } } }
      if (r.ok || r.status === 400 || r.status === 403) break;
      if (r.status === 429) limite = true;
      else if (![404, 500, 502, 503, 504].includes(r.status)) break;
      await new Promise((ok) => setTimeout(ok, 1000));
    }
    if (!r) return resp({ ok: false, motivo: "google", texto: estourou ? "O Google demorou demais para ler este edital (mais de 2 minutos). Tente uma pergunta mais curta ou de novo em instantes." : "Não consegui falar com o Google agora. Tente de novo em instantes." });
    if (!r.ok && limite && r.status === 429) return resp({ ok: false, motivo: "limite", texto: "O limite grátis do Google acabou por agora. Tente mais tarde; a busca no edital continua funcionando." });
    if ([404, 500, 502, 503, 504].includes(r.status)) return resp({ ok: false, motivo: "google", texto: "O Google está sobrecarregado agora (tentei os modelos disponíveis). Tente de novo em alguns minutos." });
    if (r.status === 400 || r.status === 403) { const e = await r.json().catch(() => ({})); return resp({ ok: false, motivo: "google", texto: "O Google recusou: " + String(e?.error?.message || r.status).slice(0, 200) }); }
    if (!r.ok) return resp({ ok: false, motivo: "google", texto: "O Google respondeu " + r.status + ". Tente de novo." });
    const j = await r.json();
    const cand = j?.candidates?.[0], bruto = cand?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || "";
    if (contrato) {
      let c: Record<string, unknown> = {};
      try { c = JSON.parse(bruto); } catch { return resp({ ok: false, motivo: "google", texto: "A IA não devolveu a tabela no formato esperado." }); }
      return resp({ ok: true, contrato: { ...c, itens: Array.isArray(c.itens) ? (c.itens as unknown[]).slice(0, 500) : [] }, modelo: j?.modelVersion || modelo });
    }
    let out: { resposta?: string; encontrado?: boolean; citacoes?: unknown[] } = {};
    try { out = JSON.parse(bruto); } catch { return resp({ ok: false, motivo: "google", texto: "A IA não devolveu no formato esperado. Tente perguntar de outro jeito." }); }
    return resp({ ok: true, resposta: String(out.resposta || ""), encontrado: !!out.encontrado, citacoes: Array.isArray(out.citacoes) ? out.citacoes.slice(0, 20) : [], modelo: j?.modelVersion || modelo });
  } catch (e) {
    return resp({ ok: false, motivo: "erro", texto: String((e as Error)?.message || e).slice(0, 200) }, 500);
  }
});
