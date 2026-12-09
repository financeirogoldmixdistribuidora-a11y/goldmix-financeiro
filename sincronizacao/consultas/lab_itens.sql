-- Itens dos pedidos do laboratório (lente/bloco, quantidade, valores) — para a ficha do Atendimento e o relatório de Cobrança.
-- Mesmos pedidos de lab_pedidos.sql. O marcador {DIAS} é trocado pelo script.
SELECT TRY_CONVERT(BIGINT, I.FK_ORIGEM) nr, I.PK_ID item, rtrim(I.DS_MODELO) produto, I.QT_PEDIDO qtd, I.VL_PREUNI unit, I.VL_PRETOT total
FROM dbo.VW_BE_PEDIDOITEMCONSULTAR I
WHERE TRY_CONVERT(BIGINT, I.FK_ORIGEM) IN (
  SELECT TRY_CONVERT(BIGINT, P.nr_pedido) FROM dbo.vd_pedidos P
  WHERE P.nr_pedido IS NOT NULL AND P.dt_pedido IS NOT NULL AND ISNULL(P.tg_inativo,0)=0 AND P.fk_empresa IN (5,7)
    AND P.dt_pedido >= DATEADD(DAY, -{DIAS}, CAST(GETDATE() AS date))
    AND (TRY_CONVERT(INT,P.tg_tipo) NOT IN (1,2,13,17,27,28,30,31,32,40,41,42,43,44,50,74)
         OR (P.fk_empresa=7 AND TRY_CONVERT(INT,P.tg_tipo) IN (4,5,6,10,16,18,31,32,55,76))))
