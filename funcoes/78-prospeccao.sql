-- 17/12/2026 (T.I.): PROSPECÇÃO / FUNIL DE VENDAS (pedido do dono).
-- Todo mês o workflow "Prospecção (Receita)" (.github/workflows/prospeccao.yml) baixa os dados abertos do CNPJ da Receita,
-- separa as empresas ATIVAS (MEI incluído) das cidades num raio de até 400 km de Barreiras e grava aqui com
-- public.prospeccao_importar. Nada roda pelo Claude. O vendedor trabalha a fila na tela Clientes › Prospecção:
-- Novo → Contatado → Interessado → Orçamento → Cliente (ou Perdido / Sem resposta / Não contatar).
-- Quem não foi atendido no mês continua na fila. Empresa que some da base (baixada) sai da fila se ainda não foi contatada.
-- 3 tentativas sem resposta: "Sem resposta" e volta sozinha para a fila 90 dias depois (cron diário).
-- Dados vindos só do cadastro público da Receita; o CPF que a Receita põe no fim do nome do MEI é cortado no workflow.

create table if not exists public.prospeccao_empresas (
  cnpj text primary key check (cnpj ~ '^\d{14}$'),
  razao text,
  fantasia text,
  cnae text,
  cnae_desc text,
  ramo text,
  prioridade int not null default 3,          -- 1 = ramo que mais compra limpeza; 9 = distribuidor (concorrente)
  mei boolean not null default false,
  porte text,
  matriz boolean not null default true,
  logradouro text, numero text, complemento text, bairro text, cep text,
  cidade text, uf text, municipio text,       -- municipio = código da Receita (SIAFI)
  km int,                                     -- distância de Barreiras em linha reta
  fone1 text, fone2 text, email text,
  abertura date,
  ativa boolean not null default true,        -- false = não apareceu na última base (baixada/inapta)
  visto_em text,                              -- base da Receita em que apareceu por último (AAAA-MM)
  entrou_em date not null default current_date,
  nova boolean not null default false,        -- aberta há até 120 dias quando entrou na fila
  etapa text not null default 'novo' check (etapa in ('novo','contatado','interessado','orcamento','cliente','perdido','sem_resposta','nao_contatar','removida')),
  etapa_em timestamptz,
  proximo_contato date,
  tentativas int not null default 0,
  ultimo_contato timestamptz,
  responsavel text,
  client_id uuid references public.clients(id) on delete set null,
  obs text
);
alter table public.prospeccao_empresas drop constraint if exists prospeccao_empresas_etapa_check;
alter table public.prospeccao_empresas add constraint prospeccao_empresas_etapa_check
  check (etapa in ('novo','contatado','interessado','orcamento','cliente','perdido','sem_resposta','nao_contatar','removida'));
create index if not exists prosp_fila_idx on public.prospeccao_empresas (ativa, etapa, km, prioridade);
create index if not exists prosp_cidade_idx on public.prospeccao_empresas (cidade);
create index if not exists prosp_ramo_idx on public.prospeccao_empresas (ramo);
create index if not exists prosp_retorno_idx on public.prospeccao_empresas (proximo_contato) where proximo_contato is not null;
alter table public.prospeccao_empresas enable row level security;
drop policy if exists prosp_ler on public.prospeccao_empresas;
create policy prosp_ler on public.prospeccao_empresas for select to authenticated using (public.tem_acesso('clientes') or public.tem_acesso('vendas'));
drop policy if exists prosp_alterar on public.prospeccao_empresas;
create policy prosp_alterar on public.prospeccao_empresas for update to authenticated using (public.tem_acesso('clientes') or public.tem_acesso('vendas'));
grant select on public.prospeccao_empresas to authenticated;
grant update (obs, responsavel) on public.prospeccao_empresas to authenticated;
grant all on public.prospeccao_empresas to service_role;

create table if not exists public.prospeccao_historico (
  id bigint generated always as identity primary key,
  cnpj text not null references public.prospeccao_empresas(cnpj) on delete cascade,
  etapa text,
  resultado text,
  nota text,
  proximo date,
  feito_por text,
  feito_em timestamptz not null default now()
);
create index if not exists prosp_hist_idx on public.prospeccao_historico (cnpj, feito_em desc);
alter table public.prospeccao_historico enable row level security;
drop policy if exists prosp_hist_ler on public.prospeccao_historico;
create policy prosp_hist_ler on public.prospeccao_historico for select to authenticated using (public.tem_acesso('clientes') or public.tem_acesso('vendas'));
grant select on public.prospeccao_historico to authenticated;
grant all on public.prospeccao_historico to service_role;

alter table public.company_settings add column if not exists prospeccao_config jsonb;

-- Registra um contato. p_resultado: nao_atendeu | contatado | interessado | orcamento | cliente | perdido | nao_contatar | novo.
-- "nao_atendeu" soma uma tentativa (retorno em 3 dias); na 3ª vira "sem_resposta" e volta para a fila em 90 dias.
create or replace function public.prospeccao_registrar(p_cnpj text, p_resultado text, p_nota text default null,
                                                       p_proximo date default null, p_client uuid default null)
returns json language plpgsql security definer set search_path = public as $$
declare e public.prospeccao_empresas; quem text; nova_etapa text; prox date;
begin
  if not (public.tem_acesso('clientes') or public.tem_acesso('vendas')) then raise exception 'sem acesso'; end if;
  if p_resultado not in ('nao_atendeu','contatado','interessado','orcamento','cliente','perdido','nao_contatar','novo','removida') then
    raise exception 'resultado inválido';
  end if;
  select * into e from public.prospeccao_empresas where cnpj = p_cnpj for update;
  if not found then raise exception 'empresa não encontrada'; end if;
  select full_name into quem from public.profiles where id = auth.uid();
  prox := p_proximo;
  if p_resultado = 'nao_atendeu' then
    e.tentativas := e.tentativas + 1;
    if e.tentativas >= 3 then nova_etapa := 'sem_resposta'; prox := current_date + 90;
    else nova_etapa := case when e.etapa in ('novo','sem_resposta') then 'contatado' else e.etapa end; prox := coalesce(prox, current_date + 3); end if;
  elsif p_resultado = 'novo' then
    nova_etapa := 'novo'; e.tentativas := 0;
  elsif p_resultado = 'removida' then
    nova_etapa := 'removida'; prox := null;
  else
    nova_etapa := p_resultado;
    if p_resultado in ('contatado','interessado','orcamento') then e.tentativas := 0; end if;
    if p_resultado in ('cliente','perdido','nao_contatar') then prox := null; end if;
  end if;
  update public.prospeccao_empresas
     set etapa = nova_etapa, etapa_em = case when etapa is distinct from nova_etapa then now() else etapa_em end,
         tentativas = e.tentativas, proximo_contato = prox, ultimo_contato = case when p_resultado in ('novo', 'removida') then ultimo_contato else now() end,
         responsavel = coalesce(quem, responsavel), client_id = coalesce(p_client, client_id),
         obs = case when nullif(trim(p_nota), '') is null then obs else left(trim(p_nota), 2000) end
   where cnpj = p_cnpj;
  insert into public.prospeccao_historico (cnpj, etapa, resultado, nota, proximo, feito_por)
  values (p_cnpj, nova_etapa, p_resultado, nullif(left(trim(p_nota), 2000), ''), prox, quem);
  return json_build_object('etapa', nova_etapa, 'tentativas', e.tentativas, 'proximo', prox);
end $$;
revoke all on function public.prospeccao_registrar(text, text, text, date, uuid) from public, anon;
grant execute on function public.prospeccao_registrar(text, text, text, date, uuid) to authenticated;

-- Painel: quantas por etapa, retornos de hoje/atrasados, novas, cidades e ramos (respeita o filtro de distância).
create or replace function public.prospeccao_resumo(p_km int default null)
returns json language plpgsql stable security definer set search_path = public as $$
declare r json;
begin
  if not (public.tem_acesso('clientes') or public.tem_acesso('vendas')) then raise exception 'sem acesso'; end if;
  with base as (select * from public.prospeccao_empresas where (ativa or etapa <> 'novo') and (p_km is null or km <= p_km))
  select json_build_object(
    'etapas', (select coalesce(json_object_agg(etapa, n), '{}') from (select etapa, count(*) n from base group by 1) x),
    'retorno_hoje', (select count(*) from base where proximo_contato = current_date and etapa not in ('cliente','perdido','nao_contatar','sem_resposta')),
    'atrasados', (select count(*) from base where proximo_contato < current_date and etapa not in ('cliente','perdido','nao_contatar','sem_resposta')),
    'novas', (select count(*) from base where nova and etapa = 'novo'),
    'cidades', (select coalesce(json_agg(x order by x.km, x.cidade), '[]') from (select cidade, uf, min(km) km, count(*) n from base where etapa = 'novo' group by 1, 2) x),
    'ramos', (select coalesce(json_agg(x order by x.prioridade, x.n desc), '[]') from (select ramo, min(prioridade) prioridade, count(*) n from base where etapa = 'novo' group by 1) x),
    'contatos_mes', (select count(*) from public.prospeccao_historico where feito_em >= date_trunc('month', now())),
    'clientes_mes', (select count(*) from public.prospeccao_historico where resultado = 'cliente' and feito_em >= date_trunc('month', now())),
    'config', (select prospeccao_config from public.company_settings where id = 1)
  ) into r;
  return r;
end $$;
revoke all on function public.prospeccao_resumo(int) from public, anon;
grant execute on function public.prospeccao_resumo(int) to authenticated;

-- Importação mensal (só o workflow, pela API de administração). p_dados = lista de empresas já tratadas.
-- Empresa nova entra em "novo"; a que já existe só tem o cadastro atualizado (etapa e histórico ficam).
create or replace function public.prospeccao_importar(p_mes text, p_dados jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare novas int; total int;
begin
  if auth.uid() is not null then raise exception 'só o workflow importa'; end if;
  with d as (
    select * from jsonb_to_recordset(p_dados) as x(cnpj text, razao text, fantasia text, cnae text, cnae_desc text, ramo text, prioridade int,
      mei boolean, porte text, matriz boolean, logradouro text, numero text, complemento text, bairro text, cep text, cidade text, uf text,
      municipio text, km int, fone1 text, fone2 text, email text, abertura date)
  ), ins as (
    insert into public.prospeccao_empresas as t (cnpj, razao, fantasia, cnae, cnae_desc, ramo, prioridade, mei, porte, matriz, logradouro, numero,
      complemento, bairro, cep, cidade, uf, municipio, km, fone1, fone2, email, abertura, ativa, visto_em, nova)
    select cnpj, razao, fantasia, cnae, cnae_desc, ramo, coalesce(prioridade, 3), coalesce(mei, false), porte, coalesce(matriz, true), logradouro,
           numero, complemento, bairro, cep, cidade, uf, municipio, km, fone1, fone2, email, abertura, true, p_mes,
           coalesce(abertura >= current_date - 120, false)
      from d where cnpj ~ '^\d{14}$'
    on conflict (cnpj) do update set razao = excluded.razao, fantasia = excluded.fantasia, cnae = excluded.cnae, cnae_desc = excluded.cnae_desc,
      ramo = excluded.ramo, prioridade = excluded.prioridade, mei = excluded.mei, porte = excluded.porte, matriz = excluded.matriz,
      logradouro = excluded.logradouro, numero = excluded.numero, complemento = excluded.complemento, bairro = excluded.bairro, cep = excluded.cep,
      cidade = excluded.cidade, uf = excluded.uf, municipio = excluded.municipio, km = excluded.km, fone1 = excluded.fone1, fone2 = excluded.fone2,
      email = excluded.email, abertura = excluded.abertura, ativa = true, visto_em = excluded.visto_em
    returning (xmax = 0) as inserida
  )
  select count(*) filter (where inserida), count(*) into novas, total from ins;
  return json_build_object('total', total, 'novas', novas);
end $$;
revoke all on function public.prospeccao_importar(text, jsonb) from public, anon, authenticated;

-- Fim da importação: quem não apareceu nesta base (nas cidades lidas) fica inativa; grava o resumo da rodada.
create or replace function public.prospeccao_concluir(p_mes text, p_municipios text[], p_info jsonb default '{}')
returns json language plpgsql security definer set search_path = public as $$
declare baixadas int;
begin
  if auth.uid() is not null then raise exception 'só o workflow importa'; end if;
  update public.prospeccao_empresas set ativa = false
   where ativa and municipio = any(p_municipios) and coalesce(visto_em, '') < p_mes;
  get diagnostics baixadas = row_count;
  -- Empresa com mais de 120 dias deixa de ser "nova".
  update public.prospeccao_empresas set nova = false where nova and abertura < current_date - 120;
  update public.company_settings
     set prospeccao_config = coalesce(prospeccao_config, '{}'::jsonb) || p_info
         || jsonb_build_object('base', p_mes, 'importado_em', now(), 'baixadas', baixadas,
                               'total', (select count(*) from public.prospeccao_empresas where ativa))
   where id = 1;
  perform public.prospeccao_diario();
  return json_build_object('baixadas', baixadas);
end $$;
revoke all on function public.prospeccao_concluir(text, text[], jsonb) from public, anon, authenticated;

-- Todo dia: "sem resposta" com 90 dias volta para a fila; quem já é cliente (CNPJ cadastrado) vira "cliente".
create or replace function public.prospeccao_diario()
returns json language plpgsql security definer set search_path = public as $$
declare voltaram int; viraram int;
begin
  update public.prospeccao_empresas set etapa = 'novo', etapa_em = now(), tentativas = 0, proximo_contato = null
   where etapa = 'sem_resposta' and proximo_contato <= current_date;
  get diagnostics voltaram = row_count;
  update public.prospeccao_empresas p set etapa = 'cliente', etapa_em = now(), client_id = c.id, proximo_contato = null
    from public.clients c
   where regexp_replace(coalesce(c.doc, ''), '\D', '', 'g') = p.cnpj
     and p.etapa not in ('cliente', 'nao_contatar');
  get diagnostics viraram = row_count;
  return json_build_object('voltaram', voltaram, 'viraram_cliente', viraram);
end $$;
revoke all on function public.prospeccao_diario() from public, anon, authenticated;

-- 7h10 (Bahia) = 10h10 UTC.
select cron.unschedule('prospeccao-diario') where exists (select 1 from cron.job where jobname = 'prospeccao-diario');
select cron.schedule('prospeccao-diario', '10 10 * * *', $c$ select public.prospeccao_diario(); $c$);
