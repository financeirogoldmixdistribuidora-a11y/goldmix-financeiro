-- Conciliação (SQL 56/60): lançamentos das contas bancárias como no Extrato Financeiro do Volpe.
-- Traz o que foi pago a partir de {INI}, o que foi conciliado a partir de {INI} e TUDO o que ainda está a conciliar (DT_CONCILIACAO vazia).
-- {CONTAS} = códigos das contas (FK_CONTA, char(4)) entre aspas, vindos da tabela conc_contas do Supabase.
select m.PK_ID id, rtrim(m.FK_CONTA) conta, rtrim(m.FK_EMPRESA) e, convert(char(10), m.DT_PAGAMENTO, 23) data, m.TG_MOVTO movto,
  m.VL_PAGAMENTO valor, m.FK_CADUNICO cli, ltrim(rtrim(c.ds_fantasia)) nome, ltrim(rtrim(c.ds_razao)) razao, ltrim(rtrim(c.CD_CNPJ)) cnpj,
  rtrim(m.FK_DOCUMENTO) doc, rtrim(m.DS_NRODOC) nro, rtrim(m.DS_REFERENCIA) ref, m.TG_TIPO tipo, rtrim(m.TG_ORIGEM) origem,
  convert(char(19), m.DH_INCLUSAO, 120) incl, m.FK_OWNER owner,
  convert(char(10), m.DT_CONCILIACAO, 23) dconc, m.FK_CONCILIACAO fkconc
from FI_MOVFIN m
left join TB_CADUNICO c on c.pk_id = m.FK_CADUNICO
where m.FK_CONTA in ({CONTAS}) and m.DT_PAGAMENTO is not null and isnull(m.TG_INATIVO, 0) = 0
  and m.TG_MOVTO in ('C', 'D')
  and (m.DT_PAGAMENTO >= '{INI}' or m.DT_CONCILIACAO >= '{INI}' or m.DT_CONCILIACAO is null)
