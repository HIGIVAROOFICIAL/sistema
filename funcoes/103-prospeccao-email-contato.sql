-- 103 (21/12/2026, T.I., pedido do dono): e-mail de parceria da Prospecção para outro destinatário.
--   prospeccao_empresas.email_contato (quando a empresa passa o e-mail do setor de compras) e contato_nome (vai no
--   assunto, "... - aos cuidados de <nome>", e na saudação). O envio continua indo só para um endereço gravado no banco,
--   nunca um vindo do pedido. A regra de 1 e-mail a cada 90 dias passa a valer por endereço: dá para mandar para o novo.

alter table public.prospeccao_empresas add column if not exists email_contato text, add column if not exists contato_nome text;

create or replace function public.prospeccao_email_contato(p_cnpj text, p_email text, p_nome text)
returns json language plpgsql security definer set search_path = public as $$
declare v_email text := lower(nullif(trim(coalesce(p_email, '')), '')); v_nome text := nullif(regexp_replace(trim(coalesce(p_nome, '')), '\s+', ' ', 'g'), '');
begin
  if not (public.tem_acesso('clientes') or public.tem_acesso('vendas')) then raise exception 'sem acesso'; end if;
  if v_email is not null and (length(v_email) > 120 or v_email !~ '^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$') then raise exception 'e-mail inválido'; end if;
  if v_nome is not null and (length(v_nome) > 80 or v_nome ~ '[<>\r\n]') then raise exception 'nome inválido (até 80 letras)'; end if;
  update public.prospeccao_empresas set email_contato = v_email, contato_nome = v_nome where cnpj = p_cnpj;
  if not found then raise exception 'empresa não encontrada'; end if;
  return json_build_object('ok', true);
end $$;
revoke all on function public.prospeccao_email_contato(text, text, text) from public, anon;
grant execute on function public.prospeccao_email_contato(text, text, text) to authenticated;

create or replace function public.prospeccao_email_checar(p_cnpj text)
returns json language plpgsql stable security definer set search_path = public as $$
declare e public.prospeccao_empresas; cfg jsonb; lim int; intervalo int; hoje_n int; ultimo timestamptz; v_para text;
begin
  if not (public.tem_acesso('clientes') or public.tem_acesso('vendas')) then raise exception 'sem acesso'; end if;
  select * into e from public.prospeccao_empresas where cnpj = p_cnpj;
  if not found then raise exception 'empresa não encontrada'; end if;
  v_para := coalesce(nullif(e.email_contato, ''), e.email);
  select coalesce(prospeccao_config, '{}'::jsonb) into cfg from public.company_settings limit 1;
  lim := coalesce((cfg->>'email_limite_dia')::int, 30);
  intervalo := coalesce((cfg->>'email_intervalo_dias')::int, 90);
  select count(*) into hoje_n from public.prospeccao_historico
   where resultado = 'email' and feito_em >= (now() at time zone 'America/Bahia')::date::timestamp at time zone 'America/Bahia';
  -- 1 a cada 90 dias por endereço (o registro do envio termina com "enviado para <endereço>")
  select max(feito_em) into ultimo from public.prospeccao_historico
   where cnpj = p_cnpj and resultado = 'email' and lower(coalesce(nota, '')) like '%enviado para ' || lower(coalesce(v_para, ''));
  return json_build_object(
    'ok', v_para is not null and e.etapa not in ('nao_contatar', 'removida')
          and (ultimo is null or ultimo < now() - make_interval(days => intervalo)),
    'motivo', case when v_para is null then 'A empresa não tem e-mail cadastrado na Receita. Use "Trocar destinatário".'
                   when e.etapa = 'nao_contatar' then 'A empresa pediu para não ser contatada.'
                   when e.etapa = 'removida' then 'A empresa foi removida da lista.'
                   when ultimo is not null and ultimo >= now() - make_interval(days => intervalo)
                     then v_para || ' já recebeu o e-mail em ' || to_char(ultimo at time zone 'America/Bahia', 'DD/MM/YYYY') || '. O próximo para esse endereço só depois de ' || intervalo || ' dias. Para mandar a outra pessoa, use "Trocar destinatário".'
              end,
    'aviso', case when hoje_n >= lim then 'Já foram ' || hoje_n || ' e-mails hoje. Acima de ' || lim || ' por dia o Gmail pode marcar como spam ou bloquear a conta.' end,
    'email', v_para, 'email_receita', e.email, 'contato', e.contato_nome,
    'fantasia', e.fantasia, 'razao', e.razao, 'cidade', e.cidade, 'uf', e.uf,
    'enviados_hoje', hoje_n, 'limite', lim);
end $$;
revoke all on function public.prospeccao_email_checar(text) from public, anon;
grant execute on function public.prospeccao_email_checar(text) to authenticated, service_role;
