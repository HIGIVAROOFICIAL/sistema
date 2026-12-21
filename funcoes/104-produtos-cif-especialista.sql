-- 104 (21/12/2026, T.I., pedido do dono): linha CIF Especialista com o custo da oferta de 21/12/2026 em Barreiras.
-- 2 produtos novos (Derrete Gordura gatilho 500 ml e refil 450 ml); o Cozinha gatilho 500 ml já existia (código 1196,
-- foto confere) e recebe o EAN, o custo novo e o preço. Preço pela formação do Admin: varejo = custo × 1,05 ÷ 0,60; atacado (6+) = custo × 1,05 ÷ 0,75.
-- Estoque 0, CFOP 5102, CST 102, origem 0. O código sai sozinho (gatilho codigo_produto). Não duplica: confere o EAN.

-- Um insert por produto, para cada um pegar o próximo código.
do $$ declare v record; begin
  for v in select * from (values (1, 'LIMPADOR ESPECIALISTA DERRETE GORDURA GATILHO 500ML', 18.90::numeric, '7891150090743'),
                              (2, 'LIMPADOR ESPECIALISTA DERRETE GORDURA REFIL 450ML', 10.90::numeric, '7891150090750')) t(ordem, descr, custo, ean)
           order by ordem loop
    if not exists (select 1 from public.products p where p.ean = v.ean) then
      insert into public.products (description, brand, unit, stock, cost, last_purchase_price, price, price_wholesale, ean, ncm, origin, cst, cfop,
                                   group_name, subgroup, active)
      values (v.descr, 'CIF', 'UND', 0, v.custo, v.custo, round(v.custo * 1.05 / 0.60, 2), round(v.custo * 1.05 / 0.75, 2), v.ean, '34025000', '0', '102', '5102',
              'LIMPEZA', 'DESENGORDURANTES', true);
    end if;
  end loop;
end $$;

update public.products
   set description = 'LIMPADOR ESPECIALISTA COZINHA GATILHO 500ML', brand = 'CIF', ean = '7891150025332',
       cost = 18.90, last_purchase_price = 18.90, price = round(18.90 * 1.05 / 0.60, 2), price_wholesale = round(18.90 * 1.05 / 0.75, 2),
       group_name = 'LIMPEZA', subgroup = 'DESENGORDURANTES', updated_at = now()
 where code = '1196' and coalesce(ean, '') in ('', '7891150025332');

do $$ begin
  if (select count(*) from public.products where ean in ('7891150090743', '7891150090750', '7891150025332') and active and price > 0) <> 3 then
    raise exception 'os 3 produtos CIF não ficaram ativos com preço';
  end if;
end $$;
