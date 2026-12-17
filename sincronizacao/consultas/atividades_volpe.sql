-- Atividades do financeiro por mês e usuário do Volpe (SQL 50). {INI} = primeiro dia do período.
-- Lançamentos: FI_MOVFIN por quem incluiu (FK_OWNER/DH_INCLUSAO). Transferências: FI_TRANSFERENCIAS.
-- Baixas: fi_baixas (D = pagamento, C = recebimento), em faixas de dias úteis entre o pagamento e o registro da baixa.
select x.mes, x.usuario, x.metrica, x.loja, count(*) qtd, sum(x.valor) valor from (
 select convert(char(7), m.DH_INCLUSAO, 120) mes, m.FK_OWNER usuario,
   case when isnull(rtrim(m.TG_ORIGEM),'') = 'PV' and m.TG_TIPO in ('P','R') then 'lanc_pdv'
        when m.TG_TIPO = 'P' then 'lanc_pagar'
        when m.TG_TIPO = 'R' then 'lanc_receber'
        when m.TG_TIPO = 'M' and isnull(rtrim(m.TG_ORIGEM),'') = '' then 'lanc_banco' end metrica,
   rtrim(m.FK_EMPRESA) loja, m.VL_LIQUIDO valor
 from FI_MOVFIN m where m.DH_INCLUSAO >= '{INI}' and m.FK_OWNER is not null
 union all
 select convert(char(7), t.DH_INCLUSAO, 120), t.FK_OWNER, 'transf', rtrim(t.FK_EMPRESA), t.VL_TRANSFERENCIA
 from FI_TRANSFERENCIAS t where t.DH_INCLUSAO >= '{INI}' and isnull(t.TG_INATIVO,0) = 0 and t.FK_OWNER is not null
 union all
 select convert(char(7), b.DH_INCLUSAO, 120), b.FK_OWNER,
   case when b.TG_MOVTO = 'D' then 'baixa_pagar' else 'baixa_receber' end +
   case when u.d <= 0 then '_d0' when u.d = 1 then '_d1' when u.d <= 3 then '_d3' else '_dx' end,
   rtrim(b.FK_EMPRESA), b.VL_PAGAMENTO
 from fi_baixas b
 cross apply (select datediff(day, b.DT_PAGAMENTO, b.DH_INCLUSAO) - 2 * datediff(week, b.DT_PAGAMENTO, b.DH_INCLUSAO) d) u
 where b.DH_INCLUSAO >= '{INI}' and isnull(b.tg_cancelado,0) = 0 and b.TG_MOVTO in ('C','D') and b.FK_OWNER is not null
 union all
 select convert(char(7), b.DH_CANCELADO, 120), b.FK_USUARIOCANC, 'baixa_cancelada', rtrim(b.FK_EMPRESA), b.VL_PAGAMENTO
 from fi_baixas b where b.DH_CANCELADO >= '{INI}' and b.FK_USUARIOCANC is not null
) x where x.metrica is not null
group by x.mes, x.usuario, x.metrica, x.loja
