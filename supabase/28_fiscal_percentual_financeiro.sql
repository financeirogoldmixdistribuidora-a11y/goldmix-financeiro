-- 28 · Faturamento % (clientes 40%) só para o financeiro: operadora de caixa não lê a lista nem vê o percentual na fila.
-- (a fila continua funcionando para ela; o percentual simplesmente vem vazio)
-- Rodar no SQL Editor do Supabase (depois do 27). Pode rodar de novo.
drop policy if exists ler on public.fiscal_percentual;
create policy ler on public.fiscal_percentual for select to authenticated using ((select tem_modulo('fiscal')));
