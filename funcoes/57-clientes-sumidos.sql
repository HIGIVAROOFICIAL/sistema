-- 57 (14/12/2026, T.I. da nuvem): clientes sumidos (recompra), pedido do dono.
-- Para cada cliente com venda confirmada (sem bonificação): quantas compras (dias diferentes), a primeira e a última,
-- de quantos em quantos dias costuma comprar (média, mínimo 7) e há quantos dias não compra.
--   sumido  = passou 1,5 vez o intervalo de costume (ou comprou uma vez só e já faz 30 dias ou mais);
--   atencao = passou do dia em que costuma comprar, mas ainda não chegou a 1,5 vez;
--   em_dia  = dentro do costume;  novo = comprou uma vez só, há menos de 30 dias.
-- O cliente é identificado pelo código do cadastro; sem código, pelo CPF/CNPJ; sem documento, pelo nome.
-- clientes_recompra_calc() é só da função "avisos" (service_role); a tela usa clientes_recompra(), que confere o acesso a Vendas.

create or replace function public.clientes_recompra_calc()
returns jsonb language sql stable security definer set search_path = public as $$
  with h as (select (now() at time zone 'America/Bahia')::date as d),
  v as (
    select s.id, s.date, s.total, s.client_code, s.client_name, s.client_phone, s.client_doc,
           coalesce('c' || s.client_code::text, 'd' || nullif(regexp_replace(coalesce(s.client_doc, ''), '\D', '', 'g'), ''), 'n' || upper(trim(s.client_name))) as chave
    from public.sales s
    where s.status = 'confirmada' and not coalesce(s.bonificacao, false) and s.date is not null and coalesce(trim(s.client_name), '') <> ''
  ),
  g as (
    select v.chave, max(v.client_code) as code, count(distinct v.date)::int as compras, min(v.date) as primeira, max(v.date) as ultima,
           round(sum(v.total), 2) as total,
           (array_agg(v.client_name order by v.date desc, v.id))[1] as nome,
           (array_agg(v.client_doc order by v.date desc, v.id) filter (where coalesce(v.client_doc, '') <> ''))[1] as doc,
           (array_agg(v.client_phone order by v.date desc, v.id) filter (where coalesce(v.client_phone, '') <> ''))[1] as fone
    from v group by v.chave
  ),
  c as (
    select g.*, (select d from h) - g.ultima as dias_sem,
           case when g.compras >= 2 then greatest(7, round((g.ultima - g.primeira)::numeric / (g.compras - 1)))::int end as intervalo
    from g
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'chave', c.chave, 'code', c.code, 'nome', coalesce(cl.name, c.nome), 'doc', coalesce(cl.doc, c.doc), 'fone', coalesce(nullif(cl.phone, ''), c.fone),
      'compras', c.compras, 'primeira', c.primeira, 'ultima', c.ultima, 'total', c.total, 'ticket', round(c.total / c.compras, 2),
      'intervalo', c.intervalo, 'dias_sem', c.dias_sem,
      'previsto', case when c.intervalo is not null then c.ultima + c.intervalo end,
      'situacao', case when c.compras >= 2 then (case when c.dias_sem > round(c.intervalo * 1.5) then 'sumido' when c.dias_sem > c.intervalo then 'atencao' else 'em_dia' end)
                       else (case when c.dias_sem >= 30 then 'sumido' else 'novo' end) end,
      'produtos', (select coalesce(jsonb_agg(x.description), '[]'::jsonb) from (
          select si.description from public.sale_items si join v on v.id = si.sale_id
          where v.chave = c.chave group by si.description order by sum(si.quantity) desc, si.description limit 3) x)
    ) order by c.dias_sem desc), '[]'::jsonb)
  from c left join public.clients cl on cl.code = c.code;
$$;
revoke all on function public.clientes_recompra_calc() from public, anon, authenticated;
grant execute on function public.clientes_recompra_calc() to service_role;

create or replace function public.clientes_recompra()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.tem_acesso('vendas') then raise exception 'sem acesso às vendas'; end if;
  return public.clientes_recompra_calc();
end $$;
revoke all on function public.clientes_recompra() from public, anon;
grant execute on function public.clientes_recompra() to authenticated, service_role;

-- Conferência: quantos clientes por situação.
select x->>'situacao' situacao, count(*) clientes from jsonb_array_elements(public.clientes_recompra_calc()) x group by 1 order by 1;
