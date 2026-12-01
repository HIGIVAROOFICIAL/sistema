-- 30/11/2026: frete CIF (por conta da HIGIVARO) ou FOB (por conta do cliente) no orçamento; a venda herda do orçamento (e a NF-e usa no modFrete).
alter table public.quotes add column if not exists freight_type text;
alter table public.quotes drop constraint if exists quotes_freight_type_check;
alter table public.quotes add constraint quotes_freight_type_check check (freight_type in ('CIF', 'FOB'));
alter table public.sales add column if not exists freight_type text;

-- Ao criar a venda a partir do orçamento, copia o frete e a tabela de preço (sem mexer na função registrar_venda).
create or replace function public.venda_herda_orcamento() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.quote_id is not null then
    select coalesce(new.freight_type, q.freight_type), coalesce(new.price_table, q.price_table) into new.freight_type, new.price_table
      from public.quotes q where q.id = new.quote_id;
  end if;
  return new;
end $$;
drop trigger if exists venda_herda_orcamento on public.sales;
create trigger venda_herda_orcamento before insert on public.sales for each row execute function public.venda_herda_orcamento();

-- Vendas já feitas: tabela de preço que ficou faltando.
update public.sales s set price_table = q.price_table from public.quotes q where s.quote_id = q.id and s.price_table is null and q.price_table is not null;
select 'ok' resultado, (select count(*) from public.sales where price_table is not null) vendas_com_tabela;
