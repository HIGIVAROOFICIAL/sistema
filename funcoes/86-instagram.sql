-- 86 (19/12/2026, T.I. da nuvem): publicação no Instagram pelo sistema, com o ok do dono (pedido do dono, 17 e 19/12).
-- Caminho: a rotina do Marketing (repositório higivaro-marketing) cria o post → o GitHub manda as artes e a legenda para a
-- função "instagram" (login do próprio GitHub, sem chave) → aviso "📣 Post pronto para aprovar" no celular do administrador →
-- Confirmar e publicar (sobe pela API oficial do Instagram) ou Não publicar. Nada é publicado sem o toque do administrador.
-- - instagram_posts: cada post recebido; o administrador lê, quem grava é só a função (service_role).
-- - instagram_conta: chave de acesso renovada pela função (60 dias). Fechada para a tela. A chave inicial é o segredo IG_TOKEN.
-- - bucket "instagram" público: a Meta busca as imagens e o vídeo pelo endereço. Os arquivos são apagados 7 dias depois.
-- - pg_cron a cada 30 min: termina publicações em andamento (Reels), lembra uma vez do post parado, renova a chave e limpa arquivos.

create table if not exists public.instagram_posts (
  id uuid primary key default gen_random_uuid(),
  pasta text not null unique,                    -- pasta do post no repositório do Marketing
  formato text not null check (formato in ('post', 'carrossel', 'stories', 'reels')),
  legenda text,
  midias jsonb not null default '[]'::jsonb,     -- [{nome, url, tipo: imagem|video, figurinha, obs}]
  capa text,                                     -- capa do Reels (endereço público)
  status text not null default 'enviando' check (status in ('enviando', 'pendente', 'publicando', 'publicado', 'recusado', 'manual', 'erro', 'expirado')),
  motivo text,                                   -- motivo do "Não publicar"
  erro text,
  andamento jsonb,                               -- contêineres criados na Meta e o que já foi publicado
  ig_ids jsonb,
  link text,
  decidido_por uuid references auth.users (id),
  decidido_em timestamptz,
  publicado_em timestamptz,
  avisado_em timestamptz,
  lembrado_em timestamptz,
  trabalhando_ate timestamptz,                   -- trava para não publicar duas vezes
  arquivos_apagados boolean not null default false,
  criado_em timestamptz not null default now()
);
create index if not exists instagram_posts_status_idx on public.instagram_posts (status, criado_em desc);
alter table public.instagram_posts enable row level security;
revoke all on public.instagram_posts from public, anon, authenticated;
grant select on public.instagram_posts to authenticated;
grant all on public.instagram_posts to service_role;
drop policy if exists instagram_posts_ler on public.instagram_posts;
create policy instagram_posts_ler on public.instagram_posts for select to authenticated using (public.eh_admin());

create table if not exists public.instagram_conta (
  id int primary key default 1 check (id = 1),
  token text,
  origem text,                                   -- resumo (sha-256) do IG_TOKEN de onde esta chave veio
  renovado_em timestamptz,
  expira_em timestamptz,
  user_id text,
  usuario text,
  atualizado_em timestamptz not null default now()
);
alter table public.instagram_conta enable row level security;
revoke all on public.instagram_conta from public, anon, authenticated;
grant all on public.instagram_conta to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('instagram', 'instagram', true, 104857600, array['image/jpeg', 'video/mp4'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule(jobid) from cron.job where jobname = 'instagram';
select cron.schedule('instagram', '*/30 * * * *', $c$
  select net.http_post(
    url := 'https://mhwilrexiplamaziufmm.supabase.co/functions/v1/instagram',
    body := '{"acao": "rotina"}'::jsonb,
    headers := '{"Content-Type": "application/json"}'::jsonb)
  where exists (select 1 from public.instagram_posts where status in ('enviando', 'pendente', 'publicando') or not arquivos_apagados)
     or exists (select 1 from public.instagram_conta where renovado_em < now() - interval '7 days');
$c$);

-- Conferência: a tela lê só com o administrador, a conta fica fechada e o agendamento existe.
select has_table_privilege('authenticated', 'public.instagram_conta', 'select') tela_le_conta,
       (select public from storage.buckets where id = 'instagram') bucket_publico,
       (select schedule from cron.job where jobname = 'instagram') agenda;
