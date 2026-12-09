-- 10 · DRE: módulo próprio (lê títulos pagos e vendas das unidades liberadas)
insert into public.modulos values ('dre','DRE') on conflict (codigo) do nothing;
drop policy if exists ler on public.titulos_pagos;
create policy ler on public.titulos_pagos for select to authenticated
  using (pode_ver('contas',empresa) or pode_ver('fluxo',empresa) or pode_ver('endiv',empresa) or pode_ver('fechamento',empresa) or pode_ver('dre',empresa));
drop policy if exists ler on public.vendas_diarias;
create policy ler on public.vendas_diarias for select to authenticated
  using (pode_ver('fluxo',empresa) or pode_ver('endiv',empresa) or pode_ver('fechamento',empresa) or pode_ver('dre',empresa));
