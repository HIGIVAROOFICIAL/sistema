-- 66 (T.I., 14/12/2026, pedido do dono, itens 2, 3 e 4):
--   2) Órgão público (natureza jurídica 1xxx na Receita: prefeitura, secretaria, escola estadual...) não passa pela trava de
--      crédito: o empenho é a garantia. Os motivos viram avisos; só o bloqueio do administrador continua travando.
--   3) Porte (Receita): o limite automático de MEI vai até teto_mei (R$ 2.000) e de ME até teto_me (R$ 10.000); EPP e demais
--      só o teto geral. Ficha que diz comprar por mês mais do que o porte pode faturar (MEI R$ 6.750, ME R$ 30.000) conta
--      como divergência (-20 e não é ficha limpa). O limite fixado à mão pelo administrador não muda.
--   4) Tendência de atraso: as 3 últimas compras a prazo pagas cada vez mais tarde (a última depois do vencimento, piora de
--      3+ dias): -30 na nota, o limite não sobe e chega um aviso (cron credito-tendencia, um por cliente a cada 30 dias).
-- Porte e natureza vêm da tela (credito_registrar_porte, na consulta da Receita) e da vigilância diária (função credito).
-- Atenção: o banco bloqueia DELETE/UPDATE sem WHERE (safeupdate).

alter table public.credito_clientes add column if not exists cnpj_porte text;
alter table public.credito_clientes add column if not exists cnpj_natureza_cod text;
alter table public.credito_clientes add column if not exists cnpj_natureza text;

create or replace function public.credito_regras() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('limite_padrao', 500, 'dias_atraso', 5, 'meses_min', 6, 'consulta_dias', 30,
                            'teto_sugerido', 5000, 'fator_sugerido', 1.5, 'teto_mei', 2000, 'teto_me', 10000)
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
    'teto_mei', greatest(coalesce((p->>'teto_mei')::numeric, 2000), 0),
    'teto_me', greatest(coalesce((p->>'teto_me')::numeric, 10000), 0),
    'consulta_dias', 30);
  update public.company_settings set credito_config = coalesce(credito_config, '{}'::jsonb) || novo where id = 1;
  return public.credito_regras();
end $$;
revoke execute on function public.credito_definir_regras(jsonb) from public, anon;
grant execute on function public.credito_definir_regras(jsonb) to authenticated;

-- Porte (MEI, ME, EPP, DEMAIS) e natureza jurídica do CNPJ, lidos da Receita pela tela ou pela função credito.
create or replace function public.credito_registrar_porte(p_client uuid, p_porte text, p_natureza_cod text, p_natureza text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.eh_liberado() or coalesce(current_setting('request.jwt.claims', true), '') like '%"service_role"%') then raise exception 'sem acesso'; end if;
  if p_client is null or not exists (select 1 from public.clients where id = p_client) then return; end if;
  insert into public.credito_clientes (client_id, cnpj_porte, cnpj_natureza_cod, cnpj_natureza, updated_at)
  values (p_client, case when upper(p_porte) in ('MEI', 'ME', 'EPP', 'DEMAIS') then upper(p_porte) end,
          nullif(regexp_replace(coalesce(p_natureza_cod, ''), '\D', '', 'g'), ''), left(nullif(trim(p_natureza), ''), 120), now())
  on conflict (client_id) do update set cnpj_porte = coalesce(excluded.cnpj_porte, credito_clientes.cnpj_porte),
    cnpj_natureza_cod = coalesce(excluded.cnpj_natureza_cod, credito_clientes.cnpj_natureza_cod),
    cnpj_natureza = coalesce(excluded.cnpj_natureza, credito_clientes.cnpj_natureza), updated_at = now();
end $$;
revoke execute on function public.credito_registrar_porte(uuid, text, text, text) from public, anon;
grant execute on function public.credito_registrar_porte(uuid, text, text, text) to authenticated, service_role;

create or replace function public.credito_nota_calc(p_client uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.clients; cc public.credito_clientes; cfg jsonb := public.credito_regras(); dig text;
        hoje date := (now() at time zone 'America/Bahia')::date;
        compras int; prazo int; em_dia int; atrasadas int; atraso_med numeric; maior_pago int; vencidas int; maior_aberto int;
        aberto numeric; tot numeric; primeira date; maior_em_dia numeric; media_mes numeric; atraso_recente int;
        nota numeric := 500; f jsonb := '[]'::jsonb; pts numeric; base numeric; atual numeric; sug numeric; faixa text;
        sem_hist boolean; fi public.credito_fichas; refs jsonb; r_ok int := 0; r_ruim int := 0; r_nao int := 0; cf jsonb; div int; limpa boolean := false; mensal numeric;
        atrs int[]; tend boolean := false; publico boolean; fat_max numeric; teto_porte numeric; mens_inf numeric;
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
  -- 66: porte e natureza jurídica (Receita)
  publico := left(coalesce(cc.cnpj_natureza_cod, ''), 1) = '1';
  fat_max := case cc.cnpj_porte when 'MEI' then 81000 / 12.0 when 'ME' then 360000 / 12.0 end;
  teto_porte := case cc.cnpj_porte when 'MEI' then (cfg->>'teto_mei')::numeric when 'ME' then (cfg->>'teto_me')::numeric end;
  if publico then f := f || jsonb_build_object('t', 'órgão público (' || coalesce(cc.cnpj_natureza, 'administração pública') || '): compra por empenho, sem trava de crédito', 'p', 0); end if;
  -- 66: tendência de atraso: as 3 últimas compras a prazo pagas, cada uma mais tarde que a anterior, a última depois do vencimento
  select array_agg(x.d order by x.dt, x.rc) into atrs from (
    select s.received_at - s.due_date d, s.date dt, s.received_at rc from public.sales s
     where s.status = 'confirmada' and coalesce(s.bonificacao, false) = false and s.payment_status <> 'bonificacao'
       and (s.client_code = c.code or (dig is not null and nullif(regexp_replace(coalesce(s.client_doc, ''), '\D', '', 'g'), '') = dig))
       and s.due_date > s.date and s.received_at is not null
     order by s.date desc, s.received_at desc limit 3) x;
  tend := coalesce(array_length(atrs, 1), 0) = 3 and atrs[1] <= atrs[2] and atrs[2] <= atrs[3] and atrs[3] >= 1 and atrs[3] - atrs[1] >= 3;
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
  if tend then nota := nota - 30; f := f || jsonb_build_object('t', format('paga cada vez mais tarde: %s → %s → %s dia(s) depois do vencimento', atrs[1], atrs[2], atrs[3]), 'p', -30); end if;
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
    mens_inf := public.num_br(fi.dados->>'compra_mensal');
    if fat_max is not null and mens_inf > fat_max then
      nota := nota - 20; div := div + 1;
      f := f || jsonb_build_object('t', format('diz comprar %s por mês, mais do que um %s pode faturar (%s)', public.brl_txt(mens_inf), cc.cnpj_porte, public.brl_txt(fat_max)), 'p', -20);
    end if;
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
  elsif faixa = 'bom' and em_dia > 0 then
    sug := greatest(base, ceil(maior_em_dia * (cfg->>'fator_sugerido')::numeric / 50) * 50, ceil(media_mes * (cfg->>'fator_sugerido')::numeric / 50) * 50);
    sug := least(sug, greatest(atual, base) * 2, (cfg->>'teto_sugerido')::numeric);
  elsif em_dia > 0 and atrasadas = 0 and vencidas = 0 then
    -- 65: regular, mas sempre pagou em dia: sobe aos poucos (1,5 × a maior compra paga em dia, até 2× o padrão)
    sug := least(greatest(base, ceil(maior_em_dia * (cfg->>'fator_sugerido')::numeric / 50) * 50), base * 2, (cfg->>'teto_sugerido')::numeric);
  else
    sug := least(atual, base);
    if sug = 0 then sug := base; end if;
  end if;
  -- 64/65: ficha limpa (referência confirmada, nada contra) e nenhum atraso: pelo menos a compra mensal informada
  -- (até 3× o padrão e o teto), tenha ou não compras pagas
  if limpa and atrasadas = 0 and vencidas = 0 and faixa <> 'arriscado' and atraso_recente <= (cfg->>'dias_atraso')::int then
    sug := greatest(sug, least(coalesce(nullif(ceil(mensal / 50) * 50, 0), base * 2), base * 3, (cfg->>'teto_sugerido')::numeric), base);
  end if;

  -- 66: tendência de atraso segura o aumento; porte limita o automático (MEI e ME)
  if tend and sug > atual then sug := atual; end if;
  if teto_porte is not null and sug > teto_porte then
    sug := teto_porte; f := f || jsonb_build_object('t', format('%s: limite automático até %s', cc.cnpj_porte, public.brl_txt(teto_porte)), 'p', 0);
  end if;

  return jsonb_build_object('client_id', c.id, 'nome', c.name, 'codigo', c.code, 'doc', dig, 'nota', nota, 'faixa', faixa, 'sem_historico', sem_hist,
    'fatores', f, 'compras', compras, 'prazo', prazo, 'em_dia', em_dia, 'atrasadas', atrasadas, 'maior_atraso', greatest(maior_pago, maior_aberto),
    'vencidas', vencidas, 'em_aberto', round(aberto, 2), 'total', round(tot, 2), 'primeira', primeira,
    'limite', atual, 'limite_proprio', cc.limite, 'limite_fixo', coalesce(cc.limite_fixo, false), 'sugerido', sug, 'ficha_limpa', limpa,
    'tendencia', tend, 'porte', cc.cnpj_porte, 'publico', publico);
end $$;
revoke execute on function public.credito_nota_calc(uuid) from public, anon, authenticated;
grant execute on function public.credito_nota_calc(uuid) to service_role;

create or replace function public.credito_analise(p_client uuid, p_doc text default null, p_valor numeric default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.clients; cc public.credito_clientes; cfg jsonb := public.credito_regras(); dig text;
        aberto numeric := 0; nvenc int := 0; atraso int := 0; lim numeric; mot text[] := '{}'; av text[] := '{}';
        hoje date := (now() at time zone 'America/Bahia')::date;
        rs text := 'R$ '; cnd_txt text; nota jsonb; ficha timestamptz; publico boolean; m text;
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
  -- 66: órgão público (natureza jurídica 1xxx na Receita): o empenho é a garantia; só o bloqueio do administrador trava
  publico := left(coalesce(cc.cnpj_natureza_cod, ''), 1) = '1';
  if publico then
    foreach m in array mot loop
      if m not like 'crédito bloqueado%' then av := av || m; end if;
    end loop;
    select coalesce(array_agg(x), '{}') into mot from unnest(mot) x where x like 'crédito bloqueado%';
    av := array['órgão público: venda por empenho, sem trava de crédito (os pontos abaixo são só informação)'] || av;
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
    'nota', nota, 'ficha_em', ficha, 'regras', cfg,
    'publico', publico, 'porte', cc.cnpj_porte, 'natureza', cc.cnpj_natureza);
end $$;

-- Aviso de tendência de atraso: quem compra a prazo e passou a pagar cada vez mais tarde (um aviso por cliente a cada 30 dias).
create or replace function public.credito_tendencia_avisar() returns int
language plpgsql security definer set search_path = public as $$
declare cid uuid; n jsonb; k int := 0;
begin
  for cid in select public.credito_acompanhados() loop
    n := public.credito_nota_calc(cid);
    continue when not coalesce((n->>'tendencia')::boolean, false);
    continue when exists (select 1 from public.credito_alertas a where a.client_id = cid and a.tipo = 'tendencia' and a.criado_em > now() - interval '30 days');
    insert into public.credito_alertas (client_id, tipo, texto)
    values (cid, 'tendencia', coalesce((select x->>'t' from jsonb_array_elements(n->'fatores') x where x->>'t' like 'paga cada vez mais tarde%' limit 1), 'paga cada vez mais tarde')
                              || ': o limite não sobe até voltar a pagar em dia');
    k := k + 1;
  end loop;
  return k;
end $$;
revoke execute on function public.credito_tendencia_avisar() from public, anon, authenticated;
grant execute on function public.credito_tendencia_avisar() to service_role;
select cron.unschedule('credito-tendencia') where exists (select 1 from cron.job where jobname = 'credito-tendencia');
select cron.schedule('credito-tendencia', '45 13 * * *', $c$ select public.credito_tendencia_avisar(); $c$);
