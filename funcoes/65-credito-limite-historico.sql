-- 65 (T.I., 14/12/2026, pedido do dono): limite sugerido corrigido.
--   Antes, quem já tinha compra a prazo paga em dia e ficava na faixa "regular" (400 a 699) ficava preso no limite padrão,
--   e a vantagem da ficha limpa só valia para quem nunca tinha pago nada: ter histórico bom atrapalhava.
--   Agora: regular sem nenhum atraso e com compra paga em dia sobe aos poucos (1,5 × a maior compra paga em dia, até 2× o
--   padrão); ficha limpa sem atraso garante pelo menos a compra mensal informada (até 3× o padrão), com ou sem histórico.
--   O cron credito-limites (10h50) aplica sozinho no dia seguinte.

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

  return jsonb_build_object('client_id', c.id, 'nome', c.name, 'codigo', c.code, 'doc', dig, 'nota', nota, 'faixa', faixa, 'sem_historico', sem_hist,
    'fatores', f, 'compras', compras, 'prazo', prazo, 'em_dia', em_dia, 'atrasadas', atrasadas, 'maior_atraso', greatest(maior_pago, maior_aberto),
    'vencidas', vencidas, 'em_aberto', round(aberto, 2), 'total', round(tot, 2), 'primeira', primeira,
    'limite', atual, 'limite_proprio', cc.limite, 'limite_fixo', coalesce(cc.limite_fixo, false), 'sugerido', sug, 'ficha_limpa', limpa);
end $$;


revoke execute on function public.credito_nota_calc(uuid) from public, anon, authenticated;
grant execute on function public.credito_nota_calc(uuid) to service_role;
