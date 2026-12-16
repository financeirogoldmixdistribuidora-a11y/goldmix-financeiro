-- 42 · Fiscal · Apuração de impostos (substitui a página FISCAL do BI Alfa e o relatório "Fiscal")
--   • fiscal_apuracao    → por mês e empresa do Volpe: vendas, faturado (NF/cupom), débito de ICMS e crédito de importação (sincronização)
--   • fiscal_compras_nf  → NF-e de compra de lentes (crédito de ICMS das compras nacionais), da planilha do Google (sincronização)
--   • fiscal_parametros  → alíquotas de PIS/COFINS e ajuste da base, com vigência (editados na própria página)
--   • fiscal_config      → endereços CSV da planilha de compras (só administradora e servidor)
-- Módulo próprio "fiscal_apuracao" — separado da Emissão de NF e cupom: operadoras de caixa NÃO veem.
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo sem estragar nada.

insert into public.modulos values ('fiscal_apuracao','Fiscal · Apuração de impostos') on conflict (codigo) do nothing;

-- ============ dados do Volpe ============
create table if not exists public.fiscal_apuracao(
  mes date not null,                         -- 1º dia do mês
  loja text not null,                        -- código da empresa no Volpe (1 Fortaleza, 2 GOLDFOR, 3 Belém, 4 GOLDBEL, 5 Natal, 6 Galpão, 7 LAB)
  empresa text not null references public.empresas(codigo),  -- empresa de permissão (FOR/BEL/NAT/LAB)
  vendas numeric(14,2) not null default 0,             -- VW_CMV sem transferência entre unidades (tipo 24)
  vendas_transf numeric(14,2) not null default 0,      -- só a transferência entre unidades (o Alfa somava junto)
  fat_nf numeric(14,2) not null default 0, fat_cupom numeric(14,2) not null default 0,
  qt_nf int not null default 0, qt_cupom int not null default 0,
  debito_icms numeric(14,2) not null default 0, credito_importacao numeric(14,2) not null default 0,
  sincronizado_em timestamptz not null default now(),
  primary key (mes, loja));
alter table public.fiscal_apuracao enable row level security;
drop policy if exists ler on public.fiscal_apuracao;
create policy ler on public.fiscal_apuracao for select to authenticated using (pode_ver('fiscal_apuracao', empresa));
grant select on public.fiscal_apuracao to authenticated; grant all on public.fiscal_apuracao to service_role;

create table if not exists public.fiscal_compras_nf(
  chave text primary key,                    -- chave de acesso da NF-e
  numero text, emissao date,
  cnpj_emitente text, emitente text, cnpj_destinatario text,
  loja text, empresa text references public.empresas(codigo),  -- sem empresa = destinatário não encontrado no cabeçalho
  valor_lentes numeric(14,2) not null default 0, base_icms numeric(14,2) not null default 0,
  credito_icms numeric(14,2) not null default 0,
  itens int not null default 0, itens_sem_icms int not null default 0,  -- item com ICMS em branco no XML
  sincronizado_em timestamptz not null default now());
create index if not exists fiscal_compras_nf_emissao on public.fiscal_compras_nf(emissao);
alter table public.fiscal_compras_nf enable row level security;
drop policy if exists ler on public.fiscal_compras_nf;
create policy ler on public.fiscal_compras_nf for select to authenticated
  using (case when empresa is null then tem_modulo('fiscal_apuracao') else pode_ver('fiscal_apuracao', empresa) end);
grant select on public.fiscal_compras_nf to authenticated; grant all on public.fiscal_compras_nf to service_role;

-- ============ parâmetros (página) ============
-- quem altera: administradora ou quem pode editar o módulo em alguma empresa (nunca no "Ver como")
create or replace function public.edita_fiscal_apuracao() returns boolean language sql stable security definer set search_path=public as $$
  select ver_como() is null and (eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id = p.usuario_id
    where p.usuario_id = auth.uid() and u.ativo and p.modulo = 'fiscal_apuracao' and p.pode_editar)) $$;
grant execute on function public.edita_fiscal_apuracao() to authenticated;

create table if not exists public.fiscal_parametros(
  id bigint generated always as identity primary key,
  item text not null check (item in ('PIS','COFINS','AJUSTE_BASE')),  -- PIS/COFINS em %; AJUSTE_BASE em R$ por mês
  valor numeric(14,4) not null,
  inicio date not null, fim date,
  obs text,
  alterado_por uuid default auth.uid(), alterado_em timestamptz not null default now());
alter table public.fiscal_parametros enable row level security;
drop policy if exists ler on public.fiscal_parametros;
create policy ler on public.fiscal_parametros for select to authenticated using (tem_modulo('fiscal_apuracao'));
drop policy if exists gravar on public.fiscal_parametros;
create policy gravar on public.fiscal_parametros for all to authenticated using (edita_fiscal_apuracao()) with check (edita_fiscal_apuracao());
grant select, insert, update, delete on public.fiscal_parametros to authenticated; grant all on public.fiscal_parametros to service_role;
-- valores da planilha dParametrosFiscais e da medida "Base PIS COFINS" do Alfa (só na primeira vez)
insert into public.fiscal_parametros(item, valor, inicio, obs)
select * from (values
  ('PIS', 0.65, date '2000-01-01', 'Lucro Presumido (planilha do Alfa)'),
  ('COFINS', 3.00, date '2000-01-01', 'Lucro Presumido (planilha do Alfa)'),
  ('AJUSTE_BASE', 300000, date '2000-01-01', 'Valor fixo somado às vendas na base do PIS/COFINS no Alfa – confirmar')) v(item, valor, inicio, obs)
where not exists (select 1 from public.fiscal_parametros);

-- ============ endereços da planilha de compras (não ficam no código) ============
create table if not exists public.fiscal_config(chave text primary key, valor text not null);
alter table public.fiscal_config enable row level security;
drop policy if exists adm on public.fiscal_config;
create policy adm on public.fiscal_config for all to authenticated using (eh_admin() and ver_como() is null) with check (eh_admin() and ver_como() is null);
grant select, insert, update, delete on public.fiscal_config to authenticated; grant all on public.fiscal_config to service_role;
