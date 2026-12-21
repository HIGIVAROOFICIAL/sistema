-- 96 (T.I., 21/12/2026, pedido do dono): proposta de licitação. A tela Licitações › Proposta lê os itens do edital (PNCP, arquivo ou
-- lista colada), acha os nossos produtos iguais ou superiores a cada item e monta a proposta de preços em PDF. Aqui fica guardado o
-- rascunho de cada proposta (itens, produto escolhido, preço e situação), para voltar e ajustar depois.
create table if not exists public.licitacao_propostas (
  id bigint generated always as identity primary key,
  licitacao_chave text, orgao text, numero text, objeto text,
  itens jsonb not null default '[]',     -- [{ item, lote, descricao, unidade, quantidade, valor_estimado, produto_id, codigo, veredito, fator, preco, usar, ... }]
  config jsonb not null default '{}',    -- { validade_dias, prazo_entrega, observacoes }
  situacao text not null default 'rascunho' check (situacao in ('rascunho', 'enviada')),
  criado_por uuid default auth.uid(), criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now()
);
create index if not exists licitacao_propostas_chave_idx on public.licitacao_propostas (licitacao_chave);
alter table public.licitacao_propostas enable row level security;
revoke all on public.licitacao_propostas from public, anon;
grant select, insert, update, delete on public.licitacao_propostas to authenticated;
grant all on public.licitacao_propostas to service_role;
drop policy if exists licitacao_propostas_tudo on public.licitacao_propostas;
create policy licitacao_propostas_tudo on public.licitacao_propostas for all to authenticated
  using (public.tem_acesso('licitacoes')) with check (public.tem_acesso('licitacoes'));

select has_table_privilege('anon', 'public.licitacao_propostas', 'select') as anon_le;
