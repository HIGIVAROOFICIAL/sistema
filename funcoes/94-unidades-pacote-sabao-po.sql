-- 94: correções de cadastro pedidas pelo dono em 21/12/2026 (conversa da T.I.).
--  * São vendidos em PACOTE: 1069 (Sabão em barra neutro), 1097 a 1100 (velas Candeias) e 1164 a 1166 (Sabão em pedaços Bem-te-vi).
--  * Sabão em pó Limpeza Poderosa 1,6 kg (Brilhante, 1178): preço de varejo R$ 24,80 (o atacado não muda).
-- O histórico de alterações (script 87) guarda o antes e o depois de cada produto.
update public.products set unit = 'PCT'
 where code::text in ('1069', '1097', '1098', '1099', '1100', '1164', '1165', '1166') and unit is distinct from 'PCT';

update public.products set price = 24.80
 where code::text = '1178' and price is distinct from 24.80;

select code, description, unit, price, price_wholesale from public.products
 where code::text in ('1069', '1097', '1098', '1099', '1100', '1164', '1165', '1166', '1178') order by code;
