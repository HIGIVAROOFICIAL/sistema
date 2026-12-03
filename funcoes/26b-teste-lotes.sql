-- 02/12/2026: teste dos lotes (simulando o administrador). Tudo é desfeito no final.
do $$
declare uid uuid; pid uuid; orig public.products; n1 uuid; n2 uuid; qid uuid; sid uuid; r text := '';
  la numeric; lb numeric; est numeric; preco numeric;
begin
  select id into uid from public.profiles where role = 'admin' and active order by login_number nulls last limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  select * into orig from public.products where active is distinct from false and stock = 0 order by code limit 1; pid := orig.id;
  -- NF 1: lote A, custo 2, preço 4, vence 01/06/2027 | NF 2: lote B, custo 3, preço 5, vence 01/03/2027 (vence antes)
  n1 := public.registrar_entrada(jsonb_build_object('nota', jsonb_build_object('number', 'TESTE-LOTE-1', 'supplier_name', 'TESTE', 'total', 20, 'source', 'manual'),
        'itens', jsonb_build_array(jsonb_build_object('product_id', pid, 'description', 'x', 'unit', 'UN', 'quantity', 10, 'unit_cost', 2, 'factor', 1, 'lot', 'A', 'expiry', '2027-06-01', 'sale_price', 4, 'sale_price_wholesale', 3.5)), 'parcelas', '[]'::jsonb));
  n2 := public.registrar_entrada(jsonb_build_object('nota', jsonb_build_object('number', 'TESTE-LOTE-2', 'supplier_name', 'TESTE', 'total', 30, 'source', 'manual'),
        'itens', jsonb_build_array(jsonb_build_object('product_id', pid, 'description', 'x', 'unit', 'UN', 'quantity', 10, 'unit_cost', 3, 'factor', 1, 'lot', 'B', 'expiry', '2027-03-01', 'sale_price', 5, 'sale_price_wholesale', 4.5)), 'parcelas', '[]'::jsonb));
  select price, stock into preco, est from public.products where id = pid;
  r := r || format('apos 2 entradas: estoque %s (esperado 20), preço do produto %s (esperado 5 = maior) | ', est, preco);
  insert into public.quotes (client_name, status, discount_percent, total, items_count) values ('TESTE LOTE (apagar)', 'finalizado', 0, 0, 1) returning id into qid;
  insert into public.quote_items (quote_id, product_id, code, description, unit, quantity, unit_price, total) values (qid, pid, orig.code, orig.description, orig.unit, 12, 4.5, 54);
  sid := public.registrar_venda(qid, 'Pix', true, null);
  select saldo into la from public.lotes where invoice_id = n1; select saldo into lb from public.lotes where invoice_id = n2; select stock, price into est, preco from public.products where id = pid;
  r := r || format('venda de 12: lote B (vence antes) %s (esperado 0), lote A %s (esperado 8), estoque %s (esperado 8), preço %s (esperado 4: só o lote A tem saldo) | ', lb, la, est, preco);
  perform public.devolver_venda(sid, 'teste automatico de lotes');
  select saldo into la from public.lotes where invoice_id = n1; select saldo into lb from public.lotes where invoice_id = n2; select stock into est from public.products where id = pid;
  r := r || format('devolucao: A %s, B %s (esperado 10 e 10), estoque %s (esperado 20) | ', la, lb, est);
  perform public.estornar_entrada(n1); perform public.estornar_entrada(n2);
  select stock into est from public.products where id = pid;
  r := r || format('notas excluídas: estoque %s (esperado 0), lotes restantes %s (esperado 0)', est, (select count(*) from public.lotes where product_id = pid));
  delete from public.sale_items where sale_id = sid; delete from public.sales where id = sid; delete from public.quote_items where quote_id = qid; delete from public.quotes where id = qid;
  update public.products set price = orig.price, price_wholesale = orig.price_wholesale, cost = orig.cost, stock = 0, margin_pct = orig.margin_pct, freight_pct = orig.freight_pct, tax_pct = orig.tax_pct, other_pct = orig.other_pct, updated_at = orig.updated_at where id = pid;
  create temp table if not exists resultado_teste (r text); delete from resultado_teste; insert into resultado_teste values (r);
end $$;
select r from resultado_teste;
