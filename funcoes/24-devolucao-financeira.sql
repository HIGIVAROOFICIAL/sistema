-- 01/12/2026: ao devolver a venda, o recebimento é devolvido automaticamente (sai do "a receber" e das quitadas).
-- payment_status passa a aceitar 'devolvido'. received_at fica guardado para mostrar que o valor foi recebido e devolvido.
alter table public.sales drop constraint if exists sales_payment_status_check;
alter table public.sales add constraint sales_payment_status_check check (payment_status in ('aberto', 'recebido', 'devolvido'));

create or replace function public.devolver_venda(p_sale uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare s public.sales; me public.profiles;
begin
  if not public.tem_acesso('vendas') then raise exception 'sem acesso'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 5 then raise exception 'explique o motivo da devolucao'; end if;
  select * into s from public.sales where id = p_sale for update;
  if s.id is null or s.status = 'devolvida' then raise exception 'venda nao encontrada ou ja devolvida'; end if;
  select * into me from public.profiles where id = auth.uid();
  update public.products p set stock = p.stock + i.quantity, updated_at = now()
  from public.sale_items i where i.sale_id = s.id and i.product_id = p.id;
  update public.sales set status = 'devolvida', returned_date = (now() at time zone 'America/Bahia')::date,
         returned_by_name = me.full_name, return_reason = btrim(p_motivo),
         payment_status = 'devolvido'
   where id = s.id;
  update public.quotes set status = 'finalizado' where id = s.quote_id;
end $$;
grant execute on function public.devolver_venda(uuid, text) to authenticated;
revoke execute on function public.devolver_venda(uuid, text) from anon;

-- Vendas já devolvidas: recebimento devolvido também.
update public.sales set payment_status = 'devolvido' where status = 'devolvida' and payment_status <> 'devolvido';
select 'ok' resultado, (select count(*) from public.sales where payment_status = 'devolvido') devolvidas;
