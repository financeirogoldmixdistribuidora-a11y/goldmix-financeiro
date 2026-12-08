select convert(char(10),m.DT_VENCIMENTO,23) venc, rtrim(m.FK_EMPRESA) emp, rtrim(sp.DS_SEGMENTO) seg_pai, rtrim(s.DS_SEGMENTO) seg,
 rtrim(m.FK_DOCUMENTO) doc, rtrim(coalesce(nullif(c.ds_fantasia,''),c.ds_razao)) fornecedor, rtrim(m.DS_REFERENCIA) ref,
 rtrim(r.FK_CENTROCUSTO) cc, r.VL_RATEADO valor, m.PK_ID id, m.FK_MOEDA moeda, cast(m.DS_OBS as varchar(200)) obs
from FI_MOVFIN m join FI_MOVRAT r on r.FK_ORIGEM=m.PK_ID and r.TG_ORIGEM='F' and isnull(r.TG_INATIVO,0)=0
left join TB_SEGMENTOS s on s.PK_ID=r.FK_SEGMENTO
left join TB_SEGMENTOS sp on rtrim(sp.PK_ID)=left(rtrim(r.FK_SEGMENTO),3)
left join TB_CADUNICO c on c.pk_id=m.FK_CADUNICO
where m.TG_TIPO='P' and isnull(m.TG_INATIVO,0)=0 and m.DT_PAGAMENTO is null and m.DT_VENCIMENTO>='2026-01-01'
 and m.DS_REFERENCIA not like '%DIV ENTRE UND%' and m.DS_REFERENCIA not like '%QUIT DIV%'
