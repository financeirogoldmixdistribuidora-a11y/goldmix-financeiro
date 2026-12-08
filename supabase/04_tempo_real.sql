-- troca dos títulos numa única transação (sem janela vazia); só a sincronização (service_role) pode chamar
create or replace function public.substituir_titulos(p jsonb) returns integer language plpgsql security definer set search_path=public as $$
declare n integer;
begin
  delete from titulos_pagar where true;
  insert into titulos_pagar(volpe_id,vencimento,empresa,seg_pai,segmento,tipo_doc,fornecedor,referencia,centro_custo,valor,moeda,valor_moeda,observacao)
  select volpe_id,vencimento,empresa,seg_pai,segmento,tipo_doc,fornecedor,referencia,centro_custo,valor,moeda,valor_moeda,observacao
  from jsonb_to_recordset(p) as x(volpe_id int, vencimento date, empresa text, seg_pai text, segmento text, tipo_doc text, fornecedor text,
       referencia text, centro_custo text, valor numeric, moeda text, valor_moeda numeric, observacao text);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.substituir_titulos(jsonb) from public, anon, authenticated;
grant execute on function public.substituir_titulos(jsonb) to service_role;

-- "batimento" da sincronização: quando verificou e quando algo mudou
create table if not exists public.sincronizacao_status(
  id int primary key default 1 check (id = 1), verificado_em timestamptz, alterado_em timestamptz);
insert into public.sincronizacao_status(id) values (1) on conflict do nothing;
alter table public.sincronizacao_status enable row level security;
drop policy if exists ler on public.sincronizacao_status;
create policy ler on public.sincronizacao_status for select to authenticated using (true);
grant select on public.sincronizacao_status to authenticated;
grant all on public.sincronizacao_status to service_role;
