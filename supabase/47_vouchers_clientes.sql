-- 47 · Contas a receber: vouchers (créditos) dos clientes — vd_creditos do Volpe ainda não usados (sem baixa)
-- Rodar inteiro no SQL Editor do Supabase (depois do 45). Pode rodar de novo.
create table if not exists public.receber_vouchers(
  id int primary key,                 -- pk_id do vd_creditos
  cliente int not null,
  empresa text not null references public.empresas(codigo),
  loja text not null,
  valor numeric(14,2) not null default 0,
  data date, pedido int, obs text, origem text,   -- origem P = devolução de pedido (voucher automático)
  incluido_em timestamp, incluido_por int,
  sincronizado_em timestamptz not null default now());
create index if not exists receber_vouchers_cli on public.receber_vouchers(cliente);
alter table public.receber_vouchers enable row level security;
drop policy if exists ler on public.receber_vouchers;
create policy ler on public.receber_vouchers for select to authenticated using (pode_ver('receber', empresa));
grant select on public.receber_vouchers to authenticated; grant all on public.receber_vouchers to service_role;
