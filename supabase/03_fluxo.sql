alter table public.titulos_pagar add column if not exists valor_moeda numeric(14,2);
create table if not exists public.vendas_diarias(
  data date not null, empresa text not null references public.empresas(codigo), valor numeric(14,2) not null default 0,
  sincronizado_em timestamptz not null default now(), primary key(data, empresa));
alter table public.vendas_diarias enable row level security;
drop policy if exists ler on public.vendas_diarias;
create policy ler on public.vendas_diarias for select to authenticated using (pode_ver('fluxo',empresa));
-- títulos e saldos também visíveis para quem tem só o Fluxo de caixa (já previsto nas regras de leitura)
grant select on public.vendas_diarias to authenticated;
grant all on public.vendas_diarias to service_role;
