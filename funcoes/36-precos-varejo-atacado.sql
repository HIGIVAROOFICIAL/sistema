-- 36 (T.I., 04/12/2026, decisão do dono): nova formação de preço, varejo e atacado separados.
--
-- Regra (sugestão do Diretor de 02/12, aprovada pelo dono em 04/12):
--   custo final = custo × (1 + frete 5%)
--   varejo (até 5 un.) = custo final ÷ (1 − (8% reserva + 25% lucro)) ≈ custo × 1,567
--   atacado (6+ un.)   = custo final ÷ (1 − (6% reserva + 12% lucro)) ≈ custo × 1,280
-- Nenhum preço novo fica abaixo do custo (por construção).
--
-- 1) Cópia dos preços de antes (para desfazer): tabela backup_precos_20261204.
-- 2) Padrões do Admin › Formação de preços.
-- 3) Recalcula só os produtos ativos com custo confiável. Ficam de fora:
--    - produtos sem custo (cost nulo ou zero): preço atual mantido, até a primeira nota de entrada;
--    - 1200, 1070, 1180 e 1174: custo cadastrado é da CAIXA, não da unidade (ex.: sabão em pó 800 g com custo R$ 128,00).
--      O dono confere o custo; depois o preço sai pela fórmula ao salvar o produto ou na próxima nota.
-- Orçamentos não mudam: ao abrir, a tela pergunta se atualiza o preço (SQL 35). Vendas feitas não mudam.

create table if not exists public.backup_precos_20261204 as
  select id, code, description, cost, price, price_wholesale, margin_pct, freight_pct, tax_pct, other_pct, pricing, now() as copiado_em
    from public.products;
alter table public.backup_precos_20261204 enable row level security; -- só o painel (service role) lê
revoke all on public.backup_precos_20261204 from anon, authenticated;

update public.company_settings
   set pricing_defaults = coalesce(pricing_defaults, '{}'::jsonb) || jsonb_build_object(
         'custo_op', 8, 'margem', 25, 'custo_op_atac', 6, 'margem_atac', 12,
         'frete', coalesce(default_freight_pct, 5), 'outros_c', coalesce(default_other_pct, 0),
         'comissao', 0, 'outros_v', 0, 'enc_fin', 0, 'simples', 4, 'icms', 20.5),
       default_margin_pct = 25, default_tax_pct = 0
 where id = 1;

with alvo as (
  select id, round(cost * (1 + (coalesce(freight_pct, 5) + coalesce(other_pct, 0)) / 100.0), 4) as cf
    from public.products
   where active and cost > 0 and code not in ('1200', '1070', '1180', '1174')
)
update public.products p
   set price = round(a.cf / (1 - 0.33), 2),
       price_wholesale = round(a.cf / (1 - 0.18), 2),
       margin_pct = 25, tax_pct = 0,
       pricing = case when p.pricing is null then null else p.pricing || '{"margem": 25, "ipi": 0}'::jsonb end,
       updated_at = now()
  from alvo a
 where p.id = a.id;
