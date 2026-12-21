// Supabase Edge Function: instagram — publica no @higivaro_ pela API oficial do Instagram, só com o ok do administrador
// (pedido do dono, 17 e 19/12/2026; script 86). verify_jwt desligado: cada ação confere quem chamou.
//
// Ações:
// - receber / pronto: chamadas pelo GitHub do repositório do Marketing (HIGIVAROOFICIAL/higivaro-marketing, ramo main), com o
//   login OIDC do próprio GitHub no cabeçalho x-github-oidc (sem chave guardada). "receber" registra o post e devolve
//   endereços assinados para subir as artes; "pronto" confere os arquivos e manda "📣 Post pronto para aprovar" ao administrador.
// - publicar / andamento / recusar / manual / teste: chamadas pela tela, só administrador.
// - rotina: pg_cron a cada 30 min (termina Reels em processamento, lembra uma vez do post parado, renova a chave, limpa arquivos).
// Segredos: IG_TOKEN (chave do Instagram gerada pelo dono no painel da Meta, "API do Instagram com login do Instagram") e
// VAPID_KEYS (avisos no celular). A chave renovada fica em public.instagram_conta (fechada para a tela).
// Desde 20/12/2026 também aceita a chave do "Login unificado" (apps novos da Meta): chave de usuário do sistema do portfólio
// empresarial (começa com EAA, não vence), usada em graph.facebook.com. A conta é achada pelas páginas ligadas ou pelo segredo
// opcional IG_USER_ID (o ID da conta do Instagram, que aparece nas configurações do portfólio; não é senha).
import { createClient } from "jsr:@supabase/supabase-js@2.120.1";
import * as webpush from "jsr:@negrel/webpush@0.5";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";

const SITE = "https://higivarooficial.github.io/sistema/";
const GRAPH = "https://graph.instagram.com/v25.0", GRAPH_FB = "https://graph.facebook.com/v25.0";
const ehFB = (token: string) => /^EAA/.test(token); // chave do Login unificado / Login do Facebook
const REPO = "higivarooficial/higivaro-marketing";
const BUCKET = "instagram";
const cors = {
  "Access-Control-Allow-Origin": "https://higivarooficial.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const adm = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
type Adm = ReturnType<typeof adm>;
// deno-lint-ignore no-explicit-any
type Post = any;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const curto = (s: unknown, n = 60) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
const horaBA = () => Number(new Date().toLocaleString("sv-SE", { timeZone: "America/Bahia" }).slice(11, 13));
const NOME_FORMATO: Record<string, string> = { post: "Post único", carrossel: "Carrossel", stories: "Stories", reels: "Reels" };

// ---------- login do GitHub (OIDC) ----------
const JWKS = createRemoteJWKSet(new URL("https://token.actions.githubusercontent.com/.well-known/jwks"));
async function doGitHub(req: Request) {
  const t = req.headers.get("x-github-oidc") || "";
  if (!t) throw new Error("sem login do GitHub");
  const { payload } = await jwtVerify(t, JWKS, { issuer: "https://token.actions.githubusercontent.com", audience: "higivaro-sistema" });
  if (String(payload.repository || "").toLowerCase() !== REPO || payload.ref !== "refs/heads/main") throw new Error("origem não autorizada");
}

// ---------- avisos no celular (só administrador) ----------
async function avisarAdmins(a: Adm, av: { titulo: string; corpo: string; url: string; tag: string; imagem?: string }) {
  const k = Deno.env.get("VAPID_KEYS");
  if (!k) return 0;
  const srv = await webpush.ApplicationServer.new({ contactInformation: SITE, vapidKeys: await webpush.importVapidKeys(JSON.parse(k), { extractable: false }) });
  const { data: perfis } = await a.from("profiles").select("id").eq("role", "admin").eq("active", true).eq("access_status", "liberado");
  const ids = (perfis || []).map((p: { id: string }) => p.id);
  if (!ids.length) return 0;
  const { data: insc } = await a.from("push_inscricoes").select("id,endpoint,p256dh,auth,falhas").in("user_id", ids);
  let n = 0;
  const vistos = new Set<string>();
  for (const s of insc || []) {
    if (vistos.has(s.endpoint)) continue;
    vistos.add(s.endpoint);
    try {
      await srv.subscribe({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }).pushTextMessage(JSON.stringify({ ...av, prio: "alta" }), { urgency: webpush.Urgency.High, ttl: 12 * 3600 });
      n++;
      await a.from("push_inscricoes").update({ usada_em: new Date().toISOString(), falhas: 0 }).eq("id", s.id);
    } catch (e) {
      const st = (e as { response?: Response }).response?.status;
      if (st === 404 || st === 410 || s.falhas >= 20) await a.from("push_inscricoes").delete().eq("id", s.id);
      else await a.from("push_inscricoes").update({ falhas: s.falhas + 1 }).eq("id", s.id);
    }
  }
  return n;
}

// ---------- chave do Instagram ----------
async function sha(t: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))).map((b) => b.toString(16).padStart(2, "0")).join("");
}
// A chave colada pode vir com aspas, "Bearer", "IG_TOKEN=", espaço ou quebra de linha, ou dentro de um link (access_token=...).
const limparChave = (v: string) => { let t = v.trim().replace(/^IG_TOKEN\s*=\s*/i, "").replace(/^["'`]+|["'`]+$/g, "").replace(/^bearer\s+/i, "");
  const m = t.match(/access_token=([^&#\s]+)/); if (m) t = decodeURIComponent(m[1]); return t.replace(/\s+/g, ""); };
// Tipo da chave sem mostrar a chave (só o começo, que é igual para todas do mesmo tipo).
const tipoChave = (t: string) => /^EAA/.test(t) ? "Login unificado / Facebook (começa com EAA)" : /^IG/.test(t) ? "Login do Instagram (começa com IG)" : `não reconhecido (${t.length} caracteres)`;
type Conta = { token: string; user_id: string; usuario: string; expira_em: string | null };
async function conta(a: Adm, renovar = false): Promise<Conta> {
  const env = limparChave(Deno.env.get("IG_TOKEN") || "");
  if (!env) throw new Error("sem_chave");
  const origem = await sha(env);
  const { data: c } = await a.from("instagram_conta").select("*").eq("id", 1).maybeSingle();
  let token = c?.token && c.origem === origem ? c.token : env;
  let renovado = c?.origem === origem ? c?.renovado_em : null, expira = c?.origem === origem ? c?.expira_em : null;
  // Renova a cada 7 dias (a chave longa vale 60 dias e só pode ser renovada depois de 24 horas).
  if (renovar && !ehFB(token) && (!renovado || Date.now() - Date.parse(renovado) > 7 * 864e5)) {
    const r = await fetch(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`);
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.access_token) {
      token = j.access_token; renovado = new Date().toISOString();
      expira = j.expires_in ? new Date(Date.now() + Number(j.expires_in) * 1000).toISOString() : null;
    } else renovado = new Date(Date.now() - 6 * 864e5).toISOString(); // não deu (chave com menos de 24 h?): tenta de novo amanhã
  }
  let user_id = c?.origem === origem ? c?.user_id : null, usuario = c?.origem === origem ? c?.usuario : null;
  if (!user_id && ehFB(token)) {
    const fixo = (Deno.env.get("IG_USER_ID") || "").replace(/\D/g, "");
    if (fixo) { const u = await graph(token, fixo, { fields: "id,username" }); user_id = String(u.id); usuario = u.username || null; }
    else {
      const pgs = await graph(token, "me/accounts", { fields: "instagram_business_account{id,username}", limit: "50" }).catch(() => ({ data: [] }));
      const ig = (pgs.data || []).map((p: { instagram_business_account?: { id: string; username?: string } }) => p.instagram_business_account).find(Boolean);
      if (!ig) throw new Error("A chave é do Login unificado, mas não achei a conta do Instagram: dê acesso à @higivaro_ ao usuário do sistema ou guarde o ID da conta no segredo IG_USER_ID.");
      user_id = String(ig.id); usuario = ig.username || null;
    }
  } else if (!user_id) {
    const me = await graph(token, "me", { fields: "user_id,username" });
    user_id = String(me.user_id || me.id); usuario = me.username || null;
  }
  if (token !== c?.token || user_id !== c?.user_id || origem !== c?.origem || renovado !== c?.renovado_em) {
    await a.from("instagram_conta").upsert({ id: 1, token, origem, renovado_em: renovado || new Date().toISOString(), expira_em: expira, user_id, usuario, atualizado_em: new Date().toISOString() });
  }
  return { token, user_id, usuario: usuario || "", expira_em: expira };
}

// ---------- API do Instagram ----------
async function graph(token: string, caminho: string, params: Record<string, string> = {}, metodo: "GET" | "POST" = "GET") {
  const url = new URL(`${ehFB(token) ? GRAPH_FB : GRAPH}/${caminho}`);
  const init: RequestInit = { method: metodo };
  if (metodo === "GET") { for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v); url.searchParams.set("access_token", token); }
  else init.body = new URLSearchParams({ ...params, access_token: token });
  const r = await fetch(url, init);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const e = j.error || {};
    const msg = e.error_user_msg || e.message || `HTTP ${r.status}`;
    throw new Error(e.code === 190 ? `A chave do Instagram venceu ou foi cancelada: gere uma nova no painel da Meta (${msg})` : `Instagram: ${msg}`);
  }
  return j;
}

// ---------- publicação (passo a passo, retomável) ----------
// andamento = { filhos: [ids], principal: id, stories: [{c, m}], publicado: mediaId }
async function travar(a: Adm, id: string, ms: number) {
  const agora = new Date().toISOString();
  const { data } = await a.from("instagram_posts").update({ trabalhando_ate: new Date(Date.now() + ms + 15e3).toISOString() })
    .eq("id", id).eq("status", "publicando").or(`trabalhando_ate.is.null,trabalhando_ate.lt.${agora}`).select("*").maybeSingle();
  return data as Post | null;
}
async function pronto(c: Conta, cid: string) {
  const s = await graph(c.token, cid, { fields: "status_code,status" });
  if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new Error(`Instagram recusou o arquivo: ${s.status || s.status_code}`);
  return s.status_code === "FINISHED" || s.status_code === "PUBLISHED";
}
async function avancar(a: Adm, id: string, prazoMs: number) {
  const fim = Date.now() + prazoMs;
  const p = await travar(a, id, prazoMs);
  if (!p) return;
  const and = p.andamento || {};
  const salvar = (extra: Record<string, unknown> = {}) => a.from("instagram_posts").update({ andamento: and, ...extra }).eq("id", id);
  try {
    const c = await conta(a);
    const midias = (p.midias || []) as { url: string; tipo: string }[];
    const legenda = String(p.legenda || "").slice(0, 2200);
    if (p.formato === "stories") {
      and.stories ||= [];
      for (let i = 0; i < midias.length; i++) {
        const st = and.stories[i] ||= {};
        if (st.m) continue;
        if (!st.c) { st.c = (await graph(c.token, `${c.user_id}/media`, { media_type: "STORIES", [midias[i].tipo === "video" ? "video_url" : "image_url"]: midias[i].url }, "POST")).id; await salvar(); }
        while (!(await pronto(c, st.c))) { if (Date.now() > fim) return; await espera(3000); }
        st.m = (await graph(c.token, `${c.user_id}/media_publish`, { creation_id: st.c }, "POST")).id;
        await salvar();
      }
      await a.from("instagram_posts").update({ status: "publicado", publicado_em: new Date().toISOString(), ig_ids: and.stories.map((s: { m: string }) => s.m), link: c.usuario ? `https://www.instagram.com/stories/${c.usuario}/` : null, erro: null, trabalhando_ate: null }).eq("id", id);
      return;
    }
    if (!and.principal) {
      if (p.formato === "carrossel") {
        if (midias.length > 10) throw new Error("O Instagram aceita no máximo 10 imagens no carrossel.");
        and.filhos ||= [];
        for (let i = and.filhos.length; i < midias.length; i++) {
          and.filhos.push((await graph(c.token, `${c.user_id}/media`, { is_carousel_item: "true", [midias[i].tipo === "video" ? "video_url" : "image_url"]: midias[i].url, ...(midias[i].tipo === "video" ? { media_type: "VIDEO" } : {}) }, "POST")).id);
          await salvar();
        }
        for (const f of and.filhos) while (!(await pronto(c, f))) { if (Date.now() > fim) return; await espera(3000); }
        and.principal = (await graph(c.token, `${c.user_id}/media`, { media_type: "CAROUSEL", children: and.filhos.join(","), caption: legenda }, "POST")).id;
      } else if (p.formato === "reels") {
        const v = midias.find((m) => m.tipo === "video");
        if (!v) throw new Error("O Reels chegou sem o vídeo.");
        and.principal = (await graph(c.token, `${c.user_id}/media`, { media_type: "REELS", video_url: v.url, caption: legenda, share_to_feed: "true", ...(p.capa ? { cover_url: p.capa } : {}) }, "POST")).id;
      } else {
        and.principal = (await graph(c.token, `${c.user_id}/media`, { image_url: midias[0].url, caption: legenda }, "POST")).id;
      }
      await salvar();
    }
    if (!and.publicado) {
      while (!(await pronto(c, and.principal))) { if (Date.now() > fim) return; await espera(4000); }
      and.publicado = (await graph(c.token, `${c.user_id}/media_publish`, { creation_id: and.principal }, "POST")).id;
      await salvar();
    }
    let link: string | null = null;
    try { link = (await graph(c.token, and.publicado, { fields: "permalink" })).permalink || null; } catch { /* sem link, segue */ }
    await a.from("instagram_posts").update({ status: "publicado", publicado_em: new Date().toISOString(), ig_ids: [and.publicado], link, erro: null, trabalhando_ate: null }).eq("id", id);
  } catch (e) {
    const msg = (e as Error).message === "sem_chave" ? "Falta a chave do Instagram (segredo IG_TOKEN no Supabase)." : (e as Error).message;
    // Erro antes de publicar: volta a poder tentar de novo. O que já foi publicado (story) fica registrado no andamento.
    await a.from("instagram_posts").update({ status: "erro", erro: msg, andamento: and, trabalhando_ate: null }).eq("id", id);
  } finally {
    await a.from("instagram_posts").update({ trabalhando_ate: null }).eq("id", id).eq("status", "publicando");
  }
}

// ---------- ações do GitHub ----------
const NOME_OK = /^[\w.-]{1,60}$/;
async function receber(b: Post) {
  const a = adm();
  const pasta = String(b.pasta || "").trim();
  if (!pasta || pasta.length > 200) return resp({ ok: false, motivo: "pasta inválida" }, 400);
  if (!NOME_FORMATO[b.formato]) return resp({ ok: false, motivo: "formato inválido" }, 400);
  const arqs = Array.isArray(b.arquivos) ? b.arquivos : [];
  if (!arqs.length || arqs.length > 20 || arqs.some((x: Post) => !NOME_OK.test(String(x?.nome || "")) || !["imagem", "video", "capa"].includes(x?.tipo))) return resp({ ok: false, motivo: "arquivos inválidos" }, 400);
  const { data: velho } = await a.from("instagram_posts").select("id,status").eq("pasta", pasta).maybeSingle();
  if (velho && ["publicando", "publicado", "manual"].includes(velho.status)) return resp({ ok: true, ignorado: true, motivo: `já ${velho.status}` });
  if (velho) await apagarArquivos(a, velho.id);
  const dados = { pasta, formato: b.formato, legenda: String(b.legenda || "").slice(0, 5000), midias: [], capa: null, status: "enviando", motivo: null, erro: null, andamento: null, ig_ids: null, link: null,
    decidido_por: null, decidido_em: null, avisado_em: null, lembrado_em: null, arquivos_apagados: false, criado_em: new Date().toISOString() };
  const { data: p, error } = velho ? await a.from("instagram_posts").update(dados).eq("id", velho.id).select("id").single() : await a.from("instagram_posts").insert(dados).select("id").single();
  if (error) throw new Error(error.message);
  const midias = [], envios = [];
  let capa: string | null = null;
  for (const x of arqs) {
    const caminho = `${p.id}/${x.nome}`;
    const { data: s, error: e2 } = await a.storage.from(BUCKET).createSignedUploadUrl(caminho, { upsert: true });
    if (e2) throw new Error(e2.message);
    const url = a.storage.from(BUCKET).getPublicUrl(caminho).data.publicUrl;
    envios.push({ nome: x.nome, url: s.signedUrl });
    if (x.tipo === "capa") capa = url;
    else midias.push({ nome: x.nome, url, tipo: x.tipo, figurinha: !!x.figurinha, obs: curto(x.obs, 200) || null });
  }
  await a.from("instagram_posts").update({ midias, capa }).eq("id", p.id);
  return resp({ ok: true, id: p.id, envios });
}
async function prontoGitHub(b: Post) {
  const a = adm();
  const { data: p } = await a.from("instagram_posts").select("*").eq("id", String(b.id || "")).maybeSingle();
  if (!p || p.status !== "enviando") return resp({ ok: false, motivo: "post não está esperando arquivos" }, 400);
  const { data: lista } = await a.storage.from(BUCKET).list(p.id, { limit: 100 });
  const tem = new Set((lista || []).map((f: { name: string }) => f.name));
  const faltam = [...p.midias.map((m: Post) => m.nome), ...(p.capa ? [p.capa.split("/").pop()] : [])].filter((n) => !tem.has(n));
  if (faltam.length) return resp({ ok: false, motivo: "faltam arquivos: " + faltam.join(", ") }, 400);
  await a.from("instagram_posts").update({ status: "pendente", avisado_em: new Date().toISOString() }).eq("id", p.id);
  const fig = p.formato === "stories" && p.midias.some((m: Post) => m.figurinha);
  const enviados = await avisarAdmins(a, {
    titulo: fig ? "📣 Stories pronto (tem figurinha)" : "📣 Post pronto para aprovar",
    corpo: `${NOME_FORMATO[p.formato]}${p.formato === "carrossel" ? ` (${p.midias.length} imagens)` : p.formato === "stories" ? ` (${p.midias.length} telas)` : ""}: ${curto(p.legenda || p.pasta.replace(/^.*? - .*? - /, ""), 90)}`,
    url: `${SITE}#/instagram/${p.id}`, tag: `ig-${p.id.slice(0, 8)}`, imagem: p.capa || p.midias.find((m: Post) => m.tipo === "imagem")?.url,
  });
  return resp({ ok: true, enviados });
}

// ---------- ações da tela ----------
async function publicar(a: Adm, uid: string, b: Post) {
  const { data: p } = await a.from("instagram_posts").select("*").eq("id", String(b.id || "")).maybeSingle();
  if (!p) return resp({ ok: false, motivo: "post não encontrado" }, 404);
  if (p.formato === "carrossel" && p.midias.length > 10) return resp({ ok: false, motivo: `O carrossel tem ${p.midias.length} imagens e o Instagram aceita 10. Publique pelo app ou recuse.` });
  if (p.formato === "stories" && p.midias.some((m: Post) => m.figurinha) && !b.semFigurinha) return resp({ ok: false, motivo: "Este Stories tem figurinha: escolha publicar sem as figurinhas ou postar pelo app." });
  if (p.arquivos_apagados) return resp({ ok: false, motivo: "Os arquivos deste post já foram apagados." });
  // Nova tentativa depois de erro: refaz os contêineres; nos Stories, as telas já publicadas não sobem de novo.
  const and = p.formato === "stories" && p.andamento?.stories ? { stories: p.andamento.stories.map((s: Post) => (s?.m ? s : {})) } : null;
  const { data: t } = await a.from("instagram_posts").update({ status: "publicando", decidido_por: uid, decidido_em: new Date().toISOString(), erro: null, andamento: and })
    .eq("id", p.id).in("status", ["pendente", "erro", "expirado"]).select("id").maybeSingle();
  if (!t) return resp({ ok: false, motivo: `Este post está como "${p.status}".` });
  await avancar(a, p.id, 100e3);
  const { data: d } = await a.from("instagram_posts").select("status,erro,link").eq("id", p.id).single();
  return resp({ ok: d?.status !== "erro", ...d });
}
async function decidir(a: Adm, uid: string, b: Post, status: "recusado" | "manual") {
  const { data } = await a.from("instagram_posts").update({ status, motivo: status === "recusado" ? curto(b.motivo, 500) || null : null, decidido_por: uid, decidido_em: new Date().toISOString() })
    .eq("id", String(b.id || "")).in("status", ["pendente", "erro", "expirado"]).select("id").maybeSingle();
  return resp(data ? { ok: true } : { ok: false, motivo: "Este post não está esperando decisão." });
}
async function teste(a: Adm) {
  try {
    const c = await conta(a);
    const me = ehFB(c.token) ? await graph(c.token, c.user_id, { fields: "username,media_count" }) : await graph(c.token, "me", { fields: "username,account_type,media_count" });
    return resp({ ok: true, usuario: me.username, tipo: me.account_type, posts: me.media_count, expira_em: c.expira_em });
  } catch (e) {
    const m = (e as Error).message;
    const k = limparChave(Deno.env.get("IG_TOKEN") || "");
    return resp({ ok: false, motivo: m === "sem_chave" ? "sem_chave" : `${m} · chave cadastrada: ${tipoChave(k)}` });
  }
}

// ---------- rotina (pg_cron) ----------
async function apagarArquivos(a: Adm, id: string) {
  const { data: lista } = await a.storage.from(BUCKET).list(id, { limit: 100 });
  if (lista?.length) await a.storage.from(BUCKET).remove(lista.map((f: { name: string }) => `${id}/${f.name}`));
}
async function rotina() {
  const a = adm(), log: Record<string, unknown> = {};
  const { data: andando } = await a.from("instagram_posts").select("id").eq("status", "publicando");
  for (const p of andando || []) await avancar(a, p.id, 40e3);
  log.publicando = andando?.length || 0;
  // Lembra uma vez, 4 horas depois do aviso, entre 8h e 21h.
  const h = horaBA();
  if (h >= 8 && h < 21) {
    const { data: parados } = await a.from("instagram_posts").select("id,formato,legenda,pasta,midias,capa").eq("status", "pendente").is("lembrado_em", null).lt("avisado_em", new Date(Date.now() - 4 * 3600e3).toISOString());
    for (const p of parados || []) {
      await avisarAdmins(a, { titulo: "⏰ Post esperando o seu ok", corpo: `${NOME_FORMATO[p.formato]}: ${curto(p.legenda || p.pasta, 90)}`, url: `${SITE}#/instagram/${p.id}`, tag: `ig-${p.id.slice(0, 8)}`, imagem: p.capa || p.midias?.[0]?.url });
      await a.from("instagram_posts").update({ lembrado_em: new Date().toISOString() }).eq("id", p.id);
    }
    log.lembretes = parados?.length || 0;
  }
  // Post parado há 3 dias sai da fila; envio que não terminou em 2 horas é descartado.
  await a.from("instagram_posts").update({ status: "expirado" }).eq("status", "pendente").lt("avisado_em", new Date(Date.now() - 3 * 864e5).toISOString());
  const { data: travados } = await a.from("instagram_posts").select("id").eq("status", "enviando").lt("criado_em", new Date(Date.now() - 2 * 3600e3).toISOString());
  for (const p of travados || []) { await apagarArquivos(a, p.id); await a.from("instagram_posts").delete().eq("id", p.id); }
  // Arquivos: apagados 7 dias depois da decisão (ou do recebimento, se expirou).
  const limite = new Date(Date.now() - 7 * 864e5).toISOString();
  const { data: velhos } = await a.from("instagram_posts").select("id").eq("arquivos_apagados", false).in("status", ["publicado", "recusado", "manual", "expirado", "erro"]).lt("criado_em", limite);
  for (const p of velhos || []) { await apagarArquivos(a, p.id); await a.from("instagram_posts").update({ arquivos_apagados: true }).eq("id", p.id); }
  log.limpos = velhos?.length || 0;
  try { await conta(a, true); log.chave = "ok"; } catch (e) { log.chave = (e as Error).message; }
  return resp({ ok: true, log });
}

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
    const b: Post = await req.json().catch(() => ({}));
    if (b.acao === "rotina") return (await rotinaOk(req)) ? await rotina() : semSegredo();
    if (b.acao === "receber" || b.acao === "pronto") {
      try { await doGitHub(req); } catch (e) { return resp({ ok: false, motivo: "GitHub: " + (e as Error).message }, 401); }
      return b.acao === "receber" ? await receber(b) : await prontoGitHub(b);
    }
    // daqui em diante: só o administrador logado no sistema
    const usuario = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
    const { data: u } = await usuario.auth.getUser();
    if (!u?.user) return resp({ ok: false, motivo: "faça login" }, 401);
    const { data: admin } = await usuario.rpc("eh_admin");
    if (!admin) return resp({ ok: false, motivo: "só o administrador" }, 403);
    const a = adm();
    if (b.acao === "publicar") return await publicar(a, u.user.id, b);
    if (b.acao === "andamento") {
      const { data: p } = await a.from("instagram_posts").select("id,status").eq("id", String(b.id || "")).maybeSingle();
      if (p?.status === "publicando") await avancar(a, p.id, 20e3);
      const { data: d } = await a.from("instagram_posts").select("status,erro,link").eq("id", String(b.id || "")).maybeSingle();
      return resp({ ok: true, ...d });
    }
    if (b.acao === "recusar") return await decidir(a, u.user.id, b, "recusado");
    if (b.acao === "manual") return await decidir(a, u.user.id, b, "manual");
    if (b.acao === "teste") return await teste(a);
    return resp({ ok: false, motivo: "ação desconhecida" }, 400);
  } catch (e) {
    return resp({ ok: false, motivo: String((e as Error).message || e) }, 500);
  }
});
