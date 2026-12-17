-- 85 (17/12/2026, T.I. da nuvem): CNPJs aceitos nas notas de cada contrato (pedido do dono, notas da MED OESTE para o Fundo Municipal de Saúde).
-- O "+ NF já emitida" só dá baixa sozinho quando o emitente é a HIGIVARO e o destinatário é o CNPJ do órgão do contrato.
-- Quando o usuário confere uma nota de outro emitente ou para outro CNPJ (ex.: o fundo municipal no contrato da prefeitura), eles ficam guardados aqui
-- e as próximas notas iguais também dão baixa sozinhas. Formato: {"emit": ["54021671000168"], "dest": ["11246331000122"]}.
alter table public.contratos add column if not exists nf_cnpjs jsonb not null default '{}'::jsonb;
select exists (select 1 from information_schema.columns where table_name = 'contratos' and column_name = 'nf_cnpjs') tem_nf_cnpjs;
