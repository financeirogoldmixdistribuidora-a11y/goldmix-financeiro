-- Títulos a pagar em aberto (mesmas regras do BI Alfa / fContasPagar)
select convert(char(10),m.DT_VENCIMENTO,23) venc, convert(char(10),m.DT_EMISSAO,23) emis, rtrim(m.FK_EMPRESA) emp, rtrim(sp.DS_SEGMENTO) seg_pai, rtrim(s.DS_SEGMENTO) seg, ltrim(rtrim(r.FK_SEGMENTO)) seg_cod,
 rtrim(m.FK_DOCUMENTO) doc, rtrim(m.DS_NRODOC) nrodoc, rtrim(coalesce(nullif(c.ds_fantasia,''),c.ds_razao)) fornecedor, rtrim(m.DS_REFERENCIA) ref,
 rtrim(r.FK_CENTROCUSTO) cc,
 -- valor original (sem juros de prorrogação)
 case when m.VL_LIQUIDO > m.VL_BRUTO and isnull(m.VL_BRUTO,0) > 0 then r.VL_RATEADO * m.VL_BRUTO / m.VL_LIQUIDO else r.VL_RATEADO end valor,
 m.PK_ID id,
 case ltrim(rtrim(isnull(m.FK_MOEDA,''))) when 'USS' then 'USD' when 'US$' then 'USD' when 'USD' then 'USD' when 'EUR' then 'EUR' else 'BRL' end moeda,
 case when isnull(m.VL_LIQUIDO,0) <> 0 and isnull(m.VL_MOEDA,0) <> 0 then r.VL_RATEADO * m.VL_MOEDA / m.VL_LIQUIDO else 0 end valor_moeda,
 cast(coalesce(nullif(ltrim(rtrim(cast(pr.DS_OBS as varchar(500)))),''), nullif(ltrim(rtrim(cast(m.DS_OBS as varchar(500)))),'')) as varchar(500)) obs
from FI_MOVFIN m join FI_MOVRAT r on r.FK_ORIGEM=m.PK_ID and r.TG_ORIGEM='F' and isnull(r.TG_INATIVO,0)=0
left join TB_SEGMENTOS s on s.PK_ID=r.FK_SEGMENTO
left join TB_SEGMENTOS sp on rtrim(sp.PK_ID)=left(rtrim(r.FK_SEGMENTO),3)
left join TB_CADUNICO c on c.pk_id=m.FK_CADUNICO
left join fi_prorrogacao pr on pr.PK_ID=m.FK_ULTPRORROGACAO
where m.TG_TIPO='P' and m.TG_MOVTO='D' and isnull(m.TG_INATIVO,0)=0 and m.DT_PAGAMENTO is null and m.DT_VENCIMENTO>='2026-01-01'
 and left(ltrim(rtrim(r.FK_SEGMENTO)),3) <> '402'
 and ltrim(rtrim(isnull(r.FK_SEGMENTO,''))) <> ''   -- segmento em branco = movimentação de caixa interno (fora, como no BI)
-- QUIT DIV e DIV ENTRE UND (dívidas intercompany) vêm junto; as telas deixam fora por padrão
