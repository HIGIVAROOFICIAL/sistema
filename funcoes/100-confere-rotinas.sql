-- 100) Conferência do script 99: as rotinas do agendador chegaram às funções com o segredo?
-- Só lê as respostas do pg_net (guardadas por 6 horas). Se alguma função respondeu "rotina sem o segredo do agendador"
-- depois do 99, este script falha e o workflow Banco fica vermelho (o log é público: não mostra nada além da falha).
do $$
declare
  desde timestamptz := (select aplicado_em from public.scripts_aplicados where nome = '99-seguranca.sql');
  sem int; ok int;
begin
  if desde is null then raise exception 'o 99 ainda não foi aplicado'; end if;
  select count(*) filter (where content like '%sem o segredo do agendador%'),
         count(*) filter (where status_code between 200 and 299)
    into sem, ok
    from net._http_response where created > desde + interval '1 minute';
  if sem > 0 then raise exception 'rotinas recusadas por falta do segredo: %', sem; end if;
  if ok = 0 then raise exception 'nenhuma rotina respondeu desde o 99'; end if;
end $$;
