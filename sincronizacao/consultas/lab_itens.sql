-- Itens dos pedidos do laboratório (lente/bloco, quantidade, valores) — para a ficha do Atendimento e o relatório de Cobrança.
-- O script troca {NRS} pela lista dos números de pedido (até 500 por consulta).
-- Lê direto a tabela de movimentos (origem V = venda), pelo índice TG_ORIGEM + FK_ORIGEM: mesmo resultado da visão
-- VW_BE_PEDIDOITEMCONSULTAR (conferido em dez/2026), em menos de 1 s em vez de 10 a 16 s.
SELECT I.FK_ORIGEM nr, I.PK_ID item, rtrim(I.DS_MODELO) produto, I.QT_PEDIDO qtd, I.VL_PREUNI unit, I.VL_PRETOT total
FROM dbo.ES_MOVIMENTOS I
WHERE I.TG_ORIGEM = 'V' AND ISNULL(I.TG_INATIVO, 0) = 0 AND I.FK_ORIGEM IN ({NRS})
