// Função "envio" (Supabase Edge Function), 30/11/2026: emissão de etiquetas pelo Melhor Envio.
// Ações: cotar, comprar (carrinho + pagamento com o saldo + geração da etiqueta), imprimir, rastrear, cancelar, agencias.
// Só quem tem a permissão "Emitir NF-e" (ou é administrador) pode usar. Cada compra é registrada na tabela "envios".
// Segredos: MELHOR_ENVIO_TOKEN (produção), MELHOR_ENVIO_SANDBOX_TOKEN (ambiente de testes), MELHOR_ENVIO_CONTATO (e-mail).
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "https://higivarooficial.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    // Quem está chamando: precisa estar logado e ter "Emitir NF-e".
    const usuario = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
    const { data: u } = await usuario.auth.getUser();
    if (!u?.user) return resp({ ok: false, motivo: "faça login no sistema" }, 401);
    const { data: pode } = await usuario.rpc("tem_acesso", { p_area: "emitir_nfe" });
    if (!pode) return resp({ ok: false, motivo: "sem permissão para envios (precisa de Emitir NF-e)" }, 403);
    const adm = createClient(url, svc);
    const { data: perfil } = await adm.from("profiles").select("full_name").eq("id", u.user.id).maybeSingle();

    const p = await req.json(), teste = p.teste !== false;
    const token = Deno.env.get(teste ? "MELHOR_ENVIO_SANDBOX_TOKEN" : "MELHOR_ENVIO_TOKEN");
    if (!token) return resp({ ok: false, motivo: teste ? "falta o token do ambiente de TESTES do Melhor Envio (MELHOR_ENVIO_SANDBOX_TOKEN)" : "falta o token do Melhor Envio" });
    const base = `https://${teste ? "sandbox." : ""}melhorenvio.com.br/api/v2/me`;
    const me = async (metodo: string, caminho: string, corpo?: unknown) => {
      const r = await fetch(base + caminho, { method: metodo, headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${token}`, "User-Agent": `Sistema HIGIVARO (${Deno.env.get("MELHOR_ENVIO_CONTATO") || ""})` }, body: corpo ? JSON.stringify(corpo) : undefined });
      const t = await r.text(); let j: any = null; try { j = JSON.parse(t); } catch { j = { texto: t.slice(0, 300) }; }
      if (!r.ok) throw new Error(`Melhor Envio (${r.status}): ${j?.message || ""} ${j?.errors ? JSON.stringify(j.errors).slice(0, 400) : j?.error || j?.texto || ""}`.trim());
      return j;
    };
    const amb = teste ? "teste" : "producao";

    if (p.acao === "cotar") {
      const lista = await me("POST", "/shipment/calculate", { from: { postal_code: p.de }, to: { postal_code: p.para }, volumes: p.volumes, options: { insurance_value: Number(p.valor) || 0, receipt: false, own_hand: false } });
      return resp({ ok: true, opcoes: (Array.isArray(lista) ? lista : []).filter((s: any) => !s.error).map((s: any) => ({ id: s.id, nome: `${s.company?.name || ""} ${s.name || ""}`.trim(), empresa_id: s.company?.id, valor: Number(s.custom_price ?? s.price), dias: Number(s.custom_delivery_time ?? s.delivery_time) || null })) });
    }
    if (p.acao === "agencias") {
      const ag = await me("GET", `/shipment/agencies?company=${encodeURIComponent(p.empresa_id)}&country=BR&state=${encodeURIComponent(p.uf || "BA")}&city=${encodeURIComponent(p.cidade || "Barreiras")}`);
      return resp({ ok: true, agencias: (Array.isArray(ag) ? ag : []).map((a: any) => ({ id: a.id, nome: a.name, endereco: [a.address?.address, a.address?.number, a.address?.district].filter(Boolean).join(", ") })) });
    }
    if (p.acao === "comprar") {
      // 1) carrinho  2) pagamento com o saldo  3) geração da etiqueta
      const pedido = await me("POST", "/cart", p.pedido);
      const { data: env } = await adm.from("envios").insert({ sale_id: p.sale_id || null, ambiente: amb, me_order_id: pedido.id, protocolo: pedido.protocol, servico: p.servico_nome, valor: Number(pedido.price) || null, status: "carrinho", criado_por: perfil?.full_name, criado_por_id: u.user.id, dados: { pedido: p.pedido } }).select("id").single();
      try {
        await me("POST", "/shipment/checkout", { orders: [pedido.id] });
        await adm.from("envios").update({ status: "pago" }).eq("id", env!.id);
        await me("POST", "/shipment/generate", { orders: [pedido.id] });
        const agora = new Date().toISOString();
        await adm.from("envios").update({ status: "etiqueta gerada", dados: { pedido: p.pedido, rastreio: { created_at: agora, paid_at: agora, generated_at: agora } } }).eq("id", env!.id);
      } catch (e) {
        await adm.from("envios").update({ status: "erro", erro: String((e as Error).message).slice(0, 500) }).eq("id", env!.id);
        throw e;
      }
      return resp({ ok: true, envio_id: env!.id, me_order_id: pedido.id, valor: pedido.price });
    }
    if (p.acao === "carrinho") {
      // Teste sem pagar: só coloca no carrinho do Melhor Envio (confere se os dados são aceitos). Nada é cobrado.
      const pedido = await me("POST", "/cart", p.pedido);
      const { data: env } = await adm.from("envios").insert({ sale_id: p.sale_id || null, ambiente: amb, me_order_id: pedido.id, protocolo: pedido.protocol, servico: p.servico_nome, valor: Number(pedido.price) || null, status: "carrinho (não pago)", criado_por: perfil?.full_name, criado_por_id: u.user.id, dados: { pedido: p.pedido } }).select("id").single();
      return resp({ ok: true, envio_id: env!.id, me_order_id: pedido.id, valor: pedido.price, protocolo: pedido.protocol });
    }
    const { data: e } = await adm.from("envios").select("*").eq("id", p.envio_id).maybeSingle();
    if (!e) return resp({ ok: false, motivo: "envio não encontrado" });
    if (p.acao === "remover") {
      await me("DELETE", `/cart/${encodeURIComponent(e.me_order_id)}`);
      await adm.from("envios").update({ status: "removido do carrinho", atualizado_em: new Date().toISOString() }).eq("id", e.id);
      return resp({ ok: true });
    }
    if (p.acao === "imprimir") {
      const r = await me("POST", "/shipment/print", { mode: "public", orders: [e.me_order_id] });
      await adm.from("envios").update({ etiqueta_url: r.url }).eq("id", e.id);
      return resp({ ok: true, url: r.url });
    }
    if (p.acao === "rastrear") {
      const r = await me("POST", "/shipment/tracking", { orders: [e.me_order_id] });
      const t = r?.[e.me_order_id] || {};
      // Guarda os marcos (criado, pago, gerado, postado, entregue, cancelado, expirado) para a linha do tempo.
      // Um cancelamento feito pelo sistema não é desfeito se o Melhor Envio ainda não o registrou.
      const anterior = (e.dados && e.dados.rastreio) || {};
      const marcos = { ...anterior, ...Object.fromEntries(Object.entries(t).filter(([, v]) => v !== null && v !== undefined)) };
      const status = e.status === "cancelado" ? "cancelado" : (t.status || e.status);
      const codigo = t.tracking || t.melhorenvio_tracking || e.rastreio;
      await adm.from("envios").update({ rastreio: codigo, status, dados: { ...(e.dados || {}), rastreio: marcos }, atualizado_em: new Date().toISOString() }).eq("id", e.id);
      return resp({ ok: true, rastreio: codigo || null, status, dados: marcos });
    }
    if (p.acao === "cancelar") {
      await me("POST", "/shipment/cancel", { order: { id: e.me_order_id, reason_id: 2, description: String(p.motivo || "Cancelado pelo sistema HIGIVARO").slice(0, 255) } });
      const agora = new Date().toISOString();
      await adm.from("envios").update({ status: "cancelado", atualizado_em: agora, dados: { ...(e.dados || {}), rastreio: { ...((e.dados && e.dados.rastreio) || {}), canceled_at: agora } } }).eq("id", e.id);
      return resp({ ok: true });
    }
    return resp({ ok: false, motivo: "ação desconhecida" });
  } catch (e) {
    return resp({ ok: false, motivo: String((e as Error)?.message || e) });
  }
});
