-- 69 (T.I., 14/12/2026, pedido do dono, itens 5, 7 e 8 das melhorias):
--   5) Lucro real: lucro_itens(início, fim) devolve cada item vendido com a receita (já com desconto) e o custo dos LOTES que
--      saíram na venda (venda_lotes); a parte sem lote usa o custo do cadastro e vem marcada como estimada. Só o administrador.
--   7) Backup: tabela backup_registro, preenchida pelo workflow "Backup do banco" do repositório privado da empresa
--      (quando e quanto foi copiado). O resumo no Início foi recusado pelo dono (14/12): o painel_inicio não muda.
-- Atenção: o banco bloqueia DELETE/UPDATE sem WHERE (safeupdate).

create or replace function public.lucro_itens(p_ini date, p_fim date)
returns table (sale_id uuid, numero text, data date, cliente text, cliente_codigo text, vendedor text, bonificacao boolean,
               product_id uuid, codigo text, descricao text, marca text, unidade text, qtd numeric, receita numeric, custo numeric,
               estimado boolean, sem_custo boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.eh_admin() then raise exception 'só o administrador vê o lucro'; end if;
  if p_fim - p_ini > 400 then raise exception 'período grande demais (máximo de 400 dias)'; end if;
  return query
  with it as (
    select si.id, si.sale_id, si.product_id, si.code, si.description, si.brand, si.unit, si.quantity, si.total,
           s.number, s.date, s.client_name, s.client_code, s.employee_name, s.bonificacao
    from public.sale_items si join public.sales s on s.id = si.sale_id
    where s.status = 'confirmada' and s.date between p_ini and p_fim),
  pp as ( -- por venda e produto: quantidade vendida e o que saiu de lote (com custo)
    select it.sale_id, it.product_id, sum(it.quantity) qp from it where it.product_id is not null group by 1, 2),
  vl as (
    select x.sale_id, x.product_id, sum(x.quantidade) ql, sum(x.quantidade * l.custo) vl
    from public.venda_lotes x join public.lotes l on l.id = x.lote_id
    where l.custo is not null and x.sale_id in (select pp.sale_id from pp) group by 1, 2),
  ct as (
    select pp.sale_id, pp.product_id, pp.qp,
           coalesce(vl.vl, 0) + greatest(pp.qp - coalesce(vl.ql, 0), 0) * coalesce(p.cost, 0) as custo_total,
           pp.qp > coalesce(vl.ql, 0) + 0.0001 as estimado,
           (pp.qp > coalesce(vl.ql, 0) + 0.0001 and coalesce(p.cost, 0) = 0) as sem_custo
    from pp left join vl on vl.sale_id = pp.sale_id and vl.product_id = pp.product_id
    left join public.products p on p.id = pp.product_id)
  select it.sale_id, it.number::text, it.date, it.client_name, it.client_code::text, it.employee_name, coalesce(it.bonificacao, false),
         it.product_id, it.code::text, it.description, it.brand, it.unit, it.quantity,
         case when coalesce(it.bonificacao, false) then 0 else coalesce(it.total, 0) end,
         case when ct.qp > 0 then round(ct.custo_total * it.quantity / ct.qp, 4) else 0 end,
         coalesce(ct.estimado, true), coalesce(ct.sem_custo, true)
  from it left join ct on ct.sale_id = it.sale_id and ct.product_id = it.product_id
  order by it.date, it.number;
end $$;
revoke execute on function public.lucro_itens(date, date) from public, anon;
grant execute on function public.lucro_itens(date, date) to authenticated;

-- 7) Registro das cópias de segurança (quem grava é o workflow do repositório privado, pela API de gestão).
create table if not exists public.backup_registro (
  id bigint generated always as identity primary key,
  feito_em timestamptz not null default now(),
  registros bigint, tabelas int, arquivos int, tamanho_mb numeric, origem text
);
alter table public.backup_registro enable row level security;
drop policy if exists backup_registro_ler on public.backup_registro;
create policy backup_registro_ler on public.backup_registro for select to authenticated using (public.eh_admin());
revoke all on public.backup_registro from anon;
grant select on public.backup_registro to authenticated;
grant all on public.backup_registro to service_role;

select has_function_privilege('anon', 'public.lucro_itens(date, date)', 'execute') anon_lucro,
       has_table_privilege('anon', 'public.backup_registro', 'select') anon_backup;
