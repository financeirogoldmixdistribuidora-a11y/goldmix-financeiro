-- Apuração fiscal por mês e empresa do Volpe (mesmas regras da página FISCAL do BI Alfa: fFaturamentoFiscal + dCFOP + fVendas)
--   {INI_DOC}   = primeiro dia das notas/cupons (o saldo credor de ICMS precisa do histórico inteiro)
--   {INI_VENDA} = primeiro dia das vendas (VW_CMV é pesada; o histórico longo só roda à noite)
--   • Faturado      = VL_TOTAL das NF-e (Volpe, modelo 55) e NFC-e (Vixen, modelo 65) válidas (não canceladas/inativas) com CFOP de venda
--   • Débito ICMS   = VL_ICMS das válidas com CFOP de venda, operação interna (CFOP 5xxx) e tipo S
--   • Crédito import= VL_ICMS das válidas com CFOP de importação e tipo E
--   • Vendas        = VL_PRETOT da VW_CMV (o Alfa soma tudo; a transferência entre unidades, tipo 24, vem separada)
-- Empresa = FK_EMPRESA do documento, sem trocar (o fiscal é do CNPJ que emitiu).
with cf as (
  select c.PK_ID, c.TG_TIPO, isnull(c.TG_IMPORTACAO,0) imp, isnull(g.TG_VENDA,0) venda,
         case when left(cast(c.PK_ID as varchar(10)),1) = '5' then 1 else 0 end interna
  from dbo.TB_CFOP c left join dbo.tb_cfopgrupos g on g.PK_ID = c.FK_GRUPO),
docs as (
  select 'NF' tipo, nf.DT_EMISSAO, nf.FK_EMPRESA, nf.FK_CFOP, nf.VL_TOTAL, nf.VL_ICMS
  from VolpeLabGoldMix.dbo.FT_NFISCAIS nf
  where try_convert(int, nf.FK_MODELONF) = 55 and nf.DT_EMISSAO >= '{INI_DOC}'
    and isnull(nf.TG_CANCELADA,0) = 0 and isnull(nf.TG_INATIVO,0) = 0
  union all
  select 'CUPOM', nf.DT_EMISSAO, nf.FK_EMPRESA, nf.FK_CFOP, nf.VL_TOTAL, nf.VL_ICMS
  from VixenGoldMix.dbo.FT_NFISCAIS nf
  where try_convert(int, nf.FK_MODELONF) = 65 and nf.DT_EMISSAO >= '{INI_DOC}'
    and isnull(nf.TG_CANCELADA,0) = 0 and isnull(nf.TG_INATIVO,0) = 0),
fis as (
  select convert(char(7), d.DT_EMISSAO, 120) m, ltrim(rtrim(cast(try_convert(int, d.FK_EMPRESA) as varchar(10)))) e,
    sum(case when cf.venda = 1 and d.tipo = 'NF' then d.VL_TOTAL else 0 end) fat_nf,
    sum(case when cf.venda = 1 and d.tipo = 'CUPOM' then d.VL_TOTAL else 0 end) fat_cupom,
    sum(case when cf.venda = 1 and d.tipo = 'NF' then 1 else 0 end) qt_nf,
    sum(case when cf.venda = 1 and d.tipo = 'CUPOM' then 1 else 0 end) qt_cupom,
    sum(case when cf.venda = 1 and cf.interna = 1 and cf.TG_TIPO = 'S' then isnull(d.VL_ICMS,0) else 0 end) debito,
    sum(case when cf.imp = 1 and cf.TG_TIPO = 'E' then isnull(d.VL_ICMS,0) else 0 end) cred_imp
  from docs d left join cf on cf.PK_ID = d.FK_CFOP
  group by convert(char(7), d.DT_EMISSAO, 120), ltrim(rtrim(cast(try_convert(int, d.FK_EMPRESA) as varchar(10))))),
ven as (
  select convert(char(7), DT_EMISSAO, 120) m, ltrim(rtrim(FK_EMPRESA)) e,
    sum(case when TG_TIPO <> 24 then VL_PRETOT else 0 end) vendas,
    sum(case when TG_TIPO = 24 then VL_PRETOT else 0 end) transf
  from VW_CMV where DT_EMISSAO >= '{INI_VENDA}'
  group by convert(char(7), DT_EMISSAO, 120), ltrim(rtrim(FK_EMPRESA)))
select coalesce(f.m, v.m) m, coalesce(f.e, v.e) e,
  isnull(v.vendas,0) vendas, isnull(v.transf,0) transf,
  isnull(f.fat_nf,0) fat_nf, isnull(f.fat_cupom,0) fat_cupom, isnull(f.qt_nf,0) qt_nf, isnull(f.qt_cupom,0) qt_cupom,
  isnull(f.debito,0) debito, isnull(f.cred_imp,0) cred_imp
from fis f full outer join ven v on v.m = f.m and v.e = f.e
