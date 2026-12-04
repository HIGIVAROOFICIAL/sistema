-- 38 (T.I., 04/12/2026, pedido do dono): NF-e avulsa juntando várias vendas (inclusive de clientes diferentes).
--
-- nfe.vendas: todas as vendas que entraram na nota. sale_id continua sendo a venda principal (a do cliente da nota).
-- A tela da venda e o aviso de "esta venda já tem NF-e" passam a olhar sale_id OU vendas.
-- nfe_vincular_vendas: a tela chama logo depois de salvar o rascunho ou registrar a nota (não mexe em registrar_nfe nem
-- em nfe_rascunho_salvar).

alter table public.nfe add column if not exists vendas uuid[];
create index if not exists nfe_vendas_idx on public.nfe using gin (vendas);
update public.nfe set vendas = array[sale_id] where sale_id is not null and vendas is null;

create or replace function public.nfe_vincular_vendas(p_id uuid, p_vendas uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.tem_acesso('emitir_nfe') then raise exception 'sem permissão para emitir NF-e'; end if;
  update public.nfe
     set vendas = (select array_agg(distinct x) from unnest(p_vendas) x where x is not null and exists (select 1 from public.sales s where s.id = x))
   where id = p_id and modelo = '55';
end $$;
revoke execute on function public.nfe_vincular_vendas(uuid, uuid[]) from public, anon;
grant execute on function public.nfe_vincular_vendas(uuid, uuid[]) to authenticated;
