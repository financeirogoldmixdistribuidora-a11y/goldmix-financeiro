-- Conciliação (SQL 56): movimentos das contas bancárias com data de pagamento a partir de {INI}.
-- {CONTAS} = códigos das contas (FK_CONTA, char(4)) entre aspas, vindos da tabela conc_contas do Supabase.
select m.PK_ID id, rtrim(m.FK_CONTA) conta, rtrim(m.FK_EMPRESA) e, convert(char(10), m.DT_PAGAMENTO, 23) data, m.TG_MOVTO movto,
  m.VL_PAGAMENTO valor, m.FK_CADUNICO cli, ltrim(rtrim(c.ds_fantasia)) nome, ltrim(rtrim(c.ds_razao)) razao, ltrim(rtrim(c.CD_CNPJ)) cnpj,
  rtrim(m.FK_DOCUMENTO) doc, rtrim(m.DS_NRODOC) nro, rtrim(m.DS_REFERENCIA) ref, m.TG_TIPO tipo, rtrim(m.TG_ORIGEM) origem,
  convert(char(19), m.DH_INCLUSAO, 120) incl, m.FK_OWNER owner
from FI_MOVFIN m
left join TB_CADUNICO c on c.pk_id = m.FK_CADUNICO
where m.FK_CONTA in ({CONTAS}) and m.DT_PAGAMENTO >= '{INI}' and m.DT_PAGAMENTO is not null and isnull(m.TG_INATIVO, 0) = 0
  and m.TG_MOVTO in ('C', 'D')
