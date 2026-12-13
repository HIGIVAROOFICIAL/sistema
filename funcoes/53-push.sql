-- 53 (13/12/2026, T.I.): notificações no navegador e no celular (Web Push), pedido do dono, começando pelo chat dos pregões.
-- Cada aparelho que ativa as notificações (Licitações › Monitoramento de chat › "Ativar neste aparelho") vira uma linha aqui.
-- A função chat-licitacoes manda o aviso para todos os aparelhos de usuários ativos; aparelho que a loja de push recusar (404/410) sai sozinho.
-- As chaves VAPID: a pública fica em company_settings.push_publica; a privada só no segredo VAPID_KEYS do Supabase
-- (geradas pelo workflow "Chaves de notificação", que roda uma vez e não mostra a chave privada a ninguém).

create table if not exists public.push_inscricoes (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  aparelho text,
  criada_em timestamptz not null default now(),
  usada_em timestamptz,
  falhas integer not null default 0,
  unique (user_id, endpoint)
);
alter table public.push_inscricoes enable row level security;
revoke all on public.push_inscricoes from public, anon;
grant select, insert, delete on public.push_inscricoes to authenticated;
grant all on public.push_inscricoes to service_role;
drop policy if exists push_ver on public.push_inscricoes;
create policy push_ver on public.push_inscricoes for select to authenticated using (user_id = auth.uid());
drop policy if exists push_incluir on public.push_inscricoes;
create policy push_incluir on public.push_inscricoes for insert to authenticated with check (user_id = auth.uid());
drop policy if exists push_apagar on public.push_inscricoes;
create policy push_apagar on public.push_inscricoes for delete to authenticated using (user_id = auth.uid());

alter table public.company_settings add column if not exists push_publica text;
