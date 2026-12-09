-- Títulos a pagar JÁ PAGOS (vencimento 2026 em diante ou pagos a partir de 2025, para o fechamento; mesmas regras do BI Alfa). O marcador {FILTRO} é trocado pelo script.
select convert(char(10),m.DT_VENCIMENTO,23) venc, convert(char(10),m.DT_EMISSAO,23) emis, convert(char(10),m.DT_PAGAMENTO,23) pag, rtrim(m.FK_EMPRESA) emp, rtrim(sp.DS_SEGMENTO) seg_pai, rtrim(s.DS_SEGMENTO) seg, ltrim(rtrim(r.FK_SEGMENTO)) seg_cod,
 rtrim(m.FK_DOCUMENTO) doc, rtrim(m.DS_NRODOC) nrodoc, rtrim(coalesce(nullif(c.ds_fantasia,''),c.ds_razao)) fornecedor, rtrim(m.DS_REFERENCIA) ref, rtrim(r.FK_CENTROCUSTO) cc,
 case when m.VL_LIQUIDO > m.VL_BRUTO and isnull(m.VL_BRUTO,0) > 0 then r.VL_RATEADO * m.VL_BRUTO / m.VL_LIQUIDO else r.VL_RATEADO end valor,
 case when isnull(m.VL_LIQUIDO,0) <> 0 then r.VL_RATEADO * isnull(m.VL_PAGAMENTO,0) / m.VL_LIQUIDO else 0 end valor_pago, m.PK_ID id, r.PK_ID rateio_id
from FI_MOVFIN m join FI_MOVRAT r on r.FK_ORIGEM=m.PK_ID and r.TG_ORIGEM='F' and isnull(r.TG_INATIVO,0)=0
left join TB_SEGMENTOS s on s.PK_ID=r.FK_SEGMENTO
left join TB_SEGMENTOS sp on rtrim(sp.PK_ID)=left(rtrim(r.FK_SEGMENTO),3)
left join TB_CADUNICO c on c.pk_id=m.FK_CADUNICO
where m.TG_TIPO='P' and m.TG_MOVTO='D' and isnull(m.TG_INATIVO,0)=0 and m.DT_PAGAMENTO is not null and (m.DT_VENCIMENTO>='2026-01-01' or m.DT_PAGAMENTO>='2025-01-01') {FILTRO}
 and left(ltrim(rtrim(r.FK_SEGMENTO)),3) <> '402'
 and ltrim(rtrim(isnull(r.FK_SEGMENTO,''))) <> ''   -- segmento em branco = movimentação de caixa interno (fora, como no BI)
-- QUIT DIV e DIV ENTRE UND (dívidas intercompany) vêm junto; as telas deixam fora por padrão
