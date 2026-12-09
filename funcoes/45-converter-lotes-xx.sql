-- 45 (T.I., 08/12/2026, ok do dono): converte os lotes antigos com lote "XX" e validade fictícia (só dados, sem mudar estrutura).
-- Antes (lote · validade):
--   1057, 1316, 2139, 2148, 2166, 2169: XX · 01/01/2030 (1316: 01/01/2040)  -> sem lote + validade indeterminada
--   1360 (2 lotes 13377583), 2105 (ML127112026), 2167 (L261126), 2168 (L030270726): lote real · 01/01/2030 -> validade indeterminada
-- Um comando só (atômico). O item da nota (purchase_items) e o cadastro do produto recebem as mesmas marcações (as próximas entradas já vêm marcadas).

with alvo as (
  select l.id, l.purchase_item_id, l.product_id, upper(coalesce(l.lote, '')) = 'XX' as xx
    from public.lotes l join public.products p on p.id = l.product_id
   where (p.code in ('1057', '1316', '2139', '2148', '2166', '2169') and upper(coalesce(l.lote, '')) = 'XX' and l.validade in ('2030-01-01', '2040-01-01'))
      or (p.code in ('1360', '2105', '2167', '2168') and l.validade = '2030-01-01')
), l_upd as (
  update public.lotes l set lote = case when a.xx then null else l.lote end, validade = null
    from alvo a where l.id = a.id returning l.id
), pi_upd as (
  update public.purchase_items i set lot = case when a.xx then null else i.lot end, expiry = null,
         sem_lote = i.sem_lote or a.xx, validade_indeterminada = true
    from alvo a where i.id = a.purchase_item_id returning i.id
), p_upd as (
  update public.products p set sem_lote = p.sem_lote or x.xx, validade_indeterminada = true
    from (select product_id, bool_or(xx) xx from alvo group by 1) x where p.id = x.product_id returning p.code
)
select jsonb_build_object('marker', 45, 'lotes', (select count(*) from l_upd), 'itens_nf', (select count(*) from pi_upd),
       'produtos', (select jsonb_agg(code order by code) from p_upd)) as r;

-- 45b (08/12, ok do dono): NF 134204 (WMS, 01/12), anterior aos lotes: apaga lote "XX" e validades inválidas (ano 0002/0003)
-- dos 17 itens. Os produtos NÃO foram marcados (têm validade de verdade; a próxima entrada informa lote e validade reais).
update public.purchase_items i set lot = null, expiry = null
  from public.purchase_invoices inv where inv.id = i.invoice_id and inv.number = '134204' and upper(coalesce(i.lot, '')) = 'XX';
