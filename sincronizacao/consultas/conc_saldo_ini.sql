-- Conciliação (SQL 60): saldo CONCILIADO de cada conta antes de {INI} (= "Saldo inicial conciliado" do Extrato Financeiro do Volpe).
select rtrim(FK_CONTA) conta, sum(case when TG_MOVTO = 'C' then VL_PAGAMENTO else -VL_PAGAMENTO end) saldo
from FI_MOVFIN
where FK_CONTA in ({CONTAS}) and DT_CONCILIACAO < '{INI}' and DT_PAGAMENTO is not null and isnull(TG_INATIVO, 0) = 0
  and TG_MOVTO in ('C', 'D')
group by FK_CONTA
