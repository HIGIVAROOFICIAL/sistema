-- 11/12/2026 (T.I.): módulo DOCUMENTAÇÃO (pedido do dono). Certidões e documentos da HIGIVARO (CNPJ) e do titular (CPF) com validade,
-- guardados no Storage (bucket privado "documentos"), aviso antes de vencer e renovação automática do que não tem captcha (CND estadual; TCU/CNJ/CGU pela consulta consolidada de PJ).
-- - Área nova "documentacao": só o administrador e quem ele marcar em Admin › Usuários (como "emitir_nfe").
-- - Cada envio é uma linha nova em public.documentos (fica o histórico); o atual de cada tipo é o último enviado.
-- - pg_cron chama a função "documentos" todo dia às 7h (10h UTC): renova o que for automático e manda o e-mail de aviso.

-- 1) Permissão: "documentacao" só vale se marcada (igual a editar_produtos e emitir_nfe).
create or replace function public.tem_acesso(p_area text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active and access_status = 'liberado'
    and (role = 'admin'
         or (p_area not in ('editar_produtos', 'emitir_nfe', 'documentacao') and (permissions is null or permissions ? p_area))
         or (p_area in ('editar_produtos', 'emitir_nfe', 'documentacao') and permissions ? p_area)));
$$;

-- 2) Tabela dos documentos.
create table if not exists public.documentos (
  id uuid primary key default gen_random_uuid(),
  titular text not null default 'pj' check (titular in ('pj', 'pf')),   -- pj = HIGIVARO (CNPJ); pf = titular do MEI (CPF)
  tipo text not null check (tipo in ('cnd_estadual', 'cnd_federal', 'cndt', 'crf_fgts', 'cnd_municipal', 'boletim_economico', 'boletim_imobiliario',
                                     'ccmei', 'falencia', 'insolvencia', 'improbidade', 'ceis_cnep', 'tcu_consolidada', 'tcu_inidoneos',
                                     'tcu_contas_irregulares', 'outro')),
  nome text,                     -- só para "outro"
  numero text,
  situacao text,                 -- negativa | positiva_efeito_negativa | positiva (quando se sabe)
  emissao date,
  validade date,                 -- vazio = sem validade
  arquivo text not null,         -- caminho no bucket "documentos"
  origem text not null default 'manual' check (origem in ('manual', 'automatica')),
  enviado_por text,
  obs text,
  created_at timestamptz not null default now()
);
create index if not exists documentos_tipo_idx on public.documentos (titular, tipo, created_at desc);
alter table public.documentos enable row level security;
drop policy if exists doc_ler on public.documentos;
drop policy if exists doc_gravar on public.documentos;
drop policy if exists doc_alterar on public.documentos;
drop policy if exists doc_apagar on public.documentos;
create policy doc_ler on public.documentos for select to authenticated using (public.tem_acesso('documentacao'));
create policy doc_gravar on public.documentos for insert to authenticated with check (public.tem_acesso('documentacao'));
create policy doc_alterar on public.documentos for update to authenticated using (public.tem_acesso('documentacao'));
create policy doc_apagar on public.documentos for delete to authenticated using (public.eh_admin());
revoke all on public.documentos from anon;
grant select, insert, update, delete on public.documentos to authenticated;

-- Dias em que o e-mail de aviso já saiu (só a função usa; ninguém lê pela tela).
create table if not exists public.documentos_avisos (dia date primary key, itens jsonb, enviado_em timestamptz not null default now());
alter table public.documentos_avisos enable row level security;
revoke all on public.documentos_avisos from anon, authenticated;

-- 3) Arquivos: bucket privado (PDF ou foto, até 10 MB).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documentos', 'documentos', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists documentos_ler on storage.objects;
drop policy if exists documentos_enviar on storage.objects;
drop policy if exists documentos_apagar on storage.objects;
create policy documentos_ler on storage.objects for select to authenticated using (bucket_id = 'documentos' and public.tem_acesso('documentacao'));
create policy documentos_enviar on storage.objects for insert to authenticated with check (bucket_id = 'documentos' and public.tem_acesso('documentacao'));
create policy documentos_apagar on storage.objects for delete to authenticated using (bucket_id = 'documentos' and public.eh_admin());

-- 4) Rotina diária (7h na Bahia = 10h UTC).
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule(jobid) from cron.job where jobname = 'documentos-diario';
select cron.schedule('documentos-diario', '0 10 * * *', $c$
  select net.http_post(
    url := 'https://mhwilrexiplamaziufmm.supabase.co/functions/v1/documentos',
    body := '{"acao": "rotina"}'::jsonb,
    headers := '{"Content-Type": "application/json"}'::jsonb);
$c$);

-- Conferência.
select (select count(*) from public.documentos) documentos,
       (select public from storage.buckets where id = 'documentos') bucket_publico,
       (select schedule from cron.job where jobname = 'documentos-diario') rotina;
