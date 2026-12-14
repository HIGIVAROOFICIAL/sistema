-- 59 (14/12/2026, T.I. da nuvem): Financeiro › Fluxo de caixa (pedido do dono).
-- company_settings.caixa_config = {"saldo": 1234.56, "data": "2026-12-14"}: o saldo do banco/caixa que o administrador informa.
-- Saldo de hoje = saldo informado + vendas recebidas depois daquela data − despesas pagas depois daquela data.
-- Movimentos: o que está a receber (vendas confirmadas em aberto) e a pagar (despesas em aberto) até p_dias à frente,
-- e o que já venceu (atrasado), que a tela mostra à parte. Só o administrador (as despesas são só dele).

alter table public.company_settings add column if not exists caixa_config jsonb;

create or replace function public.fluxo_caixa_calc(p_dias int default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  h date := (now() at time zone 'America/Bahia')::date;
  cfg jsonb := (select caixa_config from public.company_settings where id = 1);
  d0 date := nullif(cfg->>'data', '')::date;
  s0 numeric := nullif(cfg->>'saldo', '')::numeric;
  fim date := h + least(greatest(coalesce(p_dias, 30), 1), 180);
  rec numeric := 0; pag numeric := 0;
begin
  if d0 is not null and s0 is not null then
    select coalesce(sum(total), 0) into rec from public.sales where status = 'confirmada' and payment_status = 'recebido' and received_at > d0 and received_at <= h;
    select coalesce(sum(amount), 0) into pag from public.expenses where status = 'pago' and paid_at > d0 and paid_at <= h;
  end if;
  return jsonb_build_object(
    'hoje', h, 'ate', fim,
    'saldo_informado', s0, 'data_saldo', d0,
    'recebido_desde', rec, 'pago_desde', pag,
    'saldo_hoje', case when s0 is not null and d0 is not null then round(s0 + rec - pag, 2) end,
    'movimentos', coalesce((select jsonb_agg(m order by m->>'data', m->>'tipo', (m->>'valor')::numeric desc) from (
        select jsonb_build_object('tipo', 'entrada', 'id', s.id, 'data', s.due_date, 'valor', s.total, 'descricao', 'Venda ' || s.number || ' · ' || coalesce(s.client_name, ''), 'forma', s.payment_method) m
          from public.sales s where s.status = 'confirmada' and s.payment_status = 'aberto' and s.due_date is not null and s.due_date <= fim
        union all
        select jsonb_build_object('tipo', 'saida', 'id', e.id, 'data', e.due_date, 'valor', e.amount, 'descricao', e.description || coalesce(' · ' || nullif(e.supplier, ''), ''), 'forma', e.category)
          from public.expenses e where e.status = 'aberto' and e.due_date is not null and e.due_date <= fim
      ) x), '[]'::jsonb));
end $$;
revoke all on function public.fluxo_caixa_calc(int) from public, anon, authenticated;
grant execute on function public.fluxo_caixa_calc(int) to service_role;

create or replace function public.fluxo_caixa(p_dias int default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.eh_admin() then raise exception 'só o administrador vê o fluxo de caixa'; end if;
  return public.fluxo_caixa_calc(p_dias);
end $$;
revoke all on function public.fluxo_caixa(int) from public, anon;
grant execute on function public.fluxo_caixa(int) to authenticated, service_role;

-- Conferência: quantos movimentos nos próximos 30 dias (e os atrasados).
select jsonb_array_length(public.fluxo_caixa_calc(30)->'movimentos') movimentos;
