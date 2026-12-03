-- 28: produtos cadastrados como CAIXA viram informação do produto UNITÁRIO; o cadastro de caixa é desativado.
-- Backup antes de mexer.
create table if not exists backup_produtos_20261202 as select * from products where code in
 ('1004','1005','1006','1008','1009','1010','1011','1015','1016','1017','1018','1019','1025','1026','1027','1028','1033','1034','1035','1036','1037','1043','1044','1045','1046','1053','1058','1059','1060','1065','1066','1067','1071','1072','1073','1074','1075','1081','1082','1083','1084','1085','1086','1087','1088','1089','1090','1101','1102',
  '1001','1002','1003','1007','1012','1013','1014','1020','1021','1022','1023','1024','1029','1030','1031','1032','1038','1039','1040','1041','1042','1047','1048','1049','1050','1055','1062','1063','1064','1068','1069','1070','1076','1077','1078','1079','1080','1091','1092','1093','1094','1095','1096','1097','1098','1099','1100','1103','1104');

with m(cx, un, n, txt) as (values
 ('1004','1001',12,'Caixa com 12 un.'),('1005','1002',6,'Caixa com 6 un.'),('1006','1003',2,'Caixa com 2 un.'),('1008','1007',12,'Caixa com 12 un.'),
 ('1009','1012',12,'Caixa com 12 un.'),('1010','1013',6,'Caixa com 6 un.'),('1011','1014',12,'Caixa com 12 un.'),('1015','1020',2,'Caixa com 2 un.'),
 ('1016','1021',24,'Caixa com 24 un.'),('1017','1022',12,'Caixa com 12 un.'),('1018','1023',12,'Caixa com 12 un.'),('1019','1024',12,'Caixa com 12 un.'),
 ('1025','1029',12,'Caixa com 12 un.'),('1026','1030',12,'Pacote com 12 un.'),('1027','1031',12,'Caixa com 12 un.'),('1028','1032',5,'Pacote com 5 un.'),
 ('1033','1038',12,'Caixa com 12 un.'),('1034','1039',6,'Caixa com 6 un.'),('1035','1040',12,'Caixa com 12 un.'),('1036','1041',6,'Caixa com 6 un.'),
 ('1037','1042',4,'Caixa com 4 un.'),('1043','1047',12,'Caixa com 12 un.'),('1044','1048',12,'Caixa com 12 un.'),('1045','1049',12,'Caixa com 12 un.'),
 ('1046','1050',12,'Caixa com 12 un.'),('1053','1055',12,'Pacote com 12 un.'),('1058','1062',12,'Caixa com 12 un.'),('1059','1063',12,'Caixa com 12 un.'),
 ('1060','1064',12,'Caixa com 12 un.'),('1065','1068',50,'Caixa com 50 barras'),('1066','1069',10,'Caixa com 10 pacotes de 5 barras'),('1067','1070',20,'Caixa com 20 un.'),
 ('1071','1076',25,'Fardo com 25 pacotes'),('1072','1077',25,'Fardo com 25 pacotes'),('1073','1078',25,'Fardo com 25 pacotes'),('1074','1079',25,'Fardo com 25 pacotes'),
 ('1075','1080',25,'Fardo com 25 pacotes'),('1081','1091',12,'Caixa com 12 un.'),('1082','1092',12,'Caixa com 12 un.'),('1083','1093',12,'Caixa com 12 un.'),
 ('1084','1094',12,'Caixa com 12 un.'),('1085','1095',12,'Caixa com 12 un.'),('1086','1096',12,'Caixa com 12 un.'),('1087','1097',25,'Caixa com 25 un.'),
 ('1088','1098',25,'Caixa com 25 un.'),('1089','1099',25,'Caixa com 25 un.'),('1090','1100',25,'Caixa com 25 un.'),('1101','1103',5,'Fardo com 5 pacotes'),
 ('1102','1104',5,'Fardo com 5 pacotes'))
, u as (
 update products p set units_per_box = m.n, box_info = m.txt,
   box_source = 'Cadastro antigo de caixa da HIGIVARO (cód. ' || m.cx || ' — ' || c.description || ')'
 from m join products c on c.code = m.cx where p.code = m.un returning p.code)
update products c set active = false from m where c.code = m.cx;

-- Pacote que não se separa: sabão em barra neutro vende o pacote de 5.
update products set unit = 'PCT', description = 'SABAO BARRA NEUTRO (PACOTE C/5)' where code = '1069';
-- Limpa o "CX/6" que ficou na descrição do produto unitário.
update products set description = 'LAVA ROUPAS CONCENTRADO COCO 2 LT' where code = '1039';

select (select count(*) from products where unit in ('CX','FARDO') and active is not false) caixas_ativas,
       (select count(*) from products where units_per_box is not null) com_caixa,
       (select coalesce(sum(stock),0) from backup_produtos_20261202 where unit in ('CX','FARDO')) estoque_das_caixas;
