-- 95 (T.I., 21/12/2026, pedido do dono): imposto POR PRODUTO na tela Financeiro › Sair do MEI.
-- O dono quer saber quanto a HIGIVARO pagaria de imposto em cada produto se virasse ME no Simples Nacional, pelo que foi
-- comprado e vendido. A função devolve, dos últimos p_meses meses, as vendas confirmadas (sem bonificação) de cada produto, com o
-- NCM e o CSOSN do cadastro. O CSOSN vem da nota de compra mais recente (script 40): 500 = o fornecedor já reteve o ICMS-ST,
-- então essa receita sai da parte do ICMS no DAS. O desconto da venda é repartido entre os itens pelo valor de cada um.
-- A conta do imposto (anexo I, partilha do ICMS e do PIS/Cofins monofásico) é feita no app (simularMei / impostoProdutos).
create or replace function public.imposto_produtos(p_meses int default 12) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ini date := (date_trunc('month', (now() at time zone 'America/Bahia')::date) - make_interval(months => greatest(1, least(coalesce(p_meses, 12), 24))))::date;
begin
  if not (public.eh_admin() or public.tem_acesso('financeiro')) then raise exception 'sem acesso ao Financeiro'; end if;
  return (
    with vendas as (
      select s.id, s.date, s.total, sum(si.total) over (partition by s.id) as soma_itens, si.product_id, si.quantity, si.total as item_total, si.description
      from public.sales s join public.sale_items si on si.sale_id = s.id
      where s.status = 'confirmada' and not coalesce(s.bonificacao, false) and s.date >= ini),
    itens as (
      select v.product_id, v.description, to_char(v.date, 'YYYY-MM') as mes, v.quantity,
             case when coalesce(v.soma_itens, 0) > 0 then v.item_total * v.total / v.soma_itens else v.item_total end as valor
      from vendas v),
    pm as (
      select product_id, mes, max(description) as descricao, sum(quantity) as qtd, sum(valor) as valor from itens group by product_id, mes),
    por_prod as (
      select product_id, max(descricao) as descricao, sum(qtd) as qtd, round(coalesce(sum(valor), 0), 2) as total,
             jsonb_object_agg(mes, round(coalesce(valor, 0), 2)) as meses
      from pm group by product_id)
    select jsonb_build_object('inicio', ini, 'produtos', coalesce(jsonb_agg(jsonb_build_object(
             'id', pp.product_id, 'code', p.code, 'description', coalesce(p.description, pp.descricao), 'unit', p.unit, 'ncm', p.ncm, 'cst', p.cst,
             'price', p.price, 'qtd', pp.qtd, 'total', pp.total, 'meses', pp.meses) order by pp.total desc nulls last), '[]'::jsonb))
    from por_prod pp left join public.products p on p.id = pp.product_id);
end $$;
revoke execute on function public.imposto_produtos(int) from public, anon;
grant execute on function public.imposto_produtos(int) to authenticated;

select has_function_privilege('anon', 'public.imposto_produtos(int)', 'execute') as anon_pode;
