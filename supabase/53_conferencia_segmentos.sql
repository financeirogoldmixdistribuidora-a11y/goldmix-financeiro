-- 53 · Segmentos · Conferência dos lançamentos: quem tem o módulo "segmentos" lê os títulos a pagar (pendentes e pagos)
--      das unidades liberadas, para a tabela dinâmica por segmento e os alertas de lançamento errado.
-- Rodar inteiro no SQL Editor do Supabase (depois do 52). Pode rodar de novo.
drop policy if exists ler on public.titulos_pagar;
create policy ler on public.titulos_pagar for select to authenticated
  using (pode_ver('pagamentos',empresa) or pode_ver('fluxo',empresa) or pode_ver('contas',empresa) or pode_ver('endiv',empresa) or pode_ver('dre',empresa) or pode_ver('fechamento',empresa) or pode_ver('segmentos',empresa));
drop policy if exists ler on public.titulos_pagos;
create policy ler on public.titulos_pagos for select to authenticated
  using (pode_ver('contas',empresa) or pode_ver('fluxo',empresa) or pode_ver('endiv',empresa) or pode_ver('fechamento',empresa) or pode_ver('dre',empresa) or pode_ver('segmentos',empresa));
