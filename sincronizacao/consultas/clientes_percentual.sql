-- Percentual de faturamento (nota) de cada cliente — cadastro comercial do Volpe (VD_COMERCIAL.VL_PORNOTA), mesma regra do
-- dClientesFaturamento do Bases Drive: em branco/zero vale 40%. Só clientes que NÃO estão em 100% e que têm cadastro comercial
-- ou compraram nos últimos 365 dias.
SELECT C.PK_ID cli, LTRIM(RTRIM(C.DS_FANTASIA)) nome, LTRIM(RTRIM(C.DS_RAZAO)) razao, LTRIM(RTRIM(C.CD_CNPJ)) cnpj,
  LTRIM(RTRIM(C.DS_INSEST)) ie, U.VL_PORNOTA perc_cad,
  CASE WHEN ISNULL(U.VL_PORNOTA, 0) = 0 THEN 40 ELSE U.VL_PORNOTA END perc,
  CONVERT(char(19), COALESCE(U.DH_ALTERACAO, U.DH_INCLUSAO), 120) alterado,
  CONVERT(char(10), UP.ULT, 23) ultimo_pedido
FROM dbo.TB_CADUNICO AS C
OUTER APPLY (SELECT TOP 1 VC.PK_ID, VC.VL_PORNOTA, VC.DH_INCLUSAO, VC.DH_ALTERACAO FROM dbo.VD_COMERCIAL AS VC
   WHERE VC.FK_CADUNICO = C.PK_ID AND ISNULL(VC.TG_INATIVO, 0) = 0
   ORDER BY CASE WHEN VC.DH_INCLUSAO IS NULL THEN 0 ELSE 1 END DESC, VC.DH_INCLUSAO DESC, VC.PK_ID DESC) AS U
OUTER APPLY (SELECT MAX(P.dt_pedido) ULT FROM dbo.vd_pedidos P WHERE P.fk_cadunico = C.PK_ID AND ISNULL(P.tg_inativo, 0) = 0) AS UP
WHERE ISNULL(C.TG_INATIVO, 0) = 0
  AND C.FK_TIPO IN (1, 10, 11, 12)
  AND ISNULL(U.VL_PORNOTA, 0) <> 100
  AND (U.PK_ID IS NOT NULL OR UP.ULT >= DATEADD(DAY, -365, CAST(GETDATE() AS date)))
