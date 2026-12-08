-- ===== Goldmix Financeiro: estrutura e permissões =====
create table if not exists public.empresas(
  codigo text primary key, nome text not null, cod_volpe text);
insert into public.empresas values
 ('FOR','GOLDMIX FORTALEZA','1'),('BEL','GOLDMIX BELEM','3'),('NAT','GOLDMIX NATAL','5'),('LAB','LAB NEXT','7')
 on conflict (codigo) do nothing;

create table if not exists public.modulos(codigo text primary key, nome text not null);
insert into public.modulos values ('pagamentos','Pagamentos do dia'),('fluxo','Fluxo de caixa')
 on conflict (codigo) do nothing;

-- quem usa o sistema
create table if not exists public.usuarios(
  id uuid primary key references auth.users(id) on delete cascade,
  nome text not null, email text not null,
  admin boolean not null default false, ativo boolean not null default true,
  criado_em timestamptz not null default now());

-- o que cada pessoa pode ver/editar: por módulo e por empresa
create table if not exists public.permissoes(
  usuario_id uuid references public.usuarios(id) on delete cascade,
  modulo text references public.modulos(codigo),
  empresa text references public.empresas(codigo),
  pode_editar boolean not null default false,
  primary key(usuario_id,modulo,empresa));

-- funções de checagem (usadas nas regras)
create or replace function public.eh_admin() returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from usuarios where id=auth.uid() and admin and ativo) $$;
create or replace function public.pode_ver(p_modulo text, p_empresa text) returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id=p.usuario_id
    where p.usuario_id=auth.uid() and u.ativo and p.modulo=p_modulo and p.empresa=p_empresa) $$;
create or replace function public.pode_editar(p_modulo text, p_empresa text) returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id=p.usuario_id
    where p.usuario_id=auth.uid() and u.ativo and p.modulo=p_modulo and p.empresa=p_empresa and p.pode_editar) $$;

-- ===== dados vindos do Volpe (só a sincronização grava) =====
create table if not exists public.titulos_pagar(
  id bigint generated always as identity primary key,
  volpe_id int not null, vencimento date not null, empresa text not null references public.empresas(codigo),
  seg_pai text, segmento text, tipo_doc text, fornecedor text, referencia text,
  centro_custo text, valor numeric(14,2) not null, moeda text, observacao text,
  sincronizado_em timestamptz not null default now());
create index if not exists titulos_pagar_venc on public.titulos_pagar(vencimento, empresa);

create table if not exists public.caixas_internos(
  empresa text primary key references public.empresas(codigo), conta text, saldo numeric(14,2) not null default 0,
  ultimo_movimento date, sincronizado_em timestamptz not null default now());

create table if not exists public.sincronizacoes(
  id bigint generated always as identity primary key, tabela text, linhas int, ok boolean, mensagem text,
  em timestamptz not null default now());

-- ===== dados digitados pela equipe =====
create table if not exists public.saldos_bancarios(
  empresa text references public.empresas(codigo), banco text, saldo numeric(14,2) not null default 0,
  atualizado_por uuid references auth.users(id), atualizado_em timestamptz not null default now(),
  primary key(empresa,banco));
create table if not exists public.limites(
  empresa text primary key references public.empresas(codigo), valor numeric(14,2) not null default 0,
  atualizado_por uuid references auth.users(id), atualizado_em timestamptz not null default now());
create table if not exists public.transferencias(
  id bigint generated always as identity primary key, lote date not null,
  de_empresa text references public.empresas(codigo), de_banco text,
  para_empresa text references public.empresas(codigo), para_banco text,
  valor numeric(14,2) not null check (valor>0), observacao text,
  feito_por uuid references auth.users(id) default auth.uid(), feito_em timestamptz not null default now());
create table if not exists public.aprovacoes(
  lote date, area text, status text not null default 'Pendente' check (status in ('Pendente','Aprovado','Parcial')),
  observacao text, atualizado_por uuid references auth.users(id) default auth.uid(), atualizado_em timestamptz not null default now(),
  primary key(lote,area));

-- ===== travas (RLS) =====
alter table public.empresas enable row level security;
alter table public.modulos enable row level security;
alter table public.usuarios enable row level security;
alter table public.permissoes enable row level security;
alter table public.titulos_pagar enable row level security;
alter table public.caixas_internos enable row level security;
alter table public.sincronizacoes enable row level security;
alter table public.saldos_bancarios enable row level security;
alter table public.limites enable row level security;
alter table public.transferencias enable row level security;
alter table public.aprovacoes enable row level security;

do $$ declare r record; begin
  for r in select schemaname,tablename,policyname from pg_policies where schemaname='public' loop
    execute format('drop policy %I on %I.%I',r.policyname,r.schemaname,r.tablename); end loop; end $$;

create policy ler on public.empresas for select to authenticated using (true);
create policy ler on public.modulos for select to authenticated using (true);
create policy ler on public.usuarios for select to authenticated using (id=auth.uid() or eh_admin());
create policy admin on public.usuarios for all to authenticated using (eh_admin()) with check (eh_admin());
create policy ler on public.permissoes for select to authenticated using (usuario_id=auth.uid() or eh_admin());
create policy admin on public.permissoes for all to authenticated using (eh_admin()) with check (eh_admin());

create policy ler on public.titulos_pagar for select to authenticated using (pode_ver('pagamentos',empresa) or pode_ver('fluxo',empresa));
create policy ler on public.caixas_internos for select to authenticated using (pode_ver('pagamentos',empresa) or pode_ver('fluxo',empresa));
create policy ler on public.sincronizacoes for select to authenticated using (true);

create policy ler on public.saldos_bancarios for select to authenticated using (pode_ver('pagamentos',empresa) or pode_ver('fluxo',empresa));
create policy gravar on public.saldos_bancarios for all to authenticated using (pode_editar('pagamentos',empresa)) with check (pode_editar('pagamentos',empresa));
create policy ler on public.limites for select to authenticated using (pode_ver('pagamentos',empresa) or pode_ver('fluxo',empresa));
create policy gravar on public.limites for all to authenticated using (eh_admin()) with check (eh_admin());
create policy ler on public.transferencias for select to authenticated using (pode_ver('pagamentos',de_empresa) or pode_ver('pagamentos',para_empresa));
create policy gravar on public.transferencias for insert to authenticated with check (pode_editar('pagamentos',de_empresa) and pode_editar('pagamentos',para_empresa));
create policy apagar on public.transferencias for delete to authenticated using (eh_admin());
create policy ler on public.aprovacoes for select to authenticated using (exists(select 1 from permissoes where usuario_id=auth.uid() and modulo='pagamentos') or eh_admin());
create policy gravar on public.aprovacoes for all to authenticated using (eh_admin() or exists(select 1 from permissoes where usuario_id=auth.uid() and modulo='pagamentos' and pode_editar)) with check (eh_admin() or exists(select 1 from permissoes where usuario_id=auth.uid() and modulo='pagamentos' and pode_editar));

-- acesso pela API só para quem está logado (anônimo não vê nada)
revoke all on all tables in schema public from anon;
grant usage on schema public to authenticated;
grant select on all tables in schema public to authenticated;
grant insert,update,delete on public.saldos_bancarios,public.limites,public.transferencias,public.aprovacoes,public.usuarios,public.permissoes to authenticated;
grant all on all tables in schema public to service_role;
grant execute on function public.eh_admin(),public.pode_ver(text,text),public.pode_editar(text,text) to authenticated;
