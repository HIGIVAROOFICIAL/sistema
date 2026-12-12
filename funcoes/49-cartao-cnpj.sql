-- 11/12/2026 (T.I.): tipo novo "cartao_cnpj" (Comprovante de Inscrição e de Situação Cadastral da Receita), pedido do dono.
-- Idempotente: refaz a checagem de tipos da tabela documentos com o tipo novo.
alter table public.documentos drop constraint if exists documentos_tipo_check;
alter table public.documentos add constraint documentos_tipo_check check (tipo in (
  'cnd_estadual', 'cnd_federal', 'cndt', 'crf_fgts', 'cnd_municipal', 'boletim_economico', 'boletim_imobiliario',
  'cartao_cnpj', 'ccmei', 'falencia', 'insolvencia', 'improbidade', 'ceis_cnep', 'tcu_consolidada', 'tcu_inidoneos',
  'tcu_contas_irregulares', 'outro'));
