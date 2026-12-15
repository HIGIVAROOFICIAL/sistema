-- 74: FDS de mais 20 químicos, publicadas pelo próprio fabricante (Urca, Qboa, Dragão) e Coperalcool (cópia em sistema/fichas/).
-- Cada documento foi conferido pelo texto do PDF. Pode rodar de novo: não duplica nada.

insert into public.fds_biblioteca (fabricante, marca, tipo, produto, url)
values
('GTEX Brasil','urca','fds','Amaciante Urca (versões)','https://www.gtexbrasil.com.br/arquivos/fds/urca/fds-amaciante-urca-versoes.pdf.pdf'),
('GTEX Brasil','urca','fds','Desinfetante Urca (versões)','https://www.gtexbrasil.com.br/arquivos/fds/urca/fds-desinfetante-urca-versoes.pdf'),
('GTEX Brasil','urca','fds','Lava Roupas Líquido Urca (versões)','https://www.gtexbrasil.com.br/arquivos/fds/urca/fds-lava-roupas-liquido-urca-versoes.pdf'),
('GTEX Brasil','urca','fds','Sabão em Pasta Urca','https://www.gtexbrasil.com.br/arquivos/fds/urca/fds-sabao-em-pasta-urca.pdf'),
('GTEX Brasil','urca','fds','Sabão em Pasta Coco Urca','https://www.gtexbrasil.com.br/arquivos/fds/urca/fds-sabao-em-pasta-coco-urca.pdf'),
('Indústrias Anhembi (Qboa)','qboa','fds','Água Sanitária Qboa','https://anhembi.ind.br/wp-content/uploads/2025/06/Agua-Sanitaria-_FDS_Rev.05.pdf'),
('Indústrias Anhembi (Qboa)','qboa','fds','Alvejante Perfumado Qboa (Lavanda e Floral)','https://anhembi.ind.br/wp-content/uploads/2025/06/Alvejante-_FDS_Rev.04.pdf'),
('Indústrias Anhembi (Qboa)','qboa','fds','Tira Manchas Qboa (Cores e Branqueador)','https://anhembi.ind.br/wp-content/uploads/2025/06/Tira-Mancha-Cores-e-Branqueador_FDS_Rev.03.pdf'),
('Indústrias Anhembi (Qboa)','qboa','fds','Desengordurante Qboa','https://anhembi.ind.br/wp-content/uploads/2025/06/Limpador-Desengordurante_FDS_Rev.04.pdf'),
('Indústrias Anhembi (Qboa)','qboa','fds','Multiuso Antibac Qboa','https://anhembi.ind.br/wp-content/uploads/2025/06/Antibac_FDS_Rev.04.pdf'),
('Indústrias Anhembi (Qboa)','qboa','fds','Multiuso Qboa (Tradicional, Lavanda e Maçã Verde)','https://anhembi.ind.br/wp-content/uploads/2025/06/Multiuso-Tradicional-Lavanda-e-Maca-verde_FDS_Rev.02.pdf'),
('Indústrias Anhembi (Qboa)','qboa','fds','Amaciante Sense Qboa (Carinho, Sport/Intenso e outras versões)','https://anhembi.ind.br/wp-content/uploads/2025/07/Amaciante-de-roupas_FDS_Rev.02.pdf'),
('Interlândia (Dragão)','dragao','fds','Água Sanitária Dragão','https://www.sujouusadragao.com/_files/ugd/9156d0_432d9389145f4722a1579cfbf85adc65.pdf'),
('Companhia Nacional de Álcool (Coperalcool)','coperalcool','fds','Álcool Etílico Hidratado Coperalcool Bacfree Clássico 46º INPM','https://higivarooficial.github.io/sistema/fichas/coperalcool-bacfree-classico-46.pdf')
on conflict (marca, tipo, produto, url) do nothing;

insert into public.produto_documentos (product_id, tipo, titulo, url, origem, nota, criado_por)
select p.id, v.tipo, v.titulo, v.url, v.origem, v.nota::numeric, case v.origem when 'manual' then 'Conferência T.I.' end
  from (values
('1345','fds','FDS · Amaciante Urca (versões) · GTEX Brasil','https://www.gtexbrasil.com.br/arquivos/fds/urca/fds-amaciante-urca-versoes.pdf.pdf','manual',null),
('1349','fds','FDS · Amaciante Urca (versões) · GTEX Brasil','https://www.gtexbrasil.com.br/arquivos/fds/urca/fds-amaciante-urca-versoes.pdf.pdf','manual',null),
('1347','fds','FDS · Desinfetante Urca (versões) · GTEX Brasil','https://www.gtexbrasil.com.br/arquivos/fds/urca/fds-desinfetante-urca-versoes.pdf','manual',null),
('1343','fds','FDS · Lava Roupas Líquido Urca (versões) · GTEX Brasil','https://www.gtexbrasil.com.br/arquivos/fds/urca/fds-lava-roupas-liquido-urca-versoes.pdf','manual',null),
('1346','fds','FDS · Lava Roupas Líquido Urca (versões) · GTEX Brasil','https://www.gtexbrasil.com.br/arquivos/fds/urca/fds-lava-roupas-liquido-urca-versoes.pdf','manual',null),
('1350','fds','FDS · Lava Roupas Líquido Urca (versões) · GTEX Brasil','https://www.gtexbrasil.com.br/arquivos/fds/urca/fds-lava-roupas-liquido-urca-versoes.pdf','manual',null),
('1344','fds','FDS · Sabão em Pasta Urca · GTEX Brasil','https://www.gtexbrasil.com.br/arquivos/fds/urca/fds-sabao-em-pasta-urca.pdf','manual',null),
('1348','fds','FDS · Sabão em Pasta Coco Urca · GTEX Brasil','https://www.gtexbrasil.com.br/arquivos/fds/urca/fds-sabao-em-pasta-coco-urca.pdf','manual',null),
('1286','fds','FDS · Água Sanitária Qboa · Indústrias Anhembi (Qboa)','https://anhembi.ind.br/wp-content/uploads/2025/06/Agua-Sanitaria-_FDS_Rev.05.pdf','manual',null),
('1282','fds','FDS · Alvejante Perfumado Qboa (Lavanda e Floral) · Indústrias Anhembi (Qboa)','https://anhembi.ind.br/wp-content/uploads/2025/06/Alvejante-_FDS_Rev.04.pdf','manual',null),
('1285','fds','FDS · Tira Manchas Qboa (Cores e Branqueador) · Indústrias Anhembi (Qboa)','https://anhembi.ind.br/wp-content/uploads/2025/06/Tira-Mancha-Cores-e-Branqueador_FDS_Rev.03.pdf','manual',null),
('1284','fds','FDS · Tira Manchas Qboa (Cores e Branqueador) · Indústrias Anhembi (Qboa)','https://anhembi.ind.br/wp-content/uploads/2025/06/Tira-Mancha-Cores-e-Branqueador_FDS_Rev.03.pdf','manual',null),
('1287','fds','FDS · Desengordurante Qboa · Indústrias Anhembi (Qboa)','https://anhembi.ind.br/wp-content/uploads/2025/06/Limpador-Desengordurante_FDS_Rev.04.pdf','manual',null),
('1289','fds','FDS · Multiuso Antibac Qboa · Indústrias Anhembi (Qboa)','https://anhembi.ind.br/wp-content/uploads/2025/06/Antibac_FDS_Rev.04.pdf','manual',null),
('1288','fds','FDS · Multiuso Qboa (Tradicional, Lavanda e Maçã Verde) · Indústrias Anhembi (Qboa)','https://anhembi.ind.br/wp-content/uploads/2025/06/Multiuso-Tradicional-Lavanda-e-Maca-verde_FDS_Rev.02.pdf','manual',null),
('1290','fds','FDS · Amaciante Sense Qboa (Carinho, Sport/Intenso e outras versões) · Indústrias Anhembi (Qboa)','https://anhembi.ind.br/wp-content/uploads/2025/07/Amaciante-de-roupas_FDS_Rev.02.pdf','manual',null),
('1283','fds','FDS · Amaciante Sense Qboa (Carinho, Sport/Intenso e outras versões) · Indústrias Anhembi (Qboa)','https://anhembi.ind.br/wp-content/uploads/2025/07/Amaciante-de-roupas_FDS_Rev.02.pdf','manual',null),
('1229','fds','FDS · Água Sanitária Dragão · Interlândia (Dragão)','https://www.sujouusadragao.com/_files/ugd/9156d0_432d9389145f4722a1579cfbf85adc65.pdf','manual',null),
('1230','fds','FDS · Água Sanitária Dragão · Interlândia (Dragão)','https://www.sujouusadragao.com/_files/ugd/9156d0_432d9389145f4722a1579cfbf85adc65.pdf','manual',null),
('2136','fds','FDS · Álcool Etílico Hidratado Coperalcool Bacfree Clássico 46º INPM · Companhia Nacional de Álcool (Coperalcool)','https://higivarooficial.github.io/sistema/fichas/coperalcool-bacfree-classico-46.pdf','manual',null)
  ) as v(code, tipo, titulo, url, origem, nota)
  join public.products p on p.code = v.code
 where not exists (select 1 from public.produto_documentos d where d.product_id = p.id and d.url = v.url);
