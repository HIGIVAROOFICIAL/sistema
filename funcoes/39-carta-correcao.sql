-- 39 (T.I., 04/12/2026, pedido do dono): Carta de Correção Eletrônica (CC-e, evento 110110) da NF-e.
--
-- Cada CC-e registrada na SEFAZ fica em nfe_cce (texto, nº sequencial, protocolo e o XML do evento), para consultar e
-- baixar o PDF depois. Regras (Ajuste SINIEF 07/05, § 1º-A do art. 7º do Convênio S/N/1970 e NT 2011.004):
--   - só para NF-e autorizada; até 20 cartas por nota; a carta nova SUBSTITUI a anterior (deve trazer todas as correções);
--   - texto de 15 a 1000 caracteres;
--   - não corrige valores, quantidades, impostos, remetente/destinatário nem datas de emissão/saída (a tela avisa).
-- Gravar só pela função registrar_cce (quem tem "Emitir NF-e"); ler: quem vê as NF-e.

create table if not exists public.nfe_cce (
  id uuid primary key default gen_random_uuid(),
  nfe_id uuid not null references public.nfe(id) on delete cascade,
  seq int not null check (seq between 1 and 20),
  correcao text not null check (char_length(correcao) between 15 and 1000),
  protocolo text,
  registrada_em timestamptz,
  xml text,
  criada_por text, criada_por_id uuid,
  created_at timestamptz not null default now(),
  unique (nfe_id, seq)
);
alter table public.nfe_cce enable row level security;
drop policy if exists nfe_cce_ler on public.nfe_cce;
create policy nfe_cce_ler on public.nfe_cce for select to authenticated using (public.tem_acesso('emitir_nfe') or public.tem_acesso('vendas'));
revoke all on public.nfe_cce from anon;
grant select on public.nfe_cce to authenticated;
grant all on public.nfe_cce to service_role;

create or replace function public.registrar_cce(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare me public.profiles; n public.nfe; v_id uuid;
begin
  if not public.tem_acesso('emitir_nfe') then raise exception 'sem permissão para emitir NF-e'; end if;
  select * into n from public.nfe where id = (p->>'nfe_id')::uuid;
  if n.id is null or n.modelo <> '55' or n.status <> 'autorizada' then raise exception 'a carta de correção só vale para NF-e autorizada'; end if;
  select * into me from public.profiles where id = auth.uid();
  insert into public.nfe_cce (nfe_id, seq, correcao, protocolo, registrada_em, xml, criada_por, criada_por_id)
  values (n.id, (p->>'seq')::int, p->>'correcao', nullif(p->>'protocolo', ''), nullif(p->>'registrada_em', '')::timestamptz, p->>'xml', me.full_name, me.id)
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.registrar_cce(jsonb) from public, anon;
grant execute on function public.registrar_cce(jsonb) to authenticated;
