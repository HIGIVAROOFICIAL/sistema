-- 62 (14/12/2026): corrige o envio do pedido pelo link.
-- O banco de produção bloqueia DELETE sem WHERE (proteção "safeupdate"); o 60 limpava a tabela temporária com
-- "delete from pedido_tmp" e todo envio falhava com "DELETE requires a WHERE clause".
-- Agora a função não usa tabela temporária: lê os itens direto do JSON.
create or replace function public.pedido_enviar(p_token text, p_itens jsonb, p_obs text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.pedido_links; c public.clients; q uuid; n text; tot numeric; qtd_itens int; n_atac int; itens jsonb;
begin
  select * into l from public.pedido_links where token = p_token and ativo for update;
  if not found then raise exception 'link de pedido inválido ou desativado'; end if;
  if jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) = 0 then raise exception 'o pedido está vazio'; end if;
  if jsonb_array_length(p_itens) > 200 then raise exception 'o pedido passou de 200 itens'; end if;
  if (select count(*) from public.quotes where origem = 'cliente' and client_id = l.client_id and created_at > now() - interval '24 hours') >= 10 then
    raise exception 'limite de 10 pedidos por dia neste link; fale com a HIGIVARO pelo WhatsApp';
  end if;
  select * into c from public.clients where id = l.client_id;

  -- Junta itens repetidos: [{"id": produto, "qtd": n}]
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'qtd', t.qtd)), '[]'::jsonb) into itens
    from (select (x->>'id')::uuid id, sum((x->>'qtd')::numeric) qtd from jsonb_array_elements(p_itens) x group by 1) t;
  if exists (select 1 from jsonb_array_elements(itens) x where (x->>'qtd') is null or (x->>'qtd')::numeric <= 0 or (x->>'qtd')::numeric > 99999
                                                           or (x->>'qtd')::numeric <> trunc((x->>'qtd')::numeric)) then
    raise exception 'quantidade inválida no pedido';
  end if;
  if exists (select 1 from jsonb_array_elements(itens) x left join public.products p on p.id = (x->>'id')::uuid
              where p.id is null or not coalesce(p.active, true) or not p.price > 0) then
    raise exception 'um dos produtos não está mais disponível; atualize a página';
  end if;

  select round(sum(round(t.qtd * pr.v, 2)), 2), count(*), count(*) filter (where t.qtd >= 6 and p.price_wholesale > 0)
    into tot, qtd_itens, n_atac
    from (select (x->>'id')::uuid id, (x->>'qtd')::numeric qtd from jsonb_array_elements(itens) x) t
    join public.products p on p.id = t.id
    cross join lateral (select case when t.qtd >= 6 and p.price_wholesale > 0 then p.price_wholesale else p.price end as v) pr;

  insert into public.quotes (client_id, client_code, client_name, client_doc, client_phone, client_email, observations, employee_name,
                             discount_percent, total, items_count, status, origem, price_table)
  values (c.id, c.code, c.name, c.doc, c.phone, c.email,
          trim('Pedido feito pelo cliente no link. ' || coalesce(left(nullif(trim(p_obs), ''), 500), '')), 'Pedido pelo link',
          0, tot, qtd_itens, 'rascunho', 'cliente', case when n_atac = qtd_itens then 'atacado' when n_atac = 0 then 'varejo' end)
  returning id, number into q, n;

  insert into public.quote_items (quote_id, product_id, code, description, brand, unit, quantity, unit_price, total, ref_price)
    select q, p.id, p.code, p.description, p.brand, p.unit, t.qtd, pr.v, round(t.qtd * pr.v, 2), pr.v
    from (select (x->>'id')::uuid id, (x->>'qtd')::numeric qtd from jsonb_array_elements(itens) x) t
    join public.products p on p.id = t.id
    cross join lateral (select case when t.qtd >= 6 and p.price_wholesale > 0 then p.price_wholesale else p.price end as v) pr
    order by p.description;

  update public.pedido_links set pedidos = pedidos + 1, ultimo_pedido = now() where token = p_token;

  begin
    perform net.http_post(url := 'https://mhwilrexiplamaziufmm.supabase.co/functions/v1/avisos',
                          body := jsonb_build_object('acao', 'pedido', 'id', q),
                          headers := '{"Content-Type": "application/json"}'::jsonb);
  exception when others then null; -- sem aviso no celular, o pedido continua valendo
  end;

  return jsonb_build_object('numero', n, 'total', tot, 'itens', qtd_itens);
end $$;

revoke all on function public.pedido_enviar(text, jsonb, text) from public;
grant execute on function public.pedido_enviar(text, jsonb, text) to anon, authenticated, service_role;
