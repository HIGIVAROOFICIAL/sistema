-- 82 (17/12/2026, T.I., pedido do dono): tira da Prospecção os MEI de "outras atividades de ensino não especificadas anteriormente"
-- (CNAE 8599-6/99). O workflow mensal também deixa de importar esses MEI (EXCLUIR_MEI em prospeccao_rf.py).
-- Quem nunca foi contatado sai da lista; quem já teve contato vai para "Removidas" (fica o histórico).
update public.prospeccao_empresas p
   set etapa = 'removida', etapa_em = now(), proximo_contato = null,
       obs = coalesce(nullif(obs, '') || ' — ', '') || 'MEI de outras atividades de ensino (fora do perfil)'
 where p.mei and p.cnae = '8599699' and p.etapa <> 'removida'
   and (p.client_id is not null or exists (select 1 from public.prospeccao_historico h where h.cnpj = p.cnpj));

delete from public.prospeccao_empresas p
 where p.mei and p.cnae = '8599699' and p.etapa = 'novo' and p.client_id is null
   and not exists (select 1 from public.prospeccao_historico h where h.cnpj = p.cnpj);
