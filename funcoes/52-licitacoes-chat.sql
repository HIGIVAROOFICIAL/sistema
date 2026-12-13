-- 52 (13/12/2026, T.I.): LICITAÇÕES › monitoramento do chat dos pregões (pedido do dono).
-- A função "chat-licitacoes" lê a página PÚBLICA do processo na plataforma (Portal de Compras Públicas, BLL, BNC e Licitanet),
-- sem login, sem captcha e sem mandar nada; guarda as mensagens novas e avisa por e-mail.
-- - Na tela (Acompanhando › detalhe), o usuário confere o link do processo e liga "Monitorar o chat".
-- - pg_cron chama a função a cada 5 minutos, de segunda a sábado, das 7h às 19h55 (Brasília), só se houver processo monitorado.
-- - As mensagens somem junto com a licitação (a limpeza de 30 dias do coletor apaga as encerradas há mais de 30 dias).

alter table public.licitacoes add column if not exists chat_url text;                  -- link do processo na plataforma
alter table public.licitacoes add column if not exists chat_ativo boolean not null default false;
alter table public.licitacoes add column if not exists chat_verificado_em timestamptz;
alter table public.licitacoes add column if not exists chat_erro text;
alter table public.licitacoes add column if not exists chat_novas integer not null default 0; -- mensagens que a equipe ainda não viu
grant update (chat_url, chat_ativo, chat_novas) on public.licitacoes to authenticated;
grant insert (chat_url, chat_ativo) on public.licitacoes to authenticated;
create index if not exists licitacoes_chat_ativo_idx on public.licitacoes (chat_ativo) where chat_ativo;

create table if not exists public.licitacoes_chat (
  id bigint generated always as identity primary key,
  licitacao_id bigint not null references public.licitacoes (id) on delete cascade,
  msg_chave text not null,                    -- código da mensagem na plataforma (ou do conteúdo, quando ela não tem)
  autor text, mensagem text not null, item text,
  enviada_em timestamptz,
  destaque boolean not null default false,    -- cita a HIGIVARO ou o CNPJ
  criada_em timestamptz not null default now(),
  unique (licitacao_id, msg_chave)
);
create index if not exists licitacoes_chat_lic_idx on public.licitacoes_chat (licitacao_id, enviada_em desc);
alter table public.licitacoes_chat enable row level security;
revoke all on public.licitacoes_chat from public, anon;
grant select on public.licitacoes_chat to authenticated;
grant all on public.licitacoes_chat to service_role;
drop policy if exists licitacoes_chat_ler on public.licitacoes_chat;
create policy licitacoes_chat_ler on public.licitacoes_chat for select to authenticated using (public.tem_acesso('licitacoes'));

-- Palavras que deixam a mensagem em destaque (e o e-mail com ⚠️) e a hora da última rodada.
alter table public.company_settings add column if not exists licitacoes_chat jsonb not null default jsonb_build_object(
  'destaques', jsonb_build_array('HIGIVARO', '69.959.700', '69959700'));

create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule(jobid) from cron.job where jobname = 'licitacoes-chat';
select cron.schedule('licitacoes-chat', '*/5 10-22 * * 1-6', $c$
  select net.http_post(
    url := 'https://mhwilrexiplamaziufmm.supabase.co/functions/v1/chat-licitacoes',
    body := '{"acao": "rotina"}'::jsonb,
    headers := '{"Content-Type": "application/json"}'::jsonb)
  where exists (select 1 from public.licitacoes where chat_ativo and status in ('interesse', 'participando'));
$c$);
