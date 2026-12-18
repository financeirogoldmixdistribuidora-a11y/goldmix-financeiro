-- Conciliação (SQL 56): saldo de cada conta no Volpe antes de {INI} (mesma regra do saldo dos caixas internos).
select rtrim(FK_CONTA) conta, sum(case when TG_MOVTO = 'C' then VL_PAGAMENTO else -VL_PAGAMENTO end) saldo
from FI_MOVFIN
where FK_CONTA in ({CONTAS}) and DT_PAGAMENTO < '{INI}' and DT_PAGAMENTO is not null and isnull(TG_INATIVO, 0) = 0
group by FK_CONTA
