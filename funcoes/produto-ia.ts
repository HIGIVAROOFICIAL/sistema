// Função "produto-ia" (Supabase Edge Function), lote 4 de melhorias (pedido do dono, 20/12/2026). Usa a IA do Google (Gemini,
// faixa grátis, mesma chave GEMINI_API_KEY da função "edital"; nunca no código).
//   { acao: "status" } (com login): diz se a chave existe.
//   { acao: "foto", imagens: ["data:image/jpeg;base64,..."] } (com login e acesso a editar produtos): lê o rótulo do produto
//      pela foto e devolve os campos do cadastro (item 47). Vai ao Google só a foto da embalagem do produto.
//   { acao: "duvida", token, produto, pergunta } (link de pedido do cliente, sem login): responde a dúvida SÓ pela ficha técnica
//      e pela FDS do produto (item 133), com um trecho copiado da ficha que esta função confere antes de devolver. Vai ao Google
//      só o texto da ficha do produto e a pergunta. Limite de 40 perguntas por dia em cada link (public.pedido_duvida_pode).
// Não guarda a foto. A pergunta e a resposta ficam em public.produto_duvidas (para a HIGIVARO ver o que os clientes perguntam).
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "https://higivarooficial.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const INSTRUCAO_FOTO = `Você cadastra produtos de limpeza e higiene de uma distribuidora no Brasil a partir da foto da embalagem.
Leia SOMENTE o que está escrito na embalagem. Não invente: o que não aparecer na foto fica vazio.
- descricao: o nome do produto por extenso em português, SEM a marca, com a fragrância/tipo e o conteúdo (ex.: "Detergente líquido neutro 500 ml", "Papel higiênico folha dupla 30 m com 12 rolos").
- marca: a marca comercial escrita na embalagem. fabricante: a razão social do fabricante, se aparecer. cnpj_fabricante: só números.
- conteudo: número e unidade (ex.: "500 ml", "5 L", "1 kg", "12 rolos"). itens_por_embalagem: quando for fardo/caixa/pacote com várias unidades.
- ean: o número do código de barras (8, 12, 13 ou 14 dígitos), se estiver legível.
- registro_ms: o número do registro/notificação no Ministério da Saúde/ANVISA, se aparecer.
- categoria: o tipo de produto (ex.: "Desinfetante", "Água sanitária", "Papel toalha").
- modo_de_uso e precaucoes: copie resumido do rótulo, se aparecer.`;
const ESQUEMA_FOTO = {
  type: "OBJECT",
  properties: {
    descricao: { type: "STRING" }, marca: { type: "STRING" }, fabricante: { type: "STRING" }, cnpj_fabricante: { type: "STRING" },
    conteudo: { type: "STRING" }, itens_por_embalagem: { type: "INTEGER" }, ean: { type: "STRING" }, registro_ms: { type: "STRING" },
    categoria: { type: "STRING" }, modo_de_uso: { type: "STRING" }, precaucoes: { type: "STRING" },
  },
  required: ["descricao"],
};

const INSTRUCAO_DUVIDA = `Você é o atendimento de uma distribuidora de produtos de limpeza e responde dúvidas de clientes sobre um produto.
Responda usando SOMENTE a ficha técnica e a FDS fornecidas. Regras obrigatórias:
- Não use conhecimento de fora da ficha, não presuma, não recomende misturas nem usos que a ficha não traga.
- Toda resposta precisa de pelo menos um trecho COPIADO LITERALMENTE da ficha (1 a 3 frases, sem mudar palavras).
- Se a ficha não responder, diga exatamente "Não encontrei isso na ficha técnica deste produto." com encontrado=false e nenhum trecho.
- Em dúvida de saúde ou segurança (ingestão, contato com olhos ou pele, crianças), copie a orientação da ficha e lembre de procurar atendimento médico quando ela mandar.
- Português do Brasil, curto e simples (no máximo 4 frases), para leigo.`;
const ESQUEMA_DUVIDA = {
  type: "OBJECT",
  properties: { resposta: { type: "STRING" }, encontrado: { type: "BOOLEAN" }, trechos: { type: "ARRAY", items: { type: "STRING" } } },
  required: ["resposta", "encontrado", "trechos"],
};

// Mesmo texto, sem acento, pontuação e espaços repetidos: para conferir se o trecho existe na ficha.
const norm = (t: string) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();

async function gemini(chave: string, instrucao: string, esquema: unknown, partes: unknown[]) {
  const modelos = [...new Set([Deno.env.get("GEMINI_MODELO"), "gemini-2.5-flash", "gemini-flash-latest", "gemini-2.5-flash-lite"].filter(Boolean) as string[])];
  const inicio = Date.now(); let limite = false;
  for (const m of modelos) {
    const resta = 55000 - (Date.now() - inicio); if (resta < 8000) break;
    let r: Response;
    try {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": chave },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: instrucao }] }, contents: [{ role: "user", parts: partes }],
          generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: esquema, thinkingConfig: { thinkingBudget: 0 } } }),
        signal: AbortSignal.timeout(resta),
      });
    } catch { return { ok: false, motivo: "google", texto: "O Google demorou demais. Tente de novo." }; }
    if (r.ok) {
      const j = await r.json(); const bruto = j?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || "";
      try { return { ok: true, dados: JSON.parse(bruto), modelo: j?.modelVersion || m }; } catch { return { ok: false, motivo: "google", texto: "A IA não respondeu no formato esperado." }; }
    }
    if (r.status === 429) { limite = true; continue; }
    if (r.status === 400 && /thinking/i.test(await r.clone().text())) continue;
    if (![404, 500, 502, 503, 504].includes(r.status)) { const e = await r.json().catch(() => ({})); return { ok: false, motivo: "google", texto: "O Google recusou: " + String(e?.error?.message || r.status).slice(0, 160) }; }
  }
  return limite ? { ok: false, motivo: "limite", texto: "O limite grátis do Google acabou por agora." } : { ok: false, motivo: "google", texto: "O Google está ocupado agora. Tente de novo em instantes." };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = await req.json().catch(() => ({}));
    const chave = Deno.env.get("GEMINI_API_KEY");

    if (b.acao === "duvida") {
      const adm = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const token = String(b.token || "").slice(0, 100), produto = String(b.produto || ""), pergunta = String(b.pergunta || "").trim().slice(0, 500);
      if (!/^[0-9a-f-]{36}$/i.test(produto)) return resp({ ok: false, motivo: "produto inválido" });
      if (pergunta.length < 3) return resp({ ok: false, motivo: "escreva a pergunta" });
      const { data: restam } = await adm.rpc("pedido_duvida_pode", { p_token: token });
      if (restam == null) return resp({ ok: false, motivo: "link inválido" }, 403);
      if (restam <= 0) return resp({ ok: false, motivo: "limite", texto: "Limite de perguntas de hoje atingido. Fale com a HIGIVARO pelo WhatsApp." });
      if (!chave) return resp({ ok: false, motivo: "sem_chave" });
      const { data: fichas } = await adm.rpc("pedido_ficha", { p_token: token, p_produto: produto });
      const fs = (Array.isArray(fichas) ? fichas : []) as { tipo: string; titulo: string; texto: string }[];
      if (!fs.length) return resp({ ok: false, motivo: "sem_ficha" });
      const txt = fs.map((f) => `[${f.tipo === "fds" ? "FDS (ficha de segurança)" : "Ficha técnica"}]\n${String(f.texto).slice(0, 40000)}`).join("\n\n");
      const g = await gemini(chave, INSTRUCAO_DUVIDA, ESQUEMA_DUVIDA, [{ text: "FICHA DO PRODUTO:\n" + txt }, { text: "PERGUNTA DO CLIENTE: " + pergunta }]);
      if (!g.ok) return resp(g);
      const d = (g.dados || {}) as { resposta?: string; encontrado?: boolean; trechos?: string[] };
      // Só vale o trecho que existe mesmo na ficha; sem trecho conferido, a resposta não sai.
      const base = norm(txt);
      const trechos = (Array.isArray(d.trechos) ? d.trechos : []).map((t) => String(t).trim()).filter((t) => norm(t).length >= 12 && base.includes(norm(t))).slice(0, 3);
      const achou = !!d.encontrado && trechos.length > 0;
      const resposta = achou ? String(d.resposta || "").slice(0, 1200) : "Não encontrei isso na ficha técnica deste produto.";
      await adm.rpc("pedido_duvida_registrar", { p_token: token, p_produto: produto, p_pergunta: pergunta, p_resposta: achou ? resposta + "\n» " + trechos.join(" » ") : resposta, p_fonte: achou ? "ia" : "sem" });
      return resp({ ok: true, encontrado: achou, resposta, trechos });
    }

    const usuario = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
    const { data: u } = await usuario.auth.getUser();
    if (!u?.user) return resp({ ok: false, motivo: "faça login no sistema" }, 401);
    if (b.acao === "status") return resp({ ok: true, chave: !!chave });

    if (b.acao === "foto") {
      const { data: pode } = await usuario.rpc("tem_acesso", { p_area: "editar_produtos" });
      if (!pode) return resp({ ok: false, motivo: "sem acesso para cadastrar produtos" }, 403);
      if (!chave) return resp({ ok: false, motivo: "sem_chave" });
      const imgs = (Array.isArray(b.imagens) ? b.imagens : []).filter((x: unknown) => /^data:image\/(jpeg|png|webp);base64,/.test(String(x))).slice(0, 3) as string[];
      if (!imgs.length) return resp({ ok: false, motivo: "sem a foto" });
      if (imgs.reduce((t, x) => t + x.length, 0) > 8_000_000) return resp({ ok: false, motivo: "fotos grandes demais" });
      const partes = [{ text: "Fotos da embalagem do produto:" }, ...imgs.map((x) => ({ inlineData: { mimeType: x.slice(5, x.indexOf(";")), data: x.slice(x.indexOf(",") + 1) } }))];
      const g = await gemini(chave, INSTRUCAO_FOTO, ESQUEMA_FOTO, partes);
      return resp(g.ok ? { ok: true, produto: g.dados, modelo: g.modelo } : g);
    }
    return resp({ ok: false, motivo: "ação desconhecida" }, 400);
  } catch (e) {
    return resp({ ok: false, motivo: "erro", texto: String((e as Error)?.message || e).slice(0, 200) }, 500);
  }
});
