-- 63 (T.I., 14/12/2026, pedido do dono): consulta de crédito melhorada.
--   1) Nota interna do cliente (0 a 1000) pelo histórico de pagamento com a HIGIVARO, com faixa e os motivos.
--   2) Limite automático: todo dia às 10h50 (Bahia) o limite de cada cliente acompanhado vira o sugerido (sobe com as
--      compras pagas em dia, cai com atraso), a não ser que o administrador tenha fixado o limite dele (limite_fixo).
--   3) Dívida ativa da União (dados abertos da PGFN): o workflow "Crédito (PGFN)" cruza toda semana a lista com os
--      CPF/CNPJ dos clientes e grava só os achados (credito_registrar_pgfn).
--   4) Vigilância diária: a função "credito" reconsulta Receita, Justiça (CNJ) e CEIS/CNEP dos clientes com compra a prazo
--      e grava o que mudou em credito_alertas (a função avisos manda no celular do administrador).
--   5) Ficha cadastral pelo link (#/f/<token>): o cliente preenche referências e dá o aceite (LGPD) para a consulta.
--   6) CEIS/CNEP (empresas punidas pelo governo) pela API do Portal da Transparência: a chave fica só no segredo
--      PORTAL_TRANSPARENCIA_CHAVE das Edge Functions do Supabase (cadastrada pelo dono).
-- Atenção: o banco bloqueia DELETE/UPDATE sem WHERE (safeupdate).

alter table public.credito_clientes add column if not exists pgfn_inscricoes int;
alter table public.credito_clientes add column if not exists pgfn_valor numeric;
alter table public.credito_clientes add column if not exists pgfn_cobranca numeric;
alter table public.credito_clientes add column if not exists pgfn_ajuizadas int;
alter table public.credito_clientes add column if not exists pgfn_detalhes jsonb;
alter table public.credito_clientes add column if not exists pgfn_referencia text;
alter table public.credito_clientes add column if not exists pgfn_consultado_em timestamptz;
alter table public.credito_clientes add column if not exists ceis_qtd int;
alter table public.credito_clientes add column if not exists ceis_detalhes jsonb;
alter table public.credito_clientes add column if not exists ceis_consultado_em timestamptz;
alter table public.credito_clientes add column if not exists vigiado_em timestamptz;
alter table public.credito_clientes add column if not exists limite_fixo boolean not null default false;

-- Alertas da vigilância (o administrador vê na tela Crédito dos clientes; a função avisos manda no celular).
create table if not exists public.credito_alertas (
  id bigint generated always as identity primary key,
  client_id uuid references public.clients(id) on delete cascade,
  tipo text not null,
  texto text not null,
  criado_em timestamptz not null default now(),
  avisado boolean not null default false
);
create index if not exists credito_alertas_cli on public.credito_alertas (client_id, criado_em desc);
alter table public.credito_alertas enable row level security;
drop policy if exists credito_alertas_ler on public.credito_alertas;
create policy credito_alertas_ler on public.credito_alertas for select to authenticated using (public.eh_admin());
revoke all on public.credito_alertas from anon, authenticated;
grant select on public.credito_alertas to authenticated;
grant all on public.credito_alertas to service_role;

-- Ficha cadastral de crédito (preenchida pelo cliente no link).
create table if not exists public.credito_fichas (
  id bigint generated always as identity primary key,
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  client_id uuid not null references public.clients(id) on delete cascade,
  ativo boolean not null default true,
  criada_por text,
  criada_em timestamptz not null default now(),
  dados jsonb,
  aceite_texto text,
  aceite_em timestamptz,
  navegador text,
  envios int not null default 0,
  enviada_em timestamptz
);
create index if not exists credito_fichas_cli on public.credito_fichas (client_id, criada_em desc);
alter table public.credito_fichas enable row level security;
drop policy if exists credito_fichas_ler on public.credito_fichas;
create policy credito_fichas_ler on public.credito_fichas for select to authenticated using (public.eh_liberado());
revoke all on public.credito_fichas from anon, authenticated;
grant select on public.credito_fichas to authenticated;
grant all on public.credito_fichas to service_role;

-- Valor em reais no formato brasileiro (R$ 1.234,56), sem depender do idioma do banco.
create or replace function public.brl_txt(v numeric) returns text language sql immutable as $$
  select 'R$ ' || translate(to_char(round(coalesce(v, 0), 2), 'FM999,999,999,990.00'), ',.', '.,');
$$;

-- Regras novas (com os padrões): teto e fator do limite sugerido, limite de quem atrasa, tolerância de atraso.
create or replace function public.credito_regras() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('limite_padrao', 500, 'dias_atraso', 5, 'meses_min', 6, 'consulta_dias', 30,
                            'teto_sugerido', 5000, 'fator_sugerido', 1.5)
         || coalesce((select credito_config from public.company_settings where id = 1), '{}'::jsonb);
$$;

create or replace function public.credito_definir_regras(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare novo jsonb;
begin
  if not public.eh_admin() then raise exception 'só o administrador muda as regras de crédito'; end if;
  novo := jsonb_build_object(
    'limite_padrao', greatest(coalesce((p->>'limite_padrao')::numeric, 500), 0),
    'dias_atraso', greatest(coalesce((p->>'dias_atraso')::int, 5), 0),
    'meses_min', greatest(coalesce((p->>'meses_min')::int, 6), 0),
    'teto_sugerido', greatest(coalesce((p->>'teto_sugerido')::numeric, 5000), 0),
    'fator_sugerido', least(greatest(coalesce((p->>'fator_sugerido')::numeric, 1.5), 1), 5),
    'consulta_dias', 30);
  update public.company_settings set credito_config = coalesce(credito_config, '{}'::jsonb) || novo where id = 1;
  return public.credito_regras();
end $$;
revoke execute on function public.credito_definir_regras(jsonb) from public, anon;
grant execute on function public.credito_definir_regras(jsonb) to authenticated;

-- Nota interna de um cliente (uso interno). Vendas confirmadas, sem bonificação, pelo código do cliente ou pelo CPF/CNPJ.
-- Compra a prazo = vencimento depois da data da venda. Paga em dia = recebida até 1 dia depois do vencimento.
create or replace function public.credito_nota_calc(p_client uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.clients; cc public.credito_clientes; cfg jsonb := public.credito_regras(); dig text;
        hoje date := (now() at time zone 'America/Bahia')::date;
        compras int; prazo int; em_dia int; atrasadas int; atraso_med numeric; maior_pago int; vencidas int; maior_aberto int;
        aberto numeric; tot numeric; primeira date; maior_em_dia numeric; media_mes numeric; atraso_recente int;
        nota numeric := 500; f jsonb := '[]'::jsonb; pts numeric; base numeric; atual numeric; sug numeric; faixa text;
        sem_hist boolean;
begin
  select * into c from public.clients where id = p_client;
  if c.id is null then return null; end if;
  select * into cc from public.credito_clientes where client_id = c.id;
  dig := nullif(regexp_replace(coalesce(c.doc, ''), '\D', '', 'g'), '');
  with v as (
    select s.* from public.sales s
     where s.status = 'confirmada' and coalesce(s.bonificacao, false) = false and s.payment_status <> 'bonificacao'
       and (s.client_code = c.code or (dig is not null and nullif(regexp_replace(coalesce(s.client_doc, ''), '\D', '', 'g'), '') = dig))
  )
  select count(*), count(*) filter (where due_date > date),
         count(*) filter (where due_date > date and received_at is not null and received_at <= due_date + 1),
         count(*) filter (where due_date > date and received_at is not null and received_at > due_date + 1),
         avg(received_at - due_date) filter (where due_date > date and received_at is not null and received_at > due_date + 1),
         coalesce(max(received_at - due_date) filter (where received_at is not null and due_date is not null), 0),
         count(*) filter (where payment_status = 'aberto' and due_date < hoje),
         coalesce(max(hoje - due_date) filter (where payment_status = 'aberto' and due_date < hoje), 0),
         coalesce(sum(total) filter (where payment_status = 'aberto'), 0),
         coalesce(sum(total), 0), min(date),
         coalesce(max(total) filter (where due_date > date and received_at is not null and received_at <= due_date + 1 and date > hoje - 365), 0),
         coalesce(sum(total) filter (where date > hoje - 180), 0) / 6,
         coalesce(max(received_at - due_date) filter (where received_at is not null and due_date is not null and received_at > hoje - 180), 0)
    into compras, prazo, em_dia, atrasadas, atraso_med, maior_pago, vencidas, maior_aberto, aberto, tot, primeira,
         maior_em_dia, media_mes, atraso_recente
    from v;

  sem_hist := prazo = 0;
  -- Histórico com a HIGIVARO
  if primeira is not null and hoje - primeira >= 60 then
    pts := least((hoje - primeira) / 30, 24) * 5; nota := nota + pts; f := f || jsonb_build_object('t', format('cliente há %s meses', (hoje - primeira) / 30), 'p', pts);
  end if;
  if em_dia > 0 then pts := least(em_dia * 25, 200); nota := nota + pts; f := f || jsonb_build_object('t', format('%s compra(s) a prazo paga(s) em dia', em_dia), 'p', pts); end if;
  if atrasadas > 0 then
    pts := -least(atrasadas * 40 + round(coalesce(atraso_med, 0)) * 3, 250); nota := nota + pts;
    f := f || jsonb_build_object('t', format('%s compra(s) paga(s) com atraso (média de %s dias)', atrasadas, round(coalesce(atraso_med, 0))), 'p', pts);
  end if;
  if maior_pago > 30 then nota := nota - 100; f := f || jsonb_build_object('t', format('já pagou com %s dias de atraso', maior_pago), 'p', -100); end if;
  if vencidas > 0 then
    pts := -(case when maior_aberto > (cfg->>'dias_atraso')::int then 150 else 60 end + (vencidas - 1) * 30); nota := nota + pts;
    f := f || jsonb_build_object('t', format('%s venda(s) vencida(s) em aberto (maior atraso %s dias)', vencidas, maior_aberto), 'p', pts);
  end if;
  if tot > 0 then pts := least(round(tot / 1000 * 10), 80); if pts > 0 then nota := nota + pts; f := f || jsonb_build_object('t', 'volume de compras ' || public.brl_txt(tot), 'p', pts); end if; end if;
  -- Consultas externas
  if length(dig) = 14 and cc.cnpj_consultado_em is not null and lower(coalesce(cc.cnpj_situacao, '')) not in ('', 'ativa') then
    nota := least(nota, 150); f := f || jsonb_build_object('t', 'CNPJ ' || upper(cc.cnpj_situacao) || ' na Receita', 'p', -500);
  end if;
  if coalesce(cc.jud_cobrancas, 0) > 0 then pts := -least(cc.jud_cobrancas * 100, 250); nota := nota + pts; f := f || jsonb_build_object('t', format('%s processo(s) de cobrança na Justiça', cc.jud_cobrancas), 'p', pts); end if;
  if cc.cnd_ba_situacao = 'positiva' or (cc.cnd_ba_situacao = 'nao_emitida' and length(dig) = 14) then nota := nota - 150; f := f || jsonb_build_object('t', 'débito com a SEFAZ-BA', 'p', -150); end if;
  if coalesce(cc.pgfn_cobranca, 0) > 0 then
    pts := -case when cc.pgfn_ajuizadas > 0 then 200 else 120 end; nota := nota + pts;
    f := f || jsonb_build_object('t', 'dívida ativa da União em cobrança' || case when cc.pgfn_ajuizadas > 0 then ' (ajuizada)' else '' end, 'p', pts);
  end if;
  if coalesce(cc.ceis_qtd, 0) > 0 then nota := least(nota, 200); f := f || jsonb_build_object('t', 'punida pelo governo (CEIS/CNEP)', 'p', -500); end if;
  if coalesce(cc.bloqueado, false) then nota := 0; f := f || jsonb_build_object('t', 'bloqueado pelo administrador', 'p', -1000); end if;
  nota := greatest(0, least(1000, round(nota)));
  faixa := case when nota >= 700 then 'bom' when nota >= 400 then 'regular' else 'arriscado' end;

  -- Limite sugerido: começa no padrão; sobe com o que já pagou em dia (maior compra paga em dia e média mensal × fator,
  -- no máximo o dobro do limite de hoje por vez e o teto); atraso recente ou nota baixa derrubam.
  base := (cfg->>'limite_padrao')::numeric;
  atual := coalesce(cc.limite, base);
  if faixa = 'arriscado' or maior_aberto > (cfg->>'dias_atraso')::int then
    sug := 0;
  elsif atraso_recente > (cfg->>'dias_atraso')::int then
    sug := least(atual, round(base / 2 / 50) * 50);
  elsif faixa = 'regular' or em_dia = 0 then
    sug := least(atual, base);
    if sug = 0 then sug := base; end if;
  else
    sug := greatest(base, ceil(maior_em_dia * (cfg->>'fator_sugerido')::numeric / 50) * 50, ceil(media_mes * (cfg->>'fator_sugerido')::numeric / 50) * 50);
    sug := least(sug, greatest(atual, base) * 2, (cfg->>'teto_sugerido')::numeric);
  end if;

  return jsonb_build_object('client_id', c.id, 'nome', c.name, 'codigo', c.code, 'doc', dig, 'nota', nota, 'faixa', faixa, 'sem_historico', sem_hist,
    'fatores', f, 'compras', compras, 'prazo', prazo, 'em_dia', em_dia, 'atrasadas', atrasadas, 'maior_atraso', greatest(maior_pago, maior_aberto),
    'vencidas', vencidas, 'em_aberto', round(aberto, 2), 'total', round(tot, 2), 'primeira', primeira,
    'limite', atual, 'limite_proprio', cc.limite, 'limite_fixo', coalesce(cc.limite_fixo, false), 'sugerido', sug);
end $$;
revoke execute on function public.credito_nota_calc(uuid) from public, anon, authenticated;
grant execute on function public.credito_nota_calc(uuid) to service_role;

-- Clientes acompanhados: compra a prazo no último ano, venda em aberto, limite próprio ou ficha de crédito.
create or replace function public.credito_acompanhados() returns setof uuid
language sql stable security definer set search_path = public as $$
  select distinct c.id from public.clients c
   where exists (select 1 from public.sales s where s.status = 'confirmada' and s.client_code = c.code
                   and ((s.due_date > s.date and s.date > current_date - 365) or s.payment_status = 'aberto'))
      or exists (select 1 from public.credito_clientes cc where cc.client_id = c.id and (cc.limite is not null or cc.bloqueado))
      or exists (select 1 from public.credito_fichas f where f.client_id = c.id and f.enviada_em is not null);
$$;
revoke execute on function public.credito_acompanhados() from public, anon, authenticated;
grant execute on function public.credito_acompanhados() to service_role;

-- Tela: nota de um cliente (quem usa o sistema).
create or replace function public.credito_nota(p_client uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.eh_liberado() then raise exception 'sem acesso'; end if;
  return public.credito_nota_calc(p_client);
end $$;
revoke execute on function public.credito_nota(uuid) from public, anon;
grant execute on function public.credito_nota(uuid) to authenticated;

-- Tela Crédito dos clientes (só administrador): nota, limite sugerido, alertas e ficha de cada cliente acompanhado.
create or replace function public.credito_painel() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.eh_admin() then raise exception 'só o administrador'; end if;
  return coalesce((
    select jsonb_agg(n || jsonb_build_object(
             'pgfn_cobranca', cc.pgfn_cobranca, 'pgfn_ajuizadas', cc.pgfn_ajuizadas, 'ceis_qtd', cc.ceis_qtd,
             'jud_cobrancas', cc.jud_cobrancas, 'cnpj_situacao', cc.cnpj_situacao, 'limite_fixo', coalesce(cc.limite_fixo, false),
             'ajustado_em', (select max(x.criado_em) from public.credito_alertas x where x.client_id = a.id and x.tipo = 'limite'), 'cnd', cc.cnd_ba_situacao, 'vigiado_em', cc.vigiado_em,
             'ficha_em', (select max(f.enviada_em) from public.credito_fichas f where f.client_id = a.id),
             'alertas', (select count(*) from public.credito_alertas x where x.client_id = a.id and x.criado_em > now() - interval '30 days'))
           order by (n->>'nota')::int, n->>'nome')
      from public.credito_acompanhados() a(id)
      cross join lateral public.credito_nota_calc(a.id) n
      left join public.credito_clientes cc on cc.client_id = a.id), '[]'::jsonb);
end $$;
revoke execute on function public.credito_painel() from public, anon;
grant execute on function public.credito_painel() to authenticated;

-- Fixar o limite de um cliente (só administrador): o ajuste automático deixa esse cliente de fora.
create or replace function public.credito_fixar_limite(p_client uuid, p_fixo boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me text;
begin
  if not public.eh_admin() then raise exception 'só o administrador altera limite de crédito'; end if;
  select full_name into me from public.profiles where id = auth.uid();
  insert into public.credito_clientes (client_id, limite_fixo, atualizado_por, updated_at) values (p_client, coalesce(p_fixo, false), me, now())
  on conflict (client_id) do update set limite_fixo = excluded.limite_fixo, atualizado_por = excluded.atualizado_por, updated_at = now();
end $$;
revoke execute on function public.credito_fixar_limite(uuid, boolean) from public, anon;
grant execute on function public.credito_fixar_limite(uuid, boolean) to authenticated;

-- Ajuste automático do limite (pg_cron, todo dia): o limite de cada cliente acompanhado (sem limite fixo) passa a ser o
-- sugerido. Quando o sugerido é igual ao limite padrão, o cliente volta a seguir o padrão (limite vazio).
-- Cada mudança vira um alerta (a função avisos manda no celular do administrador).
create or replace function public.credito_ajustar_limites() returns int
language plpgsql security definer set search_path = public as $$
declare cid uuid; n jsonb; base numeric := (public.credito_regras()->>'limite_padrao')::numeric; atual numeric; sug numeric; mud int := 0;
begin
  for cid in select a.id from public.credito_acompanhados() a(id)
              where not exists (select 1 from public.credito_clientes k where k.client_id = a.id and k.limite_fixo) loop
    n := public.credito_nota_calc(cid);
    continue when n is null;
    atual := (n->>'limite')::numeric; sug := (n->>'sugerido')::numeric;
    continue when sug is null or sug = atual;
    insert into public.credito_clientes (client_id, limite, atualizado_por, updated_at)
    values (cid, case when sug = base then null else sug end, 'automático', now())
    on conflict (client_id) do update set limite = excluded.limite, atualizado_por = excluded.atualizado_por, updated_at = now();
    insert into public.credito_alertas (client_id, tipo, texto)
    values (cid, 'limite', format('limite de crédito %s de %s para %s (nota %s, %s)', case when sug > atual then 'subiu' else 'baixou' end,
                                  public.brl_txt(atual), public.brl_txt(sug), n->>'nota', n->>'faixa'));
    mud := mud + 1;
  end loop;
  return mud;
end $$;
revoke execute on function public.credito_ajustar_limites() from public, anon, authenticated;
grant execute on function public.credito_ajustar_limites() to service_role;

drop function if exists public.credito_aplicar_sugerido(uuid[]);

-- PGFN (workflow semanal). p_achados = [{client_id, inscricoes, valor, cobranca, ajuizadas, detalhes}];
-- p_conferidos = todos os clientes conferidos (quem não está nos achados fica zerado).
create or replace function public.credito_registrar_pgfn(p_ref text, p_conferidos uuid[], p_achados jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x jsonb; ant numeric; novos int := 0; saiu int := 0; cid uuid;
begin
  for x in select * from jsonb_array_elements(coalesce(p_achados, '[]'::jsonb)) loop
    cid := (x->>'client_id')::uuid;
    continue when not exists (select 1 from public.clients where id = cid);
    select pgfn_cobranca into ant from public.credito_clientes where client_id = cid;
    insert into public.credito_clientes (client_id, pgfn_inscricoes, pgfn_valor, pgfn_cobranca, pgfn_ajuizadas, pgfn_detalhes, pgfn_referencia, pgfn_consultado_em, updated_at)
    values (cid, (x->>'inscricoes')::int, (x->>'valor')::numeric, (x->>'cobranca')::numeric, (x->>'ajuizadas')::int, x->'detalhes', p_ref, now(), now())
    on conflict (client_id) do update set pgfn_inscricoes = excluded.pgfn_inscricoes, pgfn_valor = excluded.pgfn_valor, pgfn_cobranca = excluded.pgfn_cobranca,
      pgfn_ajuizadas = excluded.pgfn_ajuizadas, pgfn_detalhes = excluded.pgfn_detalhes, pgfn_referencia = p_ref, pgfn_consultado_em = now(), updated_at = now();
    if coalesce(ant, 0) = 0 and coalesce((x->>'cobranca')::numeric, 0) > 0 then
      insert into public.credito_alertas (client_id, tipo, texto)
      values (cid, 'pgfn', format('entrou na dívida ativa da União: %s em cobrança%s', public.brl_txt((x->>'cobranca')::numeric),
                                   case when (x->>'ajuizadas')::int > 0 then ' (ajuizada)' else '' end));
      novos := novos + 1;
    end if;
  end loop;
  -- conferidos sem achado: zera (pagou ou saiu da lista)
  update public.credito_clientes cc set pgfn_inscricoes = 0, pgfn_valor = 0, pgfn_cobranca = 0, pgfn_ajuizadas = 0, pgfn_detalhes = '[]'::jsonb,
         pgfn_referencia = p_ref, pgfn_consultado_em = now()
   where cc.client_id = any(coalesce(p_conferidos, '{}'))
     and not exists (select 1 from jsonb_array_elements(coalesce(p_achados, '[]'::jsonb)) y where (y->>'client_id')::uuid = cc.client_id);
  get diagnostics saiu = row_count;
  insert into public.credito_clientes (client_id, pgfn_inscricoes, pgfn_valor, pgfn_cobranca, pgfn_ajuizadas, pgfn_detalhes, pgfn_referencia, pgfn_consultado_em)
  select u.cid, 0, 0, 0, 0, '[]'::jsonb, p_ref, now() from unnest(coalesce(p_conferidos, '{}')) u(cid)
   where exists (select 1 from public.clients k where k.id = u.cid) and not exists (select 1 from public.credito_clientes k where k.client_id = u.cid)
  on conflict (client_id) do nothing;
  update public.company_settings set credito_config = coalesce(credito_config, '{}'::jsonb) || jsonb_build_object('pgfn_referencia', p_ref, 'pgfn_em', now()) where id = 1;
  return jsonb_build_object('achados', jsonb_array_length(coalesce(p_achados, '[]'::jsonb)), 'novos', novos);
end $$;
revoke execute on function public.credito_registrar_pgfn(text, uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.credito_registrar_pgfn(text, uuid[], jsonb) to service_role;

-- Lista para a vigilância diária (função credito): os acompanhados não conferidos há 6 dias, os mais antigos primeiro.
create or replace function public.credito_vigiar_lista(p_qtd int default 25) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('client_id', c.id, 'nome', c.name, 'doc', nullif(regexp_replace(coalesce(c.doc, ''), '\D', '', 'g'), ''))), '[]'::jsonb)
    from (select c.* from public.credito_acompanhados() a(id) join public.clients c on c.id = a.id
            left join public.credito_clientes cc on cc.client_id = c.id
           where length(regexp_replace(coalesce(c.doc, ''), '\D', '', 'g')) in (11, 14)
             and (cc.vigiado_em is null or cc.vigiado_em < now() - interval '6 days')
           order by cc.vigiado_em nulls first limit greatest(least(p_qtd, 60), 1)) c;
$$;
revoke execute on function public.credito_vigiar_lista(int) from public, anon, authenticated;
grant execute on function public.credito_vigiar_lista(int) to service_role;

-- Grava o resultado da vigilância de um cliente e cria os alertas do que piorou.
-- p = {cnpj: {situacao, abertura} | null, jud: {cobrancas, outros, processos} | null, ceis: {qtd, detalhes} | null}
create or replace function public.credito_vigia_gravar(p_client uuid, p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare cc public.credito_clientes; n int := 0; sit text;
begin
  insert into public.credito_clientes (client_id) values (p_client) on conflict (client_id) do nothing;
  select * into cc from public.credito_clientes where client_id = p_client;
  if p ? 'cnpj' and jsonb_typeof(p->'cnpj') = 'object' then
    sit := lower(nullif(trim(p->'cnpj'->>'situacao'), ''));
    if sit is not null and lower(coalesce(cc.cnpj_situacao, 'ativa')) = 'ativa' and sit <> 'ativa' then
      insert into public.credito_alertas (client_id, tipo, texto) values (p_client, 'receita', 'CNPJ passou para ' || upper(sit) || ' na Receita Federal'); n := n + 1;
    end if;
    update public.credito_clientes set cnpj_situacao = coalesce(sit, cnpj_situacao), cnpj_abertura = coalesce((p->'cnpj'->>'abertura')::date, cnpj_abertura),
           cnpj_consultado_em = now() where client_id = p_client;
  end if;
  if p ? 'jud' and jsonb_typeof(p->'jud') = 'object' then
    if coalesce((p->'jud'->>'cobrancas')::int, 0) > coalesce(cc.jud_cobrancas, 0) and cc.jud_consultado_em is not null then
      insert into public.credito_alertas (client_id, tipo, texto)
      values (p_client, 'justica', format('novo processo de cobrança na Justiça (agora %s)', (p->'jud'->>'cobrancas')::int)); n := n + 1;
    end if;
    update public.credito_clientes set jud_cobrancas = greatest(coalesce((p->'jud'->>'cobrancas')::int, 0), 0), jud_outros = greatest(coalesce((p->'jud'->>'outros')::int, 0), 0),
           jud_processos = coalesce(p->'jud'->'processos', '[]'::jsonb), jud_consultado_em = now() where client_id = p_client;
  end if;
  if p ? 'ceis' and jsonb_typeof(p->'ceis') = 'object' then
    if coalesce((p->'ceis'->>'qtd')::int, 0) > coalesce(cc.ceis_qtd, 0) and cc.ceis_consultado_em is not null then
      insert into public.credito_alertas (client_id, tipo, texto) values (p_client, 'ceis', 'apareceu punição do governo (CEIS/CNEP)'); n := n + 1;
    end if;
    update public.credito_clientes set ceis_qtd = greatest(coalesce((p->'ceis'->>'qtd')::int, 0), 0), ceis_detalhes = coalesce(p->'ceis'->'detalhes', '[]'::jsonb),
           ceis_consultado_em = now() where client_id = p_client;
  end if;
  if coalesce((p->>'vigia')::boolean, false) then
    update public.credito_clientes set vigiado_em = now() where client_id = p_client;
  end if;
  update public.credito_clientes set updated_at = now() where client_id = p_client;
  return n;
end $$;
revoke execute on function public.credito_vigia_gravar(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.credito_vigia_gravar(uuid, jsonb) to service_role;

-- Ficha cadastral: link do cliente (quem usa o sistema cria; reaproveita o ativo).
create or replace function public.credito_ficha_link(p_client uuid, p_novo boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare t text; me text;
begin
  if not public.eh_liberado() then raise exception 'sem acesso'; end if;
  if not exists (select 1 from public.clients where id = p_client) then raise exception 'cliente não encontrado'; end if;
  if p_novo then update public.credito_fichas set ativo = false where client_id = p_client and ativo; end if;
  select token into t from public.credito_fichas where client_id = p_client and ativo order by criada_em desc limit 1;
  if t is null then
    select full_name into me from public.profiles where id = auth.uid();
    insert into public.credito_fichas (client_id, criada_por) values (p_client, me) returning token into t;
  end if;
  return t;
end $$;
revoke execute on function public.credito_ficha_link(uuid, boolean) from public, anon;
grant execute on function public.credito_ficha_link(uuid, boolean) to authenticated;

-- Página pública da ficha: dados para mostrar (nome, documento mascarado, o que já foi preenchido).
create or replace function public.ficha_ver(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare f public.credito_fichas; c public.clients; e public.company_settings; dig text;
begin
  select * into f from public.credito_fichas where token = p_token and ativo;
  if not found then return null; end if;
  select * into c from public.clients where id = f.client_id;
  select * into e from public.company_settings where id = 1;
  dig := regexp_replace(coalesce(c.doc, ''), '\D', '', 'g');
  return jsonb_build_object('cliente', c.name,
    'doc', case when length(dig) = 14 then regexp_replace(dig, '^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$', '\1.\2.\3/\4-\5')
                when length(dig) = 11 then '***.' || substr(dig, 4, 3) || '.' || substr(dig, 7, 3) || '-**' else '' end,
    'empresa', jsonb_build_object('nome', coalesce(e.name, 'HIGIVARO'), 'fone', e.phone),
    'dados', coalesce(f.dados, '{}'::jsonb), 'enviada_em', f.enviada_em);
end $$;

-- Envio da ficha pelo cliente. p_dados: campos de texto curtos e até 3 referências. Precisa do aceite.
create or replace function public.ficha_enviar(p_token text, p_dados jsonb, p_aceite text, p_navegador text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare f public.credito_fichas; d jsonb := '{}'::jsonb; k text; refs jsonb := '[]'::jsonb; r jsonb;
begin
  select * into f from public.credito_fichas where token = p_token and ativo for update;
  if not found then raise exception 'link da ficha inválido ou desativado'; end if;
  if f.envios >= 10 then raise exception 'esta ficha já foi enviada muitas vezes; fale com a HIGIVARO'; end if;
  if coalesce(length(trim(p_aceite)), 0) < 40 then raise exception 'é preciso marcar a autorização da consulta'; end if;
  if jsonb_typeof(p_dados) is distinct from 'object' then raise exception 'dados inválidos'; end if;
  foreach k in array array['responsavel', 'cargo', 'cpf_responsavel', 'fone', 'email', 'endereco', 'atividade', 'desde', 'compra_mensal', 'pagamento', 'banco', 'agencia', 'observacao'] loop
    if nullif(trim(p_dados->>k), '') is not null then d := d || jsonb_build_object(k, left(trim(p_dados->>k), case when k in ('endereco', 'observacao') then 400 else 120 end)); end if;
  end loop;
  if jsonb_typeof(p_dados->'referencias') = 'array' then
    for r in select * from jsonb_array_elements(p_dados->'referencias') limit 3 loop
      if nullif(trim(r->>'empresa'), '') is not null then
        refs := refs || jsonb_build_object('empresa', left(trim(r->>'empresa'), 120), 'fone', left(trim(coalesce(r->>'fone', '')), 40), 'contato', left(trim(coalesce(r->>'contato', '')), 80));
      end if;
    end loop;
  end if;
  d := d || jsonb_build_object('referencias', refs);
  if nullif(d->>'responsavel', '') is null or nullif(d->>'fone', '') is null then raise exception 'preencha o nome do responsável e o telefone'; end if;
  update public.credito_fichas set dados = d, aceite_texto = left(trim(p_aceite), 2000), aceite_em = now(), navegador = left(p_navegador, 300),
         envios = envios + 1, enviada_em = now() where id = f.id;
  insert into public.credito_alertas (client_id, tipo, texto) values (f.client_id, 'ficha', 'enviou a ficha cadastral de crédito');
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.ficha_ver(text) from public;
revoke all on function public.ficha_enviar(text, jsonb, text, text) from public;
grant execute on function public.ficha_ver(text) to anon, authenticated, service_role;
grant execute on function public.ficha_enviar(text, jsonb, text, text) to anon, authenticated, service_role;

-- Análise de crédito com PGFN, CEIS/CNEP e a nota interna.
create or replace function public.credito_analise(p_client uuid, p_doc text default null, p_valor numeric default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.clients; cc public.credito_clientes; cfg jsonb := public.credito_regras(); dig text;
        aberto numeric := 0; nvenc int := 0; atraso int := 0; lim numeric; mot text[] := '{}'; av text[] := '{}';
        hoje date := (now() at time zone 'America/Bahia')::date;
        rs text := 'R$ '; cnd_txt text; nota jsonb; ficha timestamptz;
begin
  if not public.eh_liberado() then raise exception 'sem acesso'; end if;
  if p_client is not null then select * into c from public.clients where id = p_client; end if;
  dig := nullif(regexp_replace(coalesce(nullif(p_doc, ''), c.doc, ''), '\D', '', 'g'), '');
  if c.id is null and dig is not null then
    select * into c from public.clients where nullif(regexp_replace(coalesce(doc, ''), '\D', '', 'g'), '') = dig limit 1;
  end if;
  if c.id is not null then select * into cc from public.credito_clientes where client_id = c.id; end if;
  select coalesce(sum(total), 0), count(*) filter (where due_date < hoje), coalesce(max(hoje - due_date) filter (where due_date < hoje), 0)
    into aberto, nvenc, atraso
    from public.sales
   where status = 'confirmada' and payment_status = 'aberto'
     and ((c.id is not null and client_code = c.code)
          or (dig is not null and nullif(regexp_replace(coalesce(client_doc, ''), '\D', '', 'g'), '') = dig));
  lim := coalesce(cc.limite, (cfg->>'limite_padrao')::numeric, 0);
  if dig is null or length(dig) not in (11, 14) then mot := mot || 'cliente sem CPF/CNPJ válido no cadastro'::text; end if;
  if coalesce(cc.bloqueado, false) then mot := mot || ('crédito bloqueado pelo administrador' || coalesce(': ' || nullif(cc.motivo_bloqueio, ''), '')); end if;
  if nvenc > 0 and atraso > (cfg->>'dias_atraso')::int then
    mot := mot || format('%s venda(s) vencida(s) sem pagamento (maior atraso: %s dias)', nvenc, atraso);
  elsif nvenc > 0 then
    av := av || format('%s venda(s) vencida(s) há até %s dia(s)', nvenc, atraso);
  end if;
  if aberto + coalesce(p_valor, 0) > lim then
    mot := mot || format('limite de crédito excedido: em aberto %s + esta venda %s = %s, limite %s',
      rs || replace(round(aberto, 2)::text, '.', ','), rs || replace(round(coalesce(p_valor, 0), 2)::text, '.', ','),
      rs || replace(round(aberto + coalesce(p_valor, 0), 2)::text, '.', ','), rs || replace(round(lim, 2)::text, '.', ','));
  end if;
  if length(dig) = 14 then
    if cc.cnpj_consultado_em is null or cc.cnpj_consultado_em < now() - make_interval(days => (cfg->>'consulta_dias')::int) then
      mot := mot || 'CNPJ não verificado na Receita Federal (o sistema consulta sozinho; tente de novo)'::text;
    else
      if lower(coalesce(cc.cnpj_situacao, '')) <> 'ativa' then mot := mot || format('CNPJ com situação %s na Receita Federal', upper(coalesce(cc.cnpj_situacao, 'desconhecida'))); end if;
      if cc.cnpj_abertura is not null and cc.cnpj_abertura > hoje - make_interval(months => (cfg->>'meses_min')::int) then
        mot := mot || format('empresa aberta há menos de %s meses (desde %s)', cfg->>'meses_min', to_char(cc.cnpj_abertura, 'DD/MM/YYYY'));
      end if;
    end if;
  elsif length(dig) = 11 then
    av := av || 'CPF: a situação do CPF não é consultada automaticamente'::text;
  end if;
  if coalesce(cc.jud_cobrancas, 0) > 0 then
    if length(dig) = 14 then
      mot := mot || format('%s processo(s) de cobrança/execução contra a empresa na Justiça (consulta CNJ de %s)', cc.jud_cobrancas, to_char(cc.jud_consultado_em at time zone 'America/Bahia', 'DD/MM/YYYY'));
    else
      av := av || format('%s possível(is) processo(s) de cobrança com o mesmo nome na Justiça (pode ser homônimo: confira)', cc.jud_cobrancas);
    end if;
  end if;
  if coalesce(cc.jud_outros, 0) > 0 then av := av || format('%s outro(s) processo(s) em que é ré (trabalhista, consumidor etc.)', cc.jud_outros); end if;
  cnd_txt := ' (consulta de ' || coalesce(nullif(cc.cnd_ba_emissao, ''), to_char(cc.cnd_ba_consultado_em at time zone 'America/Bahia', 'DD/MM/YYYY')) || ')';
  if cc.cnd_ba_situacao = 'positiva' then
    mot := mot || ('certidão de débitos estaduais POSITIVA: há débito com a SEFAZ-BA' || cnd_txt);
  elsif cc.cnd_ba_situacao = 'nao_emitida' and length(dig) = 14 then
    mot := mot || ('a SEFAZ-BA não emitiu a certidão negativa da empresa (indica débito ou cadastro irregular no Estado)' || cnd_txt);
  elsif cc.cnd_ba_situacao = 'nao_emitida' then
    av := av || ('a SEFAZ-BA não emitiu a certidão negativa deste CPF' || cnd_txt);
  elsif cc.cnd_ba_situacao = 'positiva_efeito_negativa' then
    av := av || ('certidão estadual positiva com efeito de negativa: tem débito parcelado ou suspenso' || cnd_txt);
  end if;
  -- 63: dívida ativa da União (PGFN) e CEIS/CNEP
  if coalesce(cc.pgfn_cobranca, 0) > 0 then
    if coalesce(cc.pgfn_ajuizadas, 0) > 0 and length(dig) = 14 then
      mot := mot || format('dívida ativa da União AJUIZADA: %s em cobrança na PGFN (lista de %s)', public.brl_txt(cc.pgfn_cobranca), replace(cc.pgfn_referencia, '_trimestre_', ' · trimestre '));
    else
      av := av || format('dívida ativa da União: %s em cobrança na PGFN%s (lista de %s)', public.brl_txt(cc.pgfn_cobranca),
                         case when length(dig) = 11 then ', pelo nome e parte do CPF (confira)' else '' end, replace(cc.pgfn_referencia, '_trimestre_', ' · trimestre '));
    end if;
  elsif coalesce(cc.pgfn_valor, 0) > 0 then
    av := av || format('dívida ativa da União parcelada ou suspensa: %s (lista de %s)', public.brl_txt(cc.pgfn_valor), replace(cc.pgfn_referencia, '_trimestre_', ' · trimestre '));
  end if;
  if coalesce(cc.ceis_qtd, 0) > 0 then
    if length(dig) = 14 then mot := mot || format('empresa punida pelo governo (CEIS/CNEP): %s registro(s) em vigor', cc.ceis_qtd);
    else av := av || format('%s registro(s) no CEIS/CNEP com este CPF', cc.ceis_qtd); end if;
  end if;
  if c.id is not null then
    nota := public.credito_nota_calc(c.id);
    select max(enviada_em) into ficha from public.credito_fichas where client_id = c.id;
  end if;
  return jsonb_build_object('ok', coalesce(array_length(mot, 1), 0) = 0, 'motivos', to_jsonb(mot), 'avisos', to_jsonb(av),
    'cliente_id', c.id, 'nome', c.name, 'doc', dig, 'em_aberto', round(aberto, 2), 'vencidas', nvenc, 'maior_atraso', atraso,
    'limite', lim, 'limite_proprio', cc.limite, 'disponivel', greatest(round(lim - aberto, 2), 0),
    'bloqueado', coalesce(cc.bloqueado, false), 'motivo_bloqueio', cc.motivo_bloqueio, 'limite_fixo', coalesce(cc.limite_fixo, false),
    'situacao', cc.cnpj_situacao, 'abertura', cc.cnpj_abertura, 'consultado_em', cc.cnpj_consultado_em,
    'jud_cobrancas', cc.jud_cobrancas, 'jud_outros', cc.jud_outros, 'jud_processos', cc.jud_processos, 'jud_consultado_em', cc.jud_consultado_em,
    'cnd_situacao', cc.cnd_ba_situacao, 'cnd_numero', cc.cnd_ba_numero, 'cnd_emissao', cc.cnd_ba_emissao, 'cnd_consultado_em', cc.cnd_ba_consultado_em,
    'pgfn_inscricoes', cc.pgfn_inscricoes, 'pgfn_valor', cc.pgfn_valor, 'pgfn_cobranca', cc.pgfn_cobranca, 'pgfn_ajuizadas', cc.pgfn_ajuizadas,
    'pgfn_detalhes', cc.pgfn_detalhes, 'pgfn_referencia', cc.pgfn_referencia, 'pgfn_consultado_em', cc.pgfn_consultado_em,
    'ceis_qtd', cc.ceis_qtd, 'ceis_detalhes', cc.ceis_detalhes, 'ceis_consultado_em', cc.ceis_consultado_em,
    'nota', nota, 'ficha_em', ficha, 'regras', cfg);
end $$;

-- Vigilância diária às 10h20 (Bahia): a função credito reconsulta até 25 clientes (de um servidor no Brasil, por causa do CNJ).
select cron.unschedule('credito-vigia') where exists (select 1 from cron.job where jobname = 'credito-vigia');
select cron.schedule('credito-vigia', '20 13 * * *', $c$
  select net.http_post(
    url := 'https://mhwilrexiplamaziufmm.supabase.co/functions/v1/credito',
    body := '{"acao": "vigiar"}'::jsonb,
    headers := '{"Content-Type": "application/json", "x-region": "sa-east-1"}'::jsonb);
$c$);

-- Ajuste automático do limite todo dia às 10h50 (Bahia), depois da vigilância.
select cron.unschedule('credito-limites') where exists (select 1 from cron.job where jobname = 'credito-limites');
select cron.schedule('credito-limites', '50 13 * * *', $c$ select public.credito_ajustar_limites(); $c$);

-- Primeiro ajuste já na publicação.
select public.credito_ajustar_limites() limites_ajustados;

-- Conferência
select has_table_privilege('anon', 'public.credito_fichas', 'select') anon_le_fichas,
       has_function_privilege('anon', 'public.ficha_enviar(text, jsonb, text, text)', 'execute') anon_envia_ficha,
       has_function_privilege('authenticated', 'public.credito_registrar_pgfn(text, uuid[], jsonb)', 'execute') tela_grava_pgfn,
       (select schedule from cron.job where jobname = 'credito-vigia') agenda;
