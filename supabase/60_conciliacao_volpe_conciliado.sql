-- SQL 60 · Conciliação: saldo do sistema = saldo CONCILIADO do Volpe (FI_MOVFIN.DT_CONCILIACAO), como no Extrato Financeiro do Volpe.
-- Cada lançamento do Volpe passa a ter a data em que a Letícia conciliou (dconc). Sem dconc = pendente ("amarelo" no Volpe).
-- Pode rodar de novo sem problema.

alter table public.conc_volpe add column if not exists dconc date;          -- DT_CONCILIACAO (null = a conciliar)
alter table public.conc_volpe add column if not exists conciliacao int;     -- FK_CONCILIACAO
create index if not exists conc_volpe_dconc on public.conc_volpe(conta, dconc);
create index if not exists conc_volpe_pend on public.conc_volpe(conta, data) where dconc is null;

-- Painel: movimento do dia = conciliados no Volpe nesse dia + pendentes com pagamento nesse dia
create or replace function public.conc_painel(p_ini date, p_fim date)
returns table(conta text, data date, volpe_n int, extrato_n int, pix_n int, pix_lig int, saldo_sistema numeric, saldo_banco numeric)
language sql stable security definer set search_path=public as $$
  with c as (select codigo from conc_contas where ativa and conc_ve(codigo)),
  d as (select c.codigo conta, g::date data from c cross join generate_series(p_ini, p_fim, interval '1 day') g)
  select d.conta, d.data,
    (select count(*)::int from conc_volpe v where v.conta = d.conta and (v.dconc = d.data or v.dconc is null and v.data = d.data)),
    (select count(*)::int from conc_extrato e where e.conta = d.conta and e.data = d.data),
    (select count(*)::int from conc_banco b where b.conta = d.conta and b.data = d.data),
    (select count(*)::int from conc_banco b where b.conta = d.conta and b.data = d.data and exists(select 1 from conc_vinculos x where x.conta = b.conta and b.id = any(x.banco_ids))),
    (select s.saldo from conc_volpe_saldo s where s.conta = d.conta and s.data = d.data),
    (select s.saldo from conc_banco_saldo s where s.conta = d.conta and s.data = d.data)
  from d $$;
revoke execute on function public.conc_painel(date,date) from anon, public;
grant execute on function public.conc_painel(date,date) to authenticated;

-- "A conciliar" de cada conta (pendentes no Volpe até a data), como o rodapé do Extrato Financeiro do Volpe
create or replace function public.conc_pendentes(p_ate date default current_date)
returns table(conta text, qtd int, credito numeric, debito numeric, mais_antigo date)
language sql stable security definer set search_path=public as $$
  select v.conta, count(*)::int,
         coalesce(sum(v.valor) filter (where v.movto = 'C'), 0), coalesce(sum(v.valor) filter (where v.movto = 'D'), 0), min(v.data)
  from conc_volpe v join conc_contas c on c.codigo = v.conta
  where v.dconc is null and v.data <= p_ate and c.ativa and conc_ve(v.conta)
  group by v.conta $$;
revoke execute on function public.conc_pendentes(date) from anon, public;
grant execute on function public.conc_pendentes(date) to authenticated;

notify pgrst, 'reload schema';
