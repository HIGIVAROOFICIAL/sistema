-- 48: comissão por vendedor e lançamento das comissões em Despesas (a pagar).
-- comissao_pct: percentual do vendedor (null = sem comissão). Só o administrador altera (trigger abaixo).
-- comissao_ref: marca a despesa de comissão de um vendedor num mês ("AAAA-MM:id-do-vendedor"); a unique impede lançar duas vezes.

alter table public.profiles add column if not exists comissao_pct numeric(6,2);
alter table public.expenses add column if not exists comissao_ref text;
create unique index if not exists expenses_comissao_ref_uq on public.expenses (comissao_ref);

-- Quem não é administrador não pode mudar o próprio percentual (nem o de outro).
create or replace function public.profiles_comissao_so_admin()
returns trigger language plpgsql set search_path to 'public' as $$
begin
  if new.comissao_pct is distinct from old.comissao_pct and not public.eh_admin() then
    raise exception 'só o administrador pode alterar a comissão';
  end if;
  return new;
end $$;

revoke execute on function public.profiles_comissao_so_admin() from public, anon, authenticated;

drop trigger if exists profiles_comissao_so_admin on public.profiles;
create trigger profiles_comissao_so_admin before update on public.profiles
  for each row execute function public.profiles_comissao_so_admin();
