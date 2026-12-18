-- Conciliação (SQL 56/60/61/63): lançamentos das contas bancárias como no Extrato Financeiro do Volpe.
-- Traz o que foi pago a partir de {INI}, o que foi conciliado a partir de {INI} e TUDO o que ainda está a conciliar (DT_CONCILIACAO vazia).
-- {CONTAS} = códigos das contas (FK_CONTA, char(4)) entre aspas, vindos da tabela conc_contas do Supabase.
select m.PK_ID id, rtrim(m.FK_CONTA) conta, rtrim(m.FK_EMPRESA) e, convert(char(10), m.DT_PAGAMENTO, 23) data, m.TG_MOVTO movto,
  m.VL_PAGAMENTO valor, m.FK_CADUNICO cli, ltrim(rtrim(c.ds_fantasia)) nome, ltrim(rtrim(c.ds_razao)) razao, ltrim(rtrim(c.CD_CNPJ)) cnpj,
  rtrim(m.FK_DOCUMENTO) doc, rtrim(m.DS_NRODOC) nro, rtrim(m.DS_REFERENCIA) ref, m.TG_TIPO tipo, rtrim(m.TG_ORIGEM) origem,
  convert(char(19), m.DH_INCLUSAO, 120) incl, m.FK_OWNER owner,
  convert(char(10), m.DT_CONCILIACAO, 23) dconc, m.FK_CONCILIACAO fkconc, rtrim(m.DS_NROPAG) nropag,
  ltrim(rtrim(p.ds_autorizacao)) aut, p.pk_id pdv, p.vl_movimento pdvval, p.nr_parcelas pdvparc, convert(char(10), p.dt_emissao, 23) pdvdata,
  px.CD_TXID txid
from FI_MOVFIN m
left join TB_CADUNICO c on c.pk_id = m.FK_CADUNICO
left join pv_financeiro p on m.TG_ORIGEM = 'PV' and p.pk_id = m.FK_ORIGEM   -- cartão: autorização da maquininha (SQL 61)
outer apply (   -- Pix copia e cola gerado pelo sistema: "Pagamento PIX - Referente ao registro N" aponta para o pedido N, que tem o txid do QR Code (SQL 63)
  select top 1 h.CD_TXID from LO_HISTORICOPIXCC h
  where m.TG_ORIGEM = 'MV' and h.TG_ORIGEM = 'VD' and h.FK_ORIGEM = m.FK_ORIGEM and isnull(h.TG_INATIVO, 0) = 0 and h.TG_STATUS = 'FINALIZADO'
  order by case when h.VL_PAGAMENTO = m.VL_PAGAMENTO then 0 else 1 end, h.PK_ID desc) px
where m.FK_CONTA in ({CONTAS}) and m.DT_PAGAMENTO is not null and isnull(m.TG_INATIVO, 0) = 0
  and m.TG_MOVTO in ('C', 'D')
  and (m.DT_PAGAMENTO >= '{INI}' or m.DT_CONCILIACAO >= '{INI}' or m.DT_CONCILIACAO is null)
