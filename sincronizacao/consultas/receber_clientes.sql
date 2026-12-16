-- Clientes com cadastro comercial ativo, com título a receber (desde 2024) ou de um grupo econômico: contato, cobrança, limite, forma,
-- tabela, bloqueio e grupo econômico ("Cadastro principal" do Volpe = fk_codigoagrupado)
with ids as (
  select fk_cadunico id from VD_COMERCIAL where isnull(TG_INATIVO, 0) = 0
  union select FK_CADUNICO from FI_MOVFIN where TG_TIPO = 'R' and isnull(TG_INATIVO, 0) = 0 and DT_VENCIMENTO >= '2024-01-01'
    and (rtrim(FK_DOCUMENTO) = 'BO' or DT_PAGAMENTO is null)
  union select pk_id from TB_CADUNICO where isnull(fk_codigoagrupado, 0) <> 0
  union select fk_codigoagrupado from TB_CADUNICO where isnull(fk_codigoagrupado, 0) <> 0)
select c.pk_id id, ltrim(rtrim(c.ds_fantasia)) nome, ltrim(rtrim(c.ds_razao)) razao, ltrim(rtrim(c.CD_CNPJ)) cnpj, ltrim(rtrim(c.ds_insest)) ie,
  ltrim(rtrim(coalesce(nullif(c.ds_cidcob, ''), c.ds_cidade))) cidade, ltrim(rtrim(coalesce(nullif(c.ds_ufcob, ''), c.ds_uf))) uf,
  ltrim(rtrim(coalesce(nullif(c.ds_endcob, ''), c.ds_endereco))) + case when nullif(rtrim(coalesce(c.DS_COMCOB, c.DS_COMPLEMENTO)), '') is null then '' else ' ' + ltrim(rtrim(coalesce(c.DS_COMCOB, c.DS_COMPLEMENTO))) end endereco,
  ltrim(rtrim(coalesce(nullif(c.ds_baicob, ''), c.ds_bairro))) bairro, ltrim(rtrim(coalesce(nullif(c.ds_cepcob, ''), c.ds_cep))) cep,
  ltrim(rtrim(c.ds_fone)) fone, ltrim(rtrim(c.ds_foncob)) fone_cob, ltrim(rtrim(c.ds_email)) email, ltrim(rtrim(c.DS_CONTATOCOB)) contato_cob,
  isnull(L.lim, 0) limite, V.fk_fpagto forma_cod, ltrim(rtrim(F.ds_forma)) forma, ltrim(rtrim(coalesce(TV.DS_TABELA, T.DS_TITULO))) tabela, rtrim(V.fk_tipoprecos) tabela_cod,
  case when isnull(L.bloq, 0) = 1 then 1 else 0 end bloq, ltrim(rtrim(L.motivo)) motivo,
  ltrim(rtrim(coalesce(V.FK_VENDEDOREXTERNO, c.fk_vendedorexterno))) vend_ext,
  nullif(c.fk_codigoagrupado, 0) grupo,
  case when isnull(c.tg_naoenviacobranca, 0) = 1 or isnull(V.TG_NAOENVIACOBRANCA, 0) = 1 then 1 else 0 end nao_envia
from ids join TB_CADUNICO c on c.pk_id = ids.id
outer apply (select top 1 v.* from VD_COMERCIAL v where v.fk_cadunico = c.pk_id and isnull(v.TG_INATIVO, 0) = 0
             order by coalesce(v.dh_alteracao, v.dh_inclusao) desc, v.pk_id desc) V
outer apply (select max(v.vl_limitecred) lim, max(isnull(v.tg_bloqueado, 0)) bloq, max(nullif(rtrim(v.ds_bloqueado), '')) motivo
             from VD_COMERCIAL v where v.fk_cadunico = c.pk_id and isnull(v.TG_INATIVO, 0) = 0) L
left join TB_FPAGTOS F on F.pk_id = V.fk_fpagto
outer apply (select top 1 tv.DS_TABELA from vd_tabprecovigencia tv where rtrim(tv.cd_TABELA) = rtrim(V.fk_tipoprecos) and isnull(tv.TG_INATIVO, 0) = 0
             order by tv.DT_VIGENCIA desc) TV
left join TB_TIPOPRECOS T on rtrim(T.PK_ID) = rtrim(V.fk_tipoprecos)
