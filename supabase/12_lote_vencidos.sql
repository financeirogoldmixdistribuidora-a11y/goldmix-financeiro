-- 12 · Vencidos escolhidos para pagar no lote (compartilhado entre a equipe)
create table if not exists public.lote_vencidos(
  lote text not null, volpe_id int not null, empresa text not null references public.empresas(codigo),
  marcado_por uuid default auth.uid(), marcado_em timestamptz not null default now(), primary key(lote, volpe_id));
alter table public.lote_vencidos enable row level security;
drop policy if exists ler on public.lote_vencidos;
create policy ler on public.lote_vencidos for select to authenticated using (pode_ver('pagamentos',empresa));
drop policy if exists gravar on public.lote_vencidos;
create policy gravar on public.lote_vencidos for insert to authenticated with check (pode_editar('pagamentos',empresa));
drop policy if exists apagar on public.lote_vencidos;
create policy apagar on public.lote_vencidos for delete to authenticated using (pode_editar('pagamentos',empresa));
grant select, insert, delete on public.lote_vencidos to authenticated;
grant all on public.lote_vencidos to service_role;
