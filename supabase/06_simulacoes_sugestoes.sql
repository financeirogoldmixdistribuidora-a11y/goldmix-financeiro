-- Simulações de compra (visíveis para todos que acessam o Fluxo de caixa da empresa)
create table if not exists public.simulacoes(
  id bigint generated always as identity primary key,
  descricao text not null, empresa text not null references public.empresas(codigo),
  valor_total numeric(14,2) not null check (valor_total > 0),
  entrada_valor numeric(14,2) not null default 0 check (entrada_valor >= 0), entrada_data date,
  parcelas int not null default 1 check (parcelas between 0 and 120), primeira_parcela date,
  observacao text, status text not null default 'Simulação' check (status in ('Simulação','Aprovada - lançar no Volpe','Lançada no Volpe','Descartada')),
  ativa boolean not null default true,
  criado_por uuid references auth.users(id) default auth.uid(), criado_em timestamptz not null default now(),
  atualizado_por uuid references auth.users(id) default auth.uid(), atualizado_em timestamptz not null default now());
alter table public.simulacoes enable row level security;
drop policy if exists ler on public.simulacoes; drop policy if exists gravar on public.simulacoes;
create policy ler on public.simulacoes for select to authenticated using (pode_ver('fluxo', empresa));
create policy gravar on public.simulacoes for all to authenticated using (pode_editar('fluxo', empresa)) with check (pode_editar('fluxo', empresa));
grant select, insert, update, delete on public.simulacoes to authenticated;
grant all on public.simulacoes to service_role;

-- Sugestões de melhoria do sistema
create table if not exists public.sugestoes(
  id bigint generated always as identity primary key,
  texto text not null check (length(texto) between 3 and 4000), pagina text,
  status text not null default 'Nova' check (status in ('Nova','Em andamento','Feita','Não será feita')),
  resposta text, criado_por uuid references auth.users(id) default auth.uid(), criado_em timestamptz not null default now(),
  respondido_por uuid references auth.users(id), respondido_em timestamptz);
alter table public.sugestoes enable row level security;
drop policy if exists ler on public.sugestoes; drop policy if exists criar on public.sugestoes; drop policy if exists admin on public.sugestoes;
create policy ler on public.sugestoes for select to authenticated using (criado_por = auth.uid() or eh_admin());
create policy criar on public.sugestoes for insert to authenticated with check (criado_por = auth.uid() and status = 'Nova' and resposta is null);
create policy admin on public.sugestoes for update to authenticated using (eh_admin()) with check (eh_admin());
create policy apagar on public.sugestoes for delete to authenticated using (eh_admin());
grant select, insert, update, delete on public.sugestoes to authenticated;
grant all on public.sugestoes to service_role;
