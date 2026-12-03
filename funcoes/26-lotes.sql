-- 02/12/2026: ESTOQUE POR LOTE. Cada entrada de NF cria um lote com custo e preços próprios (sem média de custo).
-- Venda: sai primeiro o lote que vence primeiro (validade mais próxima; sem validade vai por último; empate = mais antigo).
-- Preço na venda (decidido pelo dono): se a quantidade pega mais de um lote, cobra tudo pelo preço do lote mais novo
--   (o cálculo do preço é feito na tela do orçamento; aqui o banco só baixa os saldos dos lotes).
-- Catálogo / cadastro do produto: o preço do produto passa a ser o MAIOR preço entre os lotes com saldo.

create table if not exists public.lotes (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  purchase_item_id uuid references public.purchase_items(id) on delete cascade,
  invoice_id uuid references public.purchase_invoices(id) on delete cascade,
  lote text, validade date,
  qtd_inicial numeric not null default 0, saldo numeric not null default 0,
  custo numeric, preco numeric, preco_atacado numeric,
  criado_por text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists lotes_produto_idx on public.lotes (product_id, validade nulls last, created_at) where saldo > 0;
create table if not exists public.venda_lotes (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id) on delete cascade,
  product_id uuid, lote_id uuid references public.lotes(id) on delete set null,
  quantidade numeric not null, created_at timestamptz not null default now()
);
create index if not exists venda_lotes_venda_idx on public.venda_lotes (sale_id);
alter table public.purchase_items add column if not exists sale_price_wholesale numeric;

alter table public.lotes enable row level security;
alter table public.venda_lotes enable row level security;
drop policy if exists lotes_ler on public.lotes;
create policy lotes_ler on public.lotes for select to authenticated using (public.eh_liberado());
drop policy if exists lotes_preco on public.lotes;
create policy lotes_preco on public.lotes for update to authenticated using (public.tem_acesso('editar_produtos')) with check (public.tem_acesso('editar_produtos'));
drop policy if exists venda_lotes_ler on public.venda_lotes;
create policy venda_lotes_ler on public.venda_lotes for select to authenticated using (public.tem_acesso('vendas'));
revoke all on public.lotes, public.venda_lotes from anon;
grant select, update on public.lotes to authenticated;
grant select on public.venda_lotes to authenticated;
grant all on public.lotes, public.venda_lotes to service_role;

-- Preço do produto = maior preço entre os lotes com saldo (se houver lote com saldo); custo = custo do lote que sai primeiro.
create or replace function public.recalcular_preco_produto(p_product uuid) returns void
language plpgsql security definer set search_path = public as $$
declare mx numeric; mxa numeric; c numeric;
begin
  select max(preco), max(preco_atacado) into mx, mxa from public.lotes where product_id = p_product and saldo > 0;
  select custo into c from public.lotes where product_id = p_product and saldo > 0 order by validade nulls last, created_at limit 1;
  if mx is not null then
    update public.products set price = mx, price_wholesale = coalesce(mxa, price_wholesale), cost = coalesce(c, cost), updated_at = now() where id = p_product;
  end if;
end $$;
create or replace function public.lotes_mudou() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.recalcular_preco_produto(coalesce(new.product_id, old.product_id));
  if tg_op = 'UPDATE' then new.updated_at := now(); return new; end if;
  return coalesce(new, old);
end $$;
drop trigger if exists lotes_mudou on public.lotes;
create trigger lotes_mudou after insert or delete or update of saldo, preco, preco_atacado on public.lotes for each row execute function public.lotes_mudou();

-- Baixa os lotes de uma venda (o lote que vence primeiro sai primeiro) e guarda de qual lote saiu cada quantidade.
create or replace function public.baixar_lotes_venda(p_sale uuid) returns void
language plpgsql security definer set search_path = public as $$
declare it record; l record; falta numeric; tira numeric;
begin
  for it in select product_id, sum(quantity) qtd from public.sale_items where sale_id = p_sale and product_id is not null group by product_id loop
    falta := it.qtd;
    for l in select id, saldo from public.lotes where product_id = it.product_id and saldo > 0 order by validade nulls last, created_at for update loop
      exit when falta <= 0;
      tira := least(l.saldo, falta);
      update public.lotes set saldo = saldo - tira where id = l.id;
      insert into public.venda_lotes (sale_id, product_id, lote_id, quantidade) values (p_sale, it.product_id, l.id, tira);
      falta := falta - tira;
    end loop;
  end loop;
end $$;

-- Venda: igual à anterior (estoque somando linhas repetidas) + baixa por lote.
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
  perform public.baixar_lotes_venda(v_id);
  update public.quotes set status = 'vendido' where id = q.id;
  return v_id;
end $$;

-- Devolução: estoque volta (somando linhas) e cada quantidade volta para o lote de onde saiu.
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
  update public.lotes l set saldo = l.saldo + v.qtd
  from (select lote_id, sum(quantidade) qtd from public.venda_lotes where sale_id = s.id and lote_id is not null group by lote_id) v
  where v.lote_id = l.id;
  delete from public.venda_lotes where sale_id = s.id;
  update public.sales set status = 'devolvida', returned_date = (now() at time zone 'America/Bahia')::date,
         returned_by_name = me.full_name, return_reason = btrim(p_motivo), payment_status = 'devolvido'
   where id = s.id;
  update public.quotes set status = 'finalizado' where id = s.quote_id;
end $$;
grant execute on function public.devolver_venda(uuid, text) to authenticated;

-- Entrada de NF: igual à anterior + cria o lote (custo e preços próprios) de cada item ligado a um produto.
create or replace function public.registrar_entrada(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare n jsonb := p->'nota'; it jsonb; parc jsonb; nid uuid; pid uuid; piid uuid; me public.profiles; fator numeric; qtd numeric; prox int; custo numeric;
        pv numeric; pa numeric; pr public.products;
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
      values (pid, piid, nid, nullif(it->>'lot',''), nullif(it->>'expiry','')::date, qtd, qtd, custo, pv, pa, me.full_name);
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
revoke execute on function public.registrar_entrada(jsonb) from anon;

-- Excluir nota de entrada: tira do estoque só o que ainda resta no lote dela (o que já foi vendido fica como vendido).
create or replace function public.estornar_entrada(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.eh_admin() then raise exception 'so o administrador pode excluir notas de entrada'; end if;
  if exists (select 1 from public.expenses where purchase_invoice_id = p_id and status = 'pago') then
    raise exception 'esta nota tem parcela ja paga em Despesas; volte a parcela para "a pagar" ou exclua-a antes';
  end if;
  update public.products p set stock = p.stock - coalesce(l.saldo, i.stock_added), updated_at = now()
    from public.purchase_items i left join public.lotes l on l.purchase_item_id = i.id
   where i.invoice_id = p_id and i.product_id = p.id;
  delete from public.expenses where purchase_invoice_id = p_id;
  delete from public.purchase_invoices where id = p_id;
end $$;
grant execute on function public.estornar_entrada(uuid) to authenticated;
select 'ok' resultado, (select count(*) from public.lotes) lotes;
