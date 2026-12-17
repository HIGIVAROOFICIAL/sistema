-- 79 (17/12/2026, T.I., pedido do dono): e-mail de apresentação e parceria comercial direto da Prospecção.
-- Quem envia é a função "prospeccao-email" (Gmail da HIGIVARO). Aqui ficam as regras:
-- no máximo 1 e-mail por empresa a cada 90 dias, 30 por dia no total, nunca para "Não contatar" ou "Removida".
-- Depois do envio a empresa passa para "Contatado" e o retorno fica marcado para 7 dias.

-- Confere se pode mandar (roda com o login de quem clicou).
create or replace function public.prospeccao_email_checar(p_cnpj text)
returns json language plpgsql stable security definer set search_path = public as $$
declare e public.prospeccao_empresas; cfg jsonb; lim int; intervalo int; hoje_n int; ultimo timestamptz;
begin
  if not (public.tem_acesso('clientes') or public.tem_acesso('vendas')) then raise exception 'sem acesso'; end if;
  select * into e from public.prospeccao_empresas where cnpj = p_cnpj;
  if not found then raise exception 'empresa não encontrada'; end if;
  select coalesce(prospeccao_config, '{}'::jsonb) into cfg from public.company_settings limit 1;
  lim := coalesce((cfg->>'email_limite_dia')::int, 30);
  intervalo := coalesce((cfg->>'email_intervalo_dias')::int, 90);
  select count(*) into hoje_n from public.prospeccao_historico
   where resultado = 'email' and feito_em >= (now() at time zone 'America/Bahia')::date::timestamp at time zone 'America/Bahia';
  select max(feito_em) into ultimo from public.prospeccao_historico where cnpj = p_cnpj and resultado = 'email';
  return json_build_object(
    'ok', e.email is not null and e.etapa not in ('nao_contatar', 'removida') and hoje_n < lim
          and (ultimo is null or ultimo < now() - make_interval(days => intervalo)),
    'motivo', case when e.email is null then 'A empresa não tem e-mail cadastrado na Receita.'
                   when e.etapa = 'nao_contatar' then 'A empresa pediu para não ser contatada.'
                   when e.etapa = 'removida' then 'A empresa foi removida da lista.'
                   when ultimo is not null and ultimo >= now() - make_interval(days => intervalo)
                     then 'Já recebeu o e-mail em ' || to_char(ultimo at time zone 'America/Bahia', 'DD/MM/YYYY') || '. O próximo só depois de ' || intervalo || ' dias.'
                   when hoje_n >= lim then 'Chegou ao limite de ' || lim || ' e-mails por dia (para o Gmail não marcar como spam). Amanhã libera de novo.'
              end,
    'email', e.email, 'fantasia', e.fantasia, 'razao', e.razao, 'cidade', e.cidade, 'uf', e.uf,
    'enviados_hoje', hoje_n, 'limite', lim);
end $$;
revoke all on function public.prospeccao_email_checar(text) from public, anon;
grant execute on function public.prospeccao_email_checar(text) to authenticated, service_role;

-- Registra o envio (chamada pela função logo depois que o Gmail aceitou o e-mail).
create or replace function public.prospeccao_email_registrar(p_cnpj text, p_para text)
returns json language plpgsql security definer set search_path = public as $$
declare e public.prospeccao_empresas; quem text; cfg jsonb; prox date;
begin
  if not (public.tem_acesso('clientes') or public.tem_acesso('vendas')) then raise exception 'sem acesso'; end if;
  select * into e from public.prospeccao_empresas where cnpj = p_cnpj for update;
  if not found then raise exception 'empresa não encontrada'; end if;
  select full_name into quem from public.profiles where id = auth.uid();
  select coalesce(prospeccao_config, '{}'::jsonb) into cfg from public.company_settings limit 1;
  prox := current_date + coalesce((cfg->>'email_retorno_dias')::int, 7);
  update public.prospeccao_empresas
     set etapa = case when etapa in ('novo', 'sem_resposta') then 'contatado' else etapa end,
         etapa_em = case when etapa in ('novo', 'sem_resposta') then now() else etapa_em end,
         tentativas = case when etapa in ('novo', 'sem_resposta') then 0 else tentativas end,
         proximo_contato = case when etapa in ('cliente', 'perdido') then proximo_contato
                                else least(coalesce(proximo_contato, prox), prox) end,
         ultimo_contato = now(), responsavel = coalesce(quem, responsavel)
   where cnpj = p_cnpj;
  insert into public.prospeccao_historico (cnpj, etapa, resultado, nota, proximo, feito_por)
  select p_cnpj, etapa, 'email', 'E-mail de apresentação e parceria enviado para ' || left(coalesce(p_para, ''), 200), prox, quem
    from public.prospeccao_empresas where cnpj = p_cnpj;
  return json_build_object('ok', true, 'proximo', prox);
end $$;
revoke all on function public.prospeccao_email_registrar(text, text) from public, anon;
grant execute on function public.prospeccao_email_registrar(text, text) to authenticated, service_role;
