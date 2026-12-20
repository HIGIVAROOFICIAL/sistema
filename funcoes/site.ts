// Função "site" (Supabase Edge Function, sem login), lote 7 de melhorias (pedido do dono, 20/12/2026). Liga o site
// higivarooficial.github.io ao sistema:
//   GET  ?f=precos  → (quando liberado) preço de VAREJO e se tem estoque de cada produto ativo, pelo código (o site mostra só o varejo, decisão do dono).
//   GET  ?f=google  → feed de produtos do Google Merchant Center (listagens gratuitas do Google Shopping, item 135): os produtos do
//                     site (produtos.json, com foto) que estão ativos e com preço no sistema. O preço é o mesmo que o site mostra.
//   POST { acao: "pedido", nome, fone, email, doc, cidade, obs, itens: [{ c: código, q: quantidade }], site: "" }
//                   → pedido de orçamento feito no site (item 67): vira orçamento em rascunho (origem "site") pela função
//                     public.pedido_site, que também avisa no celular. O campo "site" é uma armadilha para robôs: tem de vir vazio.
// O IP nunca é guardado: só um resumo (SHA-256 com o dia) para limitar 3 pedidos por hora.
import { createClient } from "jsr:@supabase/supabase-js@2";

const SITE = "https://higivarooficial.github.io";
// Preço no site e feed do Google: SEGURADOS pelo dono em 20/12/2026. Enquanto false, ?f=precos só diz quais produtos dá para pedir
// (sem preço) e o feed do Google fica desligado. Para liberar: troque para true e publique (com o ok do dono).
const PRECOS_LIBERADOS = false;
const adm = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const corsGet = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "content-type" };
const corsPost = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "content-type" };
const json = (b: unknown, s = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...corsPost, "Content-Type": "application/json; charset=utf-8", ...extra } });

type Prod = { code: string | number; price: number; stock: number | null; ean: string | null };
type ProdSite = { c: string; n: string; m?: string; e?: string; k?: string; f?: number };

async function produtosSistema(): Promise<Map<string, Prod>> {
  const a = adm(), mapa = new Map<string, Prod>();
  for (let de = 0; de < 20000; de += 1000) {
    const { data, error } = await a.from("products").select("code,price,stock,ean").eq("active", true).gt("price", 0).range(de, de + 999);
    if (error) throw new Error(error.message);
    for (const p of (data || []) as Prod[]) mapa.set(String(p.code), p);
    if (!data || data.length < 1000) break;
  }
  return mapa;
}

let cacheSite: { em: number; lista: ProdSite[] } | null = null;
async function produtosSite(): Promise<ProdSite[]> {
  if (cacheSite && Date.now() - cacheSite.em < 3600e3) return cacheSite.lista;
  const r = await fetch(`${SITE}/produtos.json`, { headers: { "User-Agent": "HIGIVARO-sistema" } });
  if (!r.ok) throw new Error("não li o produtos.json do site");
  const lista = await r.json() as ProdSite[];
  cacheSite = { em: Date.now(), lista };
  return lista;
}

const xml = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]!));
function gtinValido(v: string | null) {
  const d = String(v || "").replace(/\D/g, "");
  if (![8, 12, 13, 14].includes(d.length) || /^0+$/.test(d)) return null;
  const ns = d.split("").map(Number), chk = ns.pop()!;
  const soma = ns.reverse().reduce((s, n, i) => s + n * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (soma % 10)) % 10 === chk ? d : null;
}

async function precos() {
  const m = await produtosSistema(), itens: Record<string, [number | null, number]> = {};
  for (const [c, p] of m) itens[c] = [PRECOS_LIBERADOS ? Number(p.price) : null, Number(p.stock) > 0 ? 1 : 0];
  return json({ gerado: new Date().toISOString(), itens }, 200, { ...corsGet, "Cache-Control": "public, max-age=900" });
}

async function google() {
  if (!PRECOS_LIBERADOS) return new Response("feed desligado: os preços do site ainda não foram liberados", { status: 503, headers: { ...corsGet, "Content-Type": "text/plain; charset=utf-8" } });
  const [m, lista] = await Promise.all([produtosSistema(), produtosSite()]);
  const itens = lista.filter((s) => s.f && m.has(String(s.c))).map((s) => {
    const p = m.get(String(s.c))!, gtin = gtinValido(p.ean);
    const titulo = s.m && !s.n.toLowerCase().includes(s.m.toLowerCase()) ? `${s.n} ${s.m}` : s.n;
    const desc = `${s.n}${s.m ? ", marca " + s.m : ""}${s.e ? " (" + s.e.toLowerCase() + ")" : ""}. ${s.k ? s.k + ". " : ""}` +
      "HIGIVARO, distribuidora de produtos de limpeza e higiene em Barreiras-BA. Atacado a partir de 6 unidades do item.";
    return `<item><g:id>${xml(s.c)}</g:id><g:title>${xml(titulo.slice(0, 150))}</g:title><g:description>${xml(desc)}</g:description>` +
      `<g:link>${SITE}/produto.html?c=${encodeURIComponent(s.c)}</g:link><g:image_link>${SITE}/img/p/${encodeURIComponent(s.c)}.jpg</g:image_link>` +
      `<g:availability>${Number(p.stock) > 0 ? "in_stock" : "out_of_stock"}</g:availability><g:price>${Number(p.price).toFixed(2)} BRL</g:price>` +
      `<g:condition>new</g:condition>${s.m ? `<g:brand>${xml(s.m)}</g:brand>` : ""}${gtin ? `<g:gtin>${gtin}</g:gtin>` : "<g:identifier_exists>no</g:identifier_exists>"}` +
      `${s.k ? `<g:product_type>${xml(s.k)}</g:product_type>` : ""}</item>`;
  });
  const corpo = `<?xml version="1.0" encoding="UTF-8"?>\n<rss xmlns:g="http://base.google.com/ns/1.0" version="2.0"><channel>` +
    `<title>HIGIVARO - produtos de limpeza e higiene</title><link>${SITE}/</link><description>Catálogo da HIGIVARO (Barreiras-BA) com preço de varejo.</description>\n` +
    itens.join("\n") + `\n</channel></rss>\n`;
  return new Response(corpo, { headers: { ...corsGet, "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}

async function resumoIp(req: Request) {
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || req.headers.get("cf-connecting-ip") || "";
  if (!ip) return "";
  const dia = new Date().toISOString().slice(0, 10);
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${ip}|${dia}|higivaro-site`));
  return Array.from(new Uint8Array(h)).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function pedido(req: Request, b: Record<string, unknown>) {
  if (req.headers.get("origin") !== SITE) return json({ ok: false, erro: "origem não permitida" }, 403);
  if (String(b.site || "").trim()) return json({ ok: true, numero: null }); // robô: finge que deu certo e não grava
  const itens = Array.isArray(b.itens) ? (b.itens as { c: unknown; q: unknown }[]).slice(0, 101).map((x) => ({ c: String(x?.c ?? "").slice(0, 20), q: Math.trunc(Number(x?.q)) })) : [];
  const p = { ip: await resumoIp(req), nome: String(b.nome || "").slice(0, 120), fone: String(b.fone || "").slice(0, 30), email: String(b.email || "").slice(0, 120),
    doc: String(b.doc || "").slice(0, 30), cidade: String(b.cidade || "").slice(0, 80), obs: String(b.obs || "").slice(0, 600), itens };
  const { data, error } = await adm().rpc("pedido_site", { p });
  if (error) {
    const m = String(error.message || "");
    return json({ ok: false, erro: /informe|inválid|vazia|passou|disponível|muitos|não foi possível/.test(m) ? m : "não foi possível enviar agora; chame no WhatsApp" }, 400);
  }
  return json({ ok: true, numero: (data as { numero?: string })?.numero || null });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: req.headers.get("origin") === SITE ? corsPost : corsGet });
  try {
    if (req.method === "GET") {
      const f = new URL(req.url).searchParams.get("f");
      if (f === "precos") return await precos();
      if (f === "google") return await google();
      return json({ ok: false, erro: "use f=precos ou f=google" }, 400, corsGet);
    }
    if (req.method === "POST") {
      const b = await req.json().catch(() => ({})) as Record<string, unknown>;
      if (b.acao === "pedido") return await pedido(req, b);
      return json({ ok: false, erro: "ação desconhecida" }, 400);
    }
    return json({ ok: false, erro: "método não permitido" }, 405);
  } catch (e) {
    return json({ ok: false, erro: "falha: " + (e as Error).message }, 500);
  }
});
