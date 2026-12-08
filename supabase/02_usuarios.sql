alter table public.usuarios add column if not exists trocar_senha boolean not null default true;
create or replace function public.senha_trocada() returns void language sql security definer set search_path=public as $$
  update usuarios set trocar_senha=false where id=auth.uid() $$;
grant execute on function public.senha_trocada() to authenticated;
-- leitura da tabela de lotes de aprovação/ transferências por qualquer um com pagamentos
-- nomes de quem lançou (para mostrar "atualizado por"), sem expor e-mails/permissões
create or replace function public.nomes_usuarios() returns table(id uuid, nome text) language sql stable security definer set search_path=public as $$
  select id, nome from usuarios where auth.uid() is not null $$;
revoke execute on function public.nomes_usuarios() from anon, public;
grant execute on function public.nomes_usuarios() to authenticated;
