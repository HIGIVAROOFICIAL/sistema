-- 93 (20/12/2026, T.I.): lote 7 de melhorias (pedido do dono).
-- 67  pedido de orçamento pelo site: o visitante monta a lista no catálogo do site e ela entra como orçamento em rascunho
--     (quotes.origem = 'site') para o vendedor conferir e responder. Quem chama é a função "site" (chave de serviço), nunca o navegador.
-- 135 Google Shopping grátis: o feed e os preços do site saem da função "site" direto do cadastro (sem tabela nova).

-- Limite contra abuso: guarda só um resumo do IP (hash com sal do dia), apagado em 2 dias.
create table if not exists public.site_pedidos_limite (
  id bigint generated always as identity primary key,
  ip text not null,
  criado_em timestamptz not null default now()
);
create index if not exists site_pedidos_limite_ip_idx on public.site_pedidos_limite (ip, criado_em);
alter table public.site_pedidos_limite enable row level security;
revoke all on public.site_pedidos_limite from public, anon, authenticated;
grant all on public.site_pedidos_limite to service_role;

-- p = {ip, nome, fone, email, doc, cidade, obs, itens: [{c: código, q: quantidade}]}
create or replace function public.pedido_site(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.clients; q uuid; n text; tot numeric; qtd_itens int; n_atac int; itens jsonb;
        v_nome text := left(btrim(coalesce(p->>'nome', '')), 120);
        v_fone text := regexp_replace(coalesce(p->>'fone', ''), '\D', '', 'g');
        v_doc text := regexp_replace(coalesce(p->>'doc', ''), '\D', '', 'g');
        v_email text := lower(left(btrim(coalesce(p->>'email', '')), 120));
        v_ip text := left(coalesce(p->>'ip', ''), 80);
begin
  if auth.uid() is not null then raise exception 'só a função do site grava'; end if;
  if length(v_nome) < 3 then raise exception 'informe o seu nome'; end if;
  if length(v_fone) not between 10 and 13 then raise exception 'informe um WhatsApp com DDD'; end if;
  if v_doc <> '' and length(v_doc) not in (11, 14) then raise exception 'CPF ou CNPJ inválido'; end if;
  if v_email <> '' and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'e-mail inválido'; end if;
  if jsonb_typeof(p->'itens') is distinct from 'array' or jsonb_array_length(p->'itens') = 0 then raise exception 'a lista está vazia'; end if;
  if jsonb_array_length(p->'itens') > 100 then raise exception 'a lista passou de 100 itens; fale com a gente pelo WhatsApp'; end if;
  -- limites: 3 por hora do mesmo aparelho/rede e 60 por dia no total
  if v_ip <> '' and (select count(*) from public.site_pedidos_limite where ip = v_ip and criado_em > now() - interval '1 hour') >= 3 then
    raise exception 'muitos pedidos seguidos; tente daqui a pouco ou chame no WhatsApp';
  end if;
  if (select count(*) from public.quotes where origem = 'site' and created_at > now() - interval '24 hours') >= 60 then
    raise exception 'não foi possível receber agora; chame no WhatsApp';
  end if;

  -- Junta itens repetidos pelo código: [{"id": produto, "qtd": n}]
  select coalesce(jsonb_agg(jsonb_build_object('id', pr.id, 'qtd', t.qtd)), '[]'::jsonb) into itens
    from (select x->>'c' code, sum(case when coalesce(x->>'q', '') ~ '^\d{1,5}$' then (x->>'q')::numeric end) qtd
            from jsonb_array_elements(p->'itens') x group by 1) t
    left join lateral (select id from public.products where code::text = t.code and coalesce(active, true) and price > 0 limit 1) pr on true;
  if exists (select 1 from jsonb_array_elements(itens) x where x->>'id' is null) then
    raise exception 'um dos produtos não está mais disponível; atualize a página';
  end if;
  if exists (select 1 from jsonb_array_elements(itens) x where (x->>'qtd') is null or (x->>'qtd')::numeric <= 0) then
    raise exception 'quantidade inválida';
  end if;

  -- Cliente já cadastrado (pelo CPF/CNPJ ou pelo telefone): o orçamento já sai ligado a ele.
  if v_doc <> '' then select * into c from public.clients where regexp_replace(coalesce(doc, ''), '\D', '', 'g') = v_doc limit 1; end if;
  if c.id is null then select * into c from public.clients where right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) = right(v_fone, 10) limit 1; end if;

  select round(sum(round(t.qtd * pr.v, 2)), 2), count(*), count(*) filter (where t.qtd >= 6 and p2.price_wholesale > 0)
    into tot, qtd_itens, n_atac
    from (select (x->>'id')::uuid id, (x->>'qtd')::numeric qtd from jsonb_array_elements(itens) x) t
    join public.products p2 on p2.id = t.id
    cross join lateral (select case when t.qtd >= 6 and p2.price_wholesale > 0 then p2.price_wholesale else p2.price end as v) pr;

  insert into public.quotes (client_id, client_code, client_name, client_doc, client_phone, client_email, observations, employee_name,
                             discount_percent, total, items_count, status, origem, price_table)
  values (c.id, c.code, coalesce(c.name, upper(v_nome)), coalesce(nullif(v_doc, ''), c.doc), coalesce(c.phone, v_fone), coalesce(nullif(v_email, ''), c.email),
          concat_ws(' ', 'Pedido de orçamento feito no site.',
                    case when c.id is null then 'Cliente novo (não achei no cadastro).' end,
                    'Contato: ' || v_nome || ', WhatsApp ' || v_fone || coalesce(', ' || nullif(v_email, ''), '') || '.',
                    case when nullif(btrim(coalesce(p->>'cidade', '')), '') is not null then 'Cidade: ' || left(btrim(p->>'cidade'), 80) || '.' end,
                    case when nullif(btrim(coalesce(p->>'obs', '')), '') is not null then 'Recado: ' || left(btrim(p->>'obs'), 500) end),
          'Pedido pelo site', 0, tot, qtd_itens, 'rascunho', 'site', case when n_atac = qtd_itens then 'atacado' when n_atac = 0 then 'varejo' end)
  returning id, number into q, n;

  insert into public.quote_items (quote_id, product_id, code, description, brand, unit, quantity, unit_price, total, ref_price)
    select q, p2.id, p2.code, p2.description, p2.brand, p2.unit, t.qtd, pr.v, round(t.qtd * pr.v, 2), pr.v
    from (select (x->>'id')::uuid id, (x->>'qtd')::numeric qtd from jsonb_array_elements(itens) x) t
    join public.products p2 on p2.id = t.id
    cross join lateral (select case when t.qtd >= 6 and p2.price_wholesale > 0 then p2.price_wholesale else p2.price end as v) pr
    order by p2.description;

  if v_ip <> '' then insert into public.site_pedidos_limite (ip) values (v_ip); end if;
  delete from public.site_pedidos_limite where criado_em < now() - interval '2 days';

  begin
    perform net.http_post(url := 'https://mhwilrexiplamaziufmm.supabase.co/functions/v1/avisos',
                          body := jsonb_build_object('acao', 'pedido', 'id', q),
                          headers := '{"Content-Type": "application/json"}'::jsonb);
  exception when others then null; -- sem aviso no celular, o pedido continua valendo
  end;

  return jsonb_build_object('numero', n, 'itens', qtd_itens);
end $$;
revoke all on function public.pedido_site(jsonb) from public, anon, authenticated;
grant execute on function public.pedido_site(jsonb) to service_role;

-- Conferência: nada aberto para o navegador.
select has_function_privilege('anon', 'public.pedido_site(jsonb)', 'execute') anon_pede,
       has_table_privilege('anon', 'public.site_pedidos_limite', 'select') anon_le_limite;
