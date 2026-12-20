-- 87: Lote 1 de melhorias (20/12/2026, pedido do dono).
--  1) Histórico de alterações: quem criou, mudou ou excluiu produto, cliente, venda, orçamento, despesa, lote, contrato,
--     empenho, usuário, configurações e anexos; de quanto para quanto. Gravado pelo próprio banco (gatilhos), só o
--     administrador lê. Só registra mudança feita por usuário logado (as automáticas do sistema ficam de fora).
--  2) Lixeira: o que for excluído (produto, cliente, orçamento, despesa, contrato, item de contrato, empenho, pedido
--     recorrente, anexo) fica 30 dias guardado com tudo o que saiu junto (itens, lotes, empenhos…) e o administrador
--     restaura com um toque.
--  3) Aparelhos conectados: o administrador vê onde cada usuário está logado e desconecta à distância; a função
--     avisos manda "📱 aparelho novo" quando alguém entra de um aparelho diferente.
--  4) Anexos: documentos do cliente (contrato, ficha, cartão CNPJ…) e anexos da venda (canhoto, comprovante, foto da
--     entrega, pedido do cliente), no bucket privado "anexos".
-- Os gatilhos nunca travam a operação: se o registro do histórico ou da lixeira falhar, a mudança segue normalmente.

-- ============ 1) Histórico ============
create table if not exists public.historico (
  id bigint generated always as identity primary key,
  tabela text not null,
  registro text,
  ref text,
  acao text not null check (acao in ('criou', 'alterou', 'excluiu', 'restaurou')),
  mudancas jsonb,
  usuario_id uuid,
  usuario text,
  criado_em timestamptz not null default now()
);
create index if not exists historico_registro on public.historico (tabela, registro, criado_em desc);
create index if not exists historico_data on public.historico (criado_em desc);
alter table public.historico enable row level security;
revoke all on public.historico from public, anon, authenticated;
grant select on public.historico to authenticated;
grant all on public.historico to service_role;
drop policy if exists historico_ler on public.historico;
create policy historico_ler on public.historico for select to authenticated using (public.eh_admin());

-- Texto que identifica o registro na tela (código + nome, número da venda…).
create or replace function public._hist_ref(p_tab text, r jsonb) returns text
language plpgsql stable security definer set search_path = public as $$
declare t text;
begin
  t := case p_tab
    when 'products' then concat_ws(' · ', r->>'code', r->>'description')
    when 'clients' then concat_ws(' · ', r->>'code', r->>'name')
    when 'sales' then concat_ws(' · ', 'Venda nº ' || (r->>'number'), r->>'client_name')
    when 'quotes' then concat_ws(' · ', 'Orçamento nº ' || (r->>'number'), r->>'client_name')
    when 'expenses' then concat_ws(' · ', r->>'description', r->>'supplier')
    when 'profiles' then coalesce(r->>'full_name', r->>'email')
    when 'company_settings' then 'Configurações da empresa'
    when 'contratos' then concat_ws(' · ', case when r->>'tipo' = 'ata' then 'Ata ' else 'Contrato ' end || coalesce(r->>'numero', 's/ nº'), r->>'orgao')
    when 'contrato_itens' then concat_ws(' · ', concat_ws(' ', 'Item do contrato', nullif(r->>'item', '')), r->>'descricao')
    when 'empenhos' then 'Empenho ' || coalesce(nullif(r->>'numero', ''), 's/ nº')
    when 'pedidos_recorrentes' then 'Pedido recorrente'
    when 'anexos' then concat_ws(' · ', r->>'categoria', r->>'nome')
    else null end;
  if p_tab = 'lotes' then
    select concat_ws(' · ', 'Lote ' || coalesce(nullif(r->>'lote', ''), 's/ nº'), p.code, p.description) into t
      from public.products p where p.id = (r->>'product_id')::uuid;
  end if;
  if p_tab = 'pedidos_recorrentes' then
    select concat_ws(' · ', 'Pedido recorrente', c.code, c.name) into t from public.clients c where c.id = (r->>'client_id')::uuid;
  end if;
  return left(coalesce(nullif(t, ''), r->>'id', p_tab), 200);
exception when others then
  return left(coalesce(r->>'id', p_tab), 200);
end $$;

-- Valor guardado no histórico: senhas e chaves nunca; textos longos cortados.
create or replace function public._hist_valor(k text, v jsonb) returns jsonb
language sql immutable as $$
  select case
    when k ~* '(senha|password|token|secret|segredo|chave|cert|pfx|cofre)' then to_jsonb('•••'::text)
    when v is null or jsonb_typeof(v) = 'null' then 'null'::jsonb
    when jsonb_typeof(v) in ('object', 'array') or length(v::text) > 300 then to_jsonb(left(case when jsonb_typeof(v) = 'string' then v #>> '{}' else v::text end, 300))
    else v end
$$;

create or replace function public.historico_gravar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  velho jsonb; novo jsonb; muda jsonb := '{}'; k text; acao text; nome text;
  ignorar text[] := array['updated_at', 'updated_date', 'created_at', 'created_date', 'atualizado_em', 'criado_em',
                          'last_login', 'last_seen', 'ultimo_acesso', 'search', 'fts', 'busca'];
begin
  -- Só o que um usuário logado fez de forma direta (nada de gatilho dentro de gatilho nem rotina automática).
  if uid is null or pg_trigger_depth() > 1 then return null; end if;
  -- O que saiu em cascata junto com o item excluído não entra no histórico (fica dentro dele, na lixeira).
  if tg_op = 'DELETE' and coalesce(current_setting('higivaro.apagando', true), '') not in ('', tg_table_name) then return null; end if;
  velho := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  novo := case when tg_op in ('UPDATE', 'INSERT') then to_jsonb(new) end;
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(novo) loop
      if k = any(ignorar) then continue; end if;
      if (velho -> k) is distinct from (novo -> k) then
        muda := muda || jsonb_build_object(k, jsonb_build_array(public._hist_valor(k, velho -> k), public._hist_valor(k, novo -> k)));
      end if;
    end loop;
    if muda = '{}' then return null; end if;
    acao := 'alterou';
  elsif tg_op = 'INSERT' then
    acao := case when current_setting('higivaro.restaurando', true) = '1' then 'restaurou' else 'criou' end;
    muda := null;
  else
    acao := 'excluiu'; muda := null;
  end if;
  select full_name into nome from public.profiles where id = uid;
  insert into public.historico (tabela, registro, ref, acao, mudancas, usuario_id, usuario)
  values (tg_table_name, coalesce(novo, velho) ->> 'id', public._hist_ref(tg_table_name, coalesce(novo, velho)), acao, muda, uid, nome);
  return null;
exception when others then
  raise warning 'historico: %', sqlerrm;
  return null;
end $$;

do $$ declare t text; begin
  foreach t in array array['products', 'clients', 'sales', 'quotes', 'expenses', 'lotes', 'profiles', 'company_settings',
                           'contratos', 'contrato_itens', 'empenhos', 'pedidos_recorrentes'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists historico on public.%I', t);
      execute format('create trigger historico after insert or update or delete on public.%I for each row execute function public.historico_gravar()', t);
    end if;
  end loop;
end $$;

-- ============ 2) Lixeira ============
create table if not exists public.lixeira (
  id bigint generated always as identity primary key,
  tabela text not null,
  registro text,
  ref text,
  dados jsonb not null,
  filhos jsonb not null default '[]',   -- [{t: tabela, r: [linhas]}] apagados junto (em cascata), na ordem de volta
  ligados jsonb not null default '[]',  -- [{t, c, v, ids}] linhas que apontavam para ele e ficaram sem (set null)
  apagado_por uuid,
  apagado_por_nome text,
  apagado_em timestamptz not null default now(),
  restaurado_em timestamptz,
  restaurado_por text
);
create index if not exists lixeira_data on public.lixeira (apagado_em desc);
alter table public.lixeira enable row level security;
revoke all on public.lixeira from public, anon, authenticated;
grant select on public.lixeira to authenticated;
grant all on public.lixeira to service_role;
drop policy if exists lixeira_ler on public.lixeira;
create policy lixeira_ler on public.lixeira for select to authenticated using (public.eh_admin());

-- Linhas que saem junto em cascata (filhos, netos…), descobertas pelas chaves estrangeiras do banco.
create or replace function public._lixeira_filhos(p_tab regclass, p_row jsonb, p_nivel int default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c record; filhos jsonb := '[]'; linhas jsonb; l jsonb;
begin
  if p_nivel > 3 then return filhos; end if;
  for c in
    select con.conrelid::regclass as tab, a.attname as col, pa.attname as pcol
      from pg_constraint con
      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = con.conkey[1]
      join pg_attribute pa on pa.attrelid = con.confrelid and pa.attnum = con.confkey[1]
     where con.contype = 'f' and con.confrelid = p_tab and array_length(con.conkey, 1) = 1
       and con.confdeltype = 'c' and con.conrelid <> p_tab
     order by con.conrelid::regclass::text
  loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from %s x where x.%I::text = $1', c.tab, c.col)
      into linhas using (p_row ->> c.pcol::text);
    if jsonb_array_length(linhas) > 0 then
      filhos := filhos || jsonb_build_array(jsonb_build_object('t', regexp_replace(c.tab::text, '^public\.', ''), 'r', linhas));
      for l in select * from jsonb_array_elements(linhas) loop
        filhos := filhos || public._lixeira_filhos(c.tab, l, p_nivel + 1);
      end loop;
    end if;
  end loop;
  return filhos;
end $$;

-- Linhas de outras tabelas que apontam para ele com "set null" (ex.: notas da venda, orçamento do empenho).
create or replace function public._lixeira_ligados(p_tab regclass, p_row jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c record; ids jsonb; out jsonb := '[]';
begin
  for c in
    select con.conrelid::regclass as tab, a.attname as col, pa.attname as pcol
      from pg_constraint con
      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = con.conkey[1]
      join pg_attribute pa on pa.attrelid = con.confrelid and pa.attnum = con.confkey[1]
     where con.contype = 'f' and con.confrelid = p_tab and array_length(con.conkey, 1) = 1 and con.confdeltype = 'n'
  loop
    begin
      execute format('select coalesce(jsonb_agg(x.id), ''[]'') from %s x where x.%I::text = $1', c.tab, c.col)
        into ids using (p_row ->> c.pcol::text);
      if jsonb_array_length(ids) > 0 then
        out := out || jsonb_build_array(jsonb_build_object('t', regexp_replace(c.tab::text, '^public\.', ''), 'c', c.col, 'v', p_row ->> c.pcol::text, 'ids', ids));
      end if;
    exception when others then null;
    end;
  end loop;
  return out;
end $$;

create or replace function public.lixeira_guardar() returns trigger
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); r jsonb := to_jsonb(old); nome text;
begin
  if pg_trigger_depth() > 1 then return old; end if;   -- apagado em cascata: já vai junto com o principal
  perform set_config('higivaro.apagando', tg_table_name, true);
  select full_name into nome from public.profiles where id = uid;
  insert into public.lixeira (tabela, registro, ref, dados, filhos, ligados, apagado_por, apagado_por_nome)
  values (tg_table_name, r ->> 'id', public._hist_ref(tg_table_name, r), r,
          public._lixeira_filhos(tg_relid::regclass, r), public._lixeira_ligados(tg_relid::regclass, r), uid, coalesce(nome, 'sistema'));
  return old;
exception when others then
  raise warning 'lixeira: %', sqlerrm;
  return old;
end $$;

-- Insere uma linha de volta (com o mesmo id; colunas calculadas ficam de fora).
create or replace function public._lixeira_inserir(p_tab text, p_dados jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ',' order by ordinal_position) into cols
    from information_schema.columns
   where table_schema = 'public' and table_name = p_tab and is_generated = 'NEVER';
  if cols is null then raise exception 'tabela % não existe mais', p_tab; end if;
  execute format('insert into public.%I (%s) overriding system value select %s from jsonb_populate_record(null::public.%I, $1)',
                 p_tab, cols, cols, p_tab) using p_dados;
end $$;

create or replace function public.lixeira_restaurar(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.lixeira; g jsonb; r jsonb; pend jsonb := '[]'; prox jsonb; voltas int := 0; lig jsonb; tipo text;
begin
  if not public.eh_admin() then raise exception 'Só o administrador restaura itens da lixeira.'; end if;
  select * into l from public.lixeira where id = p_id for update;
  if not found then raise exception 'Este item não está mais na lixeira.'; end if;
  if l.restaurado_em is not null then raise exception 'Este item já foi restaurado.'; end if;
  perform set_config('higivaro.restaurando', '1', true);
  begin
    perform public._lixeira_inserir(l.tabela, l.dados);
  exception
    when unique_violation then raise exception 'Já existe outro cadastro com o mesmo código ou documento. Nada foi restaurado.';
    when foreign_key_violation then raise exception 'Este item depende de outro que também foi excluído. Restaure aquele primeiro. (%)', sqlerrm;
  end;
  for g in select * from jsonb_array_elements(l.filhos) loop
    for r in select * from jsonb_array_elements(g -> 'r') loop
      pend := pend || jsonb_build_array(jsonb_build_object('t', g ->> 't', 'r', r));
    end loop;
  end loop;
  -- Filhos que dependem de outros filhos (ex.: item do empenho precisa do empenho) entram nas voltas seguintes.
  while jsonb_array_length(pend) > 0 and voltas < 6 loop
    voltas := voltas + 1; prox := '[]';
    for g in select * from jsonb_array_elements(pend) loop
      begin
        perform public._lixeira_inserir(g ->> 't', g -> 'r');
      exception
        when unique_violation then null;
        when others then prox := prox || jsonb_build_array(g);
      end;
    end loop;
    pend := prox;
  end loop;
  for lig in select * from jsonb_array_elements(l.ligados) loop
    begin
      select format_type(a.atttypid, a.atttypmod) into tipo from pg_attribute a
       where a.attrelid = ('public.' || (lig ->> 't'))::regclass and a.attname = lig ->> 'c';
      execute format('update public.%I set %I = $1::%s where id::text in (select jsonb_array_elements_text($2)) and %I is null',
                     lig ->> 't', lig ->> 'c', tipo, lig ->> 'c') using lig ->> 'v', lig -> 'ids';
    exception when others then null;
    end;
  end loop;
  update public.lixeira set restaurado_em = now(), restaurado_por = (select full_name from public.profiles where id = auth.uid()) where id = p_id;
  return jsonb_build_object('ok', true, 'faltaram', jsonb_array_length(pend));
end $$;

-- Apagar de vez (só administrador). Devolve os arquivos de anexo para a tela apagar do armazenamento.
create or replace function public.lixeira_apagar(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.lixeira; arqs jsonb;
begin
  if not public.eh_admin() then raise exception 'Só o administrador apaga itens da lixeira.'; end if;
  select * into l from public.lixeira where id = p_id;
  if not found then return jsonb_build_object('ok', true, 'arquivos', '[]'::jsonb); end if;
  select coalesce(jsonb_agg(a), '[]') into arqs from (
    select l.dados ->> 'arquivo' a where l.tabela = 'anexos' and l.restaurado_em is null
    union all
    select x.r ->> 'arquivo' from jsonb_array_elements(l.filhos) g, jsonb_array_elements(g -> 'r') x(r)
     where g ->> 't' = 'anexos' and l.restaurado_em is null) s where a is not null;
  delete from public.lixeira where id = p_id;
  return jsonb_build_object('ok', true, 'arquivos', arqs);
end $$;

revoke all on function public.lixeira_restaurar(bigint), public.lixeira_apagar(bigint) from public, anon;
grant execute on function public.lixeira_restaurar(bigint), public.lixeira_apagar(bigint) to authenticated;
revoke all on function public._lixeira_filhos(regclass, jsonb, int), public._lixeira_ligados(regclass, jsonb),
  public._lixeira_inserir(text, jsonb), public._hist_ref(text, jsonb) from public, anon, authenticated;

-- ============ 4) Anexos (antes dos gatilhos da lixeira, que também cuidam deles) ============
create table if not exists public.anexos (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid references public.clients(id) on delete cascade,
  venda_id uuid references public.sales(id) on delete cascade,
  categoria text not null default 'Outro',
  nome text not null,
  arquivo text not null unique,
  mime text,
  tamanho integer,
  validade date,
  obs text,
  criado_por uuid default auth.uid(),
  criado_por_nome text,
  criado_em timestamptz not null default now(),
  constraint anexos_um_dono check ((cliente_id is not null) <> (venda_id is not null))
);
create index if not exists anexos_cliente on public.anexos (cliente_id);
create index if not exists anexos_venda on public.anexos (venda_id);
alter table public.anexos enable row level security;
revoke all on public.anexos from public, anon;
grant select, insert, update, delete on public.anexos to authenticated;
grant all on public.anexos to service_role;
drop policy if exists anexos_ler on public.anexos;
drop policy if exists anexos_gravar on public.anexos;
drop policy if exists anexos_alterar on public.anexos;
drop policy if exists anexos_apagar on public.anexos;
create policy anexos_ler on public.anexos for select to authenticated
  using ((cliente_id is not null and public.tem_acesso('clientes')) or (venda_id is not null and public.tem_acesso('vendas')));
create policy anexos_gravar on public.anexos for insert to authenticated
  with check ((cliente_id is not null and public.tem_acesso('clientes')) or (venda_id is not null and public.tem_acesso('vendas')));
create policy anexos_alterar on public.anexos for update to authenticated
  using ((cliente_id is not null and public.tem_acesso('clientes')) or (venda_id is not null and public.tem_acesso('vendas')))
  with check ((cliente_id is not null and public.tem_acesso('clientes')) or (venda_id is not null and public.tem_acesso('vendas')));
create policy anexos_apagar on public.anexos for delete to authenticated
  using ((cliente_id is not null and public.tem_acesso('clientes')) or (venda_id is not null and public.tem_acesso('vendas')));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('anexos', 'anexos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists anexos_arq_ler on storage.objects;
drop policy if exists anexos_arq_enviar on storage.objects;
drop policy if exists anexos_arq_apagar on storage.objects;
create policy anexos_arq_ler on storage.objects for select to authenticated using (bucket_id = 'anexos' and (
  (name like 'cliente/%' and public.tem_acesso('clientes')) or (name like 'venda/%' and public.tem_acesso('vendas'))));
create policy anexos_arq_enviar on storage.objects for insert to authenticated with check (bucket_id = 'anexos' and (
  (name like 'cliente/%' and public.tem_acesso('clientes')) or (name like 'venda/%' and public.tem_acesso('vendas'))));
-- O arquivo só some de vez quando o administrador esvazia a lixeira (antes disso o anexo pode voltar).
create policy anexos_arq_apagar on storage.objects for delete to authenticated using (bucket_id = 'anexos' and public.eh_admin());

drop trigger if exists historico on public.anexos;
create trigger historico after insert or update or delete on public.anexos for each row execute function public.historico_gravar();

do $$ declare t text; begin
  foreach t in array array['products', 'clients', 'quotes', 'expenses', 'contratos', 'contrato_itens', 'empenhos',
                           'pedidos_recorrentes', 'anexos'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists lixeira on public.%I', t);
      execute format('create trigger lixeira before delete on public.%I for each row execute function public.lixeira_guardar()', t);
    end if;
  end loop;
end $$;

-- ============ 3) Aparelhos conectados ============
create or replace function public._assinatura_aparelho(ua text) returns text
language sql immutable as $$ select lower(regexp_replace(coalesce(ua, ''), '[0-9._]+', '', 'g')) $$;

create or replace function public.aparelhos_conectados()
returns table (sessao uuid, usuario_id uuid, usuario text, papel text, navegador text, ip text, entrou_em timestamptz, usado_em timestamptz)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.eh_admin() then raise exception 'Só o administrador vê os aparelhos conectados.'; end if;
  return query
    select s.id, s.user_id, coalesce(p.full_name, u.email::text), p.role::text, s.user_agent, host(s.ip),
           s.created_at, coalesce(s.refreshed_at, s.updated_at, s.created_at)
      from auth.sessions s
      join auth.users u on u.id = s.user_id
      left join public.profiles p on p.id = s.user_id
     where s.not_after is null or s.not_after > now()
     order by coalesce(s.refreshed_at, s.updated_at, s.created_at) desc;
end $$;

create or replace function public.aparelho_desconectar(p_sessao uuid default null, p_usuario uuid default null) returns integer
language plpgsql security definer set search_path = public, auth as $$
declare n integer;
begin
  if not public.eh_admin() then raise exception 'Só o administrador desconecta aparelhos.'; end if;
  if p_sessao is null and p_usuario is null then raise exception 'Diga qual aparelho ou usuário.'; end if;
  delete from auth.sessions where (p_sessao is not null and id = p_sessao) or (p_sessao is null and user_id = p_usuario);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.aparelhos_conectados(), public.aparelho_desconectar(uuid, uuid) from public, anon;
grant execute on function public.aparelhos_conectados(), public.aparelho_desconectar(uuid, uuid) to authenticated;

-- Aparelhos já vistos de cada usuário (navegador e sistema, sem os números de versão).
create table if not exists public.aparelhos_conhecidos (
  user_id uuid not null,
  assinatura text not null,
  primeiro_em timestamptz not null default now(),
  primary key (user_id, assinatura)
);
alter table public.aparelhos_conhecidos enable row level security;
revoke all on public.aparelhos_conhecidos from public, anon, authenticated;
grant all on public.aparelhos_conhecidos to service_role;
-- Os aparelhos de hoje viram "conhecidos" já: o aviso vale só para os que aparecerem daqui para frente.
insert into public.aparelhos_conhecidos (user_id, assinatura)
select distinct user_id, public._assinatura_aparelho(user_agent) from auth.sessions
on conflict do nothing;

-- Para a função avisos (só service_role): devolve e marca os aparelhos novos das últimas 24 horas.
create or replace function public.aparelhos_novos()
returns table (usuario text, navegador text, ip text, entrou_em timestamptz)
language plpgsql security definer set search_path = public, auth as $$
begin
  return query
  with novos as (
    insert into public.aparelhos_conhecidos (user_id, assinatura)
    select distinct s.user_id, public._assinatura_aparelho(s.user_agent) from auth.sessions s
     where s.created_at > now() - interval '24 hours'
    on conflict do nothing
    returning user_id, assinatura
  )
  select coalesce(p.full_name, u.email::text), x.user_agent, host(x.ip), x.created_at
    from novos n
    join auth.users u on u.id = n.user_id
    left join public.profiles p on p.id = n.user_id
    cross join lateral (select s2.user_agent, s2.ip, s2.created_at from auth.sessions s2
                         where s2.user_id = n.user_id and public._assinatura_aparelho(s2.user_agent) = n.assinatura
                         order by s2.created_at desc limit 1) x;
end $$;
revoke all on function public.aparelhos_novos() from public, anon, authenticated;
grant execute on function public.aparelhos_novos() to service_role;

-- ============ Limpeza diária (3h15 da Bahia) ============
-- Histórico: 400 dias. Lixeira: 30 dias (os que têm anexo saem quando o administrador abre a Lixeira, que apaga o arquivo).
select cron.unschedule(jobid) from cron.job where jobname = 'historico-lixeira-limpeza';
select cron.schedule('historico-lixeira-limpeza', '15 6 * * *', $c$
  delete from public.historico where criado_em < now() - interval '400 days';
  delete from public.lixeira where (restaurado_em is not null and restaurado_em < now() - interval '30 days')
     or (apagado_em < now() - interval '30 days' and tabela <> 'anexos'
         and not jsonb_path_exists(filhos, '$[*] ? (@.t == "anexos")'));
$c$);

select (select count(*) from pg_trigger where tgname = 'historico') gatilhos_historico,
       (select count(*) from pg_trigger where tgname = 'lixeira') gatilhos_lixeira,
       (select count(*) from public.aparelhos_conhecidos) aparelhos_conhecidos;
