-- Saldo dos caixas internos. FK_CONTA é char(4): comparar direto (sem rtrim) deixa o SQL Server usar o índice.
select rtrim(FK_CONTA) conta, sum(case when TG_MOVTO='C' then VL_PAGAMENTO else -VL_PAGAMENTO end) saldo, convert(char(10),max(DT_PAGAMENTO),23) ult_mov, count(*) n
from FI_MOVFIN where FK_CONTA in ('CXIF','CXIN','CXIB') and DT_PAGAMENTO is not null and isnull(TG_INATIVO,0)=0
group by FK_CONTA
