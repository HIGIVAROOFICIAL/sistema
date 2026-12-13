-- 54 (14/12/2026, T.I. da nuvem): avisos no celular/navegador da operação (função "avisos", pedido do dono).
-- - avisos_enviados: marca de cada aviso já mandado (prazo de proposta por etapa, venda atrasada, lote, produto acabando, dia do resumo),
--   para nunca repetir. Só a função usa (service_role); a tela não lê.
-- - pg_cron chama a função a cada 30 min, das 7h às 23h30 (Bahia, UTC-3): prazo de proposta (3 dias, 1 dia, 2 horas) em toda rodada
--   e, uma vez por dia a partir das 8h, financeiro, certidões, estoque e validade.

create table if not exists public.avisos_enviados (
  chave text primary key,                      -- ex.: prazo:123:24h · atraso:<venda> · estoque:<produto> · validade:<lote>:7 · diario:2026-12-14
  criado_em timestamptz not null default now()
);
create index if not exists avisos_enviados_criado_idx on public.avisos_enviados (criado_em);
alter table public.avisos_enviados enable row level security;
revoke all on public.avisos_enviados from public, anon, authenticated;
grant all on public.avisos_enviados to service_role;

select cron.unschedule(jobid) from cron.job where jobname = 'avisos';
select cron.schedule('avisos', '*/30 0-2,10-23 * * *', $c$
  select net.http_post(
    url := 'https://mhwilrexiplamaziufmm.supabase.co/functions/v1/avisos',
    body := '{"acao": "rotina"}'::jsonb,
    headers := '{"Content-Type": "application/json"}'::jsonb)
  where exists (select 1 from public.push_inscricoes);
$c$);

-- Conferência: tabela fechada para a tela e o agendamento criado.
select has_table_privilege('authenticated', 'public.avisos_enviados', 'select') tela_le,
       (select schedule from cron.job where jobname = 'avisos') agenda;
