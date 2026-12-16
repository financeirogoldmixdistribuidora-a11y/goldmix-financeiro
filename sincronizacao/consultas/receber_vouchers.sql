-- Vouchers (créditos dos clientes no Volpe, vd_creditos) ainda não usados: sem data de baixa
select v.pk_id id, v.fk_cadunico cli, rtrim(v.FK_EMPRESA) e, v.vl_valor valor, convert(char(10), v.dt_credito, 23) data,
  nullif(v.fk_pedido, 0) pedido, ltrim(rtrim(v.ds_obs)) obs, rtrim(v.TG_ORIGEM) origem, convert(char(19), v.dh_inclusao, 120) incl, v.fk_owner owner
from vd_creditos v
where v.dt_baixa is null and isnull(v.TG_INATIVO, 0) = 0
