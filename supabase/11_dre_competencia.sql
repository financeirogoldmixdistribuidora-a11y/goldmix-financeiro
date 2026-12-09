-- 11 · DRE por competência (data de emissão) + vendas com custo (CMV)
alter table public.titulos_pagar add column if not exists emissao date;
alter table public.titulos_pagos add column if not exists emissao date;
create index if not exists titulos_pagos_emissao on public.titulos_pagos(emissao, empresa);

create or replace function public.substituir_titulos(p jsonb) returns integer language plpgsql security definer set search_path=public as $$
declare n integer;
begin
  delete from titulos_pagar where true;
  insert into titulos_pagar(volpe_id,vencimento,emissao,empresa,seg_pai,segmento,seg_cod,tipo_doc,fornecedor,referencia,centro_custo,valor,moeda,valor_moeda,observacao)
  select volpe_id,vencimento,emissao,empresa,seg_pai,segmento,seg_cod,tipo_doc,fornecedor,referencia,centro_custo,valor,moeda,valor_moeda,observacao
  from jsonb_to_recordset(p) as x(volpe_id int, vencimento date, emissao date, empresa text, seg_pai text, segmento text, seg_cod text, tipo_doc text, fornecedor text,
       referencia text, centro_custo text, valor numeric, moeda text, valor_moeda numeric, observacao text);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.substituir_titulos(jsonb) from public, anon, authenticated;
grant execute on function public.substituir_titulos(jsonb) to service_role;

-- vendas por dia para a DRE: empresa ajustada (venda direta/galpão/devolução do LAB contam para Fortaleza),
-- garantia saída separada, CMV = custo médio × quantidade (fora de Fortaleza: custo médio de Fortaleza do mesmo produto)
create table if not exists public.vendas_dre(
  data date not null, empresa text not null references public.empresas(codigo), garantia boolean not null default false,
  valor numeric(14,2) not null default 0, cmv numeric(14,2) not null default 0, cmv_estimado boolean not null default false,
  sincronizado_em timestamptz not null default now(), primary key(data, empresa, garantia));
alter table public.vendas_dre enable row level security;
drop policy if exists ler on public.vendas_dre;
create policy ler on public.vendas_dre for select to authenticated using (pode_ver('dre',empresa) or pode_ver('fechamento',empresa));
grant select on public.vendas_dre to authenticated;
grant all on public.vendas_dre to service_role;

-- DRE lê também os títulos em aberto (competência)
drop policy if exists ler on public.titulos_pagar;
create policy ler on public.titulos_pagar for select to authenticated
  using (pode_ver('pagamentos',empresa) or pode_ver('fluxo',empresa) or pode_ver('contas',empresa) or pode_ver('endiv',empresa) or pode_ver('dre',empresa));
