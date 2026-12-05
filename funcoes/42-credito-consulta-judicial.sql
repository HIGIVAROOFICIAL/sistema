-- 42 (T.I., 05/12/2026, pedido do dono): consulta automática na Justiça (CNJ) entra na análise de crédito.
--
-- A tela consulta, a cada orçamento/venda a prazo, a API pública e gratuita do Diário de Justiça Eletrônico Nacional
-- (DJEN/CNJ, comunicaapi.pje.jus.br) pelo nome da empresa (razão social da Receita) e grava aqui o resultado:
--   jud_cobrancas = processos dos últimos 3 anos em que o cliente é RÉU em execução, monitória, cumprimento de sentença,
--                   cobrança, falência/recuperação, busca e apreensão ou despejo;
--   jud_outros    = demais processos em que é réu (trabalhista, consumidor...).
-- CNPJ com processo de cobrança: barra a venda a prazo (o administrador pode liberar). CPF: só avisa (pode ser homônimo).
-- Também: a análise devolve o nome do cliente, e a trava da venda (script 41) é ligada aqui.

alter table public.credito_clientes add column if not exists jud_cobrancas int;
alter table public.credito_clientes add column if not exists jud_outros int;
alter table public.credito_clientes add column if not exists jud_processos jsonb;
alter table public.credito_clientes add column if not exists jud_consultado_em timestamptz;

create or replace function public.credito_registrar_judicial(p_client uuid, p_cobrancas int, p_outros int, p_processos jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.eh_liberado() then raise exception 'sem acesso'; end if;
  if p_client is null then return; end if;
  insert into public.credito_clientes (client_id, jud_cobrancas, jud_outros, jud_processos, jud_consultado_em, updated_at)
  values (p_client, greatest(coalesce(p_cobrancas, 0), 0), greatest(coalesce(p_outros, 0), 0), coalesce(p_processos, '[]'::jsonb), now(), now())
  on conflict (client_id) do update set jud_cobrancas = excluded.jud_cobrancas, jud_outros = excluded.jud_outros,
    jud_processos = excluded.jud_processos, jud_consultado_em = now(), updated_at = now();
end $$;
revoke execute on function public.credito_registrar_judicial(uuid, int, int, jsonb) from public, anon;
grant execute on function public.credito_registrar_judicial(uuid, int, int, jsonb) to authenticated;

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
  -- 42: Justiça (consulta automática no CNJ feita pela tela)
  if coalesce(cc.jud_cobrancas, 0) > 0 then
    if length(dig) = 14 then
      mot := mot || format('%s processo(s) de cobrança/execução contra a empresa na Justiça (consulta CNJ de %s)', cc.jud_cobrancas, to_char(cc.jud_consultado_em at time zone 'America/Bahia', 'DD/MM/YYYY'));
    else
      av := av || format('%s possível(is) processo(s) de cobrança com o mesmo nome na Justiça (pode ser homônimo: confira)', cc.jud_cobrancas);
    end if;
  end if;
  if coalesce(cc.jud_outros, 0) > 0 then av := av || format('%s outro(s) processo(s) em que é ré (trabalhista, consumidor etc.)', cc.jud_outros); end if;
  return jsonb_build_object('ok', coalesce(array_length(mot, 1), 0) = 0, 'motivos', to_jsonb(mot), 'avisos', to_jsonb(av),
    'cliente_id', c.id, 'nome', c.name, 'doc', dig, 'em_aberto', round(aberto, 2), 'vencidas', nvenc, 'maior_atraso', atraso,
    'limite', lim, 'limite_proprio', cc.limite, 'disponivel', greatest(round(lim - aberto, 2), 0),
    'bloqueado', coalesce(cc.bloqueado, false), 'motivo_bloqueio', cc.motivo_bloqueio,
    'situacao', cc.cnpj_situacao, 'abertura', cc.cnpj_abertura, 'consultado_em', cc.cnpj_consultado_em,
    'jud_cobrancas', cc.jud_cobrancas, 'jud_outros', cc.jud_outros, 'jud_processos', cc.jud_processos, 'jud_consultado_em', cc.jud_consultado_em,
    'regras', cfg);
end $$;

-- Trava da venda (função do script 41), ligada na publicação da tela nova:
drop trigger if exists credito_venda_trava on public.sales;
create trigger credito_venda_trava before insert on public.sales for each row execute function public.credito_venda_trava();

select jsonb_build_object('marker', 42,
  'trigger', exists (select 1 from pg_trigger where tgname = 'credito_venda_trava' and not tgisinternal),
  'anon_jud', has_function_privilege('anon', 'public.credito_registrar_judicial(uuid, int, int, jsonb)', 'execute'),
  'auth_jud', has_function_privilege('authenticated', 'public.credito_registrar_judicial(uuid, int, int, jsonb)', 'execute')) as r;
