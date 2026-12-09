-- 09/12/2026 (T.I.): BONIFICAÇÃO (pedido do dono). Produto sai para o cliente sem cobrança, com NF-e própria.
-- - A bonificação é uma "venda" marcada (sales.bonificacao = true) com payment_status 'bonificacao':
--   fica fora do a receber, dos recebidos, do faturamento e do painel, mas leva o valor real dos itens
--   (a NF-e não pode sair zerada; o "sem pagamento" vai no tPag 90).
-- - Estoque: baixa igual à venda (lote que vence primeiro sai primeiro, guardado em venda_lotes).
--   A devolução (devolver_venda) funciona igual e devolve o estoque aos lotes.
-- - NF-e (app.js): natOp REMESSA EM BONIFICACAO, CFOP 5910, CSOSN 400 (900 se o produto é de ST), tPag 90.

alter table public.sales add column if not exists bonificacao boolean not null default false;
alter table public.sales drop constraint if exists sales_payment_status_check;
alter table public.sales add constraint sales_payment_status_check
  check (payment_status = any (array['aberto', 'recebido', 'devolvido', 'bonificacao']));

-- Registra a bonificação a partir do orçamento (mesma lógica de registrar_venda, sem pagamento).
-- O gatilho de crédito (credito_venda_trava) não trava, porque o payment_status não é 'aberto'.
create or replace function public.registrar_bonificacao(p_quote uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare q public.quotes; v_id uuid; bruto numeric; pct numeric; me public.profiles; hoje date := (now() at time zone 'America/Bahia')::date;
begin
  if not public.tem_acesso('vendas') then raise exception 'sem acesso'; end if;
  select * into q from public.quotes where id = p_quote for update;
  if q.id is null then raise exception 'orcamento nao encontrado'; end if;
  if q.status = 'vendido' then raise exception 'orcamento ja vendido'; end if;
  if not exists (select 1 from public.quote_items where quote_id = q.id) then raise exception 'orcamento sem itens'; end if;
  select * into me from public.profiles where id = auth.uid();
  select coalesce(sum(quantity * unit_price), 0) into bruto from public.quote_items where quote_id = q.id;
  pct := coalesce(q.discount_percent, 0);
  insert into public.sales (quote_id, quote_number, client_name, client_doc, client_phone, client_email, client_code,
                            employee_name, employee_id, discount_percent, gross_total, discount_total, total, items_count,
                            payment_method, payment_status, due_date, observations, bonificacao)
  values (q.id, q.number, q.client_name, q.client_doc, q.client_phone, q.client_email, q.client_code,
          me.full_name, me.id, pct, round(bruto, 2), round(bruto * pct / 100, 2), round(bruto - bruto * pct / 100, 2),
          (select count(*) from public.quote_items where quote_id = q.id),
          'Bonificação', 'bonificacao', hoje, nullif(q.observations, ''), true)
  returning id into v_id;
  insert into public.sale_items (sale_id, product_id, code, description, brand, unit, quantity, unit_price, discount_value, total)
  select v_id, product_id, code, description, brand, unit, quantity, unit_price,
         round(quantity * unit_price * pct / 100, 2), round(quantity * unit_price * (1 - pct / 100), 2)
  from public.quote_items where quote_id = q.id;
  update public.products p set stock = p.stock - i.qtd, updated_at = now()
  from (select product_id, sum(quantity) qtd from public.quote_items where quote_id = q.id and product_id is not null group by product_id) i
  where i.product_id = p.id;
  perform public.baixar_lotes_venda(v_id);
  update public.quotes set status = 'vendido' where id = q.id;
  return v_id;
end $$;
revoke execute on function public.registrar_bonificacao(uuid) from public, anon;
grant execute on function public.registrar_bonificacao(uuid) to authenticated;

-- Painel: "vendas de hoje" não conta bonificação (o a receber já não conta, porque o payment_status não é 'aberto').
create or replace function public.painel_inicio() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h date := (now() at time zone 'America/Bahia')::date; r jsonb := '{}'::jsonb;
begin
  if not public.eh_liberado() then raise exception 'sem acesso'; end if;
  if public.tem_acesso('vendas') or public.tem_acesso('financeiro') then
    r := r || jsonb_build_object(
      'receber_hoje', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'numero', number, 'cliente', client_name, 'valor', total, 'forma', payment_method) order by total desc)
                                from public.sales where status = 'confirmada' and payment_status = 'aberto' and due_date = h), '[]'::jsonb),
      'receber_atrasado', (select jsonb_build_object('n', count(*), 'valor', coalesce(sum(total), 0)) from public.sales where status = 'confirmada' and payment_status = 'aberto' and due_date < h),
      'receber_7d', (select jsonb_build_object('n', count(*), 'valor', coalesce(sum(total), 0)) from public.sales where status = 'confirmada' and payment_status = 'aberto' and due_date > h and due_date <= h + 7),
      'vendas_hoje', (select jsonb_build_object('n', count(*), 'valor', coalesce(sum(total), 0)) from public.sales where status = 'confirmada' and not bonificacao and date = h));
  end if;
  if public.eh_admin() then
    r := r || jsonb_build_object(
      'pagar_hoje', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'descricao', description, 'fornecedor', supplier, 'valor', amount) order by amount desc)
                              from public.expenses where status = 'aberto' and due_date = h), '[]'::jsonb),
      'pagar_atrasado', (select jsonb_build_object('n', count(*), 'valor', coalesce(sum(amount), 0)) from public.expenses where status = 'aberto' and due_date < h),
      'pagar_7d', (select jsonb_build_object('n', count(*), 'valor', coalesce(sum(amount), 0)) from public.expenses where status = 'aberto' and due_date > h and due_date <= h + 7));
  end if;
  if public.tem_acesso('produtos') then
    r := r || jsonb_build_object(
      'validade', coalesce((select jsonb_agg(x order by x->>'validade') from (
          select jsonb_build_object('codigo', p.code, 'produto', p.description, 'lote', i.lot, 'validade', i.expiry, 'dias', i.expiry - h, 'estoque', p.stock) x
          from public.purchase_items i join public.products p on p.id = i.product_id
          where i.expiry is not null and p.stock > 0 and i.expiry <= h + 60 order by i.expiry limit 8) t), '[]'::jsonb),
      'validade_n', (select jsonb_build_object('vencidos', count(*) filter (where i.expiry < h), 'em30', count(*) filter (where i.expiry >= h and i.expiry <= h + 30), 'em60', count(*) filter (where i.expiry > h + 30 and i.expiry <= h + 60))
                     from public.purchase_items i join public.products p on p.id = i.product_id where i.expiry is not null and p.stock > 0 and i.expiry <= h + 60),
      'estoque_baixo', (select count(*) from public.products where active and stock <= 5));
  end if;
  return r;
end $$;

-- Conferência: coluna criada, função só para logados, nenhuma bonificação ainda.
select (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'sales' and column_name = 'bonificacao') coluna,
       has_function_privilege('anon', 'public.registrar_bonificacao(uuid)', 'execute') anon,
       has_function_privilege('authenticated', 'public.registrar_bonificacao(uuid)', 'execute') logado,
       (select count(*) from public.sales where bonificacao) bonificacoes;
