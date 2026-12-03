-- 31: últimas caixas achadas (pergunta direta por linha), só preenche quem não tem
with v(cod,n,t,f) as (values
('1316',120,'Caixa com 120 pacotes de 4 un.','Martins Atacado (confiança media, confirmar): Esponja Scotch-Brite multiuso, 120 embalagens com 4 un.'),
('1235',12,'Caixa com 12 un.','Martins Atacado (confiança media, confirmar): Super Fofo concentrado 500 ml, mesma linha/tamanho'),
('1300',12,'Caixa com 12 un.','Magazine Luiza (confiança media, confirmar): Tixan pouch refil 900 ml, embalagem com 12 un.'),
('2090',24,'Caixa com 24 un. (se for 500 ml)','Martins Atacado (confiança media, confirmar): Limpador Veja Multiuso Floral, emb. contém 24 un. de 500 ml')
), up as (update products p set units_per_box = v.n, box_info = v.t, box_source = v.f from v
 where p.code = v.cod and p.units_per_box is null and p.active is not false returning p.code)
select (select count(*) from up) atualizados;
