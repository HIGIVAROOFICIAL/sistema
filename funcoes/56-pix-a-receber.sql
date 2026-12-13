-- 56 (14/12/2026, T.I. da nuvem): venda com Pix nasce "a receber" (vencimento hoje) até alguém confirmar que o Pix caiu no Cora
-- (pedido do dono: o QR Code do Pix sai no PDF da venda). Pix aguardando, com vencimento até hoje, não é venda a prazo:
-- a trava de crédito (script 41) deixa passar. Pix com vencimento futuro continua passando pela análise de crédito.
create or replace function public.credito_venda_trava() returns trigger
language plpgsql security definer set search_path = public as $$
declare a jsonb; c public.clients;
begin
  if new.payment_status <> 'aberto' or coalesce(new.payment_method, '') in ('Cartão de crédito', 'Cartão de débito') then return new; end if;
  if new.payment_method = 'Pix' and coalesce(new.due_date, (now() at time zone 'America/Bahia')::date) <= (now() at time zone 'America/Bahia')::date then return new; end if;
  if new.client_code is not null then select * into c from public.clients where code = new.client_code; end if;
  a := public.credito_analise(c.id, new.client_doc, new.total);
  if (a->>'ok')::boolean then return new; end if;
  if public.eh_admin() then
    insert into public.credito_liberacoes (client_id, client_name, sale_id, valor, motivos, liberado_por)
    values (c.id, new.client_name, new.id, new.total, a->'motivos', (select full_name from public.profiles where id = auth.uid()));
    return new;
  end if;
  raise exception 'Venda a prazo bloqueada pela análise de crédito: %. Receba à vista ou peça a liberação ao administrador.',
    (select string_agg(x, '; ') from jsonb_array_elements_text(a->'motivos') x);
end $$;
revoke execute on function public.credito_venda_trava() from public, anon, authenticated;

select exists (select 1 from pg_trigger where tgname = 'credito_venda_trava' and not tgisinternal) as trava_ligada,
       position('Pix' in pg_get_functiondef('public.credito_venda_trava()'::regprocedure)) > 0 as pix_liberado;
