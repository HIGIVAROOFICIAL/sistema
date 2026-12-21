-- 101) Segurança, 2ª rodada (21/12/2026).
--   1) Login por número: o limite por endereço de internet passa a ler o IP de vários cabeçalhos (o x-forwarded-for não chega)
--      e o limite por número cai para 10 erros em 15 minutos. diag_cabecalhos() devolve só os NOMES dos cabeçalhos
--      (nunca os valores) para conferir qual traz o IP; sai no script seguinte.
--   2) Venda: pela tela/API, quem não é administrador só muda pagamento, vencimento e observações. O resto (valor, itens,
--      cliente, número, situação) só muda pelas funções do sistema (devolução etc.) ou pelo administrador.
--   3) Itens de orçamento entram no Histórico (preço, quantidade e desconto mudados ficam registrados com quem mudou).

-- ---------- 1) login ----------
create or replace function public.diag_cabecalhos() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(k order by k), '{}') from json_object_keys(coalesce(nullif(current_setting('request.headers', true), '')::json, '{}'::json)) k;
$$;
revoke all on function public.diag_cabecalhos() from public;
grant execute on function public.diag_cabecalhos() to anon, authenticated;

create or replace function public.login_ip() returns text
language plpgsql stable security definer set search_path = public as $$
declare h json; v text;
begin
  begin h := nullif(current_setting('request.headers', true), '')::json; exception when others then return ''; end;
  if h is null then return ''; end if;
  v := coalesce(nullif(h->>'cf-connecting-ip', ''), nullif(h->>'x-real-ip', ''), nullif(trim(split_part(coalesce(h->>'x-forwarded-for', ''), ',', 1)), ''),
                nullif(h->>'true-client-ip', ''), nullif(h->>'x-client-ip', ''), nullif(h->>'x-envoy-external-address', ''), '');
  return left(v, 64);
end $$;
revoke all on function public.login_ip() from public, anon, authenticated;

create or replace function public.email_do_login(p_num integer, p_senha text) returns text
language plpgsql volatile security definer set search_path = public, extensions, auth as $$
declare
  v_ip text := public.login_ip();
  v_email text; v_hash text;
begin
  -- Limite: 10 erros em 15 minutos por endereço de internet e 10 por número de login (quem travar entra pelo e-mail).
  if (v_ip <> '' and (select count(*) from public.login_tentativas where ip = v_ip and em > now() - interval '15 minutes') >= 10)
     or (select count(*) from public.login_tentativas where num = p_num and em > now() - interval '15 minutes') >= 10 then
    raise exception 'muitas tentativas erradas; espere 15 minutos ou entre com o seu e-mail';
  end if;
  select u.email, u.encrypted_password into v_email, v_hash
    from public.profiles p join auth.users u on u.id = p.id
   where p.login_number = p_num and p.active;
  if v_hash is not null and length(coalesce(p_senha, '')) > 0 and extensions.crypt(p_senha, v_hash) = v_hash then
    return v_email;
  end if;
  if v_hash is null then perform extensions.crypt(coalesce(p_senha, ''), extensions.gen_salt('bf', 10)); end if;
  insert into public.login_tentativas (ip, num) values (v_ip, p_num);
  delete from public.login_tentativas where em < now() - interval '2 days';
  return null;
end $$;
revoke all on function public.email_do_login(integer, text) from public;
grant execute on function public.email_do_login(integer, text) to anon, authenticated, service_role;

-- ---------- 2) trava da venda ----------
create or replace function public.venda_trava_direta() returns trigger
language plpgsql set search_path = public as $$
declare livres text[] := array['payment_status', 'payment_method', 'received_at', 'received_by', 'due_date', 'observations'];
begin
  -- current_user = authenticated: mudança feita direto pela API (tela). Dentro das funções do sistema é o dono das funções.
  if current_user in ('authenticated', 'anon') and not public.eh_admin()
     and (to_jsonb(new) - livres) is distinct from (to_jsonb(old) - livres) then
    raise exception 'só o administrador muda valor, itens, cliente ou situação de uma venda; aqui dá para mudar pagamento, vencimento e observações';
  end if;
  return new;
end $$;
-- Nome com "a0_" para rodar antes do nome_maiusculo (os gatilhos rodam em ordem alfabética).
drop trigger if exists a0_venda_trava_direta on public.sales;
create trigger a0_venda_trava_direta before update on public.sales for each row execute function public.venda_trava_direta();

-- ---------- 3) histórico dos itens de orçamento ----------
create or replace function public._hist_ref(p_tab text, r jsonb) returns text
language plpgsql stable security definer set search_path = public as $$
declare t text;
begin
  t := case p_tab
    when 'products' then concat_ws(' · ', r->>'code', r->>'description')
    when 'clients' then concat_ws(' · ', r->>'code', r->>'name')
    when 'sales' then concat_ws(' · ', 'Venda nº ' || (r->>'number'), r->>'client_name')
    when 'quotes' then concat_ws(' · ', 'Orçamento nº ' || (r->>'number'), r->>'client_name')
    when 'expenses' then concat_ws(' · ', r->>'description', r->>'supplier')
    when 'profiles' then coalesce(r->>'full_name', r->>'email')
    when 'company_settings' then 'Configurações da empresa'
    when 'contratos' then concat_ws(' · ', case when r->>'tipo' = 'ata' then 'Ata ' else 'Contrato ' end || coalesce(r->>'numero', 's/ nº'), r->>'orgao')
    when 'contrato_itens' then concat_ws(' · ', concat_ws(' ', 'Item do contrato', nullif(r->>'item', '')), r->>'descricao')
    when 'empenhos' then 'Empenho ' || coalesce(nullif(r->>'numero', ''), 's/ nº')
    when 'pedidos_recorrentes' then 'Pedido recorrente'
    when 'anexos' then concat_ws(' · ', r->>'categoria', r->>'nome')
    when 'quote_items' then concat_ws(' · ', 'Item de orçamento', r->>'code', r->>'description')
    when 'reclamacoes' then concat_ws(' · ', 'Reclamação nº ' || (r->>'id'), r->>'cliente')
    else null end;
  if p_tab = 'lotes' then
    select concat_ws(' · ', 'Lote ' || coalesce(nullif(r->>'lote', ''), 's/ nº'), p.code, p.description) into t
      from public.products p where p.id = (r->>'product_id')::uuid;
  end if;
  if p_tab = 'pedidos_recorrentes' then
    select concat_ws(' · ', 'Pedido recorrente', c.code, c.name) into t from public.clients c where c.id = (r->>'client_id')::uuid;
  end if;
  return left(coalesce(nullif(t, ''), r->>'id', p_tab), 200);
exception when others then
  return left(coalesce(r->>'id', p_tab), 200);
end $$;

drop trigger if exists historico on public.quote_items;
create trigger historico after insert or update or delete on public.quote_items for each row execute function public.historico_gravar();

select has_function_privilege('anon', 'public.login_ip()', 'execute') as anon_ip,
       (select count(*) from pg_trigger where tgname = 'a0_venda_trava_direta') as trava,
       (select count(*) from pg_trigger where tgname = 'historico' and tgrelid = 'public.quote_items'::regclass) as hist_itens;
