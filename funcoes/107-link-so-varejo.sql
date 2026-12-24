-- 107 (24/12/2026, T.I., pedido do dono): cliente com o link de pedido só no preço de varejo. Com clients.link_so_varejo
-- ligado, o catálogo do link não mostra o atacado (6+) e o pedido enviado é calculado só pelo varejo, qualquer quantidade.
-- O resto das duas funções fica igual ao que está no banco (scripts 89 e 90). Liga para o cliente 113, a pedido do dono.
alter table public.clients add column if not exists link_so_varejo boolean not null default false;

create or replace function public.pedido_catalogo(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare l public.pedido_links; c public.clients;
begin
  select * into l from public.pedido_links where token = p_token and ativo;
  if not found then return null; end if;
  select * into c from public.clients where id = l.client_id;
  update public.pedido_links set ultimo_acesso = now() where token = p_token;
  return jsonb_build_object(
    'cliente', c.name, 'codigo', c.code, 'atacado_min', case when c.link_so_varejo then null else 6 end, 'so_varejo', coalesce(c.link_so_varejo, false),
    'empresa', (select jsonb_build_object('nome', name, 'fone', phone, 'email', email) from public.company_settings where id = 1),
    'produtos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'codigo', p.code, 'descricao', p.description, 'marca', p.brand, 'unidade', p.unit,
                                 'grupo', coalesce(nullif(trim(p.group_name), ''), 'Outros'), 'varejo', round(p.price, 2),
                                 'atacado', case when p.price_wholesale > 0 and not coalesce(c.link_so_varejo, false) then round(p.price_wholesale, 2) end, 'caixa', nullif(p.box_info, ''),
                                 'ficha', exists (select 1 from public.produto_fichas_texto f where f.product_id = p.id))
                               order by coalesce(nullif(trim(p.group_name), ''), 'Outros'), p.description)
                          from public.products p where coalesce(p.active, true) and p.price > 0), '[]'::jsonb));
end $$;

create or replace function public.pedido_enviar(p_token text, p_itens jsonb, p_obs text DEFAULT NULL::text, p_entrega_data date DEFAULT NULL::date, p_entrega_periodo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare l public.pedido_links; c public.clients; sv boolean := false; q uuid; n text; tot numeric; qtd_itens int; n_atac int; itens jsonb;
        per text := case when p_entrega_data is null then null else coalesce(p_entrega_periodo, 'qualquer') end; txt text := '';
begin
  select * into l from public.pedido_links where token = p_token and ativo for update;
  if not found then raise exception 'link de pedido inválido ou desativado'; end if;
  if jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) = 0 then raise exception 'o pedido está vazio'; end if;
  if jsonb_array_length(p_itens) > 200 then raise exception 'o pedido passou de 200 itens'; end if;
  if (select count(*) from public.quotes where origem = 'cliente' and client_id = l.client_id and created_at > now() - interval '24 hours') >= 10 then
    raise exception 'limite de 10 pedidos por dia neste link; fale com a HIGIVARO pelo WhatsApp';
  end if;
  if per is not null then
    if per not in ('manha', 'tarde', 'qualquer') then raise exception 'período de entrega inválido'; end if;
    if not public._agenda_cabe(p_entrega_data, per) then raise exception 'o dia de entrega escolhido não tem mais vaga; escolha outro'; end if;
    txt := ' Entrega desejada: ' || to_char(p_entrega_data, 'DD/MM') || case per when 'manha' then ' (manhã).' when 'tarde' then ' (tarde).' else ' (qualquer horário).' end;
  end if;
  select * into c from public.clients where id = l.client_id;
  sv := coalesce(c.link_so_varejo, false); -- 107: cliente com link só no varejo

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

  select round(sum(round(t.qtd * pr.v, 2)), 2), count(*), count(*) filter (where not sv and t.qtd >= 6 and p.price_wholesale > 0)
    into tot, qtd_itens, n_atac
    from (select (x->>'id')::uuid id, (x->>'qtd')::numeric qtd from jsonb_array_elements(itens) x) t
    join public.products p on p.id = t.id
    cross join lateral (select case when not sv and t.qtd >= 6 and p.price_wholesale > 0 then p.price_wholesale else p.price end as v) pr;

  insert into public.quotes (client_id, client_code, client_name, client_doc, client_phone, client_email, observations, employee_name,
                             discount_percent, total, items_count, status, origem, price_table, entrega_data, entrega_periodo)
  values (c.id, c.code, c.name, c.doc, c.phone, c.email,
          trim('Pedido feito pelo cliente no link.' || txt || ' ' || coalesce(left(nullif(trim(p_obs), ''), 500), '')), 'Pedido pelo link',
          0, tot, qtd_itens, 'rascunho', 'cliente', case when n_atac = qtd_itens then 'atacado' when n_atac = 0 then 'varejo' end,
          p_entrega_data, per)
  returning id, number into q, n;

  insert into public.quote_items (quote_id, product_id, code, description, brand, unit, quantity, unit_price, total, ref_price)
    select q, p.id, p.code, p.description, p.brand, p.unit, t.qtd, pr.v, round(t.qtd * pr.v, 2), pr.v
    from (select (x->>'id')::uuid id, (x->>'qtd')::numeric qtd from jsonb_array_elements(itens) x) t
    join public.products p on p.id = t.id
    cross join lateral (select case when not sv and t.qtd >= 6 and p.price_wholesale > 0 then p.price_wholesale else p.price end as v) pr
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

revoke all on function public.pedido_catalogo(text) from public;
grant execute on function public.pedido_catalogo(text) to anon, authenticated, service_role;
revoke all on function public.pedido_enviar(text, jsonb, text, date, text) from public;
grant execute on function public.pedido_enviar(text, jsonb, text, date, text) to anon, authenticated, service_role;

update public.clients set link_so_varejo = true where code::text = '113';
