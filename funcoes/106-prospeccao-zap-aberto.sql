-- 106 (23/12/2026, T.I., pedido do dono): ao abrir a mensagem da Prospecção no WhatsApp do aparelho (modo grátis, sem a API
-- da Meta), o card passa para "Contatado" sozinho, com retorno em 3 dias (prospeccao_config.zap_retorno_dias), e o
-- histórico registra "WhatsApp aberto no aparelho". Se a empresa já estava em Interessado/Orçamento, só registra.
create or replace function public.prospeccao_zap_aberto(p_cnpj text, p_fone text)
returns json language plpgsql security definer set search_path = public as $$
declare quem text; cfg jsonb; prox date; v_fone text := regexp_replace(coalesce(p_fone, ''), '\D', '', 'g');
begin
  if not (public.tem_acesso('clientes') or public.tem_acesso('vendas')) then raise exception 'sem acesso'; end if;
  perform 1 from public.prospeccao_empresas where cnpj = p_cnpj for update;
  if not found then raise exception 'empresa não encontrada'; end if;
  select full_name into quem from public.profiles where id = auth.uid();
  select coalesce(prospeccao_config, '{}'::jsonb) into cfg from public.company_settings limit 1;
  prox := current_date + coalesce((cfg->>'zap_retorno_dias')::int, 3);
  update public.prospeccao_empresas
     set etapa = case when etapa in ('novo', 'sem_resposta') then 'contatado' else etapa end,
         etapa_em = case when etapa in ('novo', 'sem_resposta') then now() else etapa_em end,
         tentativas = case when etapa in ('novo', 'sem_resposta') then 0 else tentativas end,
         proximo_contato = case when etapa in ('cliente', 'perdido', 'nao_contatar', 'removida') then proximo_contato
                                else least(coalesce(proximo_contato, prox), prox) end,
         ultimo_contato = now(), responsavel = coalesce(quem, responsavel)
   where cnpj = p_cnpj;
  insert into public.prospeccao_historico (cnpj, etapa, resultado, nota, proximo, feito_por)
  select p_cnpj, etapa, 'whatsapp_app', 'Mensagem de apresentação aberta no WhatsApp do aparelho para ' || left(v_fone, 20), prox, quem
    from public.prospeccao_empresas where cnpj = p_cnpj;
  return json_build_object('ok', true, 'etapa', (select etapa from public.prospeccao_empresas where cnpj = p_cnpj), 'proximo', prox);
end $$;
revoke all on function public.prospeccao_zap_aberto(text, text) from public, anon;
grant execute on function public.prospeccao_zap_aberto(text, text) to authenticated;
