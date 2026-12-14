-- 60 (14/12/2026, T.I. da nuvem): pedido pelo cliente (pedido do dono).
-- Cada cliente pode ter um link próprio (#/p/<token>) com o catálogo e os preços (varejo; atacado a partir de 6 un. do item).
-- O cliente monta o pedido sozinho e ele entra como orçamento em rascunho (quotes.origem = 'cliente') para o vendedor conferir
-- estoque, frete e pagamento. O link não mostra estoque, custo nem dados de outros clientes.
-- Proteções: token aleatório de 32 caracteres; até 10 pedidos por link em 24 h; até 200 itens; o administrador ou quem tem
-- Orçamentos desativa o link a qualquer hora. Cada pedido avisa no celular quem tem Orçamentos (função "avisos", ação "pedido").

alter table public.quotes add column if not exists origem text;

create table if not exists public.pedido_links (
  token text primary key default replace(gen_random_uuid()::text, '-', ''),
  client_id uuid not null references public.clients(id) on delete cascade,
  ativo boolean not null default true,
  criado_por text,
  criado_em timestamptz not null default now(),
  ultimo_acesso timestamptz,
  ultimo_pedido timestamptz,
  pedidos int not null default 0
);
create index if not exists pedido_links_cliente_idx on public.pedido_links (client_id);
alter table public.pedido_links enable row level security;
revoke all on public.pedido_links from anon;
grant select, insert, update, delete on public.pedido_links to authenticated;
grant all on public.pedido_links to service_role;
drop policy if exists pedido_links_tudo on public.pedido_links;
create policy pedido_links_tudo on public.pedido_links for all to authenticated using (public.tem_acesso('orcamentos')) with check (public.tem_acesso('orcamentos'));

-- Catálogo do link: nome do cliente, contato da empresa e produtos ativos com preço (sem estoque e sem custo).
create or replace function public.pedido_catalogo(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.pedido_links; c public.clients;
begin
  select * into l from public.pedido_links where token = p_token and ativo;
  if not found then return null; end if;
  select * into c from public.clients where id = l.client_id;
  update public.pedido_links set ultimo_acesso = now() where token = p_token;
  return jsonb_build_object(
    'cliente', c.name, 'codigo', c.code, 'atacado_min', 6,
    'empresa', (select jsonb_build_object('nome', name, 'fone', phone, 'email', email) from public.company_settings where id = 1),
    'produtos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'codigo', p.code, 'descricao', p.description, 'marca', p.brand, 'unidade', p.unit,
                                 'grupo', coalesce(nullif(trim(p.group_name), ''), 'Outros'), 'varejo', round(p.price, 2),
                                 'atacado', case when p.price_wholesale > 0 then round(p.price_wholesale, 2) end, 'caixa', nullif(p.box_info, ''))
                               order by coalesce(nullif(trim(p.group_name), ''), 'Outros'), p.description)
                          from public.products p where coalesce(p.active, true) and p.price > 0), '[]'::jsonb));
end $$;

-- Envia o pedido: p_itens = [{"id": "<produto>", "qtd": 3}, ...]. Devolve o número do orçamento criado.
create or replace function public.pedido_enviar(p_token text, p_itens jsonb, p_obs text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.pedido_links; c public.clients; q uuid; n text; tot numeric; qtd_itens int; n_atac int;
begin
  select * into l from public.pedido_links where token = p_token and ativo for update;
  if not found then raise exception 'link de pedido inválido ou desativado'; end if;
  if jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) = 0 then raise exception 'o pedido está vazio'; end if;
  if jsonb_array_length(p_itens) > 200 then raise exception 'o pedido passou de 200 itens'; end if;
  if (select count(*) from public.quotes where origem = 'cliente' and client_id = l.client_id and created_at > now() - interval '24 hours') >= 10 then
    raise exception 'limite de 10 pedidos por dia neste link; fale com a HIGIVARO pelo WhatsApp';
  end if;
  select * into c from public.clients where id = l.client_id;

  create temp table if not exists pedido_tmp (product_id uuid, qtd numeric) on commit drop;
  delete from pedido_tmp;
  insert into pedido_tmp
    select (x->>'id')::uuid, sum((x->>'qtd')::numeric) from jsonb_array_elements(p_itens) x group by 1;
  if exists (select 1 from pedido_tmp where qtd is null or qtd <= 0 or qtd > 99999 or qtd <> trunc(qtd)) then raise exception 'quantidade inválida no pedido'; end if;
  if exists (select 1 from pedido_tmp t left join public.products p on p.id = t.product_id where p.id is null or not coalesce(p.active, true) or not p.price > 0) then
    raise exception 'um dos produtos não está mais disponível; atualize a página';
  end if;

  select round(sum(round(t.qtd * case when t.qtd >= 6 and p.price_wholesale > 0 then p.price_wholesale else p.price end, 2)), 2), count(*),
         count(*) filter (where t.qtd >= 6 and p.price_wholesale > 0)
    into tot, qtd_itens, n_atac
    from pedido_tmp t join public.products p on p.id = t.product_id;

  insert into public.quotes (client_id, client_code, client_name, client_doc, client_phone, client_email, observations, employee_name,
                             discount_percent, total, items_count, status, origem, price_table)
  values (c.id, c.code, c.name, c.doc, c.phone, c.email,
          trim('Pedido feito pelo cliente no link. ' || coalesce(left(nullif(trim(p_obs), ''), 500), '')), 'Pedido pelo link',
          0, tot, qtd_itens, 'rascunho', 'cliente', case when n_atac = qtd_itens then 'atacado' when n_atac = 0 then 'varejo' end)
  returning id, number into q, n;

  insert into public.quote_items (quote_id, product_id, code, description, brand, unit, quantity, unit_price, total, ref_price)
    select q, p.id, p.code, p.description, p.brand, p.unit, t.qtd, pr.v, round(t.qtd * pr.v, 2), pr.v
    from pedido_tmp t join public.products p on p.id = t.product_id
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

revoke all on function public.pedido_catalogo(text) from public;
revoke all on function public.pedido_enviar(text, jsonb, text) from public;
grant execute on function public.pedido_catalogo(text) to anon, authenticated, service_role;
grant execute on function public.pedido_enviar(text, jsonb, text) to anon, authenticated, service_role;

-- Conferência: o link fecha a tabela para quem não entrou e abre só as duas funções.
select has_table_privilege('anon', 'public.pedido_links', 'select') anon_le_links,
       has_function_privilege('anon', 'public.pedido_enviar(text, jsonb, text)', 'execute') anon_envia;
