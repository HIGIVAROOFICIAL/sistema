-- 01/12/2026: módulo de LOGÍSTICA. Entregas (uma por venda com frete) e saídas do carro da entrega própria.
-- A entrega nasce sozinha quando a venda tem frete CIF ou frete escolhido no orçamento; venda devolvida cancela a entrega.

-- Soma dias úteis (seg-sex) a uma data. Feriados não entram.
create or replace function public.mais_dias_uteis(p_data date, p_dias int) returns date
language plpgsql immutable as $$
declare d date := p_data; n int := 0;
begin
  if coalesce(p_dias, 0) <= 0 then return p_data; end if;
  while n < p_dias loop d := d + 1; if extract(isodow from d) < 6 then n := n + 1; end if; end loop;
  return d;
end $$;

create table if not exists public.saidas_entrega (
  id uuid primary key default gen_random_uuid(),
  data date not null default ((now() at time zone 'America/Bahia')::date),
  motorista text, veiculo text, km_inicial numeric, km_final numeric,
  combustivel numeric not null default 0, pedagio numeric not null default 0, outras numeric not null default 0, obs text,
  criado_por text, criado_por_id uuid, created_at timestamptz not null default now()
);
create table if not exists public.entregas (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid unique references public.sales(id) on delete cascade,
  modo text not null default 'propria' check (modo in ('propria', 'transportadora', 'retirada')),
  status text not null default 'a entregar' check (status in ('a entregar', 'em rota', 'entregue', 'nao entregue', 'cancelada')),
  prevista date, saiu_em timestamptz, entregue_em timestamptz, recebido_por text, obs text,
  saida_id uuid references public.saidas_entrega(id) on delete set null,
  atualizado_por text, updated_at timestamptz not null default now(), created_at timestamptz not null default now()
);
create index if not exists entregas_status_idx on public.entregas (status, prevista);
create index if not exists entregas_saida_idx on public.entregas (saida_id);

alter table public.saidas_entrega enable row level security;
alter table public.entregas enable row level security;
drop policy if exists saidas_tudo on public.saidas_entrega;
create policy saidas_tudo on public.saidas_entrega for all to authenticated using (public.tem_acesso('vendas')) with check (public.tem_acesso('vendas'));
drop policy if exists entregas_tudo on public.entregas;
create policy entregas_tudo on public.entregas for all to authenticated using (public.tem_acesso('vendas')) with check (public.tem_acesso('vendas'));
revoke all on public.saidas_entrega, public.entregas from anon;
grant select, insert, update, delete on public.saidas_entrega, public.entregas to authenticated;
grant all on public.saidas_entrega, public.entregas to service_role;

-- Cria/atualiza a entrega a partir da venda.
create or replace function public.entrega_da_venda() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'devolvida' then
    update public.entregas set status = 'cancelada', updated_at = now() where sale_id = new.id and status <> 'entregue';
    return new;
  end if;
  if new.status = 'confirmada' and (new.freight_type = 'CIF' or new.freight_carrier is not null) then
    insert into public.entregas (sale_id, modo, prevista)
    values (new.id,
            case when new.freight_carrier is null or new.freight_carrier ilike 'Entrega própria%' then 'propria' else 'transportadora' end,
            public.mais_dias_uteis(new.date::date, coalesce(new.freight_days, 1)))
    on conflict (sale_id) do nothing;
  end if;
  return new;
end $$;
drop trigger if exists entrega_da_venda on public.sales;
create trigger entrega_da_venda after insert or update of status on public.sales for each row execute function public.entrega_da_venda();

-- Vendas confirmadas que já têm frete ganham a entrega agora.
insert into public.entregas (sale_id, modo, prevista)
select s.id, case when s.freight_carrier is null or s.freight_carrier ilike 'Entrega própria%' then 'propria' else 'transportadora' end,
       public.mais_dias_uteis(s.date::date, coalesce(s.freight_days, 1))
  from public.sales s where s.status = 'confirmada' and (s.freight_type = 'CIF' or s.freight_carrier is not null)
on conflict (sale_id) do nothing;
select 'ok' resultado, (select count(*) from public.entregas) entregas;
