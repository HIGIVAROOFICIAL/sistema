-- 40 (T.I., 05/12/2026, pedido do dono): a entrada de nota grava os DADOS FISCAIS do produto automaticamente.
--
-- A tela manda em cada item "fiscal": { ncm, cest, origin, cst, cfop } tirados do XML do fornecedor (do PDF, só o NCM):
--   - NCM e CEST: os do fornecedor (o CEST acompanha o NCM; NCM vazio ou 00000000 não muda o cadastro);
--   - origem: a do fornecedor (importado direto 1/6 vira 2/7, estrangeira adquirida no mercado interno);
--   - CSOSN/CFOP da revenda do MEI: 500/5405 quando o fornecedor já reteve o ICMS-ST, senão 102/5102.
-- Produto novo nasce com esses dados; produto existente é atualizado pela nota mais recente (campo vazio não apaga nada).
-- O resto é igual ao script 35 (lote, preço do lote, cobertura de vendas sem estoque, parcelas em Despesas).

create or replace function public.registrar_entrada(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare n jsonb := p->'nota'; it jsonb; parc jsonb; nid uuid; pid uuid; piid uuid; me public.profiles; fator numeric; qtd numeric; prox int; custo numeric;
        pv numeric; pa numeric; pr public.products; v_lote uuid;
        f jsonb; v_ncm text; v_cest text; v_orig text; v_cst text; v_cfop text;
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
    -- 40: dados fiscais do item (só valores válidos; o resto fica como está no cadastro)
    f := case when jsonb_typeof(it->'fiscal') = 'object' then it->'fiscal' else '{}'::jsonb end;
    v_ncm  := case when f->>'ncm' ~ '^[0-9]{8}$' and f->>'ncm' <> '00000000' then f->>'ncm' end;
    v_cest := case when f->>'cest' ~ '^[0-9]{7}$' then f->>'cest' end;
    v_orig := case when f->>'origin' ~ '^[0-8]$' then f->>'origin' end;
    v_cst  := case when f->>'cst' in ('102', '500') then f->>'cst' end;
    v_cfop := case when f->>'cfop' in ('5102', '5405') then f->>'cfop' end;
    pid := nullif(it->>'product_id','')::uuid;
    if pid is null and it ? 'novo' then
      select coalesce(max(code::int), 1000) + 1 into prox from public.products where code ~ '^[0-9]{1,9}$';
      insert into public.products (code, description, brand, unit, stock, price, cost, ean, margin_pct, freight_pct, tax_pct, other_pct, ncm, cest, origin, cst, cfop)
      values (coalesce(nullif(it->'novo'->>'code',''), prox::text), upper(it->'novo'->>'description'), upper(nullif(it->'novo'->>'brand','')), upper(coalesce(nullif(it->'novo'->>'unit',''),'UND')),
              0, coalesce((it->>'sale_price')::numeric, 0), custo, nullif(it->>'ean',''), (it->>'margin_pct')::numeric, (it->>'freight_pct')::numeric, (it->>'tax_pct')::numeric, (it->>'other_pct')::numeric,
              v_ncm, v_cest, coalesce(v_orig, '0'), coalesce(v_cst, '102'), coalesce(v_cfop, '5102'))
      returning id into pid;
    end if;
    if pid is not null then
      update public.products set stock = stock + qtd, cost = custo, ean = coalesce(ean, nullif(it->>'ean','')), updated_at = now(),
             margin_pct = coalesce((it->>'margin_pct')::numeric, margin_pct), freight_pct = coalesce((it->>'freight_pct')::numeric, freight_pct),
             tax_pct = coalesce((it->>'tax_pct')::numeric, tax_pct), other_pct = coalesce((it->>'other_pct')::numeric, other_pct),
             price = case when coalesce((it->>'update_price')::boolean, false) then coalesce((it->>'sale_price')::numeric, price) else price end,
             ncm = coalesce(v_ncm, ncm), cest = case when v_ncm is not null then v_cest else cest end,
             origin = coalesce(v_orig, origin), cst = coalesce(v_cst, cst), cfop = coalesce(v_cfop, cfop)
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

select jsonb_build_object('marker', 40,
  'tem_fiscal', position('v_ncm' in pg_get_functiondef('public.registrar_entrada(jsonb)'::regprocedure)) > 0,
  'anon_exec', has_function_privilege('anon', 'public.registrar_entrada(jsonb)', 'execute'),
  'auth_exec', has_function_privilege('authenticated', 'public.registrar_entrada(jsonb)', 'execute')) as r;
