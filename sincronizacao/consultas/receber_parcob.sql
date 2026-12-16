-- Dados de cobrança (Itaú) de cada unidade, para o PDF do boleto
select rtrim(pk_id) cod, rtrim(ds_cobranca) nome, rtrim(ds_cedente) cedente, rtrim(nr_cnpj) cnpj, rtrim(nr_banco) banco, rtrim(ds_digbanco) dig,
  rtrim(NR_AGENCIA) agencia, rtrim(NR_CONTA) conta, rtrim(NR_DIGITOCO) digconta, rtrim(ds_carteira) carteira,
  vl_jurosdia juros, vl_multa multa, nr_protesto protesto, rtrim(ds_localpagto) localpag, rtrim(cast(ds_obs as varchar(500))) obs
from FI_PARCOB where isnull(tg_inativo, 0) = 0
