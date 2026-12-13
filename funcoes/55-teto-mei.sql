-- 55 (14/12/2026, T.I. da nuvem): teto do MEI (pedido do dono). Tela Financeiro › Teto do MEI e aviso no celular.
-- Regra (LC 123/2006, art. 18-A): teto de R$ 81.000 por ano (2026); no ano da abertura, R$ 6.750 por mês desde o mês da abertura
-- (o CNPJ 69.959.700/0001-04 abriu em 04/11/2026: teto de 2026 = 2 × 6.750 = R$ 13.500). Os dois valores ficam em
-- company_settings.mei_config (o administrador muda na tela, se a lei mudar).
-- Faturamento = vendas confirmadas (sem bonificação e sem devolvidas) pela data da venda, a partir da abertura do CNPJ,
-- separadas em "com NF-e" (NF-e de produção autorizada ligada à venda) e "sem NF", mais as NFS-e de produção autorizadas (serviços).

alter table public.company_settings add column if not exists mei_config jsonb not null default '{"teto_anual": 81000, "abertura": "2026-11-04"}'::jsonb;

-- Cálculo (interno: a função avisos usa com a chave de serviço; a tela usa mei_faturamento, que confere o acesso).
create or replace function public.mei_faturamento_calc(p_ano int) returns jsonb
language sql stable security definer set search_path = public as $$
  with cfg as (
    select coalesce((mei_config->>'teto_anual')::numeric, 81000) as teto_anual, nullif(mei_config->>'abertura', '')::date as abertura
    from public.company_settings where id = 1),
  lim as (
    select teto_anual, abertura,
      case when abertura is null or extract(year from abertura) < p_ano then teto_anual
           when extract(year from abertura) = p_ano then round(teto_anual / 12 * (13 - extract(month from abertura)::int), 2)
           else 0 end as teto,
      greatest(make_date(p_ano, 1, 1), coalesce(abertura, make_date(p_ano, 1, 1))) as inicio,
      make_date(p_ano, 12, 31) as fim
    from cfg),
  vendas as (
    select s.date, s.total,
      exists (select 1 from public.nfe n where n.modelo = '55' and n.status = 'autorizada' and n.ambiente = '1'
                and (n.sale_id = s.id or s.id = any(coalesce(n.vendas, '{}'::uuid[])))) as com_nf
    from public.sales s, lim
    where s.status = 'confirmada' and not coalesce(s.bonificacao, false) and s.date between lim.inicio and lim.fim),
  serv as (
    select (n.emitida_em at time zone 'America/Bahia')::date as dia, n.valor
    from public.nfe n, lim
    where n.modelo = 'nfse' and n.status = 'autorizada' and n.ambiente = '1'
      and (n.emitida_em at time zone 'America/Bahia')::date between lim.inicio and lim.fim)
  select jsonb_build_object(
    'ano', p_ano, 'teto', lim.teto, 'teto_anual', lim.teto_anual, 'abertura', lim.abertura, 'inicio', lim.inicio,
    'meses', (select jsonb_agg(jsonb_build_object(
        'mes', m,
        'com_nf', coalesce((select sum(total) from vendas where extract(month from date) = m and com_nf), 0),
        'sem_nf', coalesce((select sum(total) from vendas where extract(month from date) = m and not com_nf), 0),
        'servicos', coalesce((select sum(valor) from serv where extract(month from dia) = m), 0),
        'vendas', (select count(*) from vendas where extract(month from date) = m)) order by m)
      from generate_series(1, 12) m),
    'total', coalesce((select sum(total) from vendas), 0) + coalesce((select sum(valor) from serv), 0))
  from lim;
$$;
revoke execute on function public.mei_faturamento_calc(int) from public, anon, authenticated;
grant execute on function public.mei_faturamento_calc(int) to service_role;

create or replace function public.mei_faturamento(p_ano int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.eh_admin() or public.tem_acesso('financeiro')) then raise exception 'sem acesso ao Financeiro'; end if;
  return public.mei_faturamento_calc(p_ano);
end $$;
revoke execute on function public.mei_faturamento(int) from public, anon;
grant execute on function public.mei_faturamento(int) to authenticated;

-- Conferência: teto de 2026 proporcional (13.500) e de 2027 cheio (81.000); a função interna fechada para a tela.
select (public.mei_faturamento_calc(2026)->>'teto')::numeric teto_2026, (public.mei_faturamento_calc(2027)->>'teto')::numeric teto_2027,
       has_function_privilege('authenticated', 'public.mei_faturamento_calc(int)', 'execute') tela_calc;
