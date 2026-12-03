-- 35 (T.I., 03/12/2026, pedido do dono): preço do orçamento x preço do sistema, e vendas feitas sem estoque.
--
-- 1) quote_items.ref_price: o preço do sistema (automático) quando o item foi orçado ou quando o usuário
--    respondeu à pergunta "o preço mudou, atualizar no orçamento?". Se o preço do sistema ficar diferente
--    dele, a tela pergunta de novo. O unit_price (o que foi passado ao cliente) só muda se o usuário aceitar.
-- 2) Venda feita sem estoque: quando a nota dá entrada, o lote novo cobre primeiro essas vendas (a mais
--    antiga primeiro), grava de qual lote saiu (venda_lotes) e baixa o saldo do lote. Assim o estoque por
--    lote fica igual ao real e a venda passa a ter o custo real da nota. O valor da venda nunca muda.
--    Só entram vendas confirmadas feitas a partir de 2026-12-03 17:47:00-03 (as vendas 000025 e 000026, de 02/12, são anteriores ao zeramento do estoque e ficam de fora).

alter table public.quote_items add column if not exists ref_price numeric;
update public.quote_items set ref_price = unit_price where ref_price is null;

create or replace function public.cobrir_vendas_sem_lote(p_lote uuid) returns numeric
language plpgsql security definer set search_path = public as $$
declare l public.lotes; pend record; tira numeric; usado numeric := 0;
begin
  select * into l from public.lotes where id = p_lote for update;
  if l.id is null or coalesce(l.saldo, 0) <= 0 then return 0; end if;
  for pend in
    select s.id as sale_id, s.created_at,
           sum(si.quantity) - coalesce((select sum(vl.quantidade) from public.venda_lotes vl where vl.sale_id = s.id and vl.product_id = l.product_id), 0) as falta
      from public.sales s join public.sale_items si on si.sale_id = s.id
     where s.status = 'confirmada' and si.product_id = l.product_id and s.created_at >= timestamptz '2026-12-03 17:47:00-03'
     group by s.id, s.created_at
     order by s.created_at
  loop
    exit when l.saldo - usado <= 0;
    continue when pend.falta <= 0;
    tira := least(pend.falta, l.saldo - usado);
    insert into public.venda_lotes (sale_id, product_id, lote_id, quantidade) values (pend.sale_id, l.product_id, l.id, tira);
    usado := usado + tira;
  end loop;
  if usado > 0 then update public.lotes set saldo = saldo - usado where id = l.id; end if;
  return usado;
end $$;
-- Função interna: só o banco chama (de dentro do registrar_entrada).
revoke execute on function public.cobrir_vendas_sem_lote(uuid) from public, anon, authenticated;

-- Entrada de nota: igual ao script 26, mais a chamada acima depois de criar cada lote.
create or replace function public.registrar_entrada(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare n jsonb := p->'nota'; it jsonb; parc jsonb; nid uuid; pid uuid; piid uuid; me public.profiles; fator numeric; qtd numeric; prox int; custo numeric;
        pv numeric; pa numeric; pr public.products; v_lote uuid;
begin
  if not public.eh_admin() then raise exception 'so o administrador lanca notas de entrada'; end if;
  select * into me from public.profiles where id = auth.uid();
  if nullif(n->>'access_key','') is not null and exists (select 1 from public.purchase_invoices where access_key = n->>'access_key') then
    raise exception 'esta nota (chave %) ja foi lancada', n->>'access_key';
  end if;
  insert into public.purchase_invoices (access_key, number, series, issue_date, supplier_name, supplier_cnpj, total, items_count, source, xml, notes, checks, created_by)
  values (nullif(n->>'access_key',''), n->>'number', n->>'series', nullif(n->>'issue_date','')::date, n->>'supplier_name', n->>'supplier_cnpj',
          coalesce((n->>'total')::numeric,0), jsonb_array_length(p->'itens'), coalesce(n->>'source','xml'), n->>'xml', n->>'notes', n->'checks', me.full_name)
  returning id into nid;
  for it in select * from jsonb_array_elements(p->'itens') loop
    fator := greatest(coalesce((it->>'factor')::numeric, 1), 0.0001);
    qtd := coalesce((it->>'quantity')::numeric, 0) * fator;
    custo := round(coalesce((it->>'unit_cost')::numeric,0) / fator, 4);
    pid := nullif(it->>'product_id','')::uuid;
    if pid is null and it ? 'novo' then
      select coalesce(max(code::int), 1000) + 1 into prox from public.products where code ~ '^[0-9]{1,9}$';
      insert into public.products (code, description, brand, unit, stock, price, cost, ean, margin_pct, freight_pct, tax_pct, other_pct)
      values (coalesce(nullif(it->'novo'->>'code',''), prox::text), upper(it->'novo'->>'description'), upper(nullif(it->'novo'->>'brand','')), upper(coalesce(nullif(it->'novo'->>'unit',''),'UND')),
              0, coalesce((it->>'sale_price')::numeric, 0), custo, nullif(it->>'ean',''), (it->>'margin_pct')::numeric, (it->>'freight_pct')::numeric, (it->>'tax_pct')::numeric, (it->>'other_pct')::numeric)
      returning id into pid;
    end if;
    if pid is not null then
      update public.products set stock = stock + qtd, cost = custo, ean = coalesce(ean, nullif(it->>'ean','')), updated_at = now(),
             margin_pct = coalesce((it->>'margin_pct')::numeric, margin_pct), freight_pct = coalesce((it->>'freight_pct')::numeric, freight_pct),
             tax_pct = coalesce((it->>'tax_pct')::numeric, tax_pct), other_pct = coalesce((it->>'other_pct')::numeric, other_pct),
             price = case when coalesce((it->>'update_price')::boolean, false) then coalesce((it->>'sale_price')::numeric, price) else price end
       where id = pid;
    end if;
    insert into public.purchase_items (invoice_id, product_id, supplier_code, ean, description, unit, quantity, unit_cost, factor, stock_added, total, lot, expiry, freight_pct, tax_pct, other_pct, margin_pct, sale_price, sale_price_wholesale)
    values (nid, pid, it->>'supplier_code', nullif(it->>'ean',''), it->>'description', it->>'unit', coalesce((it->>'quantity')::numeric,0),
            coalesce((it->>'unit_cost')::numeric,0), fator, case when pid is null then 0 else qtd end,
            round(coalesce((it->>'quantity')::numeric,0) * coalesce((it->>'unit_cost')::numeric,0), 2), nullif(it->>'lot',''), nullif(it->>'expiry','')::date,
            (it->>'freight_pct')::numeric, (it->>'tax_pct')::numeric, (it->>'other_pct')::numeric, (it->>'margin_pct')::numeric, (it->>'sale_price')::numeric, (it->>'sale_price_wholesale')::numeric)
    returning id into piid;
    if pid is not null and qtd > 0 then
      select * into pr from public.products where id = pid;
      pv := coalesce((it->>'sale_price')::numeric, pr.price);
      pa := coalesce((it->>'sale_price_wholesale')::numeric, case when coalesce(pr.price, 0) > 0 and coalesce(pr.price_wholesale, 0) > 0 then round(pv * pr.price_wholesale / pr.price, 2) end);
      insert into public.lotes (product_id, purchase_item_id, invoice_id, lote, validade, qtd_inicial, saldo, custo, preco, preco_atacado, criado_por)
      values (pid, piid, nid, nullif(it->>'lot',''), nullif(it->>'expiry','')::date, qtd, qtd, custo, pv, pa, me.full_name)
      returning id into v_lote;
      -- 35: o lote novo cobre primeiro o que foi vendido sem estoque (venda mais antiga primeiro).
      perform public.cobrir_vendas_sem_lote(v_lote);
    end if;
  end loop;
  for parc in select * from jsonb_array_elements(coalesce(p->'parcelas','[]'::jsonb)) loop
    insert into public.expenses (description, category, supplier, amount, due_date, status, notes, created_by, purchase_invoice_id)
    values ('NF ' || coalesce(n->>'number','') || ' - ' || coalesce(n->>'supplier_name',''), 'Compra de mercadoria', n->>'supplier_name',
            (parc->>'amount')::numeric, (parc->>'due_date')::date, 'aberto', 'Lançada pela entrada da nota fiscal', me.full_name, nid);
  end loop;
  return nid;
end $$;
grant execute on function public.registrar_entrada(jsonb) to authenticated;
revoke execute on function public.registrar_entrada(jsonb) from public, anon;
