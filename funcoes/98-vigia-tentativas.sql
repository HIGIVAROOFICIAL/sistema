-- 98 (T.I., 21/12/2026): ajuste do vigia que lê e aplica (script 97). No primeiro dia o Google recusou o modelo antigo (Gemini 2.5,
-- aposentado para a nossa chave) e depois ficou sobrecarregado (503): algumas novidades gastaram as 3 tentativas sem culpa delas.
-- Agora são até 6 tentativas (uma por hora) e as que terminaram em erro voltam para a fila de leitura.
create or replace function public.vigia_tentou(p_chave text, p_motivo text)
returns void language sql security definer set search_path = public as $$
  update public.vigia_fiscal set tentativas = tentativas + 1,
         analisado_em = case when tentativas + 1 >= 6 then now() else null end,
         analise = case when tentativas + 1 >= 6 then jsonb_build_object('erro', left(p_motivo, 300)) else analise end
   where chave = p_chave and analisado_em is null;
$$;
revoke all on function public.vigia_tentou(text, text) from public, anon, authenticated;
grant execute on function public.vigia_tentou(text, text) to service_role;

update public.vigia_fiscal set analisado_em = null, analise = null, tentativas = 0 where analise ? 'erro';
update public.vigia_fiscal set tentativas = 0 where analisado_em is null and tentativas > 0;

select count(*) filter (where analisado_em is null) as para_ler, count(*) filter (where analise ? 'para_nos') as lidas from public.vigia_fiscal;
