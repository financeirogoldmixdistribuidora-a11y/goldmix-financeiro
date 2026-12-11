-- 23 · Fiscal: fila de emissão de NF e cupom (substitui a planilha "FISCAL" do Drive e a fila do BI Alfa)
--   • fiscal_fila      → pedidos do mês atual, copiados do Volpe pela sincronização (só fatos: recebido, dinheiro, LAB pronto, já emitido)
--   • fiscal_clientes  → listas cuidadas no sistema: clientes que vão para CUPOM (não querem NF, CNPJ/cadastro irregular…),
--                        clientes que PEDEM NF e clientes de NF FATURADA (emite sem esperar o pagamento no caixa)
--   • fiscal_marcas    → o que a operadora marcou em cada pedido (Feito, Pendente, Irregular, Sem cadastro, Fat. manual) + observação
--   • fiscal_pedidos   → visão pronta para a página: em qual lista cada pedido cai e por quê
-- Quem vê: módulo "fiscal" (financeiro, por empresa) ou operadora de caixa de um local daquela empresa (papéis das OS).
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo sem estragar nada.

insert into public.modulos values ('fiscal','Fiscal · Emissão de NF e cupom') on conflict (codigo) do nothing;

-- ============ permissões ============
-- vê a fila desta empresa: módulo fiscal ou operadora de um local desta empresa
create or replace function public.ve_fiscal(p_emp text) returns boolean language sql stable security definer set search_path=public as $$
  select pode_ver('fiscal', p_emp) or exists(select 1 from os_locais l where l.empresa = p_emp and l.ativo and tem_papel('operadora', l.codigo)) $$;
-- marca pedidos desta empresa (nunca no "Ver como")
create or replace function public.marca_fiscal(p_emp text) returns boolean language sql stable security definer set search_path=public as $$
  select ver_como() is null and (pode_editar('fiscal', p_emp) or exists(select 1 from os_locais l where l.empresa = p_emp and l.ativo and tem_papel('operadora', l.codigo))) $$;
-- vê as listas de clientes: quem tem o módulo ou é operadora em algum local
create or replace function public.ve_listas_fiscal() returns boolean language sql stable security definer set search_path=public as $$
  select tem_modulo('fiscal') or exists(select 1 from os_locais l where l.ativo and tem_papel('operadora', l.codigo)) $$;
-- altera as listas: administradora ou quem pode editar o módulo fiscal em alguma empresa
create or replace function public.edita_listas_fiscal() returns boolean language sql stable security definer set search_path=public as $$
  select ver_como() is null and (eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id = p.usuario_id
    where p.usuario_id = auth.uid() and u.ativo and p.modulo = 'fiscal' and p.pode_editar)) $$;
grant execute on function public.ve_fiscal(text), public.marca_fiscal(text), public.ve_listas_fiscal(), public.edita_listas_fiscal() to authenticated;

-- nome do cliente normalizado (igual ao BI: maiúsculas, sem espaços sobrando)
create or replace function public.nome_norm(t text) returns text language sql immutable as $$
  select nullif(upper(btrim(regexp_replace(coalesce(t,''), '\s+', ' ', 'g'))), '') $$;

-- ============ fila (vem do Volpe) ============
create table if not exists public.fiscal_fila(
  pk bigint primary key,                 -- PK_ID do pedido no Volpe
  nr bigint not null,                    -- nº do pedido (o que a operadora digita no Volpe/Vixen)
  dt_pedido date not null, tipo int,
  empresa text not null references public.empresas(codigo),
  cliente int, cliente_nome text, razao text, cnpj text, ie text,
  valor numeric(14,2) not null default 0,
  recebido boolean not null default false, dh_recebido timestamp,
  formas text, dinheiro boolean not null default false,
  lab_ok boolean not null default true, etapa text,
  nr_fiscal bigint, cupom boolean not null default false, dh_faturamento timestamp,
  sincronizado_em timestamptz not null default now());
create index if not exists fiscal_fila_emp_data on public.fiscal_fila(empresa, dt_pedido);
create index if not exists fiscal_fila_cli on public.fiscal_fila(cliente);
alter table public.fiscal_fila enable row level security;
drop policy if exists ler on public.fiscal_fila;
create policy ler on public.fiscal_fila for select to authenticated using (ve_fiscal(empresa));
grant select on public.fiscal_fila to authenticated; grant all on public.fiscal_fila to service_role;

-- ============ listas de clientes ============
-- tipo: cupom       → vai para a lista de cupom (não quer NF, CNPJ/cadastro com problema…)
--       pede_nf     → sempre NF (vale mais que a lista de cupom, a falta de inscrição estadual e o pagamento em dinheiro)
--       nf_faturada → sempre NF e não espera o pagamento no caixa (só espera o LAB terminar a produção)
-- Com código → vale para aquele código. Sem código → vale para o nome (igual ao BI antigo).
create table if not exists public.fiscal_clientes(
  id bigint generated always as identity primary key,
  tipo text not null check (tipo in ('cupom','pede_nf','nf_faturada')),
  cod_cliente int,
  nome text not null,
  nome_n text generated always as (nome_norm(nome)) stored,
  motivo text, observacao text,
  ativo boolean not null default true,
  criado_por uuid references auth.users(id) default auth.uid(), criado_em timestamptz not null default now(),
  alterado_por uuid references auth.users(id), alterado_em timestamptz);
create unique index if not exists fiscal_clientes_uni on public.fiscal_clientes(tipo, coalesce(cod_cliente, -1), nome_n);
create index if not exists fiscal_clientes_cod on public.fiscal_clientes(cod_cliente) where ativo;
create index if not exists fiscal_clientes_nome on public.fiscal_clientes(nome_n) where ativo and cod_cliente is null;
create or replace function public.fiscal_clientes_alterado() returns trigger language plpgsql as $$
begin new.alterado_por := auth.uid(); new.alterado_em := now(); return new; end $$;
drop trigger if exists alterado on public.fiscal_clientes;
create trigger alterado before update on public.fiscal_clientes for each row execute function public.fiscal_clientes_alterado();
alter table public.fiscal_clientes enable row level security;
drop policy if exists ler on public.fiscal_clientes;
drop policy if exists criar on public.fiscal_clientes;
drop policy if exists alterar on public.fiscal_clientes;
drop policy if exists apagar on public.fiscal_clientes;
create policy ler on public.fiscal_clientes for select to authenticated using (ve_listas_fiscal());
create policy criar on public.fiscal_clientes for insert to authenticated with check (edita_listas_fiscal());
create policy alterar on public.fiscal_clientes for update to authenticated using (edita_listas_fiscal()) with check (edita_listas_fiscal());
create policy apagar on public.fiscal_clientes for delete to authenticated using (edita_listas_fiscal());
grant select, insert, update, delete on public.fiscal_clientes to authenticated; grant all on public.fiscal_clientes to service_role;

-- ============ marcações da operadora ============
create table if not exists public.fiscal_marcas(
  pk bigint primary key,
  empresa text not null references public.empresas(codigo),
  status text not null check (status in ('feito','pendente','irregular','sem_cadastro','fat_manual')),
  observacao text,
  por uuid references auth.users(id), em timestamptz not null default now());
create table if not exists public.fiscal_eventos(
  id bigint generated always as identity primary key,
  pk bigint not null, empresa text not null, status text, observacao text,
  por uuid references auth.users(id), em timestamptz not null default now());
create index if not exists fiscal_eventos_pk on public.fiscal_eventos(pk);
alter table public.fiscal_marcas enable row level security;
alter table public.fiscal_eventos enable row level security;
drop policy if exists ler on public.fiscal_marcas;
drop policy if exists ler on public.fiscal_eventos;
create policy ler on public.fiscal_marcas for select to authenticated using (ve_fiscal(empresa));
create policy ler on public.fiscal_eventos for select to authenticated using (ve_fiscal(empresa));
grant select on public.fiscal_marcas, public.fiscal_eventos to authenticated;
grant all on public.fiscal_marcas, public.fiscal_eventos to service_role;

-- marcar / desmarcar (status vazio = tira a marcação). Gravação só por aqui.
create or replace function public.fiscal_marcar(p_pk bigint, p_status text, p_obs text default null) returns void
language plpgsql security definer set search_path=public as $$
declare v_emp text; v_st text := nullif(btrim(coalesce(p_status,'')), ''); v_obs text := nullif(btrim(coalesce(p_obs,'')), '');
begin
  select empresa into v_emp from fiscal_fila where pk = p_pk;
  if v_emp is null then raise exception 'Pedido não está na fila deste mês.'; end if;
  if not marca_fiscal(v_emp) then raise exception 'Você não tem permissão para marcar pedidos desta unidade.'; end if;
  if v_st is not null and v_st not in ('feito','pendente','irregular','sem_cadastro','fat_manual') then raise exception 'Marcação inválida.'; end if;
  if v_st is null and v_obs is null then
    delete from fiscal_marcas where pk = p_pk;
  else
    insert into fiscal_marcas(pk, empresa, status, observacao, por, em) values (p_pk, v_emp, coalesce(v_st, 'pendente'), v_obs, auth.uid(), now())
      on conflict (pk) do update set status = excluded.status, observacao = excluded.observacao, por = excluded.por, em = excluded.em;
  end if;
  insert into fiscal_eventos(pk, empresa, status, observacao, por) values (p_pk, v_emp, v_st, v_obs, auth.uid());
end $$;
revoke all on function public.fiscal_marcar(bigint, text, text) from public, anon;
grant execute on function public.fiscal_marcar(bigint, text, text) to authenticated;

-- ============ visão da página ============
-- destino (ordem das regras):
--   NF_EMITIDA / CUPOM_EMITIDO  → o Volpe/Vixen já registrou
--   AGUARDAR_CAIXA              → sem baixa no caixa e sem PIX integral (exceto clientes de NF faturada)
--   DINHEIRO                    → pago com dinheiro: não emitir (exceto clientes que pedem NF)
--   AGUARDAR_LAB                → LAB (empresa 7) antes da etapa final
--   EMITIR_NF                   → pede NF / NF faturada / cadastro regular
--   EMITIR_CUPOM                → lista de cupom ou sem inscrição estadual
create or replace view public.fiscal_pedidos with (security_invoker = true) as
select f.*, lst.pede_nf, lst.faturada, lst.lista_cupom, lst.motivo_lista, lst.obs_lista,
  (nullif(regexp_replace(coalesce(f.ie,''), '[^0-9A-Za-z]', '', 'g'), '') is null or upper(coalesce(f.ie,'')) like 'ISENT%') as sem_ie,
  case
    when f.nr_fiscal is not null then 'NF_EMITIDA'
    when f.cupom then 'CUPOM_EMITIDO'
    when not f.recebido and not lst.faturada then 'AGUARDAR_CAIXA'
    when f.dinheiro and not (lst.pede_nf or lst.faturada) then 'DINHEIRO'
    when not f.lab_ok then 'AGUARDAR_LAB'
    when lst.pede_nf or lst.faturada then 'EMITIR_NF'
    when lst.lista_cupom then 'EMITIR_CUPOM'
    when nullif(regexp_replace(coalesce(f.ie,''), '[^0-9A-Za-z]', '', 'g'), '') is null or upper(coalesce(f.ie,'')) like 'ISENT%' then 'EMITIR_CUPOM'
    else 'EMITIR_NF' end as destino,
  m.status as marca, m.observacao as marca_obs, m.por as marca_por, m.em as marca_em
from public.fiscal_fila f
cross join lateral (
  select coalesce(bool_or(c.tipo = 'pede_nf'), false) pede_nf,
         coalesce(bool_or(c.tipo = 'nf_faturada'), false) faturada,
         coalesce(bool_or(c.tipo = 'cupom'), false) lista_cupom,
         string_agg(distinct c.motivo, ' · ') filter (where c.motivo is not null) motivo_lista,
         string_agg(distinct c.observacao, ' · ') filter (where c.observacao is not null) obs_lista
  from public.fiscal_clientes c
  where c.ativo and ((c.cod_cliente is not null and c.cod_cliente = f.cliente) or (c.cod_cliente is null and c.nome_n = nome_norm(f.cliente_nome)))
) lst
left join public.fiscal_marcas m on m.pk = f.pk;
grant select on public.fiscal_pedidos to authenticated;

-- ============ tempo real: as operadoras veem as marcações umas das outras na hora ============
do $$ begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then create publication supabase_realtime; end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'fiscal_marcas') then
    alter publication supabase_realtime add table public.fiscal_marcas; end if;
end $$;
