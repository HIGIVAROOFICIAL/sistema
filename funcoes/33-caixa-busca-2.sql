-- 33-caixa-busca-2: unidades por caixa achadas por busca na internet (confirmar).
-- Só preenche produtos sem units_per_box. Não altera outras tabelas.
with v(cod,n,t,f) as (values
('1137',6,'Caixa com 6 un. (2 L cada)','Busca na internet (confirmar): Bing: "Limpador Perfumado Ypê Chá Branco 2 L vem com 6 unidades"'),
('1190',6,'Caixa com 6 un. (2 L cada)','Busca na internet (confirmar): Bing: "Limpador Perfumado Casa & Perfume Agradable 2L - Caixa 6X2L"'),
('1191',6,'Caixa com 6 un. (2 L cada)','Busca na internet (confirmar): Bing: "Limpador Casa e Perfume Sensualidad 2L - Embalagem com 6 Unidades"'),
('1187',2,'Caixa com 2 un. (5 L cada)','Busca na internet (confirmar): Bing: "Limpador perfumado Casa Perfume Sensualidad 2x5 L" (mesma linha/tamanho)'),
('1198',12,'Caixa com 12 un. (250 ml cada)','Busca na internet (confirmar): Bing: "CONTEÚDO EMBALAGEM = 12 UNIDADES DE 250ML CADA" (Cif Milagrosa)'),
('1221',2,'Caixa com 2 un. (3 L cada)','Busca na internet (confirmar): Bing: "Quantidade usual na caixa fechada: 2 unidades. Conteúdo por unidade: 3 litros"'),
('1117',6,'Caixa com 6 un. (2 L cada)','Busca na internet (confirmar): Bing: "AMACIANTE T.CARINHO 6X2L AZUL - DTD Embalagens"'),
('1209',24,'Caixa com 24 un. (120 ml cada) - mesma linha/tamanho','Busca na internet (confirmar): Bing: "Limpador Perfumado de Ambientes Coala 120ml - Caixa com 24 Unidades"'),
('1212',24,'Caixa com 24 un. (120 ml cada)','Busca na internet (confirmar): Bing: "Uma caixa com 24 unidades do Limpador Perfumado Concentrado Coala"'),
('1233',12,'Caixa com 12 un. (500 ml cada)','Busca na internet (confirmar): Bing: "Caixa de 12 un. Limpador Multiuso Dragão Campestre 500ml"'),
('1242',50,'Caixa com 50 un. (180 g cada)','Busca na internet (confirmar): Bing: "SABAO DE COCO GUARANI 50X180G" (Deskontão Atacado)'),
('1279',12,'Caixa com 12 un. (500 ml cada)','Busca na internet (confirmar): Bing: "Caixa 12 unidades Água Perfumada para Tecidos 500ml Pura Magia"'),
('1280',12,'Caixa com 12 un. (500 ml cada)','Busca na internet (confirmar): Bing: "Água Perfumada Pura Magia 500ml - Caixa com 12 Unidades"'),
('1281',12,'Caixa com 12 un. (500 ml cada)','Busca na internet (confirmar): Bing: "Caixa com 12 unidades - Água Perfumada para Tecidos Pura Magia"'),
('1314',12,'Caixa com 12 un. (500 ml cada)','Busca na internet (confirmar): Bing: "Desodorizador aerossol Ylang-Ylang 500ml - Caixa 12X500ml"'),
('1344',6,'Caixa com 6 un. (500 g cada)','Busca na internet (confirmar): Bing: "Sabão em pasta Urca 500 g ... embalagem que contém 6 unidades"'),
('1347',4,'Caixa com 4 un. (5 L cada)','Busca na internet (confirmar): Bing: "Desinfetante Pinho Urca 5 L - caixas c/ 4x5l cada" (Tenda Atacado)'),
('1348',12,'Caixa com 12 un. (500 g cada)','Busca na internet (confirmar): Bing: "Caixa com 12 unidades Sabão de coco em pasta URCA 500g"'),
('1350',12,'Caixa com 12 un. (500 ml cada)','Busca na internet (confirmar): Bing: "CAIXA COM 12 UNIDADES DE 500ml" (Lava-roupas Coco Urca)'),
('1728',6,'Caixa com 6 un. (200 ml cada)','Busca na internet (confirmar): Bing: "Indy Tira Risco e Descalcificante 6x200ml" (Martins Atacado)'),
('1158',12,'Caixa com 12 un. (1 L cada)','Busca na internet (confirmar): Bing: "Caixa Start Kit 12 ... Azulim 12X1l" (mesma linha/tamanho)')
), up as (
update products p set units_per_box=v.n, box_info=v.t, box_source=v.f
from v where p.code=v.cod and p.units_per_box is null and p.active is not false
returning p.code
)
select (select count(*) from up) atualizados;
