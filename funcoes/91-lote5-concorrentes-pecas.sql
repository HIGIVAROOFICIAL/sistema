-- 91 (20/12/2026, T.I.): lote 5 de melhorias (pedido do dono).
-- 165 concorrentes da região: empresas do ramo (dados abertos da Receita, gravados pelo workflow "Prospecção (Receita)")
--     e quem ganhou as licitações do nosso ramo na região (resultados do PNCP, workflow "Concorrentes (PNCP)").
-- 103, 107+108 e 138: peças de licitação (impugnação, esclarecimento, recurso, contrarrazões e prova de equivalência de marca)
--     ficam guardadas em licitacao_pecas para continuar depois.
-- Tudo dentro da área "licitacoes". As funções de importação são só do workflow (sem login).

-- ---------- Concorrentes pela Receita ----------
create table if not exists public.concorrentes (
  cnpj text primary key,
  razao text, fantasia text,
  cnae text, cnae_desc text,
  secundarias text[] not null default '{}',
  nivel text not null default 'direto' check (nivel in ('direto', 'tambem', 'fabricante', 'embalagens')),
  porte text, mei boolean not null default false, matriz boolean,
  cidade text, uf text, municipio text, km int,
  abertura date, fone text, email text,
  ativa boolean not null default true,
  base text, atualizado_em timestamptz not null default now()
);
create index if not exists concorrentes_km_idx on public.concorrentes (km);
alter table public.concorrentes enable row level security;
revoke all on public.concorrentes from public, anon;
grant select on public.concorrentes to authenticated;
grant all on public.concorrentes to service_role;
drop policy if exists concorrentes_ler on public.concorrentes;
create policy concorrentes_ler on public.concorrentes for select to authenticated using (public.tem_acesso('licitacoes'));

create or replace function public.concorrentes_importar(p_base text, p jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is not null then raise exception 'só o workflow importa'; end if;
  insert into public.concorrentes as c (cnpj, razao, fantasia, cnae, cnae_desc, secundarias, nivel, porte, mei, matriz, cidade, uf, municipio, km,
                                        abertura, fone, email, ativa, base, atualizado_em)
  select x.cnpj, x.razao, x.fantasia, x.cnae, x.cnae_desc, coalesce(x.secundarias, '{}'), coalesce(x.nivel, 'direto'), x.porte, coalesce(x.mei, false),
         x.matriz, x.cidade, x.uf, x.municipio, x.km, x.abertura, x.fone, x.email, true, p_base, now()
    from jsonb_to_recordset(p) as x(cnpj text, razao text, fantasia text, cnae text, cnae_desc text, secundarias text[], nivel text, porte text,
                                    mei boolean, matriz boolean, cidade text, uf text, municipio text, km int, abertura date, fone text, email text)
   where x.cnpj ~ '^\d{14}$'
  on conflict (cnpj) do update set razao = excluded.razao, fantasia = excluded.fantasia, cnae = excluded.cnae, cnae_desc = excluded.cnae_desc,
    secundarias = excluded.secundarias, nivel = excluded.nivel, porte = excluded.porte, mei = excluded.mei, matriz = excluded.matriz,
    cidade = excluded.cidade, uf = excluded.uf, municipio = excluded.municipio, km = excluded.km, abertura = excluded.abertura,
    fone = excluded.fone, email = excluded.email, ativa = true, base = excluded.base, atualizado_em = now();
  get diagnostics n = row_count;
  return json_build_object('gravadas', n);
end $$;
revoke all on function public.concorrentes_importar(text, jsonb) from public, anon, authenticated;

-- Quem não veio na base nova saiu do ramo ou fechou.
create or replace function public.concorrentes_concluir(p_base text)
returns json language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is not null then raise exception 'só o workflow importa'; end if;
  update public.concorrentes set ativa = false where ativa and coalesce(base, '') < p_base;
  get diagnostics n = row_count;
  update public.company_settings set prospeccao_config = coalesce(prospeccao_config, '{}'::jsonb)
         || jsonb_build_object('concorrentes_base', p_base, 'concorrentes', (select count(*) from public.concorrentes where ativa))
   where id = 1;
  return json_build_object('sairam', n);
end $$;
revoke all on function public.concorrentes_concluir(text) from public, anon, authenticated;

-- ---------- Resultados das licitações do ramo (PNCP) ----------
create table if not exists public.lic_compras (
  chave text primary key,                      -- número de controle do PNCP
  orgao text, orgao_cnpj text, unidade text, municipio text, uf text, codigo_ibge text, km int,
  modalidade text, numero text, objeto text,
  encerramento timestamp, link_pncp text,
  itens int not null default 0, com_resultado int not null default 0,
  completo boolean not null default false,
  verificado_em timestamptz, criado_em timestamptz not null default now()
);
create index if not exists lic_compras_encerramento_idx on public.lic_compras (encerramento);

create table if not exists public.lic_resultados (
  chave text not null references public.lic_compras (chave) on delete cascade,
  item int not null, seq int not null default 1,
  descricao text, unidade text, quantidade numeric, valor_estimado numeric,
  fornecedor_cnpj text, fornecedor_nome text, porte text, me_epp boolean,
  quantidade_homologada numeric, valor_unitario numeric, valor_total numeric,
  data_resultado date,
  primary key (chave, item, seq)
);
create index if not exists lic_resultados_fornecedor_idx on public.lic_resultados (fornecedor_cnpj);

alter table public.lic_compras enable row level security;
alter table public.lic_resultados enable row level security;
revoke all on public.lic_compras, public.lic_resultados from public, anon;
grant select on public.lic_compras, public.lic_resultados to authenticated;
grant all on public.lic_compras, public.lic_resultados to service_role;
drop policy if exists lic_compras_ler on public.lic_compras;
create policy lic_compras_ler on public.lic_compras for select to authenticated using (public.tem_acesso('licitacoes'));
drop policy if exists lic_resultados_ler on public.lic_resultados;
create policy lic_resultados_ler on public.lic_resultados for select to authenticated using (public.tem_acesso('licitacoes'));

-- O workflow manda a compra (dados do processo) e os itens com resultado; regrava os itens daquela compra.
create or replace function public.lic_resultados_gravar(p jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare k text := p->>'chave'; n int := 0;
begin
  if auth.uid() is not null then raise exception 'só o workflow grava'; end if;
  if k is null then raise exception 'sem chave'; end if;
  insert into public.lic_compras as c (chave, orgao, orgao_cnpj, unidade, municipio, uf, codigo_ibge, km, modalidade, numero, objeto, encerramento, link_pncp,
                                       itens, com_resultado, completo, verificado_em)
  values (k, p->>'orgao', p->>'orgao_cnpj', p->>'unidade', p->>'municipio', p->>'uf', p->>'codigo_ibge', nullif(p->>'km', '')::int, p->>'modalidade',
          p->>'numero', left(p->>'objeto', 4000), nullif(p->>'encerramento', '')::timestamp, p->>'link_pncp',
          coalesce((p->>'itens')::int, 0), coalesce((p->>'com_resultado')::int, 0), coalesce((p->>'completo')::boolean, false), now())
  on conflict (chave) do update set orgao = coalesce(excluded.orgao, c.orgao), orgao_cnpj = coalesce(excluded.orgao_cnpj, c.orgao_cnpj),
    unidade = coalesce(excluded.unidade, c.unidade), municipio = coalesce(excluded.municipio, c.municipio), uf = coalesce(excluded.uf, c.uf),
    codigo_ibge = coalesce(excluded.codigo_ibge, c.codigo_ibge), km = coalesce(excluded.km, c.km), modalidade = coalesce(excluded.modalidade, c.modalidade),
    numero = coalesce(excluded.numero, c.numero), objeto = coalesce(excluded.objeto, c.objeto), encerramento = coalesce(excluded.encerramento, c.encerramento),
    link_pncp = coalesce(excluded.link_pncp, c.link_pncp), itens = excluded.itens, com_resultado = excluded.com_resultado,
    completo = excluded.completo, verificado_em = now();
  if jsonb_typeof(p->'resultados') = 'array' then
    delete from public.lic_resultados where chave = k;
    insert into public.lic_resultados (chave, item, seq, descricao, unidade, quantidade, valor_estimado, fornecedor_cnpj, fornecedor_nome, porte, me_epp,
                                       quantidade_homologada, valor_unitario, valor_total, data_resultado)
    select k, x.item, coalesce(x.seq, 1), left(x.descricao, 2000), x.unidade, x.quantidade, x.valor_estimado, regexp_replace(coalesce(x.fornecedor_cnpj, ''), '\D', '', 'g'),
           x.fornecedor_nome, x.porte, x.me_epp, x.quantidade_homologada, x.valor_unitario, x.valor_total, x.data_resultado
      from jsonb_to_recordset(p->'resultados') as x(item int, seq int, descricao text, unidade text, quantidade numeric, valor_estimado numeric,
                                                   fornecedor_cnpj text, fornecedor_nome text, porte text, me_epp boolean, quantidade_homologada numeric,
                                                   valor_unitario numeric, valor_total numeric, data_resultado date)
     where x.item is not null
    on conflict do nothing;
    get diagnostics n = row_count;
  end if;
  return json_build_object('resultados', n);
end $$;
revoke all on function public.lic_resultados_gravar(jsonb) from public, anon, authenticated;

-- Painel: quem mais ganha as licitações do ramo na região (últimos p_dias) + concorrentes da Receita até p_km.
create or replace function public.concorrentes_painel(p_dias int default 365, p_km int default 400)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare nosso text; r jsonb;
begin
  if not public.tem_acesso('licitacoes') then raise exception 'sem acesso a Licitações'; end if;
  select regexp_replace(coalesce(cnpj, ''), '\D', '', 'g') into nosso from public.company_settings where id = 1;
  with res as (
    select r.*, c.municipio, c.uf, c.km, c.orgao from public.lic_resultados r join public.lic_compras c using (chave)
     where coalesce(r.data_resultado, c.encerramento::date) >= current_date - p_dias and coalesce(r.fornecedor_cnpj, '') <> ''
  ), vend as (
    select fornecedor_cnpj cnpj, max(fornecedor_nome) nome, max(porte) porte,
           count(distinct chave) licitacoes, count(*) itens, sum(coalesce(valor_total, valor_unitario * coalesce(quantidade_homologada, quantidade), 0)) total,
           max(data_resultado) ultima, count(distinct municipio) municipios,
           (array_agg(distinct municipio || '-' || uf) filter (where municipio is not null))[1:6] cidades,
           bool_or(me_epp) me_epp
      from res group by fornecedor_cnpj
  )
  select jsonb_build_object(
    'nosso', nosso,
    'compras', (select count(*) from public.lic_compras where coalesce(encerramento::date, current_date) >= current_date - p_dias),
    'com_resultado', (select count(*) from public.lic_compras where com_resultado > 0 and coalesce(encerramento::date, current_date) >= current_date - p_dias),
    'atualizado', (select max(verificado_em) from public.lic_compras),
    'receita_base', (select prospeccao_config->>'concorrentes_base' from public.company_settings where id = 1),
    'vencedores', coalesce((select jsonb_agg(jsonb_build_object('cnpj', v.cnpj, 'nome', coalesce(k.fantasia, k.razao, v.nome), 'razao', coalesce(k.razao, v.nome),
        'porte', coalesce(k.porte, v.porte), 'licitacoes', v.licitacoes, 'itens', v.itens, 'total', round(v.total, 2), 'ultima', v.ultima,
        'municipios', v.municipios, 'cidades', v.cidades, 'sede', k.cidade, 'uf', k.uf, 'km', k.km, 'nivel', k.nivel, 'nosso', coalesce(v.cnpj = nosso, false))
        order by v.total desc) from (select * from vend order by total desc limit 60) v left join public.concorrentes k on k.cnpj = v.cnpj), '[]'),
    'receita', coalesce((select jsonb_agg(jsonb_build_object('cnpj', k.cnpj, 'nome', coalesce(k.fantasia, k.razao), 'razao', k.razao, 'porte', k.porte,
        'cidade', k.cidade, 'uf', k.uf, 'km', k.km, 'nivel', k.nivel, 'abertura', k.abertura, 'cnae', k.cnae_desc,
        'ganhou', exists (select 1 from vend v where v.cnpj = k.cnpj)) order by k.km, k.razao)
        from (select * from public.concorrentes where ativa and km <= p_km and cnpj is distinct from nosso order by km, razao limit 400) k), '[]'),
    'por_nivel', coalesce((select jsonb_object_agg(nivel, n) from (select nivel, count(*) n from public.concorrentes where ativa and km <= p_km group by nivel) x), '{}')
  ) into r;
  return r;
end $$;
grant execute on function public.concorrentes_painel(int, int) to authenticated, service_role;

-- Ficha do concorrente: Receita + o que ganhou (itens e preços) + resumo por órgão.
create or replace function public.concorrente_ficha(p_cnpj text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c text := regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g'); r jsonb;
begin
  if not public.tem_acesso('licitacoes') then raise exception 'sem acesso a Licitações'; end if;
  select jsonb_build_object(
    'cnpj', c,
    'receita', (select to_jsonb(k) from public.concorrentes k where k.cnpj = c),
    'nome', (select max(fornecedor_nome) from public.lic_resultados where fornecedor_cnpj = c),
    'resumo', (select jsonb_build_object('licitacoes', count(distinct chave), 'itens', count(*), 'total', round(sum(coalesce(valor_total, 0)), 2),
                      'primeira', min(data_resultado), 'ultima', max(data_resultado), 'me_epp', bool_or(me_epp), 'porte', max(porte))
                 from public.lic_resultados where fornecedor_cnpj = c),
    'orgaos', coalesce((select jsonb_agg(x order by x.total desc) from (
        select o.orgao, o.municipio, o.uf, count(distinct r.chave) licitacoes, round(sum(coalesce(r.valor_total, 0)), 2) total
          from public.lic_resultados r join public.lic_compras o using (chave) where r.fornecedor_cnpj = c group by 1, 2, 3 order by 5 desc limit 20) x), '[]'),
    'itens', coalesce((select jsonb_agg(x order by x.data_resultado desc nulls last, x.chave, x.item) from (
        select r.chave, r.item, r.descricao, r.unidade, coalesce(r.quantidade_homologada, r.quantidade) quantidade, r.valor_estimado, r.valor_unitario,
               r.valor_total, r.data_resultado, r.me_epp, o.orgao, o.municipio, o.uf, o.numero, o.link_pncp
          from public.lic_resultados r join public.lic_compras o using (chave) where r.fornecedor_cnpj = c
         order by r.data_resultado desc nulls last limit 300) x), '[]')
  ) into r;
  return r;
end $$;
grant execute on function public.concorrente_ficha(text) to authenticated, service_role;

-- Vencedores de uma licitação (para o recurso: quem ganhou cada item).
create or replace function public.lic_vencedores(p_chave text)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when public.tem_acesso('licitacoes') then coalesce((select jsonb_agg(jsonb_build_object('item', item, 'descricao', descricao, 'cnpj', fornecedor_cnpj,
           'nome', fornecedor_nome, 'porte', porte, 'me_epp', me_epp, 'valor_unitario', valor_unitario, 'valor_estimado', valor_estimado,
           'quantidade', coalesce(quantidade_homologada, quantidade), 'unidade', unidade, 'data', data_resultado) order by item, seq)
      from public.lic_resultados where chave = p_chave), '[]'::jsonb) else '[]'::jsonb end;
$$;
grant execute on function public.lic_vencedores(text) to authenticated, service_role;

-- ---------- Peças de licitação (rascunhos e protocoladas) ----------
create table if not exists public.licitacao_pecas (
  id bigint generated always as identity primary key,
  tipo text not null check (tipo in ('impugnacao', 'esclarecimento', 'recurso', 'contrarrazoes', 'equivalencia')),
  licitacao_chave text, orgao text, numero text,
  concorrente_cnpj text, concorrente_nome text,
  titulo text, texto text, pontos jsonb not null default '[]',
  prazo date, situacao text not null default 'rascunho' check (situacao in ('rascunho', 'protocolada')),
  criado_por uuid default auth.uid(), criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now()
);
create index if not exists licitacao_pecas_chave_idx on public.licitacao_pecas (licitacao_chave);
alter table public.licitacao_pecas enable row level security;
revoke all on public.licitacao_pecas from public, anon;
grant select, insert, update, delete on public.licitacao_pecas to authenticated;
grant all on public.licitacao_pecas to service_role;
drop policy if exists licitacao_pecas_tudo on public.licitacao_pecas;
create policy licitacao_pecas_tudo on public.licitacao_pecas for all to authenticated
  using (public.tem_acesso('licitacoes')) with check (public.tem_acesso('licitacoes'));

-- Quem assina as peças (nome e cargo), guardado na configuração de licitações.
-- (licitacoes_config já existe; a tela grava licitacoes_config.representante = {nome, cargo}. Sem CPF.)

select (select count(*) from public.concorrentes) concorrentes, (select count(*) from public.lic_compras) compras,
       (select count(*) from public.licitacao_pecas) pecas;
