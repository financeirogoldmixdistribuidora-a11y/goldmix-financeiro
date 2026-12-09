-- 14 · Fechamento (Caixa × DRE) lê também os títulos em aberto
drop policy if exists ler on public.titulos_pagar;
create policy ler on public.titulos_pagar for select to authenticated
  using (pode_ver('pagamentos',empresa) or pode_ver('fluxo',empresa) or pode_ver('contas',empresa) or pode_ver('endiv',empresa) or pode_ver('dre',empresa) or pode_ver('fechamento',empresa));
