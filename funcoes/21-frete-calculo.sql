-- 30/11/2026: cálculo de frete. Peso/volume do produto (opcional: sem eles o sistema estima pela descrição),
-- CEP de entrega e frete escolhido no orçamento (copiados para a venda) e parâmetros da entrega própria.
alter table public.products add column if not exists weight_kg numeric;
alter table public.products add column if not exists volume_l numeric;
alter table public.quotes add column if not exists delivery_cep text;
alter table public.quotes add column if not exists freight_value numeric;
alter table public.quotes add column if not exists freight_carrier text;
alter table public.quotes add column if not exists freight_days int;
alter table public.sales add column if not exists delivery_cep text;
alter table public.sales add column if not exists freight_value numeric;
alter table public.sales add column if not exists freight_carrier text;
alter table public.sales add column if not exists freight_days int;
alter table public.company_settings add column if not exists frete_config jsonb;

create or replace function public.venda_herda_orcamento() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.quote_id is not null then
    select coalesce(new.freight_type, q.freight_type), coalesce(new.price_table, q.price_table), coalesce(new.delivery_cep, q.delivery_cep),
           coalesce(new.freight_value, q.freight_value), coalesce(new.freight_carrier, q.freight_carrier), coalesce(new.freight_days, q.freight_days)
      into new.freight_type, new.price_table, new.delivery_cep, new.freight_value, new.freight_carrier, new.freight_days
      from public.quotes q where q.id = new.quote_id;
  end if;
  return new;
end $$;
select 'ok' resultado;
