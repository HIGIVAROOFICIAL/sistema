-- 64 (T.I., 14/12/2026, pedido do dono): a ficha cadastral entra na análise de crédito.
--   1) Conferência com a Receita (função credito, acao "ficha", chamada pelo banco quando a ficha chega): responsável é sócio?
--      cidade do endereço, telefone e e-mail batem com o CNPJ? "funciona desde" bate com a abertura? (conferencia.receita)
--   2) Responsável: processos de cobrança na Justiça pelo nome, CEIS/CNEP pelo CPF (com a chave) e, no workflow da PGFN,
--      dívida ativa da União pelo CPF + nome (conferencia.responsavel e conferencia.pgfn_resp).
--   3) Referências comerciais: quem liga marca "paga em dia", "atrasa" ou "não confirmou" (referencias_check).
--   4) Nota e limite: ficha +30; referência boa +40 cada (até 120), ruim -80 cada; divergência com a Receita -20 cada;
--      responsável com cobrança -40 cada, na dívida ativa -80, punido -200. Cliente novo com ficha limpa (referência boa,
--      nenhuma ruim, sem divergência nem problema do responsável) começa com a compra mensal informada (até 3× o padrão).
--   5) Protesto (pesquisaprotesto.com.br tem captcha, então a pesquisa é à mão): quem pesquisou marca "sem protesto" ou
--      "tem protesto (valor)". Tem protesto: -150 e nada de limite inicial melhor; sem protesto recente (180 dias): +20.
--      Quem compra a prazo e foi pesquisado há mais de 90 dias gera um lembrete (cron 'credito-protesto').
-- Atenção: o banco bloqueia DELETE/UPDATE sem WHERE (safeupdate).

alter table public.credito_fichas add column if not exists conferencia jsonb;
alter table public.credito_fichas add column if not exists conferida_em timestamptz;
alter table public.credito_fichas add column if not exists referencias_check jsonb;
alter table public.credito_clientes add column if not exists protesto_status text;
alter table public.credito_clientes add column if not exists protesto_valor numeric;
alter table public.credito_clientes add column if not exists protesto_obs text;
alter table public.credito_clientes add column if not exists protesto_em timestamptz;
alter table public.credito_clientes add column if not exists protesto_por text;

-- Número escrito à brasileira ("R$ 1.200,50", "800", "1500.00") -> numeric; texto sem número -> null.
create or replace function public.num_br(t text) returns numeric language plpgsql immutable as $$
declare s text := regexp_replace(coalesce(t, ''), '[^0-9,.]', '', 'g');
begin
  if s = '' then return null; end if;
  if s like '%,%' then s := replace(replace(s, '.', ''), ',', '.');
  elsif s ~ '\.\d{3}$' then s := replace(s, '.', ''); end if;
  return s::numeric;
exception when others then return null;
end $$;

create or replace function public.credito_nota_calc(p_client uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.clients; cc public.credito_clientes; cfg jsonb := public.credito_regras(); dig text;
        hoje date := (now() at time zone 'America/Bahia')::date;
        compras int; prazo int; em_dia int; atrasadas int; atraso_med numeric; maior_pago int; vencidas int; maior_aberto int;
        aberto numeric; tot numeric; primeira date; maior_em_dia numeric; media_mes numeric; atraso_recente int;
        nota numeric := 500; f jsonb := '[]'::jsonb; pts numeric; base numeric; atual numeric; sug numeric; faixa text;
        sem_hist boolean; fi public.credito_fichas; refs jsonb; r_ok int := 0; r_ruim int := 0; r_nao int := 0; cf jsonb; div int; limpa boolean := false; mensal numeric;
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
  -- 64: ficha cadastral (referências conferidas, conferência com a Receita e consultas do responsável)
  select * into fi from public.credito_fichas where client_id = c.id and enviada_em is not null order by enviada_em desc limit 1;
  if fi.id is not null then
    nota := nota + 30; f := f || jsonb_build_object('t', 'ficha cadastral com autorização de consulta', 'p', 30);
    refs := coalesce(fi.referencias_check, '[]'::jsonb);
    select count(*) filter (where x->>'status' = 'em_dia'), count(*) filter (where x->>'status' = 'atrasa'), count(*) filter (where x->>'status' = 'nao_confirmou')
      into r_ok, r_ruim, r_nao from jsonb_array_elements(refs) x;
    if r_ok > 0 then pts := least(r_ok * 40, 120); nota := nota + pts; f := f || jsonb_build_object('t', format('%s referência(s) comercial(is): paga em dia', r_ok), 'p', pts); end if;
    if r_ruim > 0 then pts := -least(r_ruim * 80, 200); nota := nota + pts; f := f || jsonb_build_object('t', format('%s referência(s) comercial(is): atrasa', r_ruim), 'p', pts); end if;
    if r_nao > 0 then pts := -least(r_nao * 10, 30); nota := nota + pts; f := f || jsonb_build_object('t', format('%s referência(s) não confirmou', r_nao), 'p', pts); end if;
    cf := coalesce(fi.conferencia, '{}'::jsonb);
    div := coalesce(jsonb_array_length(cf->'receita'->'divergencias'), 0);
    if div > 0 then pts := -least(div * 20, 60); nota := nota + pts; f := f || jsonb_build_object('t', format('%s divergência(s) da ficha com a Receita', div), 'p', pts); end if;
    if coalesce((cf->'responsavel'->>'jud_cobrancas')::int, 0) > 0 then
      pts := -least((cf->'responsavel'->>'jud_cobrancas')::int * 40, 120); nota := nota + pts;
      f := f || jsonb_build_object('t', format('responsável com %s processo(s) de cobrança (pode ser homônimo)', (cf->'responsavel'->>'jud_cobrancas')::int), 'p', pts);
    end if;
    if coalesce((cf->'responsavel'->>'ceis_qtd')::int, 0) > 0 then nota := nota - 200; f := f || jsonb_build_object('t', 'responsável punido pelo governo (CEIS/CNEP)', 'p', -200); end if;
    if coalesce((cf->'pgfn_resp'->>'cobranca')::numeric, 0) > 0 then nota := nota - 80; f := f || jsonb_build_object('t', 'responsável na dívida ativa da União', 'p', -80); end if;
    limpa := r_ok > 0 and r_ruim = 0 and div = 0 and coalesce((cf->'responsavel'->>'jud_cobrancas')::int, 0) = 0
             and coalesce((cf->'responsavel'->>'ceis_qtd')::int, 0) = 0 and coalesce((cf->'pgfn_resp'->>'cobranca')::numeric, 0) = 0;
    mensal := public.num_br(fi.dados->>'compra_mensal');
  end if;
  -- 64: protesto (pesquisado à mão)
  if cc.protesto_status = 'tem' then
    nota := nota - 150; limpa := false;
    f := f || jsonb_build_object('t', 'protesto em cartório' || coalesce(' (' || public.brl_txt(nullif(cc.protesto_valor, 0)) || ')', ''), 'p', -150);
  elsif cc.protesto_status = 'nada' and cc.protesto_em > now() - interval '180 days' then
    nota := nota + 20; f := f || jsonb_build_object('t', 'sem protesto em cartório (pesquisado em ' || to_char(cc.protesto_em at time zone 'America/Bahia', 'DD/MM/YYYY') || ')', 'p', 20);
  end if;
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
  elsif em_dia = 0 and limpa and vencidas = 0 then
    -- cliente novo com ficha limpa e referência confirmada: começa acima do padrão, sem passar da compra mensal informada
    sug := least(coalesce(nullif(ceil(mensal / 50) * 50, 0), base * 2), base * 3, (cfg->>'teto_sugerido')::numeric);
    sug := greatest(sug, base);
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
    'limite', atual, 'limite_proprio', cc.limite, 'limite_fixo', coalesce(cc.limite_fixo, false), 'sugerido', sug, 'ficha_limpa', limpa);
end $$;

-- Ficha: quando chega, o banco pede a conferência à função credito (o cliente não espera por ela).
create or replace function public.ficha_conferir_pedir() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.enviada_em is distinct from old.enviada_em and new.enviada_em is not null then
    begin
      perform net.http_post(url := 'https://mhwilrexiplamaziufmm.supabase.co/functions/v1/credito',
                            body := jsonb_build_object('acao', 'ficha', 'id', new.id),
                            headers := '{"Content-Type": "application/json", "x-region": "sa-east-1"}'::jsonb);
    exception when others then null; -- sem conferência agora; dá para pedir de novo na tela
    end;
  end if;
  return new;
end $$;
drop trigger if exists ficha_conferir on public.credito_fichas;
create trigger ficha_conferir after update of enviada_em on public.credito_fichas for each row execute function public.ficha_conferir_pedir();

-- Cliente reenviou a ficha com outras referências: as marcações antigas deixam de valer.
create or replace function public.ficha_refs_limpar() returns trigger language plpgsql as $$
begin
  if new.dados->'referencias' is distinct from old.dados->'referencias' then new.referencias_check := null; end if;
  return new;
end $$;
drop trigger if exists ficha_refs_limpar on public.credito_fichas;
create trigger ficha_refs_limpar before update of dados on public.credito_fichas for each row execute function public.ficha_refs_limpar();

-- Grava a conferência (só a função credito, com a chave de serviço) e cria o alerta.
create or replace function public.credito_ficha_conferencia(p_ficha bigint, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare fi public.credito_fichas; div int; resp int; txt text;
begin
  select * into fi from public.credito_fichas where id = p_ficha;
  if not found then return; end if;
  update public.credito_fichas set conferencia = coalesce(conferencia, '{}'::jsonb) || (p - 'pgfn_resp'), conferida_em = now() where id = p_ficha;
  div := coalesce(jsonb_array_length(p->'receita'->'divergencias'), 0);
  resp := coalesce((p->'responsavel'->>'jud_cobrancas')::int, 0) + coalesce((p->'responsavel'->>'ceis_qtd')::int, 0);
  txt := case when div = 0 and resp = 0 then 'ficha conferida: nada contra; agora ligue para as referências'
              else 'ficha conferida: ' || concat_ws('; ', case when div > 0 then div || ' divergência(s) com a Receita' end,
                                                        case when resp > 0 then 'responsável com restrição (processo ou punição)' end) end;
  insert into public.credito_alertas (client_id, tipo, texto) values (fi.client_id, case when div = 0 and resp = 0 then 'ficha' else 'ficha_conf' end, txt);
end $$;
revoke execute on function public.credito_ficha_conferencia(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.credito_ficha_conferencia(bigint, jsonb) to service_role;

-- Referência comercial conferida por telefone (quem usa o sistema).
create or replace function public.credito_ficha_referencia(p_ficha bigint, p_idx int, p_status text, p_obs text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare fi public.credito_fichas; me text; arr jsonb; n int;
begin
  if not public.eh_liberado() then raise exception 'sem acesso'; end if;
  if p_status is not null and p_status not in ('em_dia', 'atrasa', 'nao_confirmou') then raise exception 'situação inválida'; end if;
  select * into fi from public.credito_fichas where id = p_ficha for update;
  if not found then raise exception 'ficha não encontrada'; end if;
  n := coalesce(jsonb_array_length(fi.dados->'referencias'), 0);
  if p_idx is null or p_idx < 0 or p_idx >= n then raise exception 'referência inválida'; end if;
  select full_name into me from public.profiles where id = auth.uid();
  arr := coalesce(fi.referencias_check, '[]'::jsonb);
  while jsonb_array_length(arr) < n loop arr := arr || '{}'::jsonb; end loop;
  arr := jsonb_set(arr, array[p_idx::text], case when p_status is null then '{}'::jsonb
           else jsonb_build_object('status', p_status, 'obs', left(nullif(trim(p_obs), ''), 300), 'por', me, 'em', now()) end);
  update public.credito_fichas set referencias_check = arr where id = p_ficha;
  return arr;
end $$;
revoke execute on function public.credito_ficha_referencia(bigint, int, text, text) from public, anon;
grant execute on function public.credito_ficha_referencia(bigint, int, text, text) to authenticated;

-- Protesto pesquisado à mão no pesquisaprotesto.com.br: 'nada', 'tem' (com valor) ou null para desmarcar.
create or replace function public.credito_protesto_marcar(p_client uuid, p_status text, p_valor numeric default null, p_obs text default null) returns void
language plpgsql security definer set search_path = public as $$
declare me text;
begin
  if not public.eh_liberado() then raise exception 'sem acesso'; end if;
  if p_status is not null and p_status not in ('nada', 'tem') then raise exception 'situação inválida'; end if;
  if not exists (select 1 from public.clients where id = p_client) then raise exception 'cliente não encontrado'; end if;
  select full_name into me from public.profiles where id = auth.uid();
  insert into public.credito_clientes (client_id, protesto_status, protesto_valor, protesto_obs, protesto_em, protesto_por, updated_at)
  values (p_client, p_status, case when p_status = 'tem' then nullif(p_valor, 0) end, left(nullif(trim(p_obs), ''), 300),
          case when p_status is not null then now() end, case when p_status is not null then me end, now())
  on conflict (client_id) do update set protesto_status = excluded.protesto_status, protesto_valor = excluded.protesto_valor,
    protesto_obs = excluded.protesto_obs, protesto_em = excluded.protesto_em, protesto_por = excluded.protesto_por, updated_at = now();
  if p_status = 'tem' then
    insert into public.credito_alertas (client_id, tipo, texto)
    values (p_client, 'protesto', 'protesto em cartório marcado por ' || coalesce(me, 'alguém') || coalesce(': ' || public.brl_txt(nullif(p_valor, 0)), ''));
  end if;
end $$;
revoke execute on function public.credito_protesto_marcar(uuid, text, numeric, text) from public, anon;
grant execute on function public.credito_protesto_marcar(uuid, text, numeric, text) to authenticated;

-- Lembrete: quem compra a prazo e teve o protesto pesquisado há mais de 90 dias (um lembrete por cliente a cada 90 dias).
create or replace function public.credito_protesto_lembrar() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into public.credito_alertas (client_id, tipo, texto)
  select cc.client_id, 'protesto_lembrete', format('pesquise o protesto de novo (última pesquisa em %s)', to_char(cc.protesto_em at time zone 'America/Bahia', 'DD/MM/YYYY'))
    from public.credito_clientes cc
   where cc.protesto_em < now() - interval '90 days' and cc.client_id in (select public.credito_acompanhados())
     and not exists (select 1 from public.credito_alertas a where a.client_id = cc.client_id and a.tipo = 'protesto_lembrete'
                       and a.criado_em > now() - interval '90 days');
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.credito_protesto_lembrar() from public, anon, authenticated;
grant execute on function public.credito_protesto_lembrar() to service_role;
select cron.unschedule('credito-protesto') where exists (select 1 from cron.job where jobname = 'credito-protesto');
select cron.schedule('credito-protesto', '40 13 * * 1', $c$ select public.credito_protesto_lembrar(); $c$);

-- Para a função credito: dados da ficha a conferir. Sem login, só a ficha enviada há menos de 15 minutos e ainda não conferida.
create or replace function public.credito_ficha_para_conferir(p_ficha bigint, p_forcar boolean default false) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', f.id, 'client_id', f.client_id, 'dados', f.dados, 'nome', c.name,
                            'doc', regexp_replace(coalesce(c.doc, ''), '\D', '', 'g'))
    from public.credito_fichas f join public.clients c on c.id = f.client_id
   where f.id = p_ficha and f.enviada_em is not null
     and (p_forcar or (f.enviada_em > now() - interval '15 minutes' and (f.conferida_em is null or f.conferida_em < f.enviada_em)));
$$;
revoke execute on function public.credito_ficha_para_conferir(bigint, boolean) from public, anon, authenticated;
grant execute on function public.credito_ficha_para_conferir(bigint, boolean) to service_role;

-- PGFN do responsável (workflow semanal): p_achados = [{ficha_id, inscricoes, valor, cobranca, ajuizadas}]; conferidas sem achado zeram.
create or replace function public.credito_registrar_pgfn_resp(p_ref text, p_conferidas bigint[], p_achados jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare x jsonb; fi public.credito_fichas; n int := 0;
begin
  for x in select * from jsonb_array_elements(coalesce(p_achados, '[]'::jsonb)) loop
    select * into fi from public.credito_fichas where id = (x->>'ficha_id')::bigint;
    continue when not found;
    if coalesce((fi.conferencia->'pgfn_resp'->>'cobranca')::numeric, 0) = 0 and coalesce((x->>'cobranca')::numeric, 0) > 0 then
      insert into public.credito_alertas (client_id, tipo, texto)
      values (fi.client_id, 'pgfn', 'responsável da ficha está na dívida ativa da União: ' || public.brl_txt((x->>'cobranca')::numeric) || ' em cobrança (pelo nome e parte do CPF)');
      n := n + 1;
    end if;
    update public.credito_fichas set conferencia = coalesce(conferencia, '{}'::jsonb) || jsonb_build_object('pgfn_resp',
           jsonb_build_object('inscricoes', (x->>'inscricoes')::int, 'valor', (x->>'valor')::numeric, 'cobranca', (x->>'cobranca')::numeric,
                              'ajuizadas', (x->>'ajuizadas')::int, 'referencia', p_ref, 'em', now()))
     where id = fi.id;
  end loop;
  update public.credito_fichas f set conferencia = coalesce(conferencia, '{}'::jsonb) || jsonb_build_object('pgfn_resp',
         jsonb_build_object('inscricoes', 0, 'valor', 0, 'cobranca', 0, 'ajuizadas', 0, 'referencia', p_ref, 'em', now()))
   where f.id = any(coalesce(p_conferidas, '{}'))
     and not exists (select 1 from jsonb_array_elements(coalesce(p_achados, '[]'::jsonb)) y where (y->>'ficha_id')::bigint = f.id);
  return n;
end $$;
revoke execute on function public.credito_registrar_pgfn_resp(text, bigint[], jsonb) from public, anon, authenticated;
grant execute on function public.credito_registrar_pgfn_resp(text, bigint[], jsonb) to service_role;

-- Conferência
select has_function_privilege('authenticated', 'public.credito_ficha_conferencia(bigint, jsonb)', 'execute') tela_grava_conferencia,
       has_function_privilege('authenticated', 'public.credito_ficha_referencia(bigint, int, text, text)', 'execute') tela_marca_referencia,
       public.num_br('R$ 1.200,50') n1, public.num_br('800') n2, public.num_br('1.500') n3, public.num_br('mil') n4;
