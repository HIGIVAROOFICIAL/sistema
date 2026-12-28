-- 28/12/2026 (pedido do dono): no orçamento, além de CIF e FOB, a opção "Retirada pelo cliente" (RETIRA).
-- A venda herda do orçamento como já faz com CIF/FOB. Retirada não gera entrega (o gatilho só cria para CIF ou com transportadora).
-- Na NF-e, sai como modFrete 9 (sem ocorrência de transporte).
alter table public.quotes drop constraint if exists quotes_freight_type_check;
alter table public.quotes add constraint quotes_freight_type_check check (freight_type in ('CIF', 'FOB', 'RETIRA'));
alter table if exists public.sales drop constraint if exists sales_freight_type_check;
alter table if exists public.pedidos_recorrentes drop constraint if exists pedidos_recorrentes_freight_type_check;
