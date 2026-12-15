-- 76: aba "Movimentação" no cadastro do produto (pedido do dono, 15/12/2026).
-- Mostra cada entrada e saída do estoque do produto: nota de entrada (fornecedor, quem lançou, lote), venda e bonificação
-- (cliente e vendedor), devolução, contagem de estoque e ajuste manual feito no cadastro, com o saldo depois de cada uma.
-- O saldo é calculado de trás para frente a partir do estoque de hoje.
-- Ajustes manuais: a partir de agora o cadastro registra em estoque_ajustes quando alguém muda o estoque na mão.

create table if not exists public.estoque_ajustes (
  id bigserial primary key,
  product_id uuid not null references public.products(id) on delete cascade,
  antes numeric,
  depois numeric,
  motivo text,
  feito_por text,
  feito_por_id uuid default auth.uid(),
  feito_em timestamptz not null default now()
);
create index if not exists estoque_ajustes_prod_idx on public.estoque_ajustes (product_id, feito_em);
alter table public.estoque_ajustes enable row level security;
drop policy if exists estoque_ajustes_ler on public.estoque_ajustes;
create policy estoque_ajustes_ler on public.estoque_ajustes for select to authenticated using (public.eh_liberado());
drop policy if exists estoque_ajustes_gravar on public.estoque_ajustes;
create policy estoque_ajustes_gravar on public.estoque_ajustes for insert to authenticated with check (public.tem_acesso('editar_produtos'));
grant select, insert on public.estoque_ajustes to authenticated;
grant all on public.estoque_ajustes to service_role;
grant usage, select on sequence public.estoque_ajustes_id_seq to authenticated, service_role;

create or replace function public.produto_movimentacao(p_product uuid)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  r json;
begin
  if not public.eh_liberado() then raise exception 'sem acesso'; end if;
  with mov as (
    -- Entradas por nota fiscal de compra
    select inv.created_at as em, 'entrada'::text as tipo, coalesce(pi.stock_added, pi.quantity * coalesce(pi.factor, 1)) as qtd,
           'NF ' || coalesce(inv.number, '?') as doc, inv.supplier_name as quem, inv.created_by as por,
           nullif(concat_ws(' · ', case when pi.lot is not null and pi.lot <> '' then 'Lote ' || pi.lot end,
                            case when pi.expiry is not null then 'Validade ' || to_char(pi.expiry, 'DD/MM/YYYY') end), '') as obs
      from public.purchase_items pi join public.purchase_invoices inv on inv.id = pi.invoice_id
     where pi.product_id = p_product
    union all
    -- Vendas e bonificações (baixam o estoque na hora da venda)
    select s.created_at, case when s.bonificacao then 'bonificacao' else 'venda' end, -si.quantity,
           'Venda ' || coalesce(s.number, '?'), s.client_name, s.employee_name,
           case when s.status = 'devolvida' then 'Devolvida depois' end
      from public.sale_items si join public.sales s on s.id = si.sale_id
     where si.product_id = p_product
    union all
    -- Devoluções (voltam para o estoque)
    select coalesce((s.returned_date + time '12:00') at time zone 'America/Bahia', s.created_at), 'devolucao', si.quantity,
           'Venda ' || coalesce(s.number, '?'), s.client_name, s.returned_by_name, nullif(s.return_reason, '')
      from public.sale_items si join public.sales s on s.id = si.sale_id
     where si.product_id = p_product and s.status = 'devolvida'
    union all
    -- Contagens de estoque aplicadas (o estoque passa a ser o contado)
    select c.aplicada_em, 'contagem', ci.diferenca, coalesce(nullif(c.nome, ''), 'Contagem ' || c.id), null, c.aplicada_por,
           'Antes ' || trim(to_char(ci.estoque_antes, 'FM999999990.###')) || ' · contado ' || trim(to_char(ci.qtd, 'FM999999990.###'))
      from public.contagem_itens ci join public.contagens c on c.id = ci.contagem_id
     where ci.product_id = p_product and c.status = 'aplicada' and coalesce(ci.diferenca, 0) <> 0
    union all
    -- Ajustes manuais no cadastro
    select a.feito_em, 'ajuste', coalesce(a.depois, 0) - coalesce(a.antes, 0), 'Cadastro', null, a.feito_por, a.motivo
      from public.estoque_ajustes a
     where a.product_id = p_product and coalesce(a.depois, 0) <> coalesce(a.antes, 0)
  ), ord as (
    select m.*, (select coalesce(stock, 0) from public.products where id = p_product)
                - coalesce(sum(m.qtd) over (order by m.em desc nulls last, m.tipo rows between unbounded preceding and 1 preceding), 0) as saldo
      from mov m
  )
  select coalesce(json_agg(json_build_object('em', o.em, 'tipo', o.tipo, 'qtd', o.qtd, 'doc', o.doc, 'quem', o.quem, 'por', o.por,
                                             'obs', o.obs, 'saldo', o.saldo) order by o.em desc nulls last, o.tipo), '[]'::json)
    into r
    from (select * from ord order by em desc nulls last, tipo limit 1000) o;
  return r;
end;
$$;
revoke execute on function public.produto_movimentacao(uuid) from public, anon;
grant execute on function public.produto_movimentacao(uuid) to authenticated, service_role;
