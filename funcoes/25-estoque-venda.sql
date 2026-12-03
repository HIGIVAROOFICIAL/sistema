-- 02/12/2026: baixa de estoque na venda e volta na devolução somando as linhas do mesmo produto
-- (antes, com o mesmo produto em duas linhas, só uma era descontada).
create or replace function public.registrar_venda(p_quote uuid, p_forma text default null, p_pago boolean default false, p_vencimento date default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare q public.quotes; v_id uuid; bruto numeric; pct numeric; me public.profiles; hoje date := (now() at time zone 'America/Bahia')::date;
begin
  if not public.eh_liberado() then raise exception 'sem acesso'; end if;
  select * into q from public.quotes where id = p_quote for update;
  if q.id is null then raise exception 'orcamento nao encontrado'; end if;
  if q.status = 'vendido' then raise exception 'orcamento ja vendido'; end if;
  select * into me from public.profiles where id = auth.uid();
  select coalesce(sum(quantity * unit_price), 0) into bruto from public.quote_items where quote_id = q.id;
  pct := coalesce(q.discount_percent, 0);
  insert into public.sales (quote_id, quote_number, client_name, client_doc, client_phone, client_email, client_code,
                            employee_name, employee_id, discount_percent, gross_total, discount_total, total, items_count,
                            payment_method, payment_status, due_date, received_at, received_by, observations)
  values (q.id, q.number, q.client_name, q.client_doc, q.client_phone, q.client_email, q.client_code,
          me.full_name, me.id, pct, round(bruto, 2), round(bruto * pct / 100, 2), round(bruto - bruto * pct / 100, 2),
          (select count(*) from public.quote_items where quote_id = q.id),
          p_forma, case when p_pago then 'recebido' else 'aberto' end, coalesce(p_vencimento, hoje),
          case when p_pago then hoje end, case when p_pago then me.full_name end, nullif(q.observations, ''))
  returning id into v_id;
  insert into public.sale_items (sale_id, product_id, code, description, brand, unit, quantity, unit_price, discount_value, total)
  select v_id, product_id, code, description, brand, unit, quantity, unit_price,
         round(quantity * unit_price * pct / 100, 2), round(quantity * unit_price * (1 - pct / 100), 2)
  from public.quote_items where quote_id = q.id;
  update public.products p set stock = p.stock - i.qtd, updated_at = now()
  from (select product_id, sum(quantity) qtd from public.quote_items where quote_id = q.id and product_id is not null group by product_id) i
  where i.product_id = p.id;
  update public.quotes set status = 'vendido' where id = q.id;
  return v_id;
end $$;


create or replace function public.devolver_venda(p_sale uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare s public.sales; me public.profiles;
begin
  if not public.tem_acesso('vendas') then raise exception 'sem acesso'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 5 then raise exception 'explique o motivo da devolucao'; end if;
  select * into s from public.sales where id = p_sale for update;
  if s.id is null or s.status = 'devolvida' then raise exception 'venda nao encontrada ou ja devolvida'; end if;
  select * into me from public.profiles where id = auth.uid();
  update public.products p set stock = p.stock + i.qtd, updated_at = now()
  from (select product_id, sum(quantity) qtd from public.sale_items where sale_id = s.id and product_id is not null group by product_id) i
  where i.product_id = p.id;
  update public.sales set status = 'devolvida', returned_date = (now() at time zone 'America/Bahia')::date,
         returned_by_name = me.full_name, return_reason = btrim(p_motivo),
         payment_status = 'devolvido'
   where id = s.id;
  update public.quotes set status = 'finalizado' where id = s.quote_id;
end $$;

grant execute on function public.devolver_venda(uuid, text) to authenticated;
select 'ok' resultado;
