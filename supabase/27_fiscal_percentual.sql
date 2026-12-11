-- 27 · Fiscal: percentual de faturamento dos clientes (cadastro comercial do Volpe; em branco = 40%)
--   • fiscal_percentual → clientes que NÃO estão em 100% (vem da sincronização a cada 30 min)
--   • a fila mostra "NF 40%" (ou o percentual) nos pedidos desses clientes
-- Rodar inteiro no SQL Editor do Supabase (depois do 26). Pode rodar de novo.

create table if not exists public.fiscal_percentual(
  cliente int primary key, nome text, razao text, cnpj text, ie text,
  perc_cadastrado numeric(6,2), perc numeric(6,2) not null,
  alterado_em timestamp, ultimo_pedido date,
  sincronizado_em timestamptz not null default now());
alter table public.fiscal_percentual enable row level security;
drop policy if exists ler on public.fiscal_percentual;
create policy ler on public.fiscal_percentual for select to authenticated using ((select ve_listas_fiscal()));
grant select on public.fiscal_percentual to authenticated; grant all on public.fiscal_percentual to service_role;

drop view if exists public.fiscal_pedidos;
create view public.fiscal_pedidos with (security_invoker = true) as
with lst as (  -- cada cliente das listas, com o que vale para ele
  select cod_cliente, case when cod_cliente is null then nome_n end as nome_n,
         bool_or(tipo = 'pede_nf') pede_nf, bool_or(tipo = 'nf_faturada') faturada, bool_or(tipo = 'cupom') lista_cupom,
         string_agg(distinct motivo, ' · ') filter (where motivo is not null) motivo_lista,
         string_agg(distinct observacao, ' · ') filter (where observacao is not null) obs_lista
  from public.fiscal_clientes where ativo
  group by 1, 2),
base as (
  select f.*,
    coalesce(c.pede_nf, false) or coalesce(n.pede_nf, false) as pede_nf,
    coalesce(c.faturada, false) or coalesce(n.faturada, false) as faturada,
    coalesce(c.lista_cupom, false) or coalesce(n.lista_cupom, false) as lista_cupom,
    nullif(concat_ws(' · ', c.motivo_lista, n.motivo_lista), '') as motivo_lista,
    nullif(concat_ws(' · ', c.obs_lista, n.obs_lista), '') as obs_lista,
    (nullif(regexp_replace(coalesce(f.ie,''), '[^0-9A-Za-z]', '', 'g'), '') is null or upper(coalesce(f.ie,'')) like 'ISENT%') as sem_ie
  from public.fiscal_fila f
  left join lst c on c.cod_cliente is not null and c.cod_cliente = f.cliente
  left join lst n on n.cod_cliente is null and n.nome_n = f.cliente_n)
select b.pk, b.nr, b.dt_pedido, b.tipo, b.empresa, b.cliente, b.cliente_nome, b.razao, b.cnpj, b.ie, b.valor, b.recebido, b.dh_recebido,
  b.formas, b.dinheiro, b.lab_ok, b.etapa, b.nr_fiscal, b.cupom, b.dh_faturamento, b.sincronizado_em,
  b.pede_nf, b.faturada, b.lista_cupom, b.motivo_lista, b.obs_lista, b.sem_ie,
  case
    when b.nr_fiscal is not null then 'NF_EMITIDA'
    when b.cupom then 'CUPOM_EMITIDO'
    when not b.recebido and not b.faturada then 'AGUARDAR_CAIXA'
    when b.dinheiro then 'DINHEIRO'
    when not b.lab_ok then 'AGUARDAR_LAB'
    when b.pede_nf or b.faturada then 'EMITIR_NF'
    when b.lista_cupom or b.sem_ie then 'EMITIR_CUPOM'
    else 'EMITIR_NF' end as destino,
  m.status as marca, m.observacao as marca_obs, m.por as marca_por, m.em as marca_em,
  pc.perc as perc_fatura
from base b
left join public.fiscal_marcas m on m.pk = b.pk
left join public.fiscal_percentual pc on pc.cliente = b.cliente;
grant select on public.fiscal_pedidos to authenticated;
