alter table public.titulos_pagar add column if not exists seg_cod text;
alter table public.titulos_pagos add column if not exists seg_cod text;
insert into public.modulos values ('endiv','Endividamento') on conflict (codigo) do nothing;
create or replace function public.substituir_titulos(p jsonb) returns integer language plpgsql security definer set search_path=public as $$
declare n integer;
begin
  delete from titulos_pagar where true;
  insert into titulos_pagar(volpe_id,vencimento,empresa,seg_pai,segmento,seg_cod,tipo_doc,fornecedor,referencia,centro_custo,valor,moeda,valor_moeda,observacao)
  select volpe_id,vencimento,empresa,seg_pai,segmento,seg_cod,tipo_doc,fornecedor,referencia,centro_custo,valor,moeda,valor_moeda,observacao
  from jsonb_to_recordset(p) as x(volpe_id int, vencimento date, empresa text, seg_pai text, segmento text, seg_cod text, tipo_doc text, fornecedor text,
       referencia text, centro_custo text, valor numeric, moeda text, valor_moeda numeric, observacao text);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.substituir_titulos(jsonb) from public, anon, authenticated;
grant execute on function public.substituir_titulos(jsonb) to service_role;
drop policy if exists ler on public.titulos_pagar;
create policy ler on public.titulos_pagar for select to authenticated using (pode_ver('pagamentos',empresa) or pode_ver('fluxo',empresa) or pode_ver('contas',empresa) or pode_ver('endiv',empresa));
drop policy if exists ler on public.titulos_pagos;
create policy ler on public.titulos_pagos for select to authenticated using (pode_ver('contas',empresa) or pode_ver('fluxo',empresa) or pode_ver('endiv',empresa));
drop policy if exists ler on public.vendas_diarias;
create policy ler on public.vendas_diarias for select to authenticated using (pode_ver('fluxo',empresa) or pode_ver('endiv',empresa));
