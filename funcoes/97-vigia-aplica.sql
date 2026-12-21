-- 97 (T.I., 21/12/2026, pedido do dono): o vigia fiscal passa a LER cada novidade (IA, só o texto público da fonte oficial) e
-- APLICAR o que é necessário, sozinho (decisão do dono: "aplicar sozinho", com Desfazer):
--   * parâmetro que o sistema usa: salário mínimo do ano (valor do DAS-MEI) e teto anual do MEI → muda company_settings.mei_config;
--   * prazo que vale para a HIGIVARO → vira lembrete (avisa no celular 3 dias antes e no dia);
--   * mudança no leiaute da NF-e/NFS-e → vira tarefa da T.I. (código não muda sozinho).
-- Travas aqui no banco: o valor precisa vir com o trecho da fonte; salário mínimo entre R$ 1.000 e R$ 5.000, só do ano atual ou do
-- próximo e nunca menor que o do ano anterior; teto do MEI entre R$ 60 mil e R$ 300 mil. Tudo fica em vigia_aplicacoes com o valor de
-- antes (Desfazer na tela Regras fiscais).
alter table public.vigia_fiscal add column if not exists analisado_em timestamptz;
alter table public.vigia_fiscal add column if not exists analise jsonb;

create table if not exists public.vigia_aplicacoes (
  id bigint generated always as identity primary key,
  chave text not null references public.vigia_fiscal (chave) on delete cascade,
  tipo text not null check (tipo in ('parametro', 'prazo', 'ti')),
  descricao text not null,
  parametro text, ano int, valor_antes jsonb, valor_novo jsonb,
  data date, trecho text,
  situacao text not null default 'aplicado' check (situacao in ('aplicado', 'recusado', 'desfeito', 'feito')),
  motivo text,
  criado_em timestamptz not null default now(), desfeito_por text, desfeito_em timestamptz
);
create index if not exists vigia_aplicacoes_chave_idx on public.vigia_aplicacoes (chave);
alter table public.vigia_aplicacoes enable row level security;
revoke all on public.vigia_aplicacoes from public, anon, authenticated;
grant select on public.vigia_aplicacoes to authenticated;
grant all on public.vigia_aplicacoes to service_role;
drop policy if exists vigia_aplicacoes_ler on public.vigia_aplicacoes;
create policy vigia_aplicacoes_ler on public.vigia_aplicacoes for select to authenticated using (public.eh_liberado());

-- R$ no formato brasileiro, sem depender do idioma do banco.
create or replace function public.vigia_brl(v numeric) returns text language sql immutable as $$
  select translate(to_char(v, 'FM999,999,990.00'), ',.', '.,') $$;

-- p = { chave, para_nos, relevancia, parametros:[{nome, ano, valor, trecho}], prazos:[{data, o_que, trecho}], tarefas_ti:[{o_que, a_partir_de, trecho}], modelo }
-- Só a função "vigia" (service_role). Devolve o que aplicou.
create or replace function public.vigia_aplicar(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  k text := p->>'chave'; cfg jsonb; x jsonb; v numeric; a int; antes numeric; ano_atual int := extract(year from (now() at time zone 'America/Bahia'))::int;
  sm_ant numeric; aplicados text[] := '{}'; n int := 0; d date; txt text;
begin
  if auth.uid() is not null then raise exception 'só a função vigia aplica'; end if;
  if not exists (select 1 from public.vigia_fiscal where chave = k) then raise exception 'novidade não encontrada'; end if;
  if exists (select 1 from public.vigia_fiscal where chave = k and analisado_em is not null) then return jsonb_build_object('ok', true, 'ja', true); end if;
  select coalesce(mei_config, '{}') into cfg from public.company_settings where id = 1 for update;

  for x in select * from jsonb_array_elements(coalesce(p->'parametros', '[]')) loop
    v := nullif(x->>'valor', '')::numeric; a := nullif(x->>'ano', '')::int; txt := left(coalesce(x->>'trecho', ''), 600);
    if txt = '' or v is null then continue; end if;
    if x->>'nome' = 'salario_minimo' then
      if a is null or a < ano_atual or a > ano_atual + 1 or v < 1000 or v > 5000 then
        insert into public.vigia_aplicacoes (chave, tipo, descricao, parametro, ano, valor_novo, trecho, situacao, motivo)
        values (k, 'parametro', format('Salário mínimo de %s: R$ %s', a, public.vigia_brl(v)), 'salario_minimo', a, to_jsonb(v), txt, 'recusado', 'fora da faixa aceita (ano atual ou próximo, R$ 1.000 a R$ 5.000)');
        continue;
      end if;
      select max((e.value)::numeric) into sm_ant from jsonb_each_text(coalesce(cfg->'salario_minimo', '{}')) e where e.key::int < a;
      if sm_ant is not null and v < sm_ant then
        insert into public.vigia_aplicacoes (chave, tipo, descricao, parametro, ano, valor_novo, trecho, situacao, motivo)
        values (k, 'parametro', format('Salário mínimo de %s: R$ %s', a, public.vigia_brl(v)), 'salario_minimo', a, to_jsonb(v), txt, 'recusado', 'menor que o do ano anterior');
        continue;
      end if;
      antes := nullif(cfg->'salario_minimo'->>a::text, '')::numeric;
      if antes = v then continue; end if;
      cfg := jsonb_set(cfg, '{salario_minimo}', coalesce(cfg->'salario_minimo', '{}') || jsonb_build_object(a::text, v));
      insert into public.vigia_aplicacoes (chave, tipo, descricao, parametro, ano, valor_antes, valor_novo, trecho)
      values (k, 'parametro', format('Salário mínimo de %s: R$ %s (valor do DAS-MEI)', a, public.vigia_brl(v)), 'salario_minimo', a, to_jsonb(antes), to_jsonb(v), txt);
      aplicados := aplicados || format('salário mínimo %s = R$ %s', a, public.vigia_brl(v)); n := n + 1;
    elsif x->>'nome' = 'teto_mei' then
      if v < 60000 or v > 300000 then
        insert into public.vigia_aplicacoes (chave, tipo, descricao, parametro, valor_novo, trecho, situacao, motivo)
        values (k, 'parametro', format('Teto anual do MEI: R$ %s', public.vigia_brl(v)), 'teto_mei', to_jsonb(v), txt, 'recusado', 'fora da faixa aceita (R$ 60 mil a R$ 300 mil)');
        continue;
      end if;
      antes := nullif(cfg->>'teto_anual', '')::numeric;
      if antes = v then continue; end if;
      cfg := cfg || jsonb_build_object('teto_anual', v);
      insert into public.vigia_aplicacoes (chave, tipo, descricao, parametro, valor_antes, valor_novo, trecho)
      values (k, 'parametro', format('Teto anual do MEI: R$ %s', public.vigia_brl(v)), 'teto_mei', to_jsonb(antes), to_jsonb(v), txt);
      aplicados := aplicados || format('teto do MEI = R$ %s', public.vigia_brl(v)); n := n + 1;
    end if;
  end loop;
  update public.company_settings set mei_config = cfg where id = 1 and mei_config is distinct from cfg;

  for x in select * from jsonb_array_elements(coalesce(p->'prazos', '[]')) loop
    begin d := (x->>'data')::date; exception when others then d := null; end;
    if d is null or d < (now() at time zone 'America/Bahia')::date or d > (now() at time zone 'America/Bahia')::date + 730 or coalesce(x->>'o_que', '') = '' then continue; end if;
    insert into public.vigia_aplicacoes (chave, tipo, descricao, data, trecho) values (k, 'prazo', left(x->>'o_que', 300), d, left(coalesce(x->>'trecho', ''), 600));
    n := n + 1;
  end loop;

  for x in select * from jsonb_array_elements(coalesce(p->'tarefas_ti', '[]')) loop
    if coalesce(x->>'o_que', '') = '' then continue; end if;
    begin d := nullif(x->>'a_partir_de', '')::date; exception when others then d := null; end;
    insert into public.vigia_aplicacoes (chave, tipo, descricao, data, trecho) values (k, 'ti', left(x->>'o_que', 400), d, left(coalesce(x->>'trecho', ''), 600));
    n := n + 1;
  end loop;

  update public.vigia_fiscal set analisado_em = now(), analise = p - 'chave',
         para_nos = left(coalesce(nullif(p->>'para_nos', ''), para_nos) || case when array_length(aplicados, 1) > 0 then ' ✅ Aplicado no sistema: ' || array_to_string(aplicados, '; ') || '.' else '' end, 1000),
         relevancia = case when array_length(aplicados, 1) > 0 then 'alta' when p->>'relevancia' in ('alta', 'media', 'baixa') then p->>'relevancia' else relevancia end,
         avisado = case when array_length(aplicados, 1) > 0 then false else avisado end, lido = case when array_length(aplicados, 1) > 0 then false else lido end
   where chave = k;
  return jsonb_build_object('ok', true, 'acoes', n, 'aplicados', to_jsonb(aplicados));
end $$;
revoke all on function public.vigia_aplicar(jsonb) from public, anon, authenticated;
grant execute on function public.vigia_aplicar(jsonb) to service_role;

-- Sem análise possível (fonte fora do ar, sem a chave da IA etc.): marca para não tentar de novo para sempre (até 3 tentativas).
alter table public.vigia_fiscal add column if not exists tentativas int not null default 0;
create or replace function public.vigia_tentou(p_chave text, p_motivo text)
returns void language sql security definer set search_path = public as $$
  update public.vigia_fiscal set tentativas = tentativas + 1,
         analisado_em = case when tentativas + 1 >= 3 then now() else null end,
         analise = case when tentativas + 1 >= 3 then jsonb_build_object('erro', left(p_motivo, 300)) else analise end
   where chave = p_chave and analisado_em is null;
$$;
revoke all on function public.vigia_tentou(text, text) from public, anon, authenticated;
grant execute on function public.vigia_tentou(text, text) to service_role;

-- Desfazer um parâmetro aplicado (administrador ou financeiro). Só volta se o valor ainda for o que o vigia pôs.
create or replace function public.vigia_desfazer(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.vigia_aplicacoes; cfg jsonb; atual jsonb;
begin
  if not (public.eh_admin() or public.tem_acesso('financeiro')) then raise exception 'sem acesso'; end if;
  select * into r from public.vigia_aplicacoes where id = p_id for update;
  if r.id is null then raise exception 'não encontrado'; end if;
  if r.situacao <> 'aplicado' then raise exception 'já não está aplicado'; end if;
  if r.tipo = 'parametro' then
    select coalesce(mei_config, '{}') into cfg from public.company_settings where id = 1 for update;
    atual := case r.parametro when 'salario_minimo' then cfg->'salario_minimo'->r.ano::text when 'teto_mei' then cfg->'teto_anual' end;
    if atual is distinct from r.valor_novo then raise exception 'o valor já foi mudado depois; confira em Contador e impostos'; end if;
    if r.parametro = 'salario_minimo' then
      cfg := case when r.valor_antes is null or r.valor_antes = 'null'::jsonb then jsonb_set(cfg, '{salario_minimo}', (cfg->'salario_minimo') - r.ano::text)
                  else jsonb_set(cfg, array['salario_minimo', r.ano::text], r.valor_antes) end;
    else
      cfg := case when r.valor_antes is null or r.valor_antes = 'null'::jsonb then cfg - 'teto_anual' else cfg || jsonb_build_object('teto_anual', r.valor_antes) end;
    end if;
    update public.company_settings set mei_config = cfg where id = 1;
  end if;
  update public.vigia_aplicacoes set situacao = case when r.tipo = 'parametro' then 'desfeito' else 'feito' end,
         desfeito_por = (select full_name from public.profiles where id = auth.uid()), desfeito_em = now() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.vigia_desfazer(bigint) from public, anon;
grant execute on function public.vigia_desfazer(bigint) to authenticated;

-- Novidade gravada pelo workflow → chama a função "vigia" para ler e aplicar. E de hora em hora (6h40 às 20h40 Bahia) tenta o que ficou sem ler (a função sai na hora se não houver nada).
create or replace function public.vigia_chamar() returns void language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(url := 'https://mhwilrexiplamaziufmm.supabase.co/functions/v1/vigia', body := '{"acao": "analisar"}'::jsonb,
                        headers := '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds := 150000);
exception when others then null;
end $$;
revoke all on function public.vigia_chamar() from public, anon, authenticated;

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
    link = coalesce(excluded.link, v.link),
    -- depois de lida pela IA, a relevância e o "para a HIGIVARO" são os da leitura (a regra fixa do workflow não sobrescreve)
    relevancia = case when v.analisado_em is null then excluded.relevancia else v.relevancia end,
    para_nos = case when v.analisado_em is null then excluded.para_nos else v.para_nos end;
  select count(*) into depois from public.vigia_fiscal;
  if depois > antes and not primeira then perform public.vigia_chamar(); end if;
  return json_build_object('novos', depois - antes, 'total', depois, 'primeira', primeira);
end $$;
revoke all on function public.vigia_gravar(jsonb) from public, anon, authenticated;

-- As antigas (mais de 45 dias) e as de pouco efeito não vão para a IA.
update public.vigia_fiscal set analisado_em = now(), analise = jsonb_build_object('pulado', 'antiga ou de pouco efeito')
 where analisado_em is null and (relevancia = 'baixa' or coalesce(data, criado_em::date) < (now() at time zone 'America/Bahia')::date - 45);

select cron.unschedule('vigia-ia') where exists (select 1 from cron.job where jobname = 'vigia-ia');
select cron.schedule('vigia-ia', '40 9-23 * * *', $c$ select public.vigia_chamar(); $c$);
select public.vigia_chamar();

select has_function_privilege('anon', 'public.vigia_aplicar(jsonb)', 'execute') as anon_aplica,
       has_function_privilege('authenticated', 'public.vigia_aplicar(jsonb)', 'execute') as auth_aplica,
       (select count(*) from public.vigia_fiscal where analisado_em is null) as para_ler;
