-- Contas a receber: todos os boletos (BO) com vencimento desde 2024 + qualquer título a receber em aberto (PIX, cartão etc.)
select m.PK_ID id, rtrim(m.FK_EMPRESA) e, m.FK_CADUNICO cli, rtrim(m.FK_DOCUMENTO) doc, rtrim(m.DS_NRODOC) nro, rtrim(m.DS_REFERENCIA) ref,
  convert(char(10), m.DT_EMISSAO, 23) emis, convert(char(10), m.DT_VENCORIGINAL, 23) vorig, convert(char(10), m.DT_VENCIMENTO, 23) venc,
  convert(char(10), m.DT_PAGAMENTO, 23) pag, m.VL_LIQUIDO valor, m.VL_PAGAMENTO vpago, rtrim(m.FK_CONTA) conta, rtrim(m.FK_PARCOB) parcob,
  nullif(rtrim(m.DS_NOSSONUMERO), '') nn, nullif(rtrim(m.DS_LINHADIGITAVEL), '') linha, nullif(rtrim(m.DS_CODBARRAS), '') cb,
  convert(char(19), m.DH_INCLUSAO, 120) incl, m.FK_OWNER owner
from FI_MOVFIN m
where m.TG_TIPO = 'R' and isnull(m.TG_INATIVO, 0) = 0 and m.DT_VENCIMENTO >= '2024-01-01'
  and (rtrim(m.FK_DOCUMENTO) = 'BO' or m.DT_PAGAMENTO is null)
