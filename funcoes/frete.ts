// Função "frete" (Supabase Edge Function), 30/11/2026: cotação online de transportadoras pelo Melhor Envio.
// Recebe CEP de origem/destino, peso (kg), volume (m³), nº de volumes e valor da mercadoria; devolve as opções com valor e prazo.
// Segredos (cadastrados pelo dono no painel do Supabase, nunca no código):
//   MELHOR_ENVIO_TOKEN   = token gerado no painel do Melhor Envio (permissão de cálculo de frete)
//   MELHOR_ENVIO_CONTATO = e-mail de contato técnico (o Melhor Envio exige no User-Agent)
// Só usuários logados e liberados no sistema usam esta função. 03/12/2026 (T.I.): a conferência agora é feita aqui
// no código, como no envio.ts; antes ela aceitava chamada de qualquer visitante com a chave pública.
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
    // Quem está chamando: precisa estar logado e com o acesso liberado pelo admin.
    const usuario = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
    const { data: u } = await usuario.auth.getUser();
    if (!u?.user) return resp({ ok: false, motivo: "faça login no sistema" }, 401);
    const { data: liberado } = await usuario.rpc("eh_liberado");
    if (!liberado) return resp({ ok: false, motivo: "acesso ainda não liberado pelo administrador" }, 403);

    const token = Deno.env.get("MELHOR_ENVIO_TOKEN"), contato = Deno.env.get("MELHOR_ENVIO_CONTATO") || "";
    if (!token) return resp({ ok: false, motivo: "cotação online ainda não configurada (falta o token do Melhor Envio)" });
    const p = await req.json();
    const de = String(p.cep_origem || "").replace(/\D/g, ""), para = String(p.cep_destino || "").replace(/\D/g, "");
    if (de.length !== 8 || para.length !== 8) return resp({ ok: false, motivo: "CEP inválido" });
    const kg = Math.max(0.3, Number(p.kg) || 1), m3 = Math.max(0.001, Number(p.m3) || kg * 0.0014), n = Math.min(50, Math.max(1, Math.round(Number(p.volumes) || Math.ceil(kg / 25))));
    // Divide a carga em volumes iguais (caixas) e calcula as medidas de cada caixa pelo volume (cubo).
    const ladoCm = Math.max(11, Math.round(Math.cbrt((m3 / n) * 1e6)));
    const sandbox = Deno.env.get("MELHOR_ENVIO_SANDBOX") === "1";
    const url = `https://${sandbox ? "sandbox." : ""}melhorenvio.com.br/api/v2/me/shipment/calculate`;
    const corpo = {
      from: { postal_code: de }, to: { postal_code: para },
      products: [{ id: "carga", width: ladoCm, height: ladoCm, length: ladoCm, weight: Math.round((kg / n) * 100) / 100, insurance_value: Math.round(((Number(p.valor) || 0) / n) * 100) / 100, quantity: n }],
      options: { receipt: false, own_hand: false },
    };
    const r = await fetch(url, { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${token}`, "User-Agent": `Sistema HIGIVARO (${contato})` }, body: JSON.stringify(corpo) });
    const txt = await r.text();
    if (!r.ok) return resp({ ok: false, motivo: `Melhor Envio respondeu ${r.status}: ${txt.slice(0, 200)}` });
    const lista = JSON.parse(txt);
    const opcoes = (Array.isArray(lista) ? lista : []).filter((s) => !s.error && Number(s.custom_price ?? s.price) > 0).map((s) => ({
      nome: `${s.company?.name || ""} ${s.name || ""}`.trim(),
      valor: Number(s.custom_price ?? s.price),
      dias: Number(s.custom_delivery_time ?? s.delivery_time) || null,
      detalhe: `cotação online (Melhor Envio) · ${n} volume(s) de ~${ladoCm} cm`,
    }));
    return resp({ ok: true, opcoes });
  } catch (e) {
    return resp({ ok: false, motivo: String((e as Error)?.message || e) });
  }
});
