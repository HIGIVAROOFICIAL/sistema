-- 02/12/2026: a pedido do dono, ZERA todo o estoque e testa a baixa na venda (orçamento -> venda), simulando o login do administrador.
-- O teste usa 2 produtos (um deles em duas linhas do orçamento), confere o estoque negativo, devolve a venda e apaga os registros de teste.
do $$
declare uid uuid; pa uuid; pb uuid; qid uuid; sid uuid; ea numeric; eb numeric; ea2 numeric; eb2 numeric;
begin
  update public.products set stock = 0, updated_at = now() where stock <> 0;
  select id into uid from public.profiles where role = 'admin' and active order by login_number nulls last limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  select id into pa from public.products where active is distinct from false order by code limit 1;
  select id into pb from public.products where active is distinct from false and id <> pa order by code limit 1;
  insert into public.quotes (client_name, status, discount_percent, total, items_count) values ('TESTE DE ESTOQUE (apagar)', 'finalizado', 0, 0, 3) returning id into qid;
  insert into public.quote_items (quote_id, product_id, code, description, unit, quantity, unit_price, total)
  select qid, p.id, p.code, p.description, p.unit, x.q, 1, x.q from (values (pa, 2), (pa, 3), (pb, 1)) x(pid, q) join public.products p on p.id = x.pid;
  sid := public.registrar_venda(qid, 'Pix', true, null);
  select stock into ea from public.products where id = pa; select stock into eb from public.products where id = pb;
  perform public.devolver_venda(sid, 'teste automatico de estoque');
  select stock into ea2 from public.products where id = pa; select stock into eb2 from public.products where id = pb;
  delete from public.entregas where sale_id = sid;
  delete from public.sale_items where sale_id = sid; delete from public.sales where id = sid;
  delete from public.quote_items where quote_id = qid; delete from public.quotes where id = qid;
  update public.products set stock = 0 where id in (pa, pb);
  raise notice 'apos venda: A=% (esperado -5) B=% (esperado -1) | apos devolucao: A=% B=% (esperado 0 e 0)', ea, eb, ea2, eb2;
  create temp table if not exists resultado_teste (r text); delete from resultado_teste;
  insert into resultado_teste values (format('apos venda: A=%s (esperado -5), B=%s (esperado -1) | apos devolucao: A=%s, B=%s (esperado 0 e 0)', ea, eb, ea2, eb2));
end $$;
select r, (select count(*) from public.products where stock <> 0) produtos_com_estoque from resultado_teste;
