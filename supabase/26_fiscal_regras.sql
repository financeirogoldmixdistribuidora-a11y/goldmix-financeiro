-- 26 · Fiscal: regras ajustadas (11/12/2026)
--   • Dinheiro: pedido com QUALQUER parte paga em dinheiro não recebe NF nem cupom — sem exceção (nem "pede NF", nem "NF faturada").
--   • Marcar "Irregular": o cliente entra na lista de CUPOM na hora (motivo "Marcado irregular") e o pedido passa para "Emitir cupom".
--     Para desfazer, desative ou apague o cliente na aba Listas de clientes.
-- Rodar inteiro no SQL Editor do Supabase (depois do 25). Pode rodar de novo.

create or replace function public.fiscal_marcar(p_pk bigint, p_status text, p_obs text default null) returns void
language plpgsql security definer set search_path=public as $$
declare f fiscal_fila%rowtype; v_st text := nullif(btrim(coalesce(p_status,'')), ''); v_obs text := nullif(btrim(coalesce(p_obs,'')), '');
begin
  select * into f from fiscal_fila where pk = p_pk;
  if f.pk is null then raise exception 'Pedido não está na fila deste mês.'; end if;
  if not marca_fiscal(f.empresa) then raise exception 'Você não tem permissão para marcar pedidos desta unidade.'; end if;
  if v_st is not null and v_st not in ('feito','pendente','irregular','sem_cadastro','fat_manual') then raise exception 'Marcação inválida.'; end if;
  if v_st is null and v_obs is null then
    delete from fiscal_marcas where pk = p_pk;
  else
    insert into fiscal_marcas(pk, empresa, status, observacao, por, em) values (p_pk, f.empresa, coalesce(v_st, 'pendente'), v_obs, auth.uid(), now())
      on conflict (pk) do update set status = excluded.status, observacao = excluded.observacao, por = excluded.por, em = excluded.em;
  end if;
  -- irregular → cliente vai para a lista de cupom (se já estiver, nada muda)
  if v_st = 'irregular' and coalesce(f.cliente_nome, '') <> '' then
    insert into fiscal_clientes(tipo, cod_cliente, nome, motivo, observacao, criado_por)
      values ('cupom', f.cliente, f.cliente_nome, 'Marcado irregular',
              concat_ws(' · ', 'Pedido ' || f.nr || ' em ' || to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM/YYYY'), v_obs), auth.uid())
      on conflict do nothing;
    update fiscal_clientes set ativo = true where tipo = 'cupom' and not ativo
      and ((cod_cliente is not null and cod_cliente = f.cliente) or (cod_cliente is null and nome_n = nome_norm(f.cliente_nome)));
  end if;
  insert into fiscal_eventos(pk, empresa, status, observacao, por) values (p_pk, f.empresa, v_st, v_obs, auth.uid());
end $$;
revoke all on function public.fiscal_marcar(bigint, text, text) from public, anon;
grant execute on function public.fiscal_marcar(bigint, text, text) to authenticated;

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
  m.status as marca, m.observacao as marca_obs, m.por as marca_por, m.em as marca_em
from base b
left join public.fiscal_marcas m on m.pk = b.pk;
grant select on public.fiscal_pedidos to authenticated;
