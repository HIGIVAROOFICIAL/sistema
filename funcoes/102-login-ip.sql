-- 102: fecha a conferência do 101.
--   1) O IP do login vem do cabeçalho cf-connecting-ip, que a Cloudflare preenche e o visitante não consegue trocar
--      (testado em 21/12/2026: mandar esse cabeçalho de fora é recusado). Os outros cabeçalhos ficam só como reserva.
--   2) Sai a função temporária diag_cabecalhos().

create or replace function public.login_ip() returns text
language plpgsql stable security definer set search_path = public as $$
declare h json; v text;
begin
  begin h := nullif(current_setting('request.headers', true), '')::json; exception when others then return ''; end;
  if h is null then return ''; end if;
  v := coalesce(nullif(h->>'cf-connecting-ip', ''), nullif(h->>'sb-forwarded-for', ''),
                nullif(trim(split_part(coalesce(h->>'x-forwarded-for', ''), ',', 1)), ''), '');
  return left(v, 64);
end $$;
revoke all on function public.login_ip() from public, anon, authenticated;

drop function if exists public.diag_cabecalhos();

do $$ begin
  if to_regprocedure('public.diag_cabecalhos()') is not null then raise exception 'diag_cabecalhos não saiu'; end if;
  if has_function_privilege('anon', 'public.login_ip()', 'execute') then raise exception 'login_ip aberta para anon'; end if;
end $$;
