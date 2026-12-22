-- 105 (22/12/2026, T.I., pedido do dono): o botão WhatsApp da Prospecção manda a mensagem pelo próprio sistema,
-- pela API oficial do WhatsApp (Meta), para o número que está no cadastro da prospecção. A função "whatsapp" envia e
-- recebe (respostas e situação das mensagens). Regras aqui no banco:
--   * só para um número que está no cadastro da empresa (fone1/fone2) e que é celular;
--   * nunca para "Não contatar" ou "Removida"; o mesmo número só de novo depois de 90 dias;
--   * no máximo 30 por dia (company_settings.prospeccao_config.zap_limite_dia): muitas mensagens para quem não pediu
--     derrubam a qualidade do número na Meta e podem bloquear o WhatsApp da empresa;
--   * sem resposta em 2 h, o sistema manda 1 lembrete (modelo "prospeccao_lembrete") para o mesmo número, só das 8h às 18h
--     de segunda a sábado (se as 2 h caírem fora disso, sai na manhã seguinte); nunca mais de 1 por mensagem;
--   * quem responder SAIR (ou PARAR, PARE, STOP, CANCELAR) vira "Não contatar" sozinho (a mensagem não cita isso, pedido do dono);
--   * resposta da empresa entra no histórico e marca o retorno para hoje.

create table if not exists public.whatsapp_mensagens (
  id bigint generated always as identity primary key,
  criado_em timestamptz not null default now(),
  direcao text not null check (direcao in ('saida', 'entrada')),
  fone text not null,                          -- só dígitos, com o 55
  cnpj text references public.prospeccao_empresas(cnpj) on delete set null,
  tipo text not null default 'prospeccao',     -- prospeccao, lembrete (depois: boleto, avaliacao)
  origem bigint references public.whatsapp_mensagens(id) on delete set null, -- lembrete: a mensagem que ficou sem resposta
  modelo text,                                 -- modelo aprovado na Meta
  texto text,
  wa_id text unique,                           -- id da mensagem na Meta
  situacao text not null default 'enviada' check (situacao in ('enviada', 'entregue', 'lida', 'falhou', 'recebida')),
  erro text,
  feito_por text
);
create index if not exists zap_fone_idx on public.whatsapp_mensagens (fone, criado_em desc);
create index if not exists zap_cnpj_idx on public.whatsapp_mensagens (cnpj, criado_em desc);
alter table public.whatsapp_mensagens enable row level security;
drop policy if exists zap_ler on public.whatsapp_mensagens;
create policy zap_ler on public.whatsapp_mensagens for select to authenticated using (public.tem_acesso('clientes') or public.tem_acesso('vendas'));
-- Gravar só pelas funções abaixo (security definer) ou pela função da nuvem (service_role).
revoke insert, update, delete on public.whatsapp_mensagens from anon, authenticated;

-- Celular com DDD (11 dígitos, 3º = 9) -> 55 + número. Outro formato -> null.
create or replace function public.zap_fone(p text) returns text language sql immutable as $$
  select case when d ~ '^\d{2}9\d{8}$' then '55' || d end
    from (select regexp_replace(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '^55(\d{11})$', '\1') d) x
$$;
-- O WhatsApp às vezes devolve número do Brasil sem o 9 (55 + DDD + 8 dígitos): compara por DDD + 8 últimos.
create or replace function public.zap_chave(p text) returns text language sql immutable as $$
  select case when length(d) >= 10 then substr(d, 1, 2) || right(d, 8) end
    from (select regexp_replace(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '^55', '') d) x
$$;

create or replace function public.prospeccao_zap_checar(p_cnpj text, p_fone text)
returns json language plpgsql stable security definer set search_path = public as $$
declare e public.prospeccao_empresas; cfg jsonb; lim int; intervalo int; hoje_n int; ultimo timestamptz; v_fone text := public.zap_fone(p_fone);
        mandou_email boolean;
begin
  if not (public.tem_acesso('clientes') or public.tem_acesso('vendas')) then raise exception 'sem acesso'; end if;
  select * into e from public.prospeccao_empresas where cnpj = p_cnpj;
  if not found then raise exception 'empresa não encontrada'; end if;
  select coalesce(prospeccao_config, '{}'::jsonb) into cfg from public.company_settings limit 1;
  lim := coalesce((cfg->>'zap_limite_dia')::int, 30);
  intervalo := coalesce((cfg->>'zap_intervalo_dias')::int, 90);
  select count(*) into hoje_n from public.whatsapp_mensagens
   where direcao = 'saida' and tipo = 'prospeccao' and situacao <> 'falhou'
     and criado_em >= (now() at time zone 'America/Bahia')::date::timestamp at time zone 'America/Bahia';
  select max(criado_em) into ultimo from public.whatsapp_mensagens
   where direcao = 'saida' and tipo = 'prospeccao' and situacao <> 'falhou' and fone = v_fone;
  select exists (select 1 from public.prospeccao_historico where cnpj = p_cnpj and resultado = 'email') into mandou_email;
  return json_build_object(
    'ok', coalesce(v_fone in (public.zap_fone(e.fone1), public.zap_fone(e.fone2)), false)
          and e.etapa not in ('nao_contatar', 'removida') and hoje_n < lim
          and (ultimo is null or ultimo < now() - make_interval(days => intervalo)),
    'motivo', case when v_fone is null then 'Este número não é de celular: o WhatsApp não chega.'
                   when v_fone not in (coalesce(public.zap_fone(e.fone1), '-'), coalesce(public.zap_fone(e.fone2), '-')) then 'O número não é o do cadastro desta empresa.'
                   when e.etapa = 'nao_contatar' then 'A empresa pediu para não ser contatada.'
                   when e.etapa = 'removida' then 'A empresa foi removida da lista.'
                   when ultimo is not null and ultimo >= now() - make_interval(days => intervalo)
                     then 'Este número já recebeu a mensagem em ' || to_char(ultimo at time zone 'America/Bahia', 'DD/MM/YYYY') || '. O próximo só depois de ' || intervalo || ' dias.'
                   when hoje_n >= lim then 'Já foram ' || hoje_n || ' mensagens de prospecção hoje (limite ' || lim || '). Mais que isso para quem não pediu derruba a nota do número na Meta e pode bloquear o WhatsApp da empresa. Amanhã libera.'
              end,
    'fone', v_fone, 'mandou_email', mandou_email, 'fantasia', e.fantasia, 'razao', e.razao,
    'enviados_hoje', hoje_n, 'limite', lim);
end $$;
revoke all on function public.prospeccao_zap_checar(text, text) from public, anon;
grant execute on function public.prospeccao_zap_checar(text, text) to authenticated, service_role;

create or replace function public.prospeccao_zap_registrar(p_cnpj text, p_fone text, p_wa_id text, p_modelo text, p_texto text)
returns json language plpgsql security definer set search_path = public as $$
declare quem text; cfg jsonb; prox date; v_fone text := public.zap_fone(p_fone);
begin
  if not (public.tem_acesso('clientes') or public.tem_acesso('vendas')) then raise exception 'sem acesso'; end if;
  if v_fone is null then raise exception 'número inválido'; end if;
  perform 1 from public.prospeccao_empresas where cnpj = p_cnpj for update;
  if not found then raise exception 'empresa não encontrada'; end if;
  select full_name into quem from public.profiles where id = auth.uid();
  select coalesce(prospeccao_config, '{}'::jsonb) into cfg from public.company_settings limit 1;
  prox := current_date + coalesce((cfg->>'zap_retorno_dias')::int, 3);
  insert into public.whatsapp_mensagens (direcao, fone, cnpj, tipo, modelo, texto, wa_id, feito_por)
  values ('saida', v_fone, p_cnpj, 'prospeccao', left(p_modelo, 80), left(p_texto, 2000), nullif(left(p_wa_id, 200), ''), quem);
  update public.prospeccao_empresas
     set etapa = case when etapa in ('novo', 'sem_resposta') then 'contatado' else etapa end,
         etapa_em = case when etapa in ('novo', 'sem_resposta') then now() else etapa_em end,
         tentativas = case when etapa in ('novo', 'sem_resposta') then 0 else tentativas end,
         proximo_contato = case when etapa in ('cliente', 'perdido') then proximo_contato else least(coalesce(proximo_contato, prox), prox) end,
         ultimo_contato = now(), responsavel = coalesce(quem, responsavel)
   where cnpj = p_cnpj;
  insert into public.prospeccao_historico (cnpj, etapa, resultado, nota, proximo, feito_por)
  select p_cnpj, etapa, 'whatsapp', 'WhatsApp de apresentação enviado pelo sistema para ' || v_fone, prox, quem
    from public.prospeccao_empresas where cnpj = p_cnpj;
  return json_build_object('ok', true, 'proximo', prox);
end $$;
revoke all on function public.prospeccao_zap_registrar(text, text, text, text, text) from public, anon;
grant execute on function public.prospeccao_zap_registrar(text, text, text, text, text) to authenticated;

-- Mensagem que chegou (chamada só pela função da nuvem, com a chave de serviço).
create or replace function public.whatsapp_receber(p_fone text, p_wa_id text, p_texto text)
returns json language plpgsql security definer set search_path = public as $$
declare v_chave text := public.zap_chave(p_fone); e record; sair boolean;
begin
  if exists (select 1 from public.whatsapp_mensagens where wa_id = p_wa_id) then return json_build_object('ok', true, 'repetida', true); end if;
  sair := lower(trim(coalesce(p_texto, ''))) ~ '^(sair|parar|pare|stop|cancelar|descadastrar|nao quero|não quero)[.!]*$';
  -- Empresa da prospecção com esse número que recebeu a nossa mensagem (a mais recente).
  select p.cnpj, p.etapa into e from public.whatsapp_mensagens m join public.prospeccao_empresas p on p.cnpj = m.cnpj
   where m.direcao = 'saida' and public.zap_chave(m.fone) = v_chave order by m.criado_em desc limit 1;
  insert into public.whatsapp_mensagens (direcao, fone, cnpj, tipo, texto, wa_id, situacao)
  values ('entrada', regexp_replace(coalesce(p_fone, ''), '\D', '', 'g'), e.cnpj, case when e.cnpj is null then 'outro' else 'prospeccao' end,
          left(p_texto, 2000), nullif(left(p_wa_id, 200), ''), 'recebida');
  if e.cnpj is not null then
    if sair then
      update public.prospeccao_empresas set etapa = 'nao_contatar', etapa_em = now(), proximo_contato = null, ultimo_contato = now() where cnpj = e.cnpj;
      insert into public.prospeccao_historico (cnpj, etapa, resultado, nota, feito_por)
      values (e.cnpj, 'nao_contatar', 'nao_contatar', 'Respondeu "' || left(trim(p_texto), 40) || '" no WhatsApp: não mandar mais mensagens.', 'WhatsApp (automático)');
    else
      update public.prospeccao_empresas set proximo_contato = current_date, ultimo_contato = now()
       where cnpj = e.cnpj and etapa not in ('cliente', 'perdido', 'nao_contatar', 'removida');
      insert into public.prospeccao_historico (cnpj, etapa, resultado, nota, proximo, feito_por)
      values (e.cnpj, e.etapa, 'whatsapp_resposta', 'Respondeu no WhatsApp: ' || left(coalesce(p_texto, '(mídia)'), 300), current_date, 'WhatsApp (automático)');
    end if;
  end if;
  return json_build_object('ok', true, 'cnpj', e.cnpj, 'sair', sair);
end $$;
revoke all on function public.whatsapp_receber(text, text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_receber(text, text, text) to service_role;

-- Situação da mensagem enviada (entregue, lida, falhou).
create or replace function public.whatsapp_situacao(p_wa_id text, p_situacao text, p_erro text)
returns void language sql security definer set search_path = public as $$
  update public.whatsapp_mensagens
     set situacao = p_situacao, erro = coalesce(left(p_erro, 300), erro)
   where wa_id = p_wa_id and direcao = 'saida' and p_situacao in ('entregue', 'lida', 'falhou')
     and not (situacao = 'lida' and p_situacao = 'entregue');
$$;
revoke all on function public.whatsapp_situacao(text, text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_situacao(text, text, text) to service_role;

-- Lembrete de 2 h: mensagens de prospecção sem resposta (chamada só pela função da nuvem, na rotina do agendador).
create or replace function public.whatsapp_lembretes_pendentes()
returns table (id bigint, cnpj text, fone text, fantasia text, razao text)
language sql stable security definer set search_path = public as $$
  select m.id, m.cnpj, m.fone, p.fantasia, p.razao
    from public.whatsapp_mensagens m join public.prospeccao_empresas p on p.cnpj = m.cnpj
   where m.direcao = 'saida' and m.tipo = 'prospeccao' and m.situacao <> 'falhou'
     and m.criado_em <= now() - interval '2 hours' and m.criado_em >= now() - interval '3 days'
     and p.etapa not in ('nao_contatar', 'removida', 'cliente', 'perdido')
     and not exists (select 1 from public.whatsapp_mensagens l where l.origem = m.id)
     and not exists (select 1 from public.whatsapp_mensagens r where r.direcao = 'entrada' and r.criado_em > m.criado_em
                       and public.zap_chave(r.fone) = public.zap_chave(m.fone))
   order by m.criado_em limit 20
$$;
revoke all on function public.whatsapp_lembretes_pendentes() from public, anon, authenticated;
grant execute on function public.whatsapp_lembretes_pendentes() to service_role;

create or replace function public.whatsapp_lembrete_registrar(p_origem bigint, p_wa_id text, p_modelo text, p_texto text, p_erro text)
returns void language plpgsql security definer set search_path = public as $$
declare m public.whatsapp_mensagens;
begin
  select * into m from public.whatsapp_mensagens where id = p_origem;
  if not found then return; end if;
  -- Com erro também grava (situação "falhou"), para não tentar de novo a cada 15 min.
  insert into public.whatsapp_mensagens (direcao, fone, cnpj, tipo, origem, modelo, texto, wa_id, situacao, erro, feito_por)
  values ('saida', m.fone, m.cnpj, 'lembrete', m.id, left(p_modelo, 80), left(p_texto, 2000), nullif(left(p_wa_id, 200), ''),
          case when p_erro is null then 'enviada' else 'falhou' end, left(p_erro, 300), 'WhatsApp (automático)');
  if p_erro is null then
    insert into public.prospeccao_historico (cnpj, etapa, resultado, nota, feito_por)
    select m.cnpj, etapa, 'whatsapp_lembrete', 'Sem resposta em 2 h: lembrete enviado pelo sistema para ' || m.fone, 'WhatsApp (automático)'
      from public.prospeccao_empresas where cnpj = m.cnpj;
  end if;
end $$;
revoke all on function public.whatsapp_lembrete_registrar(bigint, text, text, text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_lembrete_registrar(bigint, text, text, text, text) to service_role;

-- A cada 15 min, das 8h às 17h45 (Bahia = UTC-3), de segunda a sábado, só se houver mensagem de prospecção recente.
select cron.unschedule(jobid) from cron.job where jobname = 'whatsapp-lembrete';
select cron.schedule('whatsapp-lembrete', '*/15 11-20 * * 1-6', $c$
  select net.http_post(
    url := 'https://mhwilrexiplamaziufmm.supabase.co/functions/v1/whatsapp',
    body := '{"acao": "lembretes"}'::jsonb,
    headers := public.rotina_cabecalho())
  where exists (select 1 from public.whatsapp_mensagens where direcao = 'saida' and tipo = 'prospeccao' and criado_em >= now() - interval '3 days');
$c$);
