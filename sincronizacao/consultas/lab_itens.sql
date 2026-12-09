-- Itens dos pedidos do laboratório (lente/bloco, quantidade, valores) — para o tooltip do Atendimento e o relatório de Cobrança
SELECT TRY_CONVERT(BIGINT, I.FK_ORIGEM) nr, I.PK_ID item, rtrim(I.DS_MODELO) produto, I.QT_PEDIDO qtd, I.VL_PREUNI unit, I.VL_PRETOT total
FROM dbo.VW_BE_PEDIDOITEMCONSULTAR I
WHERE TRY_CONVERT(BIGINT, I.FK_ORIGEM) IN (
  SELECT TRY_CONVERT(BIGINT, P.nr_pedido) FROM dbo.vd_pedidos P
  WHERE P.fk_empresa IN (5,7) AND ISNULL(P.tg_inativo,0)=0 AND P.dt_pedido >= DATEADD(DAY, -{DIAS}, CAST(GETDATE() AS date)))
