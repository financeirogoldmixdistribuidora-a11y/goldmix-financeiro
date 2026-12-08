-- Vendas por dia e empresa (mesma base do BI Alfa: VW_CMV, sem tipo 24 = transferência entre unidades)
select convert(char(10),cast(DT_EMISSAO as date),23) d, rtrim(FK_EMPRESA) e, sum(VL_PRETOT) v
from VW_CMV
where DT_EMISSAO >= dateadd(day,-500,cast(getdate() as date)) and TG_TIPO <> 24
group by cast(DT_EMISSAO as date), FK_EMPRESA
