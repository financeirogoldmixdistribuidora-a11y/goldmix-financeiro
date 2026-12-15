-- Vendas por dia para a DRE (regras da DRE do BI Financeiro 2.0). {INI} = primeiro dia a buscar; {INI_CUSTO} = desde quando
-- tirar o custo médio de Fortaleza (o script usa só o mês anterior + o atual durante o dia e o histórico inteiro à noite):
--  * sem transferência entre unidades (tipo 24); garantia saída (tipo 29) separada
--  * venda direta (1), devolução (2) e galpão venda direta (40) lançadas no LAB (7) contam para Fortaleza (1)
--  * Next Express (anexo do LAB ao lado da loja de Fortaleza, desde nov/2026): vendas de serviço da empresa 1
--    (tipos de serviço, nunca venda direta/devolução/troca) contam para o LAB (7)
--  * CMV = custo médio × quantidade; onde o Volpe não tem custo (fora de Fortaleza), usa o custo médio de Fortaleza do mesmo produto
with cus as (select FK_PRODUTO p, FK_COR cor, FK_TAMANHO tam, avg(VL_CUSTOMEDIO) cm from VW_CMV
   where FK_EMPRESA='1' and VL_CUSTOMEDIO>0 and DT_EMISSAO>='{INI_CUSTO}' group by FK_PRODUTO,FK_COR,FK_TAMANHO),
 cusp as (select p, avg(cm) cm from cus group by p)
select convert(char(10),cast(v.DT_EMISSAO as date),23) d,
 case when rtrim(v.FK_EMPRESA)='7' and v.TG_TIPO in (1,2,40) then '1' when rtrim(v.FK_EMPRESA)='1' and v.TG_TIPO in (5,6,18,19,22,31,55,76,77) then '7' else rtrim(v.FK_EMPRESA) end e,
 case when v.TG_TIPO=29 then 1 else 0 end g,
 sum(v.VL_PRETOT) v,
 sum(v.QT_MOVIMENTO*coalesce(nullif(v.VL_CUSTOMEDIO,0),c.cm,cp.cm,0)) cmv,
 max(case when isnull(v.VL_CUSTOMEDIO,0)=0 then 1 else 0 end) est
from VW_CMV v
left join cus c on c.p=v.FK_PRODUTO and c.cor=v.FK_COR and c.tam=v.FK_TAMANHO
left join cusp cp on cp.p=v.FK_PRODUTO
where v.DT_EMISSAO >= '{INI}' and v.TG_TIPO <> 24
group by cast(v.DT_EMISSAO as date), case when rtrim(v.FK_EMPRESA)='7' and v.TG_TIPO in (1,2,40) then '1' when rtrim(v.FK_EMPRESA)='1' and v.TG_TIPO in (5,6,18,19,22,31,55,76,77) then '7' else rtrim(v.FK_EMPRESA) end, case when v.TG_TIPO=29 then 1 else 0 end
