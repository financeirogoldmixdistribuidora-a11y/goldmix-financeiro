-- 13 · Nº do documento do Volpe (DS_NRODOC): traz a parcela (ex.: 7734-1/3) ou o mês de referência (ex.: S/N 11/2026)
alter table public.titulos_pagar add column if not exists documento text;
alter table public.titulos_pagos add column if not exists documento text;
create or replace function public.substituir_titulos(p jsonb) returns integer language plpgsql security definer set search_path=public as $$
declare n integer;
begin
  delete from titulos_pagar where true;
  insert into titulos_pagar(volpe_id,vencimento,emissao,empresa,seg_pai,segmento,seg_cod,tipo_doc,documento,fornecedor,referencia,centro_custo,valor,moeda,valor_moeda,observacao)
  select volpe_id,vencimento,emissao,empresa,seg_pai,segmento,seg_cod,tipo_doc,documento,fornecedor,referencia,centro_custo,valor,moeda,valor_moeda,observacao
  from jsonb_to_recordset(p) as x(volpe_id int, vencimento date, emissao date, empresa text, seg_pai text, segmento text, seg_cod text, tipo_doc text, documento text, fornecedor text,
       referencia text, centro_custo text, valor numeric, moeda text, valor_moeda numeric, observacao text);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.substituir_titulos(jsonb) from public, anon, authenticated;
grant execute on function public.substituir_titulos(jsonb) to service_role;
