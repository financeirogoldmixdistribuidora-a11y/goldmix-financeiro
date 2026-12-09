-- 15 · Laboratório (Next Lab): pedidos para as páginas Atendimento e Cobrança
insert into public.modulos values ('atendimento','Atendimento (laboratório)'), ('cobranca','Cobrança (laboratório)') on conflict (codigo) do nothing;

create table if not exists public.pedidos_lab(
  nr bigint primary key, empresa text not null references public.empresas(codigo), tipo int, cliente int, otica text, os_otica text,
  paciente text, medico text, dt_pedido date, entrada timestamp, prazo date, caixa text, cor_caixa text, valor numeric(14,2),
  pgto text, etapa text, local text, status text, entregue_em timestamp, sit_prazo text, etapa_op text,
  atend boolean not null default false, cobr boolean not null default false, sincronizado_em timestamptz not null default now());
create index if not exists pedidos_lab_data on public.pedidos_lab(dt_pedido);
create index if not exists pedidos_lab_cli on public.pedidos_lab(cliente);
alter table public.pedidos_lab enable row level security;
drop policy if exists ler on public.pedidos_lab;
create policy ler on public.pedidos_lab for select to authenticated
  using ((atend and pode_ver('atendimento',empresa)) or (cobr and pode_ver('cobranca',empresa)));
grant select on public.pedidos_lab to authenticated; grant all on public.pedidos_lab to service_role;

create table if not exists public.pedidos_lab_itens(
  item bigint primary key, nr bigint not null, produto text, qtd numeric(12,3), unit numeric(14,4), total numeric(14,2),
  sincronizado_em timestamptz not null default now());
create index if not exists pedidos_lab_itens_nr on public.pedidos_lab_itens(nr);
alter table public.pedidos_lab_itens enable row level security;
drop policy if exists ler on public.pedidos_lab_itens;
create policy ler on public.pedidos_lab_itens for select to authenticated using (exists (select 1 from public.pedidos_lab p where p.nr = pedidos_lab_itens.nr));
grant select on public.pedidos_lab_itens to authenticated; grant all on public.pedidos_lab_itens to service_role;
