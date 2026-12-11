-- 25 · Fiscal mais rápido: a página dava "statement timeout" com a lista real (~2.500 clientes).
-- Causa: para cada pedido, o banco percorria a lista inteira e conferia a permissão de leitura em cada linha.
-- Agora: permissão das listas conferida uma vez só e as listas cruzadas com os pedidos de uma vez (por código e por nome).
-- Rodar inteiro no SQL Editor do Supabase (depois do 23). Pode rodar de novo.

-- permissão conferida uma vez por consulta, não uma vez por linha
drop policy if exists ler on public.fiscal_clientes;
create policy ler on public.fiscal_clientes for select to authenticated using ((select ve_listas_fiscal()));

-- o nome normalizado do cliente fica guardado na fila (para cruzar com a lista sem recalcular)
alter table public.fiscal_fila add column if not exists cliente_n text generated always as (nome_norm(cliente_nome)) stored;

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
    when b.dinheiro and not (b.pede_nf or b.faturada) then 'DINHEIRO'
    when not b.lab_ok then 'AGUARDAR_LAB'
    when b.pede_nf or b.faturada then 'EMITIR_NF'
    when b.lista_cupom or b.sem_ie then 'EMITIR_CUPOM'
    else 'EMITIR_NF' end as destino,
  m.status as marca, m.observacao as marca_obs, m.por as marca_por, m.em as marca_em
from base b
left join public.fiscal_marcas m on m.pk = b.pk;
grant select on public.fiscal_pedidos to authenticated;
