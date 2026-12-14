-- 68 (T.I., 14/12/2026, pedido do dono, itens 5 e 6 das melhorias):
--   5) Contagem de estoque pelo celular: a câmera (ou o leitor USB) lê o código de barras, a tela soma a quantidade contada
--      e quem pode editar produtos aplica o ajuste. Só os produtos contados mudam. O ajuste acerta também os lotes:
--      falta sai dos lotes na ordem de venda (validade mais próxima primeiro); sobra entra no lote mais novo do produto.
--   6) Separação do dia (Logística): a tela lista as entregas a separar com os itens; "Separado" grava quem e quando.
-- Atenção: o banco bloqueia DELETE/UPDATE sem WHERE (safeupdate).

create table if not exists public.contagens (
  id bigint generated always as identity primary key,
  nome text,
  status text not null default 'aberta' check (status in ('aberta', 'aplicada', 'cancelada')),
  criada_por text, criada_por_id uuid, criada_em timestamptz not null default now(),
  aplicada_por text, aplicada_em timestamptz, resumo jsonb
);
create table if not exists public.contagem_itens (
  id bigint generated always as identity primary key,
  contagem_id bigint not null references public.contagens(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  qtd numeric not null default 0 check (qtd >= 0),
  contado_por text, atualizado_em timestamptz not null default now(),
  estoque_antes numeric, diferenca numeric,
  unique (contagem_id, product_id)
);
create index if not exists contagem_itens_cont_idx on public.contagem_itens (contagem_id);

alter table public.contagens enable row level security;
alter table public.contagem_itens enable row level security;
drop policy if exists contagens_ler on public.contagens;
create policy contagens_ler on public.contagens for select to authenticated using (public.eh_liberado());
drop policy if exists contagem_itens_ler on public.contagem_itens;
create policy contagem_itens_ler on public.contagem_itens for select to authenticated using (public.eh_liberado());
revoke all on public.contagens, public.contagem_itens from anon;
grant select on public.contagens, public.contagem_itens to authenticated;
grant all on public.contagens, public.contagem_itens to service_role;

create or replace function public.contagem_nova(p_nome text) returns bigint
language plpgsql security definer set search_path = public as $$
declare me text; n bigint;
begin
  if not public.eh_liberado() then raise exception 'sem acesso'; end if;
  select full_name into me from public.profiles where id = auth.uid();
  insert into public.contagens (nome, criada_por, criada_por_id) values (left(nullif(trim(p_nome), ''), 80), me, auth.uid()) returning id into n;
  return n;
end $$;

-- Soma (ou substitui, com p_substituir) a quantidade contada de um produto. Quantidade final 0 com p_substituir apaga o item.
create or replace function public.contagem_somar(p_contagem bigint, p_product uuid, p_qtd numeric, p_substituir boolean default false) returns numeric
language plpgsql security definer set search_path = public as $$
declare me text; q numeric;
begin
  if not public.eh_liberado() then raise exception 'sem acesso'; end if;
  if not exists (select 1 from public.contagens where id = p_contagem and status = 'aberta') then raise exception 'contagem fechada ou inexistente'; end if;
  if p_qtd is null or (not p_substituir and p_qtd = 0) then raise exception 'quantidade inválida'; end if;
  select full_name into me from public.profiles where id = auth.uid();
  if p_substituir and p_qtd = 0 then
    delete from public.contagem_itens where contagem_id = p_contagem and product_id = p_product;
    return 0;
  end if;
  insert into public.contagem_itens (contagem_id, product_id, qtd, contado_por)
  values (p_contagem, p_product, greatest(p_qtd, 0), me)
  on conflict (contagem_id, product_id) do update
    set qtd = case when p_substituir then greatest(p_qtd, 0) else greatest(contagem_itens.qtd + p_qtd, 0) end,
        contado_por = me, atualizado_em = now()
  returning qtd into q;
  return q;
end $$;

-- Aplica a contagem: estoque do produto = quantidade contada; lotes acompanham. Só quem edita produtos (ou o administrador).
create or replace function public.contagem_aplicar(p_contagem bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text; it record; antes numeric; d numeric; resto numeric; lt record; ajust int := 0; faltas numeric := 0; sobras numeric := 0;
        vfalta numeric := 0; vsobra numeric := 0; tot int := 0; r jsonb;
begin
  if not (public.eh_admin() or public.tem_acesso('editar_produtos')) then raise exception 'só quem edita produtos aplica a contagem'; end if;
  perform 1 from public.contagens where id = p_contagem and status = 'aberta' for update;
  if not found then raise exception 'contagem fechada ou inexistente'; end if;
  select full_name into me from public.profiles where id = auth.uid();
  for it in select ci.id, ci.product_id, ci.qtd from public.contagem_itens ci where ci.contagem_id = p_contagem loop
    tot := tot + 1;
    select coalesce(stock, 0) into antes from public.products where id = it.product_id for update;
    d := it.qtd - antes;
    update public.contagem_itens set estoque_antes = antes, diferenca = d where id = it.id;
    continue when d = 0;
    ajust := ajust + 1;
    update public.products set stock = it.qtd, updated_at = now() where id = it.product_id;
    if d < 0 then
      faltas := faltas - d;
      vfalta := vfalta - d * coalesce((select cost from public.products where id = it.product_id), 0);
      resto := -d;
      for lt in select id, saldo from public.lotes where product_id = it.product_id and saldo > 0
                order by validade nulls last, created_at loop
        exit when resto <= 0;
        update public.lotes set saldo = saldo - least(saldo, resto), updated_at = now() where id = lt.id;
        resto := resto - least(lt.saldo, resto);
      end loop;
    else
      sobras := sobras + d;
      vsobra := vsobra + d * coalesce((select cost from public.products where id = it.product_id), 0);
      update public.lotes set saldo = saldo + d, updated_at = now()
       where id = (select id from public.lotes where product_id = it.product_id order by created_at desc limit 1);
    end if;
  end loop;
  r := jsonb_build_object('itens', tot, 'ajustados', ajust, 'faltas', faltas, 'sobras', sobras, 'valor_faltas', round(vfalta, 2), 'valor_sobras', round(vsobra, 2));
  update public.contagens set status = 'aplicada', aplicada_por = me, aplicada_em = now(), resumo = r where id = p_contagem;
  return r;
end $$;

create or replace function public.contagem_cancelar(p_contagem bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.eh_liberado() then raise exception 'sem acesso'; end if;
  update public.contagens set status = 'cancelada' where id = p_contagem and status = 'aberta'
     and (criada_por_id = auth.uid() or public.eh_admin() or public.tem_acesso('editar_produtos'));
  if not found then raise exception 'só quem abriu a contagem (ou quem edita produtos) pode cancelar'; end if;
end $$;

revoke execute on function public.contagem_nova(text) from public, anon;
revoke execute on function public.contagem_somar(bigint, uuid, numeric, boolean) from public, anon;
revoke execute on function public.contagem_aplicar(bigint) from public, anon;
revoke execute on function public.contagem_cancelar(bigint) from public, anon;
grant execute on function public.contagem_nova(text) to authenticated;
grant execute on function public.contagem_somar(bigint, uuid, numeric, boolean) to authenticated;
grant execute on function public.contagem_aplicar(bigint) to authenticated;
grant execute on function public.contagem_cancelar(bigint) to authenticated;

-- 6) Separação: quem separou e quando (a tela grava pelo update normal de entregas, área vendas).
alter table public.entregas add column if not exists separado_em timestamptz;
alter table public.entregas add column if not exists separado_por text;

select has_function_privilege('anon', 'public.contagem_aplicar(bigint)', 'execute') anon_aplica,
       (select count(*) from information_schema.columns where table_name = 'entregas' and column_name = 'separado_em') separado_ok;
