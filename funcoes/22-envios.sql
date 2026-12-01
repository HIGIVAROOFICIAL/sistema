-- 30/11/2026: envios pelo Melhor Envio (etiquetas). Gravados só pela função "envio" (service_role); o sistema só lê.
create table if not exists public.envios (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid references public.sales(id) on delete set null,
  ambiente text not null default 'teste' check (ambiente in ('teste', 'producao')),
  me_order_id text, protocolo text, servico text, valor numeric,
  status text, rastreio text, etiqueta_url text, erro text, dados jsonb,
  criado_por text, criado_por_id uuid, created_at timestamptz not null default now(), atualizado_em timestamptz
);
create index if not exists envios_venda_idx on public.envios (sale_id, created_at desc);
alter table public.envios enable row level security;
drop policy if exists envios_ler on public.envios;
create policy envios_ler on public.envios for select to authenticated using (public.tem_acesso('emitir_nfe') or public.tem_acesso('vendas'));
revoke all on public.envios from anon;
grant select on public.envios to authenticated;
grant all on public.envios to service_role;
select 'ok' resultado;
