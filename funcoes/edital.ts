// Função "edital" (Supabase Edge Function), T.I. 15/12/2026, pedido do dono: perguntas sobre o edital respondidas pela IA do Google
// (Gemini, faixa grátis), só com base no edital. Decisão do dono: vai para o Google SOMENTE o texto (ou o PDF) do edital, nada da empresa.
// Recebe { pergunta, fontes: [{ nome, paginas: [texto da página, ...] }] } ou { pergunta, pdf: { nome, base64 } } (edital escaneado).
// Devolve { ok, resposta, encontrado, citacoes: [{ doc, pagina, item, trecho }] }. Quem confere se cada trecho existe mesmo no
// edital é a tela (descarta o que não achar). Chave: segredo GEMINI_API_KEY nas Edge Functions (o dono cadastra; nunca no código).
// Modelo: segredo opcional GEMINI_MODELO (padrão gemini-flash-latest, com reserva gemini-2.5-flash). Não grava nada e não guarda o texto.
// 17/12/2026, decisão do dono: contrato e ata de órgão público (documento público) também podem ir ao Gemini, como segunda leitura
// do leitor de contrato. { acao: "contrato", pdf: { nome, base64 } } ou { acao: "contrato", fontes } devolve a tabela de itens transcrita.
// A tela cruza com a leitura do scanner, o OCR e a conta quantidade × preço = total; o que não bater fica para o usuário conferir.
// Outras leituras independentes, todas na faixa grátis (pedido do dono, 17/12/2026), com { ia }:
//   "gemini-pro": Gemini 2.5 Pro (mesma chave GEMINI_API_KEY);
//   "gpt": GPT-4.1 pelo GitHub Models (segredo GITHUB_MODELS_TOKEN, token do GitHub com a permissão Models);
//   "mistral": Mistral (segredo MISTRAL_API_KEY, conta grátis "Experiment").
// GPT e Mistral recebem as páginas como imagens ({ imagens: ["data:image/jpeg;base64,..."] }), que a tela gera só das páginas da tabela.
// 20/12/2026, lote 5 (pedido do dono): peças de licitação. Só documentos públicos vão ao Gemini: edital, documentos que o
// concorrente apresentou no processo, recurso dele e fichas técnicas dos fabricantes. Ações com { acao, ... }:
//   "pontos": pontos do edital que podem ser impugnados ou esclarecidos;
//   "recurso": falhas reais do concorrente, item por item, contra o edital (cada uma com a cláusula e a prova);
//   "contrarrazoes": argumentos do recurso do concorrente e a resposta com base no edital;
//   "equivalencia": compara o item do edital, a ficha da marca de referência e a nossa ficha;
//   "redigir": melhora a redação do corpo da peça (sem nome, CNPJ nem assinatura: a tela monta isso).
// 21/12/2026 (pedido do dono): proposta de licitação. "itens" transcreve a lista de itens do edital/termo de referência/planilha;
// "atende" diz, item por item, qual dos NOSSOS produtos candidatos é igual ou superior ao pedido. Do lado da empresa vão só nome,
// marca e unidade dos produtos (os mesmos do site público): nada de custo, preço, estoque ou cliente.
// A IA só pode citar artigos da lista que a tela manda (base_legal); a tela confere cada trecho nos documentos e descarta o resto.
import { createClient } from "jsr:@supabase/supabase-js@2.120.1";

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


const REGRAS_PECA = `Regras obrigatórias:
- Use SOMENTE os documentos fornecidos. Não invente fatos, números, datas, documentos, jurisprudência nem artigos de lei.
- Toda citação ("trecho") é COPIADA LITERALMENTE do documento indicado (1 a 3 frases, sem mudar palavras), com o nome do documento e a página da marcação [doc · página N].
- Lei: cite apenas os itens da BASE LEGAL fornecida, pelo campo "id". Nada fora dela.
- Só aponte problema real e comprovável pelos documentos. Se não houver, devolva a lista vazia.
- Português do Brasil, linguagem formal, objetiva e respeitosa.`;
const CIT = { type: "OBJECT", properties: { doc: { type: "STRING" }, pagina: { type: "INTEGER" }, trecho: { type: "STRING" } }, required: ["trecho"] };
const PECAS: Record<string, { instrucao: string; esquema: unknown; pensar?: number }> = {
  pontos: {
    instrucao: `Você é especialista em licitações públicas (Lei 14.133/2021) e assessora uma microempresa (MEI) distribuidora de produtos de limpeza e higiene.
Leia o EDITAL e aponte as cláusulas que restringem a competição, contrariam a lei ou estão obscuras/contraditórias, que justifiquem IMPUGNAÇÃO ou PEDIDO DE ESCLARECIMENTO.
Exemplos do que procurar: marca exigida sem aceitar similar; exigências de habilitação além das permitidas; quantitativos de atestado acima do permitido; prazos de entrega ou de amostra inexequíveis; exigência de sede/local; especificação que direciona para um fabricante; regras contraditórias entre edital e termo de referência; critérios obscuros.
Para cada ponto: tipo ("impugnacao" ou "esclarecimento"), título curto, o trecho do edital, o argumento (2 a 5 frases), o pedido e os ids da base legal que se aplicam.
` + "${REGRAS}",
    esquema: { type: "OBJECT", properties: { pontos: { type: "ARRAY", items: { type: "OBJECT", properties: { tipo: { type: "STRING" }, titulo: { type: "STRING" }, edital: CIT, argumento: { type: "STRING" }, pedido: { type: "STRING" }, base: { type: "ARRAY", items: { type: "STRING" } } }, required: ["titulo", "edital", "argumento"] } } }, required: ["pontos"] },
  },
  recurso: {
    instrucao: `Você é especialista em licitações públicas (Lei 14.133/2021) e assessora a licitante HIGIVARO, que vai recorrer contra a empresa CONCORRENTE declarada vencedora.
Confira, item por item, os DOCUMENTOS DO CONCORRENTE (habilitação e proposta) contra o que o EDITAL exige, procurando motivos de INABILITAÇÃO ou DESCLASSIFICAÇÃO: documento exigido que falta, documento vencido na data da sessão, documento em nome de outra empresa/CNPJ, atestado que não comprova o exigido, proposta que não atende a especificação/marca/quantidade/unidade, declaração exigida ausente, assinatura ausente quando exigida, preço acima do estimado.
Para cada falha: título, tipo ("habilitacao" ou "proposta"), descrição objetiva, o trecho do EDITAL que exige, o trecho do documento do CONCORRENTE que prova a falha (ou "ausente": true quando o documento exigido não está entre os apresentados), gravidade ("alta", "media" ou "baixa") e os ids da base legal.
Seja rigoroso: aponte TODAS as falhas reais, mas NUNCA uma falha que os documentos não comprovem.
` + "${REGRAS}",
    esquema: { type: "OBJECT", properties: { falhas: { type: "ARRAY", items: { type: "OBJECT", properties: { titulo: { type: "STRING" }, tipo: { type: "STRING" }, descricao: { type: "STRING" }, edital: CIT, concorrente: CIT, ausente: { type: "BOOLEAN" }, gravidade: { type: "STRING" }, base: { type: "ARRAY", items: { type: "STRING" } } }, required: ["titulo", "descricao", "edital"] } } }, required: ["falhas"] },
  },
  contrarrazoes: {
    instrucao: `Você é especialista em licitações públicas (Lei 14.133/2021) e assessora a licitante HIGIVARO, vencedora, que precisa responder ao RECURSO apresentado por uma concorrente.
Separe cada alegação do RECURSO (com o trecho literal do recurso) e escreva a resposta, com base no EDITAL (trechos literais) e na base legal fornecida. Se uma alegação procede, diga isso com honestidade na resposta (procede=true).
` + "${REGRAS}",
    esquema: { type: "OBJECT", properties: { argumentos: { type: "ARRAY", items: { type: "OBJECT", properties: { alegacao: { type: "STRING" }, recurso: CIT, resposta: { type: "STRING" }, edital: { type: "ARRAY", items: CIT }, procede: { type: "BOOLEAN" }, base: { type: "ARRAY", items: { type: "STRING" } } }, required: ["alegacao", "recurso", "resposta"] } } }, required: ["argumentos"] },
  },
  equivalencia: {
    instrucao: `Você é técnico em produtos saneantes e de higiene. Compare, característica por característica, o ITEM DO EDITAL, a FICHA DA MARCA DE REFERÊNCIA e a FICHA DO NOSSO PRODUTO.
Características: princípio ativo e teor, composição, pH, concentração/diluição, rendimento, conteúdo/volume, aspecto, cor, odor/fragrância, registro ou notificação na Anvisa, validade, embalagem e o que mais o item pedir.
Para cada característica: o que o edital exige (ou vazio), o valor da referência com o trecho literal da ficha dela, o valor do nosso com o trecho literal da nossa ficha, e a situação: "igual", "equivalente", "superior", "inferior", "diferente" ou "sem_info". Não presuma: sem trecho, a situação é "sem_info".
` + "${REGRAS}",
    esquema: { type: "OBJECT", properties: { linhas: { type: "ARRAY", items: { type: "OBJECT", properties: { caracteristica: { type: "STRING" }, exigido: { type: "STRING" }, referencia: { type: "OBJECT", properties: { valor: { type: "STRING" }, trecho: { type: "STRING" } } }, nosso: { type: "OBJECT", properties: { valor: { type: "STRING" }, trecho: { type: "STRING" } } }, situacao: { type: "STRING" } }, required: ["caracteristica", "situacao"] } }, conclusao: { type: "STRING" } }, required: ["linhas"] },
  },
  itens: {
    pensar: 0, // só transcrever: sem raciocínio fica rápido
    instrucao: `Você transcreve a LISTA DE ITENS que o órgão público quer comprar, a partir do edital, do termo de referência ou da planilha fornecidos (documentos públicos).
Para cada item, na ordem do documento: número do item, lote/grupo (se houver), a descrição COMPLETA copiada literalmente (juntando as linhas quebradas da mesma célula, sem resumir), unidade de fornecimento, quantidade total e valor unitário estimado (se o documento trouxer; senão 0), mais a página onde está (marcação [doc · página N]).
Regras obrigatórias:
- Não invente itens, números nem valores. Se o mesmo item aparecer em mais de uma tabela (ex.: TR e anexo), traga uma vez só, com a descrição mais completa.
- Números: no Brasil o ponto separa milhar e a vírgula separa centavos; converta para número.
- Se não houver lista de itens nos documentos, devolva a lista vazia.`,
    esquema: { type: "OBJECT", properties: { itens: { type: "ARRAY", items: { type: "OBJECT", properties: { item: { type: "STRING" }, lote: { type: "STRING" }, descricao: { type: "STRING" }, unidade: { type: "STRING" }, quantidade: { type: "NUMBER" }, valor_unitario: { type: "NUMBER" }, doc: { type: "STRING" }, pagina: { type: "INTEGER" } }, required: ["item", "descricao"] } } }, required: ["itens"] },
  },
  atende: {
    pensar: 1024, // raciocínio curto: lotes de 12 itens cabem no tempo da função
    instrucao: `Você é técnico em produtos de limpeza, higiene e descartáveis e ajuda uma distribuidora a decidir em quais itens de uma licitação ela pode entrar.
Recebe, para cada ITEM DO EDITAL, a lista de NOSSOS PRODUTOS candidatos (código, descrição, marca e unidade). Para cada item:
1. Escolha o candidato que atende ao item (o mesmo tipo de produto e todas as exigências escritas no item), ou nenhum.
2. Compare característica por característica o que o item exige (tipo, princípio ativo e teor/concentração, volume/peso/metragem, quantidade por embalagem, folha simples/dupla, gramatura, dimensões, material, cor, fragrância, registro/notificação na Anvisa etc.) com o que está escrito no nome do nosso produto.
3. Veredito: "igual" (atende tudo, mesmas medidas); "superior" (atende tudo e é melhor em algo mensurável: concentração maior, folha dupla no lugar de simples, metragem/gramatura maior, embalagem maior que pode ser convertida); "inferior" (é o mesmo tipo de produto, mas fica abaixo de alguma exigência); "nao_atende" (nenhum candidato é o produto pedido); "conferir" (parece atender, mas o nome do nosso produto não informa alguma exigência do item: diga qual).
4. fator: quantas unidades NOSSAS equivalem a 1 unidade do edital (ex.: edital pede pacote com 4 rolos e nós vendemos o rolo: fator 4; edital pede litro e nós vendemos frasco de 5 L: fator 0.2). Use 1 quando a unidade é a mesma e 0 quando não der para saber.
Regras obrigatórias:
- Só escolha códigos da lista de candidatos daquele item. Nunca invente produto, característica ou medida que não esteja escrita.
- O que o nome do nosso produto não diz é "sem_informacao" (nunca presuma que atende).
- motivo: uma frase curta em português do Brasil.`,
    esquema: { type: "OBJECT", properties: { itens: { type: "ARRAY", items: { type: "OBJECT", properties: { item: { type: "STRING" }, codigo: { type: "STRING" }, veredito: { type: "STRING" }, fator: { type: "NUMBER" }, motivo: { type: "STRING" }, caracteristicas: { type: "ARRAY", items: { type: "OBJECT", properties: { nome: { type: "STRING" }, exigido: { type: "STRING" }, nosso: { type: "STRING" }, situacao: { type: "STRING" } }, required: ["nome", "situacao"] } } }, required: ["item", "veredito"] } } }, required: ["itens"] },
  },
  redigir: {
    instrucao: `Você revisa peças de licitação (impugnação, pedido de esclarecimento, recurso, contrarrazões, declaração de equivalência).
Reescreva o CORPO recebido com redação jurídica clara, formal e objetiva, mantendo a estrutura (títulos DOS FATOS, DO DIREITO, DO PEDIDO ou equivalentes).
Proibido: acrescentar fatos, números, datas, documentos, citações, jurisprudência ou artigos de lei que não estejam no corpo recebido; mudar o sentido; remover os trechos citados entre aspas (copie-os exatamente).
Devolva só o corpo revisado em "texto".`,
    esquema: { type: "OBJECT", properties: { texto: { type: "STRING" } }, required: ["texto"] },
  },
};
for (const k of Object.keys(PECAS)) PECAS[k].instrucao = PECAS[k].instrucao.replace("${REGRAS}", REGRAS_PECA);

// Junta os documentos com a marcação [nome · página N] (a tela confere os trechos por essa marcação).
function blocoDocs(titulo: string, fontes: unknown, lim: number) {
  let txt = "", tam = 0;
  for (const f of (Array.isArray(fontes) ? fontes.slice(0, 30) : []) as { nome?: string; paginas?: unknown[] }[]) {
    const nome = String(f?.nome || "Documento").slice(0, 120);
    (Array.isArray(f?.paginas) ? f.paginas : []).forEach((p, i) => { const s = `\n[${nome} · página ${i + 1}]\n${String(p || "")}`; tam += s.length; if (tam < lim) txt += s; });
  }
  return txt.trim() ? `${titulo} (texto extraído, com a marcação de documento e página antes de cada página):\n${txt}` : "";
}

async function geminiPeca(chave: string, acao: string, partes: unknown[]) {
  const cfg = PECAS[acao];
  const modelos = [...new Set([Deno.env.get("GEMINI_MODELO"), ...(await modelosGemini(chave)).flash].filter(Boolean) as string[])];
  const inicio = Date.now(); let ultimo = 0, limite = false;
  for (const m of modelos) {
    const resta = 140000 - (Date.now() - inicio); if (resta < 15000) break;
    let r: Response;
    try {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": chave },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: cfg.instrucao }] }, contents: [{ role: "user", parts: partes }],
          generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: cfg.esquema, ...pensarCfg(m, cfg.pensar) } }),
        signal: AbortSignal.timeout(resta),
      });
    } catch (e) { if ((e as Error)?.name === "TimeoutError") return { ok: false, motivo: "google", texto: "O Google demorou demais (mais de 2 minutos). Tente com menos documentos." }; continue; }
    if (r.ok) {
      const j = await r.json(), bruto = j?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || "";
      try { return { ok: true, r: JSON.parse(bruto), modelo: j?.modelVersion || m }; } catch { return { ok: false, motivo: "google", texto: "A IA não devolveu no formato esperado. Tente de novo." }; }
    }
    ultimo = r.status; if (r.status === 429) limite = true;
    if (r.status === 400 || r.status === 403) { const e = await r.json().catch(() => ({})); return { ok: false, motivo: "google", texto: "O Google recusou: " + String(e?.error?.message || r.status).slice(0, 200) }; }
    if (![404, 429, 500, 502, 503, 504].includes(r.status)) break;
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  if (limite) return { ok: false, motivo: "limite", texto: "O limite grátis do Google acabou por agora. Tente mais tarde; a conferência automática continua funcionando." };
  return { ok: false, motivo: "google", texto: "O Google não respondeu agora (" + ultimo + "). Tente de novo em alguns minutos." };
}

const FORMATO = `Responda SOMENTE com um JSON neste formato: {"itens":[{"item":"1","descricao":"...","unidade":"...","marca":"...","quantidade":0,"preco_unitario":0,"total":0,"fornecedor_cnpj":""}],"numero":"","orgao":"","orgao_cnpj":"","objeto":"","vigencia_inicio":"AAAA-MM-DD","vigencia_fim":"AAAA-MM-DD","valor_total":0}`;
// GPT (GitHub Models) e Mistral: mesma conversa no formato de chat, com as páginas em imagem.
async function chatContrato(url: string, chave: string, modelos: string[], imagens: string[], nome: string) {
  const conteudo: unknown[] = [{ type: "text", text: `Documento: ${nome}. Transcreva a tabela de itens e os dados do contrato/ata. ${FORMATO}` }, ...imagens.map((u) => ({ type: "image_url", image_url: { url: u } }))];
  const inicio = Date.now(); let ultimo = "";
  for (const m of modelos) {
    const resta = 135000 - (Date.now() - inicio); if (resta < 15000) break;
    let r: Response;
    try {
      r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + chave },
        body: JSON.stringify({ model: m, temperature: 0, max_tokens: 4000, response_format: { type: "json_object" }, messages: [{ role: "system", content: INSTRUCAO_CONTRATO }, { role: "user", content: conteudo }] }),
        signal: AbortSignal.timeout(resta) });
    } catch (e) { ultimo = (e as Error)?.name === "TimeoutError" ? "demorou demais" : "não respondeu"; break; }
    if (r.ok) { const j = await r.json(); const t = String(j?.choices?.[0]?.message?.content || "").replace(/^```(json)?|```$/g, "").trim(); try { return { ok: true, contrato: JSON.parse(t), modelo: j?.model || m }; } catch { return { ok: false, motivo: "ia", texto: "não devolveu a tabela no formato esperado" }; } }
    const e = await r.json().catch(() => ({})); ultimo = String(e?.error?.message || e?.message || r.status).slice(0, 200);
    if (r.status === 401 || r.status === 403) return { ok: false, motivo: "ia", texto: "a chave não foi aceita" };
    if (r.status === 413 || /too large|tokens/i.test(ultimo)) return { ok: false, motivo: "ia", texto: "o documento passou do limite grátis" };
    if (r.status === 429) return { ok: false, motivo: "ia", texto: "limite grátis do dia atingido" };
    if (![404, 500, 502, 503, 504].includes(r.status) && !/model/i.test(ultimo)) break;
  }
  return { ok: false, motivo: "ia", texto: "não respondeu: " + ultimo };
}

async function gemini(chave: string, modelo: string, partes: unknown[], ms: number, pensar = false, contrato = false) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": chave },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: contrato ? INSTRUCAO_CONTRATO : INSTRUCAO }] },
      contents: [{ role: "user", parts: partes }],
      // Sem "raciocínio" longo: com o edital inteiro ele passava de 1 minuto (o 2º teste do dono deu tempo esgotado).
      generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: contrato ? ESQUEMA_CONTRATO : ESQUEMA, ...(pensar ? {} : pensarCfg(modelo, 0)) },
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
    if (b.acao === "status") return resp({ ok: true, chave: !!chave, gpt: !!Deno.env.get("GITHUB_MODELS_TOKEN"), mistral: !!Deno.env.get("MISTRAL_API_KEY") });
    if (PECAS[b.acao]) {
      if (!chave) return resp({ ok: false, motivo: "sem_chave" });
      const base = (Array.isArray(b.base_legal) ? b.base_legal.slice(0, 40) : []).map((x: { id?: string; ref?: string; resumo?: string }) => `- id "${String(x?.id || "").slice(0, 30)}": ${String(x?.ref || "").slice(0, 120)} — ${String(x?.resumo || "").slice(0, 600)}`).join("\n");
      const partes: unknown[] = [];
      const add = (t: string) => { if (t) partes.push({ text: t }); };
      if (b.acao === "redigir") {
        const corpo = String(b.corpo || "").slice(0, 60000); if (corpo.length < 50) return resp({ ok: false, motivo: "corpo vazio" });
        add(`TIPO DA PEÇA: ${String(b.tipo || "").slice(0, 40)}\n\nCORPO:\n${corpo}`);
      } else {
        add(blocoDocs("EDITAL", b.edital, 1_800_000));
        if (b.acao === "recurso") add(blocoDocs("DOCUMENTOS DO CONCORRENTE", b.concorrente, 1_200_000));
        if (b.acao === "contrarrazoes") add(blocoDocs("RECURSO DA CONCORRENTE", b.recurso, 600_000));
        if (b.acao === "equivalencia") { add("ITEM DO EDITAL:\n" + String(b.item || "").slice(0, 6000)); add(blocoDocs("FICHA DA MARCA DE REFERÊNCIA", b.referencia, 300_000)); add(blocoDocs("FICHA DO NOSSO PRODUTO", b.nosso, 300_000)); }
        if (b.acao === "atende") {
          // Só nome, marca e unidade dos candidatos (o que já está no site); a tela manda no máximo 40 itens por vez.
          const its = (Array.isArray(b.itens) ? b.itens.slice(0, 40) : []).map((i: { item?: unknown; descricao?: unknown; unidade?: unknown; candidatos?: unknown[] }) => ({
            item: String(i?.item ?? "").slice(0, 20), descricao: String(i?.descricao ?? "").slice(0, 1500), unidade: String(i?.unidade ?? "").slice(0, 40),
            candidatos: (Array.isArray(i?.candidatos) ? i.candidatos.slice(0, 8) : []).map((c) => { const x = c as Record<string, unknown>; return { codigo: String(x?.codigo ?? "").slice(0, 20), descricao: String(x?.descricao ?? "").slice(0, 200), marca: String(x?.marca ?? "").slice(0, 60), unidade: String(x?.unidade ?? "").slice(0, 20) }; }),
          }));
          if (its.length) add("ITENS DO EDITAL COM OS NOSSOS PRODUTOS CANDIDATOS (JSON):\n" + JSON.stringify(its));
        }
        if (b.contexto) add("CONTEXTO (dados públicos do processo):\n" + String(b.contexto).slice(0, 8000));
        if (!partes.length) return resp({ ok: false, motivo: "faltam os documentos" });
      }
      if (base) add("BASE LEGAL (cite só por estes ids):\n" + base);
      const g = await geminiPeca(chave, b.acao, partes);
      return resp(g.ok ? { ok: true, ...(g.r as Record<string, unknown>), modelo: g.modelo } : g);
    }
    if (b.acao === "contrato" && (b.ia === "gpt" || b.ia === "mistral")) {
      const k = Deno.env.get(b.ia === "gpt" ? "GITHUB_MODELS_TOKEN" : "MISTRAL_API_KEY"); if (!k) return resp({ ok: false, motivo: "sem_chave" });
      const imagens = (Array.isArray(b.imagens) ? b.imagens : []).filter((u: unknown) => /^data:image\/(jpeg|png);base64,/.test(String(u))).slice(0, 8) as string[];
      if (!imagens.length) return resp({ ok: false, motivo: "ia", texto: "sem as páginas" });
      if (imagens.reduce((t, u) => t + u.length, 0) > 12_000_000) return resp({ ok: false, motivo: "ia", texto: "páginas grandes demais" });
      const nome = String(b.nome || "Contrato").slice(0, 120);
      const g = b.ia === "gpt"
        ? await chatContrato("https://models.github.ai/inference/chat/completions", k, [...new Set([Deno.env.get("GITHUB_MODELS_MODELO"), "openai/gpt-4.1", "openai/gpt-4o"].filter(Boolean) as string[])], imagens, nome)
        : await chatContrato("https://api.mistral.ai/v1/chat/completions", k, [...new Set([Deno.env.get("MISTRAL_MODELO"), "mistral-medium-latest", "pixtral-large-latest"].filter(Boolean) as string[])], imagens, nome);
      if (g.ok) { const c = (g.contrato || {}) as Record<string, unknown>; return resp({ ok: true, contrato: { ...c, itens: Array.isArray(c.itens) ? (c.itens as unknown[]).slice(0, 500) : [] }, modelo: g.modelo }); }
      return resp(g);
    }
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
    const mg = await modelosGemini(chave), modelos = contrato && b.ia === "gemini-pro" ? mg.pro : [...new Set([Deno.env.get("GEMINI_MODELO"), ...mg.flash].filter(Boolean) as string[])];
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
