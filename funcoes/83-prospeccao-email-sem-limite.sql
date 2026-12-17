-- 83 (17/12/2026, T.I., pedido do dono: "libere, mas mantenha o aviso a partir de 30"): o limite diário de e-mails da
-- Prospecção deixa de bloquear; a partir de 30 no dia a janela só avisa do risco de spam. Continua 1 por empresa a cada 90 dias.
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
    'ok', e.email is not null and e.etapa not in ('nao_contatar', 'removida')
          and (ultimo is null or ultimo < now() - make_interval(days => intervalo)),
    'motivo', case when e.email is null then 'A empresa não tem e-mail cadastrado na Receita.'
                   when e.etapa = 'nao_contatar' then 'A empresa pediu para não ser contatada.'
                   when e.etapa = 'removida' then 'A empresa foi removida da lista.'
                   when ultimo is not null and ultimo >= now() - make_interval(days => intervalo)
                     then 'Já recebeu o e-mail em ' || to_char(ultimo at time zone 'America/Bahia', 'DD/MM/YYYY') || '. O próximo só depois de ' || intervalo || ' dias.'
              end,
    'aviso', case when hoje_n >= lim then 'Já foram ' || hoje_n || ' e-mails hoje. Acima de ' || lim || ' por dia o Gmail pode marcar como spam ou bloquear a conta.' end,
    'email', e.email, 'fantasia', e.fantasia, 'razao', e.razao, 'cidade', e.cidade, 'uf', e.uf,
    'enviados_hoje', hoje_n, 'limite', lim);
end $$;
revoke all on function public.prospeccao_email_checar(text) from public, anon;
grant execute on function public.prospeccao_email_checar(text) to authenticated, service_role;

