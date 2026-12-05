-- 43 (T.I., 05/12/2026, pedido do dono): certidão de débitos tributários da SEFAZ-BA entra na análise de crédito.
--
-- A tela chama a função "cnd-ba" (Edge Function, código em app\funcoes\cnd-ba.ts), que emite a certidão no site público
-- da SEFAZ-BA, e grava o resultado aqui (credito_registrar_cnd). A consulta é feita assim que o cliente é escolhido ou
-- digitado no orçamento e na venda, e ao abrir o cadastro.
--   negativa                  -> ok
--   positiva_efeito_negativa  -> aviso (débito parcelado ou suspenso)
--   positiva                  -> barra a venda a prazo (o administrador pode liberar)
--   nao_emitida               -> CNPJ: barra (pela regra da SEFAZ, a certidão não sai quando há débito ou cadastro irregular);
--                                CPF: só aviso
-- Certidão municipal: Barreiras não emite pela internet; federal: o site tem captcha. Ficam de fora.

alter table public.credito_clientes add column if not exists cnd_ba_situacao text;
alter table public.credito_clientes add column if not exists cnd_ba_numero text;
alter table public.credito_clientes add column if not exists cnd_ba_emissao text;
alter table public.credito_clientes add column if not exists cnd_ba_consultado_em timestamptz;

create or replace function public.credito_registrar_cnd(p_client uuid, p_situacao text, p_numero text, p_emissao text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.eh_liberado() then raise exception 'sem acesso'; end if;
  if p_client is null then return; end if;
  if p_situacao not in ('negativa', 'positiva_efeito_negativa', 'positiva', 'nao_emitida') then raise exception 'situação inválida'; end if;
  insert into public.credito_clientes (client_id, cnd_ba_situacao, cnd_ba_numero, cnd_ba_emissao, cnd_ba_consultado_em, updated_at)
  values (p_client, p_situacao, left(p_numero, 30), left(p_emissao, 30), now(), now())
  on conflict (client_id) do update set cnd_ba_situacao = excluded.cnd_ba_situacao, cnd_ba_numero = excluded.cnd_ba_numero,
    cnd_ba_emissao = excluded.cnd_ba_emissao, cnd_ba_consultado_em = now(), updated_at = now();
end $$;
revoke execute on function public.credito_registrar_cnd(uuid, text, text, text) from public, anon;
grant execute on function public.credito_registrar_cnd(uuid, text, text, text) to authenticated;

create or replace function public.credito_analise(p_client uuid, p_doc text default null, p_valor numeric default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.clients; cc public.credito_clientes; cfg jsonb := public.credito_regras(); dig text;
        aberto numeric := 0; nvenc int := 0; atraso int := 0; lim numeric; mot text[] := '{}'; av text[] := '{}';
        hoje date := (now() at time zone 'America/Bahia')::date;
        rs text := 'R$ '; cnd_txt text;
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
  -- 42: Justiça (consulta automática no CNJ feita pela tela)
  if coalesce(cc.jud_cobrancas, 0) > 0 then
    if length(dig) = 14 then
      mot := mot || format('%s processo(s) de cobrança/execução contra a empresa na Justiça (consulta CNJ de %s)', cc.jud_cobrancas, to_char(cc.jud_consultado_em at time zone 'America/Bahia', 'DD/MM/YYYY'));
    else
      av := av || format('%s possível(is) processo(s) de cobrança com o mesmo nome na Justiça (pode ser homônimo: confira)', cc.jud_cobrancas);
    end if;
  end if;
  if coalesce(cc.jud_outros, 0) > 0 then av := av || format('%s outro(s) processo(s) em que é ré (trabalhista, consumidor etc.)', cc.jud_outros); end if;
  -- 43: certidão de débitos da SEFAZ-BA (emitida automaticamente pela tela)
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
  return jsonb_build_object('ok', coalesce(array_length(mot, 1), 0) = 0, 'motivos', to_jsonb(mot), 'avisos', to_jsonb(av),
    'cliente_id', c.id, 'nome', c.name, 'doc', dig, 'em_aberto', round(aberto, 2), 'vencidas', nvenc, 'maior_atraso', atraso,
    'limite', lim, 'limite_proprio', cc.limite, 'disponivel', greatest(round(lim - aberto, 2), 0),
    'bloqueado', coalesce(cc.bloqueado, false), 'motivo_bloqueio', cc.motivo_bloqueio,
    'situacao', cc.cnpj_situacao, 'abertura', cc.cnpj_abertura, 'consultado_em', cc.cnpj_consultado_em,
    'jud_cobrancas', cc.jud_cobrancas, 'jud_outros', cc.jud_outros, 'jud_processos', cc.jud_processos, 'jud_consultado_em', cc.jud_consultado_em,
    'cnd_situacao', cc.cnd_ba_situacao, 'cnd_numero', cc.cnd_ba_numero, 'cnd_emissao', cc.cnd_ba_emissao, 'cnd_consultado_em', cc.cnd_ba_consultado_em,
    'regras', cfg);
end $$;

select jsonb_build_object('marker', 43,
  'tem_cnd', position('cnd_ba_situacao' in pg_get_functiondef('public.credito_analise(uuid, text, numeric)'::regprocedure)) > 0,
  'anon_cnd', has_function_privilege('anon', 'public.credito_registrar_cnd(uuid, text, text, text)', 'execute'),
  'auth_cnd', has_function_privilege('authenticated', 'public.credito_registrar_cnd(uuid, text, text, text)', 'execute')) as r;
