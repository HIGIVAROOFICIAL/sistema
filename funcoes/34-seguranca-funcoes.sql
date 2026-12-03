-- 03/12/2026 (T.I.): fecha funções internas que qualquer visitante conseguia chamar pela API.
-- Achado na revisão de segurança: com a chave pública (que está no site), um visitante sem login
-- executou baixar_lotes_venda e recalcular_preco_produto (resposta 204). As duas são SECURITY DEFINER
-- e não conferem quem chama. Com o id de uma venda real, baixar_lotes_venda tiraria os lotes de novo
-- (baixa em dobro no estoque).
-- Motivo: no Postgres, toda função nova vem com EXECUTE para PUBLIC; "revoke ... from anon" sozinho
-- não basta, porque o anon herda de PUBLIC.
-- Efeito no sistema: nenhum. As duas só são chamadas por dentro de outras funções do banco
-- (registrar_venda e o gatilho lotes_mudou), que rodam como dono e continuam podendo chamá-las.
-- A tela (app.js) não chama nenhuma das duas.

revoke execute on function public.baixar_lotes_venda(uuid) from public, anon, authenticated;
revoke execute on function public.recalcular_preco_produto(uuid) from public, anon, authenticated;

-- proximo_codigo_produto: a tela usa (logado). Tira só de PUBLIC e anon.
revoke execute on function public.proximo_codigo_produto() from public, anon;
grant execute on function public.proximo_codigo_produto() to authenticated;

-- Conferência: as três linhas devem mostrar anon = false.
select p.proname as funcao,
       has_function_privilege('anon', p.oid, 'execute') as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as logado
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('baixar_lotes_venda', 'recalcular_preco_produto', 'proximo_codigo_produto');
