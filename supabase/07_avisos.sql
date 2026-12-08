-- Avisos da projeção (Fluxo de caixa)
create or replace function public.edita_fluxo() returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id=p.usuario_id where p.usuario_id=auth.uid() and u.ativo and p.modulo='fluxo' and p.pode_editar) $$;
create or replace function public.ve_fluxo() returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id=p.usuario_id where p.usuario_id=auth.uid() and u.ativo and p.modulo='fluxo') $$;
grant execute on function public.edita_fluxo(), public.ve_fluxo() to authenticated;
create table if not exists public.avisos(
  id bigint generated always as identity primary key,
  texto text not null check (length(texto) between 3 and 1000),
  inicio date, fim date, ativo boolean not null default true,
  criado_por uuid references auth.users(id) default auth.uid(), criado_em timestamptz not null default now(),
  atualizado_por uuid references auth.users(id) default auth.uid(), atualizado_em timestamptz not null default now());
alter table public.avisos enable row level security;
drop policy if exists ler on public.avisos; drop policy if exists gravar on public.avisos;
create policy ler on public.avisos for select to authenticated using (ve_fluxo());
create policy gravar on public.avisos for all to authenticated using (edita_fluxo()) with check (edita_fluxo());
grant select, insert, update, delete on public.avisos to authenticated;
grant all on public.avisos to service_role;
-- a estimativa de despesas usa os pagos: quem vê o Fluxo também lê os pagos da empresa
drop policy if exists ler on public.titulos_pagos;
create policy ler on public.titulos_pagos for select to authenticated using (pode_ver('contas',empresa) or pode_ver('fluxo',empresa));
