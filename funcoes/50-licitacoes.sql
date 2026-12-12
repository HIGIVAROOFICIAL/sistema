-- 50 (12/12/2026, T.I.): módulo LICITAÇÕES (pedido do dono). Busca nacional de licitações em aberto no PNCP
-- (federal, estadual, municipal e distrital). A coleta roda no GitHub (workflow "Licitações", de hora em hora)
-- e grava aqui pelo Supabase; a tela só lê e marca (interesse, participando, descartada).
-- - Área "licitacoes": administrador e quem ele marcar em Admin › Usuários (vendedor com lista própria só vê se marcado).
-- - Priorização dos estados e palavras-chave em company_settings.licitacoes_config (Admin edita na tela "Configurar busca").

create table if not exists public.licitacoes (
  id bigint generated always as identity primary key,
  fonte text not null default 'pncp',
  chave text not null unique,                 -- número de controle do PNCP
  orgao text, orgao_cnpj text, unidade text,
  esfera text,                                -- F federal, E estadual, M municipal, D distrital
  uf text, municipio text, codigo_ibge text,
  modalidade text, numero text, objeto text,
  valor_estimado numeric,
  data_publicacao timestamptz,
  abertura_proposta timestamp,                -- horário de Brasília, como o PNCP manda
  encerramento_proposta timestamp,
  situacao text,
  link_pncp text, link_origem text,           -- página no PNCP e na plataforma da disputa
  palavras text[] not null default '{}',      -- palavras-chave que acharam o edital
  provavel_servico boolean not null default false, -- objeto parece serviço (limpeza urbana, terceirização...)
  status text not null default 'nova' check (status in ('nova', 'interesse', 'participando', 'descartada')),
  observacao text,
  status_por text, status_em timestamptz,
  criada_em timestamptz not null default now(),
  atualizada_em timestamptz not null default now()
);
create index if not exists licitacoes_encerramento_idx on public.licitacoes (encerramento_proposta);
create index if not exists licitacoes_uf_idx on public.licitacoes (uf);

alter table public.licitacoes enable row level security;
revoke all on public.licitacoes from public, anon;
grant select on public.licitacoes to authenticated;
grant update (status, observacao, status_por, status_em) on public.licitacoes to authenticated;
grant all on public.licitacoes to service_role;
drop policy if exists licitacoes_ler on public.licitacoes;
create policy licitacoes_ler on public.licitacoes for select to authenticated using (public.tem_acesso('licitacoes'));
drop policy if exists licitacoes_marcar on public.licitacoes;
create policy licitacoes_marcar on public.licitacoes for update to authenticated
  using (public.tem_acesso('licitacoes')) with check (public.tem_acesso('licitacoes'));

-- Configuração da busca (palavras, exclusões e estados prioritários) e resumo da última coleta.
alter table public.company_settings add column if not exists licitacoes_config jsonb not null default jsonb_build_object(
  'ufs_prioridade', jsonb_build_array('PB', 'BA', 'PI', 'TO', 'DF', 'MG'),
  'palavras', jsonb_build_array('material de limpeza', 'produtos de limpeza', 'materiais de limpeza', 'material de higiene', 'produtos de higiene',
    'higiene pessoal', 'higienização', 'saneantes', 'copos descartáveis', 'copo descartável', 'copa e cozinha', 'papel higiênico', 'papel toalha',
    'detergente', 'desinfetante', 'água sanitária', 'sacos de lixo', 'saco de lixo', 'álcool em gel', 'sabonete líquido'),
  'exclusoes', jsonb_build_array('limpeza urbana', 'coleta de lixo', 'resíduos sólidos', 'prestação de serviços de limpeza', 'serviços de limpeza',
    'serviço de limpeza', 'serviços continuados de limpeza', 'limpeza de fossa', 'limpeza de caixa', 'dedetização',
    'terceirização', 'mão de obra', 'limpeza e conservação', 'limpeza de vias', 'roçagem'));
alter table public.company_settings add column if not exists licitacoes_coleta jsonb;
