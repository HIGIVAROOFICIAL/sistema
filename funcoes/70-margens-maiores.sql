-- 70 (T.I., 14/12/2026, decisão do dono: "estou achando os preços baixos demais" → opção 1): margens maiores.
--
-- Regra nova (o custo final continua custo × 1,05 de frete):
--   varejo (até 5 un.) = custo final ÷ (1 − (8% reserva + 32% lucro)) = custo final ÷ 0,60   (antes ÷ 0,67, +11,7%)
--   atacado (6+ un.)   = custo final ÷ (1 − (6% reserva + 19% lucro)) = custo final ÷ 0,75   (antes ÷ 0,82, +9,3%)
--
-- 1) Cópia dos preços de antes (para desfazer): backup_precos_20261214 e backup_lotes_precos_20261214.
-- 2) Padrões do Admin › Formação de preços: margem 32% (varejo) e 19% (atacado).
-- 3) Produtos ativos:
--    - com custo e preço pela fórmula antiga: preço recalculado pela fórmula nova;
--    - sem custo, ou com preço digitado à mão: preço atual × 0,67 ÷ 0,60 (varejo) e × 0,82 ÷ 0,75 (atacado),
--      o mesmo aumento da fórmula. Nenhum preço desce.
-- 4) Lotes com saldo: mesma regra, pelo custo do lote. O gatilho dos lotes leva o preço ao produto.
-- Orçamentos não mudam: ao abrir, a tela pergunta se atualiza o preço (SQL 35). Vendas feitas não mudam.

create table if not exists public.backup_precos_20261214 as
  select id, code, description, cost, price, price_wholesale, margin_pct, freight_pct, other_pct, pricing, now() as copiado_em
    from public.products;
alter table public.backup_precos_20261214 enable row level security; -- só o painel (service role) lê
revoke all on public.backup_precos_20261214 from anon, authenticated;

create table if not exists public.backup_lotes_precos_20261214 as
  select id, product_id, saldo, custo, preco, preco_atacado, now() as copiado_em
    from public.lotes;
alter table public.backup_lotes_precos_20261214 enable row level security;
revoke all on public.backup_lotes_precos_20261214 from anon, authenticated;

update public.company_settings
   set pricing_defaults = coalesce(pricing_defaults, '{}'::jsonb) || jsonb_build_object('custo_op', 8, 'margem', 32, 'custo_op_atac', 6, 'margem_atac', 19),
       default_margin_pct = 32
 where id = 1;

-- Produtos
with base as (
  select id, price, price_wholesale,
         case when cost > 0 then round(cost * (1 + (coalesce(freight_pct, 5) + coalesce(other_pct, 0)) / 100.0), 4) end as cf
    from public.products
   where active and price > 0
), novo as (
  select id,
         case when cf is not null and abs(price - round(cf / 0.67, 2)) <= 0.02 then round(cf / 0.60, 2)
              else round(price * 0.67 / 0.60, 2) end as pv,
         case when coalesce(price_wholesale, 0) <= 0 then price_wholesale
              when cf is not null and abs(price_wholesale - round(cf / 0.82, 2)) <= 0.02 then round(cf / 0.75, 2)
              else round(price_wholesale * 0.82 / 0.75, 2) end as pa
    from base
)
update public.products p
   set price = greatest(p.price, n.pv),
       price_wholesale = case when n.pa is null then p.price_wholesale else greatest(p.price_wholesale, n.pa) end,
       margin_pct = case when p.margin_pct = 25 then 32 else p.margin_pct end,
       pricing = case when p.pricing is not null and (p.pricing->>'margem') = '25' then p.pricing || '{"margem": 32}'::jsonb else p.pricing end,
       updated_at = now()
  from novo n
 where p.id = n.id;

-- Lotes com saldo (o gatilho lotes_mudou atualiza o preço do produto)
with base as (
  select l.id, l.preco, l.preco_atacado,
         case when l.custo > 0 then round(l.custo * (1 + (coalesce(p.freight_pct, 5) + coalesce(p.other_pct, 0)) / 100.0), 4) end as cf
    from public.lotes l
    join public.products p on p.id = l.product_id
   where l.saldo > 0 and l.preco > 0
), novo as (
  select id,
         case when cf is not null and abs(preco - round(cf / 0.67, 2)) <= 0.02 then round(cf / 0.60, 2)
              else round(preco * 0.67 / 0.60, 2) end as pv,
         case when coalesce(preco_atacado, 0) <= 0 then preco_atacado
              when cf is not null and abs(preco_atacado - round(cf / 0.82, 2)) <= 0.02 then round(cf / 0.75, 2)
              else round(preco_atacado * 0.82 / 0.75, 2) end as pa
    from base
)
update public.lotes l
   set preco = greatest(l.preco, n.pv),
       preco_atacado = case when n.pa is null then l.preco_atacado else greatest(l.preco_atacado, n.pa) end
  from novo n
 where l.id = n.id;
