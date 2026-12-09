-- 16 · Comentários dos diretores sobre títulos (o financeiro executa e marca) + excluir transferência
insert into public.modulos values ('comentarios','Comentários') on conflict (codigo) do nothing;
create table if not exists public.comentarios(
  id bigint generated always as identity primary key,
  modulo text not null, empresa text not null references public.empresas(codigo), volpe_id int, resumo text,
  texto text not null check (length(texto) between 1 and 2000),
  criado_por uuid not null default auth.uid() references auth.users(id), criado_em timestamptz not null default now(),
  status text not null default 'aberto' check (status in ('aberto','executado')),
  resposta text, executado_por uuid references auth.users(id), executado_em timestamptz);
create index if not exists comentarios_volpe on public.comentarios(volpe_id);
alter table public.comentarios enable row level security;
drop policy if exists ler on public.comentarios;
create policy ler on public.comentarios for select to authenticated using (eh_admin() or pode_ver(modulo, empresa) or criado_por = auth.uid());
drop policy if exists criar on public.comentarios;
create policy criar on public.comentarios for insert to authenticated with check (criado_por = auth.uid() and status = 'aberto' and (eh_admin() or pode_ver(modulo, empresa)));
drop policy if exists executar on public.comentarios;
create policy executar on public.comentarios for update to authenticated using (eh_admin() or pode_editar(modulo, empresa) or (tem_modulo('comentarios') and pode_ver(modulo, empresa)))
  with check (eh_admin() or pode_editar(modulo, empresa) or (tem_modulo('comentarios') and pode_ver(modulo, empresa)));
drop policy if exists apagar on public.comentarios;
create policy apagar on public.comentarios for delete to authenticated using (eh_admin() or criado_por = auth.uid());
grant select, insert, update, delete on public.comentarios to authenticated;
grant all on public.comentarios to service_role;

-- transferências: quem registrou (ou quem pode lançar nas duas empresas) pode excluir
drop policy if exists apagar on public.transferencias;
create policy apagar on public.transferencias for delete to authenticated
  using (eh_admin() or feito_por = auth.uid() or (pode_editar('pagamentos', de_empresa) and pode_editar('pagamentos', para_empresa)));
grant delete on public.transferencias to authenticated;
