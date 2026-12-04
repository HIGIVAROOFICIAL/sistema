-- 37 (T.I., 04/12/2026, pedido do dono): forma de pagamento escolhida pelo cliente no orçamento.
--
-- 1) quotes.payment_method: a forma combinada com o cliente (Pix, Dinheiro, Cartão...). Sai no PDF do orçamento
--    no lugar do texto genérico "Pix, cartão ou dinheiro" e já vem marcada ao confirmar a venda.
-- 2) orcamento_publico (link do orçamento para o cliente, sem login): passa a mandar a forma de pagamento e o frete,
--    para o PDF baixado pelo cliente sair igual ao do sistema. O valor do frete só vai quando é FOB (pago pelo
--    cliente); no CIF o valor é custo interno da HIGIVARO e não sai.

alter table public.quotes add column if not exists payment_method text;

create or replace function public.orcamento_publico(p_id uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'quote', (select row_to_json(q) from (select number, client_name, client_doc, date, time, discount_percent, total, items_count, observations, employee_name,
                                                 payment_method, freight_type, freight_carrier, freight_days,
                                                 case when freight_type = 'FOB' then freight_value end as freight_value
                                            from public.quotes where id = p_id) q),
    'items', (select coalesce(json_agg(row_to_json(i)), '[]'::json) from (select code, description, brand, unit, quantity, unit_price, total from public.quote_items where quote_id = p_id) i),
    'company', (select row_to_json(c) from (select name, phone, email, address, logo_url, observations_text from public.company_settings where id = 1) c));
$$;
grant execute on function public.orcamento_publico(uuid) to anon, authenticated;
