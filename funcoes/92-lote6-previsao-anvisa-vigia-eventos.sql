-- 92 (20/12/2026, T.I.): lote 6 de melhorias (pedido do dono).
-- 41  previsão de vendas: vendas por semana de cada produto + pedidos recorrentes + saldo de empenhos (a conta é feita na tela).
-- 42  catálogo por segmento: o que os clientes de cada segmento compram.
-- 175 vendas pelo clima: quais clientes compram os produtos sugeridos para a semana.
-- 128 alerta ANVISA: situação do registro de cada produto, conferida toda semana nos dados abertos da ANVISA (workflow "ANVISA").
-- 129 vigia fiscal: notas técnicas da NF-e, documentação da NFS-e e notícias da Receita (workflow "Vigia fiscal").
-- 178 eventos da região: datas com aviso semanas antes (o administrador edita).
-- As funções de gravação da ANVISA e do vigia são só do workflow (sem login).

-- ---------- 41 Previsão de vendas ----------
create or replace function public.previsao_dados(p_dias int default 182)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare hoje date := (now() at time zone 'America/Bahia')::date; ini date; r jsonb;
begin
  if not (public.eh_admin() or public.tem_acesso('vendas')) then raise exception 'sem acesso às Vendas'; end if;
  ini := hoje - least(greatest(coalesce(p_dias, 182), 28), 730);
  with itens as (
    select si.product_id, s.date, si.quantity, si.total
      from public.sale_items si join public.sales s on s.id = si.sale_id
     where s.status = 'confirmada' and not coalesce(s.bonificacao, false) and s.date >= ini and si.product_id is not null)
  select jsonb_build_object(
    'hoje', hoje, 'inicio', ini,
    'primeira_venda', (select min(date) from public.sales where status = 'confirmada'),
    'semanas', coalesce((select jsonb_agg(jsonb_build_object('p', product_id, 's', semana, 'q', q, 't', t) order by semana)
        from (select product_id, date_trunc('week', date)::date semana, sum(quantity) q, sum(total) t from itens group by 1, 2) w), '[]'),
    'meses', coalesce((select jsonb_agg(jsonb_build_object('m', mes, 't', t, 'n', n) order by mes)
        from (select to_char(date, 'YYYY-MM') mes, sum(total) t, count(*) n from public.sales
               where status = 'confirmada' and not coalesce(bonificacao, false) group by 1) m), '[]'),
    'produtos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'description', p.description, 'brand', p.brand,
        'unit', p.unit, 'stock', p.stock, 'price', p.price, 'cost', p.cost))
        from public.products p where coalesce(p.active, true) and (p.id in (select product_id from itens)
          or p.id in (select (x->>'id')::uuid from public.pedidos_recorrentes pr, jsonb_array_elements(pr.itens) x where pr.ativo and x->>'id' ~ '^[0-9a-f-]{36}$')
          or p.id in (select ci.product_id from public.contrato_itens ci join public.empenho_itens ei on ei.contrato_item_id = ci.id
                        join public.empenhos e on e.id = ei.empenho_id where e.situacao = 'aberto'))), '[]'),
    -- entregas dos pedidos recorrentes nos próximos 30 dias
    'recorrentes', coalesce((select jsonb_agg(jsonb_build_object('p', (x->>'id')::uuid, 'q', (x->>'qtd')::numeric * (1 + floor(greatest(0, 29 - (pr.proxima - hoje)) / pr.a_cada_dias)::int),
        'proxima', pr.proxima))
        from public.pedidos_recorrentes pr, jsonb_array_elements(pr.itens) x
       where pr.ativo and pr.proxima <= hoje + 30 and x->>'id' ~ '^[0-9a-f-]{36}$' and coalesce(x->>'qtd', '') ~ '^[0-9.]+$'), '[]'),
    -- empenhos em aberto (ainda vão ser entregues)
    'empenhos', coalesce((select jsonb_agg(jsonb_build_object('p', ci.product_id, 'q', ei.quantidade * coalesce(ci.fator, 1), 'prazo', e.prazo))
        from public.empenho_itens ei join public.empenhos e on e.id = ei.empenho_id join public.contrato_itens ci on ci.id = ei.contrato_item_id
       where e.situacao = 'aberto' and ci.product_id is not null), '[]'))
  into r;
  return r;
end $$;
revoke execute on function public.previsao_dados(int) from public, anon;
grant execute on function public.previsao_dados(int) to authenticated;

-- ---------- 42 Catálogo por segmento ----------
-- Produtos que os clientes do segmento compraram no último ano (quantidade e quantos clientes).
create or replace function public.catalogo_segmento(p_segmento text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.eh_admin() or public.tem_acesso('vendas') or public.tem_acesso('orcamentos')) then raise exception 'sem acesso'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('p', product_id, 'q', q, 'clientes', n) order by n desc, q desc)
    from (select si.product_id, sum(si.quantity) q, count(distinct c.id) n
            from public.sale_items si join public.sales s on s.id = si.sale_id join public.clients c on c.code = s.client_code
           where s.status = 'confirmada' and s.date >= (now() at time zone 'America/Bahia')::date - 365
             and si.product_id is not null and c.segmento = p_segmento
           group by 1) x), '[]');
end $$;
revoke execute on function public.catalogo_segmento(text) from public, anon;
grant execute on function public.catalogo_segmento(text) to authenticated;

-- ---------- 175 Quem compra estes produtos (ou é destes segmentos) ----------
create or replace function public.clientes_que_compram(p_produtos uuid[], p_segmentos text[] default '{}')
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.eh_admin() or public.tem_acesso('vendas') or public.tem_acesso('clientes')) then raise exception 'sem acesso'; end if;
  return coalesce((select jsonb_agg(x order by (x->>'qtd')::numeric desc nulls last, x->>'ultima' desc nulls last) from (
    select jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'phone', c.phone, 'segmento', c.segmento,
             'ultima', max(s.date), 'qtd', coalesce(sum(si.quantity) filter (where si.product_id = any(coalesce(p_produtos, '{}'))), 0),
             'produtos', array_remove(array_agg(distinct si.product_id) filter (where si.product_id = any(coalesce(p_produtos, '{}'))), null)) x
      from public.clients c
      left join public.sales s on s.client_code = c.code and s.status = 'confirmada' and s.date >= (now() at time zone 'America/Bahia')::date - 365
      left join public.sale_items si on si.sale_id = s.id
     group by c.id
    having bool_or(si.product_id = any(coalesce(p_produtos, '{}'))) or c.segmento = any(coalesce(p_segmentos, '{}'))
     limit 60) y), '[]');
end $$;
revoke execute on function public.clientes_que_compram(uuid[], text[]) from public, anon;
grant execute on function public.clientes_que_compram(uuid[], text[]) to authenticated;

-- ---------- 128 Situação ANVISA ----------
create table if not exists public.anvisa_alertas (
  product_id uuid not null references public.products(id) on delete cascade,
  numero text not null,
  situacao text not null check (situacao in ('ok', 'vencendo', 'vencido', 'cancelado', 'nao_encontrado')),
  vencimento date,
  nome_anvisa text,
  empresa text,
  atualizado_anvisa date,
  primeiro_em timestamptz not null default now(),
  verificado_em timestamptz not null default now(),
  primary key (product_id, numero)
);
alter table public.anvisa_alertas enable row level security;
revoke all on public.anvisa_alertas from public, anon;
grant select on public.anvisa_alertas to authenticated;
grant all on public.anvisa_alertas to service_role;
drop policy if exists anvisa_alertas_ler on public.anvisa_alertas;
create policy anvisa_alertas_ler on public.anvisa_alertas for select to authenticated using (public.eh_liberado());

-- Números a conferir (workflow): registros/notificações ANVISA dos produtos ativos.
create or replace function public.anvisa_numeros()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null then raise exception 'só o workflow lê'; end if;
  return coalesce((select jsonb_agg(distinct jsonb_build_object('p', d.product_id, 'n', regexp_replace(d.numero, '\D', '', 'g')))
    from public.produto_documentos d join public.products p on p.id = d.product_id
   where d.tipo = 'anvisa' and coalesce(p.active, true) and length(regexp_replace(coalesce(d.numero, ''), '\D', '', 'g')) >= 9), '[]');
end $$;
revoke all on function public.anvisa_numeros() from public, anon, authenticated;

-- Grava a conferência da semana: p = [{p, n, situacao, vencimento, nome, empresa, atualizado}]. Troca tudo (o que saiu da lista sai da tabela).
create or replace function public.anvisa_gravar(p jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is not null then raise exception 'só o workflow grava'; end if;
  if jsonb_typeof(p) <> 'array' then raise exception 'esperava uma lista'; end if;
  drop table if exists _anv;
  create temp table _anv on commit drop as
    select x.p product_id, x.n numero, x.situacao, x.vencimento, left(x.nome, 300) nome, left(x.empresa, 200) empresa, x.atualizado
      from jsonb_to_recordset(p) as x(p uuid, n text, situacao text, vencimento date, nome text, empresa text, atualizado date)
     where x.p is not null and x.n is not null and x.situacao in ('ok', 'vencendo', 'vencido', 'cancelado', 'nao_encontrado');
  delete from public.anvisa_alertas a where not exists (select 1 from _anv t where t.product_id = a.product_id and t.numero = a.numero);
  insert into public.anvisa_alertas as a (product_id, numero, situacao, vencimento, nome_anvisa, empresa, atualizado_anvisa)
  select product_id, numero, situacao, vencimento, nome, empresa, atualizado from _anv
  on conflict (product_id, numero) do update set
    primeiro_em = case when a.situacao is distinct from excluded.situacao then now() else a.primeiro_em end,
    situacao = excluded.situacao, vencimento = excluded.vencimento, nome_anvisa = excluded.nome_anvisa,
    empresa = excluded.empresa, atualizado_anvisa = excluded.atualizado_anvisa, verificado_em = now();
  select count(*) into n from _anv;
  return json_build_object('conferidos', n, 'alertas', (select count(*) from public.anvisa_alertas where situacao <> 'ok'));
end $$;
revoke all on function public.anvisa_gravar(jsonb) from public, anon, authenticated;

-- ---------- 129 Vigia fiscal ----------
create table if not exists public.vigia_fiscal (
  chave text primary key,
  fonte text not null check (fonte in ('nfe', 'nfse', 'receita')),
  titulo text not null,
  data date,
  resumo text,
  link text,
  relevancia text not null default 'media' check (relevancia in ('alta', 'media', 'baixa')),
  para_nos text,
  avisado boolean not null default false,
  lido boolean not null default false,
  criado_em timestamptz not null default now()
);
create index if not exists vigia_fiscal_data_idx on public.vigia_fiscal (data desc);
alter table public.vigia_fiscal enable row level security;
revoke all on public.vigia_fiscal from public, anon;
grant select on public.vigia_fiscal to authenticated;
grant update (lido) on public.vigia_fiscal to authenticated;
grant all on public.vigia_fiscal to service_role;
drop policy if exists vigia_ler on public.vigia_fiscal;
drop policy if exists vigia_lido on public.vigia_fiscal;
create policy vigia_ler on public.vigia_fiscal for select to authenticated using (public.eh_liberado());
create policy vigia_lido on public.vigia_fiscal for update to authenticated using (public.eh_admin() or public.tem_acesso('financeiro'))
  with check (public.eh_admin() or public.tem_acesso('financeiro'));

-- p = [{chave, fonte, titulo, data, resumo, link, relevancia, para_nos}]. Na primeira carga tudo entra como já avisado
-- (o celular só toca com o que for novo daqui para a frente).
create or replace function public.vigia_gravar(p jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare primeira boolean; antes int; depois int;
begin
  if auth.uid() is not null then raise exception 'só o workflow grava'; end if;
  if jsonb_typeof(p) <> 'array' then raise exception 'esperava uma lista'; end if;
  select count(*) = 0, count(*) into primeira, antes from public.vigia_fiscal;
  insert into public.vigia_fiscal as v (chave, fonte, titulo, data, resumo, link, relevancia, para_nos, avisado)
  select left(x.chave, 300), x.fonte, left(x.titulo, 500), x.data, left(x.resumo, 2000), left(x.link, 1000),
         coalesce(x.relevancia, 'media'), left(x.para_nos, 1000), primeira
    from jsonb_to_recordset(p) as x(chave text, fonte text, titulo text, data date, resumo text, link text, relevancia text, para_nos text)
   where x.chave is not null and x.titulo is not null and x.fonte in ('nfe', 'nfse', 'receita')
  on conflict (chave) do update set titulo = excluded.titulo, data = coalesce(excluded.data, v.data), resumo = coalesce(excluded.resumo, v.resumo),
    link = coalesce(excluded.link, v.link), relevancia = excluded.relevancia, para_nos = excluded.para_nos;
  select count(*) into depois from public.vigia_fiscal;
  return json_build_object('novos', depois - antes, 'total', depois, 'primeira', primeira);
end $$;
revoke all on function public.vigia_gravar(jsonb) from public, anon, authenticated;

-- ---------- 178 Eventos da região ----------
create table if not exists public.eventos_regiao (
  id bigint generated by default as identity primary key,
  nome text not null,
  inicio date not null,
  fim date,
  local text,
  avisar_dias int not null default 30 check (avisar_dias between 3 and 120),
  produtos text,           -- o que oferecer
  publico text,            -- para quem oferecer (organizadores, buffets, segmentos)
  segmentos text[] not null default '{}',
  confirmado boolean not null default false,
  recorrente_anual boolean not null default false,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
create unique index if not exists eventos_regiao_nome_ini on public.eventos_regiao (nome, inicio);
alter table public.eventos_regiao enable row level security;
revoke all on public.eventos_regiao from public, anon;
grant select, insert, update, delete on public.eventos_regiao to authenticated;
grant all on public.eventos_regiao to service_role;
drop policy if exists eventos_ler on public.eventos_regiao;
drop policy if exists eventos_gravar on public.eventos_regiao;
create policy eventos_ler on public.eventos_regiao for select to authenticated using (public.eh_liberado());
create policy eventos_gravar on public.eventos_regiao for all to authenticated using (public.eh_admin()) with check (public.eh_admin());

insert into public.eventos_regiao (nome, inicio, fim, local, avisar_dias, produtos, publico, segmentos, confirmado, recorrente_anual) values
  ('Réveillon', '2026-12-31', '2027-01-01', 'Barreiras', 14, 'Copos e pratos descartáveis, sacos de lixo, água sanitária, desinfetante, papel toalha',
   'Buffets, clubes, bares, restaurantes e organizadores de festa', '{"Restaurantes e lanchonetes","Lazer e eventos","Hotéis e pousadas"}', true, true),
  ('Volta às aulas', '2027-02-01', null, 'Barreiras e região', 30, 'Papel higiênico, papel toalha, sabonete líquido, desinfetante, álcool 70, sacos de lixo',
   'Escolas, creches e prefeituras (Secretaria de Educação)', '{"Escolas e creches","Órgãos públicos"}', false, true),
  ('Carnaval', '2027-02-06', '2027-02-10', 'Barreiras e região', 30, 'Copos descartáveis, sacos de lixo grandes, água sanitária, desinfetante, luvas',
   'Organizadores, blocos, bares, clubes e prefeituras', '{"Lazer e eventos","Restaurantes e lanchonetes"}', true, true),
  ('Dia das Mães', '2027-05-09', null, 'Barreiras', 21, 'Descartáveis, guardanapos, sacos de lixo, detergente',
   'Restaurantes, buffets e salões de festa', '{"Restaurantes e lanchonetes","Lazer e eventos"}', true, true),
  ('Aniversário de Barreiras', '2027-05-26', null, 'Barreiras', 30, 'Copos descartáveis, sacos de lixo, água sanitária, desinfetante',
   'Prefeitura, organizadores dos shows, bares e ambulantes', '{"Lazer e eventos","Restaurantes e lanchonetes"}', true, true),
  ('Bahia Farm Show', '2027-06-07', '2027-06-12', 'Luís Eduardo Magalhães', 45, 'Copos e pratos descartáveis, papel toalha, papel higiênico, sabonete, sacos de lixo, desinfetante',
   'Expositores, estandes, buffets e restaurantes da feira (confirmar a data no site da feira)', '{"Lazer e eventos","Restaurantes e lanchonetes","Empresas de limpeza"}', false, true),
  ('São João', '2027-06-18', '2027-06-24', 'Barreiras e região', 30, 'Copos e pratos descartáveis, sacos de lixo, água sanitária, detergente',
   'Prefeitura, quadrilhas, barracas, escolas (festas juninas) e restaurantes (data a confirmar)', '{"Lazer e eventos","Escolas e creches","Restaurantes e lanchonetes","Órgãos públicos"}', false, true),
  ('Dia dos Pais', '2027-08-08', null, 'Barreiras', 21, 'Descartáveis, guardanapos, sacos de lixo, detergente',
   'Restaurantes, churrascarias e buffets', '{"Restaurantes e lanchonetes","Lazer e eventos"}', true, true),
  ('Formaturas', '2027-12-01', '2027-12-20', 'Barreiras', 45, 'Copos e pratos descartáveis, guardanapos, sacos de lixo, papel toalha, sabonete',
   'Buffets, salões de festa e comissões de formatura', '{"Lazer e eventos","Restaurantes e lanchonetes"}', false, true),
  ('Natal', '2027-12-25', null, 'Barreiras', 21, 'Descartáveis, sacos de lixo, detergente, água sanitária',
   'Mercados, restaurantes, buffets e condomínios', '{"Mercados e padarias","Restaurantes e lanchonetes","Condomínios"}', true, true)
on conflict (nome, inicio) do nothing;

-- Evento recorrente que já passou: a tela e o aviso mostram a mesma data no ano seguinte (não muda a tabela).
create or replace function public.eventos_proximos(p_dias int default 120)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare hoje date := (now() at time zone 'America/Bahia')::date;
begin
  if not public.eh_liberado() then raise exception 'sem acesso'; end if;
  return coalesce((select jsonb_agg(to_jsonb(e) || jsonb_build_object('quando', q.ini, 'ate', q.fim, 'faltam', q.ini - hoje,
                                    'avisar_em', q.ini - e.avisar_dias) order by q.ini)
    from public.eventos_regiao e,
         lateral (select case when coalesce(e.fim, e.inicio) < hoje and e.recorrente_anual
                              then (e.inicio + make_interval(years => (extract(year from hoje)::int - extract(year from e.inicio)::int)
                                     + case when (e.inicio + make_interval(years => extract(year from hoje)::int - extract(year from e.inicio)::int))::date
                                                 + coalesce(e.fim - e.inicio, 0) < hoje then 1 else 0 end))::date
                              else e.inicio end ini) a,
         lateral (select a.ini, a.ini + coalesce(e.fim - e.inicio, 0) fim) q
   where e.ativo and q.fim >= hoje and q.ini <= hoje + p_dias), '[]');
end $$;
revoke execute on function public.eventos_proximos(int) from public, anon;
grant execute on function public.eventos_proximos(int) to authenticated;

-- Conferência
select (select count(*) from public.eventos_regiao) eventos,
       has_function_privilege('authenticated', 'public.anvisa_gravar(jsonb)', 'execute') anvisa_aberta,
       has_function_privilege('authenticated', 'public.vigia_gravar(jsonb)', 'execute') vigia_aberta;
