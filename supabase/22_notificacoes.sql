-- 22 · Notificações em tempo real (aviso no canto da tela + som) para OS, sangrias e suprimentos.
-- Liga o "tempo real" do Supabase nessas tabelas. Cada pessoa só recebe o que já pode ver (as mesmas regras de leitura).
do $$ begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then create publication supabase_realtime; end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'os') then
    alter publication supabase_realtime add table public.os; end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'caixa_mov') then
    alter publication supabase_realtime add table public.caixa_mov; end if;
end $$;
