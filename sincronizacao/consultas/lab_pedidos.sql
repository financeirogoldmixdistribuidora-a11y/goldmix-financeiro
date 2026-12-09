-- Pedidos do laboratório (Next Lab) para as páginas Atendimento e Cobrança — mesmas regras do BI Alfa
-- (fAtendimento + fRelatorioClienteDetalhe_DQ + dPedido). O marcador {DIAS} é trocado pelo script.
SELECT
  P.nr_pedido nr, rtrim(P.fk_empresa) emp, TRY_CONVERT(INT,P.tg_tipo) tipo, P.fk_cadunico cli,
  rtrim(coalesce(nullif(C.ds_fantasia,''),C.ds_razao)) otica,
  NULLIF(LTRIM(RTRIM(CAST(P.nr_pedcliente AS VARCHAR(100)))),'') os_otica,
  NULLIF(LTRIM(RTRIM(CAST(LP.DS_NOMEPACIENTE AS VARCHAR(250)))),'') paciente,
  NULLIF(LTRIM(RTRIM(CAST(LP.DS_MEDICO AS VARCHAR(250)))),'') medico,
  convert(char(10),P.dt_pedido,23) dt_pedido,
  convert(char(19),COALESCE(D.DH_INCLUSAO,P.dh_inclusao),120) entrada,
  convert(char(10),D.DT_PRAZOFINALIZACAO,23) prazo,
  NULLIF(LTRIM(RTRIM(CAST(LP.FK_CAIXALABEL AS VARCHAR(30)))),'') caixa, rtrim(LC.DS_COR) cor_caixa,
  P.vl_total valor, P.fk_fpagto fpagto,
  CASE WHEN P.fk_fpagto >= 2 THEN 'Ciclo'
       WHEN EXISTS (SELECT 1 FROM dbo.VW_RECEBIMENTOPARANFE R WHERE R.FK_PEDIDO = P.nr_pedido) THEN 'Pago'
       WHEN P.fk_fpagto = 1 THEN 'Pendente' ELSE 'Verificar' END pgto,
  CASE WHEN ISNULL(D.QtdEtapas,0)=0 THEN 'SEM PRODUÇÃO' WHEN E.DH_INICIO IS NULL THEN 'AGUARDANDO INÍCIO' ELSE rtrim(E.DS_ETAPA) END etapa,
  CASE WHEN ISNULL(D.QtdEtapas,0)=0 THEN 'Sem produção' WHEN E.DS_MAQUINA IN ('DESKTOP-LB98AQI','DESKTOP-VARTICQ','DESKTOP-6150DF6') THEN 'Loja Goldmix' ELSE 'Laboratório' END local,
  CASE WHEN ISNULL(D.QtdEtapas,0)=0 THEN 'Sem produção' WHEN E.DH_INICIO IS NULL THEN 'Aguardando início'
       WHEN UPPER(E.DS_ETAPA)='ENTREGUE' THEN 'Entregue'
       WHEN UPPER(E.DS_ETAPA) LIKE 'EXPEDI%' OR UPPER(E.DS_ETAPA)='LIBERADO PARA EXPEDIÇÃO' THEN 'Pronto' ELSE 'Em andamento' END status,
  convert(char(19),D.DH_ENTREGUE,120) entregue_em,
  CASE WHEN ISNULL(D.QtdEtapas,0)=0 THEN NULL
       WHEN UPPER(ISNULL(E.DS_ETAPA,''))='ENTREGUE' OR UPPER(ISNULL(E.DS_ETAPA,'')) LIKE 'EXPEDI%' OR UPPER(ISNULL(E.DS_ETAPA,''))='LIBERADO PARA EXPEDIÇÃO' THEN NULL
       WHEN D.DT_PRAZOFINALIZACAO IS NULL THEN NULL
       WHEN CAST(GETDATE() AS date) > CAST(D.DT_PRAZOFINALIZACAO AS date) THEN 'Atrasado' ELSE 'Dentro do prazo' END sit_prazo,
  -- etapa "operacional" e situação para o cliente (relatório de cobrança)
  CASE WHEN E.FK_ETAPA IS NULL THEN 'ESTOQUE' WHEN E.FK_ETAPA IN (2,7) THEN rtrim(E.DS_ETAPA) WHEN PROX.FK_ETAPA=7 THEN rtrim(E.DS_ETAPA)
       WHEN PROX.DS_ETAPA IS NOT NULL THEN rtrim(PROX.DS_ETAPA) ELSE rtrim(E.DS_ETAPA) END etapa_op,
  CASE WHEN TRY_CONVERT(INT,P.tg_tipo) NOT IN (1,2,13,17,27,28,30,31,32,40,41,42,43,44,50,74) THEN 1 ELSE 0 END atend,
  CASE WHEN P.fk_empresa=7 AND TRY_CONVERT(INT,P.tg_tipo) IN (4,5,6,10,16,18,31,32,55,76) THEN 1 ELSE 0 END cobr
FROM dbo.vd_pedidos P
LEFT JOIN dbo.TB_CADUNICO C ON C.pk_id = P.fk_cadunico
LEFT JOIN dbo.LO_PEDIDOSPLUS LP ON LP.PK_ID = P.nr_pedido
LEFT JOIN dbo.LO_LABCAIXAS CX ON CX.PK_ID = TRY_CONVERT(BIGINT, LP.FK_CAIXALABEL)
LEFT JOIN dbo.LO_LABCORES LC ON LC.PK_ID = CX.FK_LABCORES
OUTER APPLY (SELECT COUNT(X.PK_ID) QtdEtapas, MIN(X.DH_INCLUSAO) DH_INCLUSAO, MAX(X.DT_PRAZOFINALIZACAO) DT_PRAZOFINALIZACAO,
   MAX(CASE WHEN UPPER(X.DS_ETAPA)='ENTREGUE' AND X.DH_INICIO IS NOT NULL THEN X.DH_INICIO END) DH_ENTREGUE
   FROM dbo.lo_pedidosetup X WHERE X.FK_PEDIDO = P.nr_pedido) D
OUTER APPLY (SELECT TOP (1) X.FK_ETAPA, X.NR_ORDEM, X.DH_INICIO, X.DS_ETAPA, X.DS_MAQUINA FROM dbo.lo_pedidosetup X
   WHERE X.FK_PEDIDO = P.nr_pedido AND X.DH_INICIO IS NOT NULL ORDER BY X.NR_ORDEM DESC, X.DH_INICIO DESC) E
OUTER APPLY (SELECT TOP (1) X.FK_ETAPA, X.DS_ETAPA FROM dbo.lo_pedidosetup X
   WHERE X.FK_PEDIDO = P.nr_pedido AND X.DH_INICIO IS NULL AND (E.NR_ORDEM IS NULL OR X.NR_ORDEM > E.NR_ORDEM) ORDER BY X.NR_ORDEM ASC) PROX
WHERE P.nr_pedido IS NOT NULL AND P.dt_pedido IS NOT NULL AND ISNULL(P.tg_inativo,0)=0
  AND P.fk_empresa IN (5,7)
  AND P.dt_pedido >= DATEADD(DAY, -{DIAS}, CAST(GETDATE() AS date))
  AND (TRY_CONVERT(INT,P.tg_tipo) NOT IN (1,2,13,17,27,28,30,31,32,40,41,42,43,44,50,74)
       OR (P.fk_empresa=7 AND TRY_CONVERT(INT,P.tg_tipo) IN (4,5,6,10,16,18,31,32,55,76)))
  AND (EXISTS (SELECT 1 FROM dbo.LO_PEDIDOSPLUS LPV WHERE LPV.PK_ID = P.nr_pedido) OR EXISTS (SELECT 1 FROM dbo.lo_pedidosetup PRD WHERE PRD.FK_PEDIDO = P.nr_pedido))
