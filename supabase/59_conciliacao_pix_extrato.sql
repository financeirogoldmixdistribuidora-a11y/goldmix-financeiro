-- 59 · Conciliação – Pix que vêm com nome e CPF/CNPJ no extrato completo (ex.: Itaú Belém) entram nos Recebimentos (Pix)
--   • A página manda esses Pix com identificador "EXT|…" quando o dia ainda não tem o arquivo detalhado de Pix.
--   • Se depois chegar o arquivo detalhado (Excel "extrato a receber") do mesmo dia, os "EXT|" ainda não ligados saem,
--     para não contar duas vezes.
-- Rodar inteiro no SQL Editor do Supabase (depois do 56 e do 58). Pode rodar de novo.

create or replace function public.conc_importar(p_conta text, p_arquivo text, p_ini date, p_fim date, p_linhas jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare imp bigint; n int; tot int := jsonb_array_length(p_linhas); tiradas int := 0;
begin
  if not conc_edita(p_conta) then raise exception 'Sem permissão para importar nesta conta.'; end if;
  -- arquivo detalhado (não "EXT|"): tira os Pix vindos do extrato completo nos mesmos dias, se ainda não foram ligados
  delete from conc_banco b
   where b.conta = p_conta and b.e2e like 'EXT|%'
     and b.data in (select distinct (x->>'data')::date from jsonb_array_elements(p_linhas) x where coalesce(x->>'e2e', '') not like 'EXT|%')
     and not exists(select 1 from conc_vinculos v where v.conta = b.conta and b.id = any(v.banco_ids));
  get diagnostics tiradas = row_count;
  insert into conc_importacoes(conta, arquivo, ini, fim, linhas) values (p_conta, p_arquivo, p_ini, p_fim, tot) returning id into imp;
  insert into conc_banco(conta, data, hora, tipo, e2e, valor, recebido, tarifa, devolvido, doc, nome, chave, txid, importacao_id)
  select p_conta, (x->>'data')::date, x->>'hora', x->>'tipo', x->>'e2e', (x->>'valor')::numeric, (x->>'recebido')::numeric,
         (x->>'tarifa')::numeric, (x->>'devolvido')::numeric, conc_dig(x->>'doc'), trim(x->>'nome'), x->>'chave', x->>'txid', imp
  from jsonb_array_elements(p_linhas) x
  where coalesce(x->>'e2e', '') <> ''
    -- Pix do extrato completo só entra em dia sem arquivo detalhado
    and (coalesce(x->>'e2e', '') not like 'EXT|%' or not exists(select 1 from conc_banco b where b.conta = p_conta and b.data = (x->>'data')::date and b.e2e not like 'EXT|%'))
  on conflict (e2e) do nothing;
  get diagnostics n = row_count;
  update conc_importacoes set novas = n, drive_em = case when n = 0 or p_arquivo like 'extrato:%' then now() end,
         drive_msg = case when n = 0 then 'nada novo' when p_arquivo like 'extrato:%' then 'já vai na aba CONTA' end where id = imp;
  update conc_pagadores p set doc = b.doc
    from (select distinct on (conc_norm(nome)) conc_norm(nome) nn, conc_dig(doc) doc from conc_banco where importacao_id = imp and doc is not null) b
   where p.doc is null and p.nome_norm = b.nn;
  return jsonb_build_object('importacao', imp, 'linhas', tot, 'novas', n, 'tiradas', tiradas);
end $$;
revoke execute on function public.conc_importar(text,text,date,date,jsonb) from anon, public;
grant execute on function public.conc_importar(text,text,date,date,jsonb) to authenticated;
