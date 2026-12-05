-- 41 (T.I., 05/12/2026, pedido do dono): análise de crédito para venda a prazo (etapa 1, sem custo).
--
-- Venda a prazo = venda que fica "a receber" (não paga na hora), em qualquer forma exceto cartão (o risco do cartão é da
-- operadora). Ela só passa se o cliente:
--   - tem CPF/CNPJ no cadastro;
--   - não está bloqueado pelo administrador;
--   - não tem venda vencida há mais de N dias (padrão 5);
--   - não passa do limite de crédito (o do cliente ou o padrão) somando o que já está em aberto;
--   - CNPJ: consultado na Receita há no máximo 30 dias, situação ATIVA e aberto há pelo menos N meses (padrão 6).
-- Barrada: vendedor não registra (o banco recusa); o administrador pode liberar e a liberação fica registrada.
-- Regras gerais em company_settings.credito_config; limite e bloqueio por cliente em credito_clientes.

alter table public.company_settings add column if not exists credito_config jsonb;

create table if not exists public.credito_clientes (
  client_id uuid primary key references public.clients(id) on delete cascade,
  limite numeric check (limite is null or limite >= 0),
  bloqueado boolean not null default false,
  motivo_bloqueio text,
  cnpj_situacao text, cnpj_abertura date, cnpj_consultado_em timestamptz,
  atualizado_por text, updated_at timestamptz not null default now()
);
alter table public.credito_clientes enable row level security;
drop policy if exists credito_ler on public.credito_clientes;
create policy credito_ler on public.credito_clientes for select to authenticated using (public.eh_liberado());
revoke all on public.credito_clientes from anon, authenticated;
grant select on public.credito_clientes to authenticated;
grant all on public.credito_clientes to service_role;

create table if not exists public.credito_liberacoes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.clients(id) on delete set null,
  client_name text, sale_id uuid, valor numeric, motivos jsonb,
  liberado_por text, created_at timestamptz not null default now()
);
alter table public.credito_liberacoes enable row level security;
drop policy if exists credito_lib_ler on public.credito_liberacoes;
create policy credito_lib_ler on public.credito_liberacoes for select to authenticated using (public.eh_admin());
revoke all on public.credito_liberacoes from anon, authenticated;
grant select on public.credito_liberacoes to authenticated;
grant all on public.credito_liberacoes to service_role;

-- Regras gerais (com os padrões).
create or replace function public.credito_regras() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('limite_padrao', 500, 'dias_atraso', 5, 'meses_min', 6, 'consulta_dias', 30)
         || coalesce((select credito_config from public.company_settings where id = 1), '{}'::jsonb);
$$;

-- Análise: devolve ok, motivos (barram), avisos (só informam) e os números do cliente.
create or replace function public.credito_analise(p_client uuid, p_doc text default null, p_valor numeric default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.clients; cc public.credito_clientes; cfg jsonb := public.credito_regras(); dig text;
        aberto numeric := 0; nvenc int := 0; atraso int := 0; lim numeric; mot text[] := '{}'; av text[] := '{}';
        hoje date := (now() at time zone 'America/Bahia')::date;
        rs text := 'R$ ';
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
  return jsonb_build_object('ok', coalesce(array_length(mot, 1), 0) = 0, 'motivos', to_jsonb(mot), 'avisos', to_jsonb(av),
    'cliente_id', c.id, 'doc', dig, 'em_aberto', round(aberto, 2), 'vencidas', nvenc, 'maior_atraso', atraso,
    'limite', lim, 'limite_proprio', cc.limite, 'disponivel', greatest(round(lim - aberto, 2), 0),
    'bloqueado', coalesce(cc.bloqueado, false), 'motivo_bloqueio', cc.motivo_bloqueio,
    'situacao', cc.cnpj_situacao, 'abertura', cc.cnpj_abertura, 'consultado_em', cc.cnpj_consultado_em, 'regras', cfg);
end $$;

-- Resultado da consulta do CNPJ (feita pela tela na BrasilAPI/CNPJ.ws, dados públicos da Receita).
create or replace function public.credito_registrar_cnpj(p_client uuid, p_situacao text, p_abertura date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.eh_liberado() then raise exception 'sem acesso'; end if;
  if p_client is null then return; end if;
  insert into public.credito_clientes (client_id, cnpj_situacao, cnpj_abertura, cnpj_consultado_em, updated_at)
  values (p_client, lower(nullif(trim(p_situacao), '')), p_abertura, now(), now())
  on conflict (client_id) do update set cnpj_situacao = excluded.cnpj_situacao, cnpj_abertura = coalesce(excluded.cnpj_abertura, credito_clientes.cnpj_abertura),
    cnpj_consultado_em = now(), updated_at = now();
end $$;

-- Limite e bloqueio do cliente (só administrador). Limite vazio = usa o limite padrão.
create or replace function public.credito_definir(p_client uuid, p_limite numeric, p_bloqueado boolean, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles;
begin
  if not public.eh_admin() then raise exception 'só o administrador define o crédito do cliente'; end if;
  select * into me from public.profiles where id = auth.uid();
  insert into public.credito_clientes (client_id, limite, bloqueado, motivo_bloqueio, atualizado_por, updated_at)
  values (p_client, p_limite, coalesce(p_bloqueado, false), nullif(trim(p_motivo), ''), me.full_name, now())
  on conflict (client_id) do update set limite = excluded.limite, bloqueado = excluded.bloqueado, motivo_bloqueio = excluded.motivo_bloqueio,
    atualizado_por = excluded.atualizado_por, updated_at = now();
end $$;

-- Regras gerais (só administrador).
create or replace function public.credito_definir_regras(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.eh_admin() then raise exception 'só o administrador muda as regras de crédito'; end if;
  update public.company_settings set credito_config = jsonb_build_object(
    'limite_padrao', greatest(coalesce((p->>'limite_padrao')::numeric, 500), 0),
    'dias_atraso', greatest(coalesce((p->>'dias_atraso')::int, 5), 0),
    'meses_min', greatest(coalesce((p->>'meses_min')::int, 6), 0),
    'consulta_dias', 30) where id = 1;
  return public.credito_regras();
end $$;

-- Trava no banco: venda a prazo barrada não entra (vendedor); administrador libera e fica registrado.
create or replace function public.credito_venda_trava() returns trigger
language plpgsql security definer set search_path = public as $$
declare a jsonb; c public.clients;
begin
  if new.payment_status <> 'aberto' or coalesce(new.payment_method, '') in ('Cartão de crédito', 'Cartão de débito') then return new; end if;
  if new.client_code is not null then select * into c from public.clients where code = new.client_code; end if;
  a := public.credito_analise(c.id, new.client_doc, new.total);
  if (a->>'ok')::boolean then return new; end if;
  if public.eh_admin() then
    insert into public.credito_liberacoes (client_id, client_name, sale_id, valor, motivos, liberado_por)
    values (c.id, new.client_name, new.id, new.total, a->'motivos', (select full_name from public.profiles where id = auth.uid()));
    return new;
  end if;
  raise exception 'Venda a prazo bloqueada pela análise de crédito: %. Receba à vista ou peça a liberação ao administrador.',
    (select string_agg(x, '; ') from jsonb_array_elements_text(a->'motivos') x);
end $$;
drop trigger if exists credito_venda_trava on public.sales;
create trigger credito_venda_trava before insert on public.sales for each row execute function public.credito_venda_trava();

revoke execute on function public.credito_regras() from public, anon, authenticated;
revoke execute on function public.credito_venda_trava() from public, anon, authenticated;
revoke execute on function public.credito_analise(uuid, text, numeric) from public, anon;
revoke execute on function public.credito_registrar_cnpj(uuid, text, date) from public, anon;
revoke execute on function public.credito_definir(uuid, numeric, boolean, text) from public, anon;
revoke execute on function public.credito_definir_regras(jsonb) from public, anon;
grant execute on function public.credito_analise(uuid, text, numeric) to authenticated;
grant execute on function public.credito_registrar_cnpj(uuid, text, date) to authenticated;
grant execute on function public.credito_definir(uuid, numeric, boolean, text) to authenticated;
grant execute on function public.credito_definir_regras(jsonb) to authenticated;

select jsonb_build_object('marker', 41,
  'trigger', exists (select 1 from pg_trigger where tgname = 'credito_venda_trava' and not tgisinternal),
  'anon_analise', has_function_privilege('anon', 'public.credito_analise(uuid, text, numeric)', 'execute'),
  'auth_analise', has_function_privilege('authenticated', 'public.credito_analise(uuid, text, numeric)', 'execute'),
  'auth_regras_int', has_function_privilege('authenticated', 'public.credito_regras()', 'execute'),
  'auth_ins_cc', has_table_privilege('authenticated', 'public.credito_clientes', 'insert'),
  'regras', public.credito_regras()) as r;
