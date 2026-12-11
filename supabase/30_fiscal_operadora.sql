-- 30 · Operadora de caixa não vê o Faturamento % nem altera as listas, mesmo tendo o módulo Fiscal ou outros módulos.
-- "Operadora" = tem papel de operadora ativo em alguma loja (Ordens de Serviço). Administradora vê tudo.
-- Rodar inteiro no SQL Editor do Supabase (depois do 29). Pode rodar de novo.

create or replace function public.eh_operadora() returns boolean language sql stable security definer set search_path=public as $$
  select not eh_admin() and exists(select 1 from os_locais l where l.ativo and tem_papel('operadora', l.codigo)) $$;
-- financeiro do fiscal = administradora ou módulo Fiscal sem ser operadora
create or replace function public.financeiro_fiscal() returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or (tem_modulo('fiscal') and not eh_operadora()) $$;
grant execute on function public.eh_operadora(), public.financeiro_fiscal() to authenticated;

drop policy if exists ler on public.fiscal_percentual;
create policy ler on public.fiscal_percentual for select to authenticated using ((select financeiro_fiscal()));

create or replace function public.edita_listas_fiscal() returns boolean language sql stable security definer set search_path=public as $$
  select ver_como() is null and (eh_admin() or (not eh_operadora() and exists(select 1 from permissoes p join usuarios u on u.id = p.usuario_id
    where p.usuario_id = auth.uid() and u.ativo and p.modulo = 'fiscal' and p.pode_editar))) $$;
