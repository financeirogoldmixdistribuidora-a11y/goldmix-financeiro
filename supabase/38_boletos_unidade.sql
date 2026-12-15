-- 38 · Boletos: unidade pelo CNPJ da Goldmix mesmo quando ele foi lido como "beneficiário",
--      e motivo sem endereço/"Sacador/Avalista" no nome do arquivo. Pode rodar de novo sem problema.

-- o CNPJ da Goldmix é sempre o pagador (nunca o beneficiário de um boleto que pagamos)
create or replace function public.boleto_empresa_prevista(p_cnpjs text[], p_benef text) returns text
language sql stable security definer set search_path=public as $$
  select e.empresa from empresa_cnpjs e, unnest(coalesce(p_cnpjs, '{}') || coalesce(p_benef, '')) c(x)
   where c.x = e.cnpj or (length(e.cnpj) = 8 and left(c.x, 8) = e.cnpj)
   order by length(e.cnpj) desc limit 1
$$;

-- nome de fornecedor limpo: sem endereço, CEP, números e rótulos do boleto
create or replace function public.nome_fornecedor(p text) returns text language sql immutable as $$
  select case when p is null or p ~* '^\s*(sacador|avalista|pagador|benefici)' then null
              else nullif(trim(both ' -–/' from regexp_replace(p,
                   '\s(Rua|R\.|Av\.?|Avenida|Rod\.?|Rodovia|Travessa|Tv\.?|Alameda|Estrada|Pra[çc]a|CEP)\M.*$|,.*$|\s\d.*$', '', 'i')), '') end
$$;

create or replace function public.boleto_motivo(p_id bigint) returns text language sql stable security definer set search_path=public as $$
  with b as (select * from boletos where id = p_id),
       t as (select coalesce(max(fornecedor), max(referencia)) forn, max(documento) doc, max(tipo_doc) tipo
               from (select fornecedor, referencia, documento, tipo_doc from titulos_pagar where volpe_id = (select volpe_id from b)
                     union all select fornecedor, referencia, documento, tipo_doc from titulos_pagos where volpe_id = (select volpe_id from b)) x)
  select coalesce(nullif(trim(b.motivo_drive), ''),
                  case when b.status = 'vinculado' and t.forn is not null then concat_ws(' ', t.forn, nf_do_documento(t.doc, t.tipo)) end,
                  nome_fornecedor(b.beneficiario), b.remetente)
    from b, t
$$;
grant execute on function public.boleto_motivo(bigint) to authenticated;
