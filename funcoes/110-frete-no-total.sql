-- 28/12/2026 (pedido do dono): o frete digitado ou calculado entra no total do orçamento quando é FOB (pago pelo cliente).
-- A venda feita a partir do orçamento soma o frete ao total (o que o cliente paga e o que fica a receber).
-- gross_total e discount_total continuam só dos produtos; o frete fica em freight_value. CIF (custo da HIGIVARO),
-- retirada e bonificação não somam nada. Só soma quando o total ainda é o dos produtos, para nunca somar duas vezes.
create or replace function public.venda_herda_orcamento() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.quote_id is not null then
    select coalesce(new.freight_type, q.freight_type), coalesce(new.price_table, q.price_table), coalesce(new.delivery_cep, q.delivery_cep),
           coalesce(new.freight_value, q.freight_value), coalesce(new.freight_carrier, q.freight_carrier), coalesce(new.freight_days, q.freight_days)
      into new.freight_type, new.price_table, new.delivery_cep, new.freight_value, new.freight_carrier, new.freight_days
      from public.quotes q where q.id = new.quote_id;
    if new.freight_type = 'FOB' and coalesce(new.freight_value, 0) > 0 and not coalesce(new.bonificacao, false)
       and new.total is not null and new.gross_total is not null
       and round(new.total, 2) = round(new.gross_total - coalesce(new.discount_total, 0), 2) then
      new.total := round(new.total + new.freight_value, 2);
    end if;
  end if;
  return new;
end $$;
