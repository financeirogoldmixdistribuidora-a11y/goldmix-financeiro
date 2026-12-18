-- 66 · Caixa e prestação de contas: gerente vê só a própria loja (pelo papel de gerente);
--      ver os caixas/cofres das outras lojas pelo módulo só vale para administradores e setor Financeiro/Diretoria.
-- Precisa do SQL 65 (função eh_fin_dir). Pode rodar de novo.
create or replace function public.ve_caixa(p_local text, p_operadora uuid) returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or p_operadora = uid_efetivo() or tem_papel('gerente', p_local)
      or (eh_fin_dir() and pode_ver('caixa', os_empresa_de(p_local))) $$;
create or replace function public.ve_cofre(p_cofre text) returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or tem_papel('gerente', p_cofre)
      or (eh_fin_dir() and pode_ver('prestacao', os_empresa_de(p_cofre))) $$;
