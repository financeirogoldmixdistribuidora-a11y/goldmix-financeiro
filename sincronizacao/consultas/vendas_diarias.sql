-- Vendas por dia e empresa (mesma base do BI Alfa: VW_CMV, sem tipo 24 = transferência entre unidades)
-- Next Express: vendas de serviço lançadas na empresa 1 contam para o LAB (7)
select convert(char(10),cast(DT_EMISSAO as date),23) d, case when rtrim(FK_EMPRESA)='1' and TG_TIPO in (5,6,18,19,22,31,55,76,77) then '7' else rtrim(FK_EMPRESA) end e, sum(VL_PRETOT) v
from VW_CMV
where DT_EMISSAO >= dateadd(day,-500,cast(getdate() as date)) and TG_TIPO <> 24
group by cast(DT_EMISSAO as date), case when rtrim(FK_EMPRESA)='1' and TG_TIPO in (5,6,18,19,22,31,55,76,77) then '7' else rtrim(FK_EMPRESA) end
