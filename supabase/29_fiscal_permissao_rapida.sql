-- 29 · Fiscal mais rápido para operadoras e financeiro (não administradores): "statement timeout" ao abrir a página.
-- Causa: a permissão era conferida pedido por pedido (milhares de vezes). Agora o banco calcula UMA vez por consulta
-- quais unidades a pessoa vê e só compara a unidade de cada pedido com essa lista. As regras de quem vê o quê não mudam.
-- Rodar inteiro no SQL Editor do Supabase (depois do 28). Pode rodar de novo.

-- unidades (empresas) cuja fila fiscal a pessoa vê: módulo fiscal ou operadora de um local daquela empresa
create or replace function public.fiscal_empresas_visiveis() returns text[] language sql stable security definer set search_path=public as $$
  select coalesce(array_agg(e.codigo), '{}') from empresas e where ve_fiscal(e.codigo) $$;
grant execute on function public.fiscal_empresas_visiveis() to authenticated;

drop policy if exists ler on public.fiscal_fila;
create policy ler on public.fiscal_fila for select to authenticated using (empresa in (select unnest(fiscal_empresas_visiveis())));
drop policy if exists ler on public.fiscal_marcas;
create policy ler on public.fiscal_marcas for select to authenticated using (empresa in (select unnest(fiscal_empresas_visiveis())));
drop policy if exists ler on public.fiscal_eventos;
create policy ler on public.fiscal_eventos for select to authenticated using (empresa in (select unnest(fiscal_empresas_visiveis())));
