-- 51: Licitações — marcar resultados da busca ao vivo no PNCP e guardar o "registro de preços".
-- A caixa "Buscar" da tela consulta o PNCP direto do navegador; quando alguém marca um resultado que a coleta
-- automática não trouxe (⭐ interesse, ✓ participando, ✕ descartar), a tela grava o edital aqui.
alter table public.licitacoes add column if not exists srp boolean;

grant insert (fonte, chave, orgao, orgao_cnpj, unidade, esfera, uf, municipio, codigo_ibge, modalidade, numero, objeto, valor_estimado,
  data_publicacao, abertura_proposta, encerramento_proposta, situacao, link_pncp, link_origem, palavras, provavel_servico, srp,
  status, observacao, status_por, status_em) on public.licitacoes to authenticated;

drop policy if exists licitacoes_incluir on public.licitacoes;
create policy licitacoes_incluir on public.licitacoes for insert to authenticated with check (public.tem_acesso('licitacoes'));
