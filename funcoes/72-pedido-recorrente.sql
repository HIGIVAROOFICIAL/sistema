-- 15/12/2026 (T.I.): PEDIDO RECORRENTE (pedido do dono).
-- Cliente que compra sempre a mesma coisa (escola, clínica, condomínio): o vendedor monta o pedido uma vez e diz de quantos em quantos dias.
-- Todo dia às 7h (Bahia) o banco gera sozinho o orçamento em rascunho alguns dias antes da data (antecedência), com o preço do dia
-- (atacado a partir de 6 unidades do item), e avisa no celular quem tem acesso a Orçamentos. O vendedor confere, ajusta e confirma.

create table if not exists public.pedidos_recorrentes (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.clients(id) on delete cascade,
  nome text,
  itens jsonb not null check (jsonb_typeof(itens) = 'array'),   -- [{"id": produto, "qtd": n}]
  a_cada_dias int not null check (a_cada_dias between 7 and 180),
  proxima date not null,                                        -- data da próxima entrega
  antecedencia int not null default 2 check (antecedencia between 0 and 15),
  ativo boolean not null default true,
  payment_method text,
  freight_type text,
  observacoes text,
  ultima_quote uuid,
  ultimo_numero text,
  ultima_geracao timestamptz,
  gerados int not null default 0,
  criado_por text,
  criado_em timestamptz not null default now()
);
create index if not exists pedidos_recorrentes_prox_idx on public.pedidos_recorrentes (ativo, proxima);
alter table public.pedidos_recorrentes enable row level security;
drop policy if exists prec_tudo on public.pedidos_recorrentes;
create policy prec_tudo on public.pedidos_recorrentes for all to authenticated using (public.tem_acesso('orcamentos')) with check (public.tem_acesso('orcamentos'));
grant select, insert, update, delete on public.pedidos_recorrentes to authenticated;

-- Gera os orçamentos que chegaram na data (p_id = um só, na hora, pelo botão "Gerar agora"). Devolve quantos gerou.
create or replace function public.recorrentes_gerar(p_id bigint default null) returns int
language plpgsql security definer set search_path = public as $$
declare r public.pedidos_recorrentes; c public.clients; q uuid; n text; tot numeric; qtd_itens int; n_atac int; feitos int := 0; prox date;
begin
  if auth.uid() is not null and not public.tem_acesso('orcamentos') then raise exception 'sem acesso'; end if;
  for r in select * from public.pedidos_recorrentes
            where ativo and (case when p_id is null then proxima - antecedencia <= current_date else id = p_id end)
            order by id for update skip locked loop
    select * into c from public.clients where id = r.client_id;
    if not found then continue; end if;

    -- Só produtos ativos e com preço; quantidade inteira positiva.
    select round(sum(round(t.qtd * pr.v, 2)), 2), count(*), count(*) filter (where t.qtd >= 6 and p.price_wholesale > 0)
      into tot, qtd_itens, n_atac
      from (select (x->>'id')::uuid id, sum((x->>'qtd')::numeric) qtd from jsonb_array_elements(r.itens) x group by 1) t
      join public.products p on p.id = t.id and coalesce(p.active, true) and p.price > 0
      cross join lateral (select case when t.qtd >= 6 and p.price_wholesale > 0 then p.price_wholesale else p.price end as v) pr
     where t.qtd > 0;
    if coalesce(qtd_itens, 0) = 0 then continue; end if;

    insert into public.quotes (client_id, client_code, client_name, client_doc, client_phone, client_email, observations, employee_name,
                               discount_percent, total, items_count, status, origem, price_table, payment_method, freight_type)
    values (c.id, c.code, c.name, c.doc, c.phone, c.email,
            trim('Pedido recorrente' || coalesce(' "' || nullif(trim(r.nome), '') || '"', '') || ' (a cada ' || r.a_cada_dias || ' dias). Entrega prevista: '
                 || to_char(case when p_id is null then r.proxima else current_date end, 'DD/MM/YYYY') || '. ' || coalesce(left(nullif(trim(r.observacoes), ''), 500), '')),
            'Pedido recorrente', 0, tot, qtd_itens, 'rascunho', 'recorrente',
            case when n_atac = qtd_itens then 'atacado' when n_atac = 0 then 'varejo' end, r.payment_method, r.freight_type)
    returning id, number into q, n;

    insert into public.quote_items (quote_id, product_id, code, description, brand, unit, quantity, unit_price, total, ref_price)
      select q, p.id, p.code, p.description, p.brand, p.unit, t.qtd, pr.v, round(t.qtd * pr.v, 2), pr.v
        from (select (x->>'id')::uuid id, sum((x->>'qtd')::numeric) qtd from jsonb_array_elements(r.itens) x group by 1) t
        join public.products p on p.id = t.id and coalesce(p.active, true) and p.price > 0
        cross join lateral (select case when t.qtd >= 6 and p.price_wholesale > 0 then p.price_wholesale else p.price end as v) pr
       where t.qtd > 0
       order by p.description;

    -- Próxima data: soma o intervalo até passar da antecedência (não gera dois de uma vez se ficou dias sem rodar).
    prox := case when p_id is null then r.proxima else current_date end + r.a_cada_dias;
    while prox - r.antecedencia <= current_date loop prox := prox + r.a_cada_dias; end loop;
    update public.pedidos_recorrentes
       set proxima = prox, ultima_quote = q, ultimo_numero = n, ultima_geracao = now(), gerados = gerados + 1
     where id = r.id;
    feitos := feitos + 1;

    begin
      perform net.http_post(url := 'https://mhwilrexiplamaziufmm.supabase.co/functions/v1/avisos',
                            body := jsonb_build_object('acao', 'pedido', 'id', q),
                            headers := '{"Content-Type": "application/json"}'::jsonb);
    exception when others then null; -- sem aviso no celular, o orçamento continua valendo
    end;
  end loop;
  return feitos;
end $$;
revoke all on function public.recorrentes_gerar(bigint) from public, anon;
grant execute on function public.recorrentes_gerar(bigint) to authenticated;

-- Todo dia às 7h (Bahia) = 10h UTC.
select cron.unschedule('pedidos-recorrentes') where exists (select 1 from cron.job where jobname = 'pedidos-recorrentes');
select cron.schedule('pedidos-recorrentes', '5 10 * * *', $c$ select public.recorrentes_gerar(); $c$);
