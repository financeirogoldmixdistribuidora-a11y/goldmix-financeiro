-- 35 · Boletos no Google Drive (fase 2)
-- Um script do Google (Apps Script, na conta do financeiro) pede a fila abaixo a cada 15 min e:
--   • boleto ainda sem título  → salva em "00 BOLETOS A IDENTIFICAR" (pasta mãe), para o Lucas achar sem procurar no e-mail;
--   • boleto ligado a um título → move para "<unidade>/<ano do vencimento>" e renomeia "AAAA-MM-DD - Fornecedor - Valor.pdf";
--   • boleto descartado         → move para "00 BOLETOS A IDENTIFICAR/Descartados" (nada é apagado).
-- Pode rodar de novo sem problema.

alter table public.boletos add column if not exists drive_id text;
alter table public.boletos add column if not exists drive_url text;
alter table public.boletos add column if not exists drive_destino text;   -- FOR/BEL/NAT/LAB, IDENT ou DESC
alter table public.boletos add column if not exists drive_nome text;

-- nome do arquivo no padrão do financeiro
create or replace function public.boleto_nome_drive(p_venc date, p_forn text, p_valor numeric) returns text language sql immutable as $$
  select coalesce(to_char(p_venc, 'YYYY-MM-DD'), 'sem-vencimento') || ' - ' ||
         coalesce(nullif(left(trim(regexp_replace(regexp_replace(coalesce(p_forn, ''), '[\\/:*?"<>|]+', ' ', 'g'), '\s+', ' ', 'g')), 60), ''), 'Fornecedor') || ' - ' ||
         coalesce(replace(replace(replace(to_char(p_valor, 'FM999G999G990D00'), ',', '#'), '.', ','), '#', '.'), 'sem valor') || '.pdf'
$$;

-- o que o script precisa fazer agora (só o servidor/script com a chave secreta chama)
create or replace function public.boletos_drive_fila(p_limite int default 40)
returns table(id bigint, arquivo text, drive_id text, destino text, ano text, nome text)
language sql stable security definer set search_path=public as $$
  with b as (
    select x.*,
           case when x.status = 'descartado' then 'DESC' when x.status = 'vinculado' and x.empresa is not null then x.empresa else 'IDENT' end dest,
           coalesce((select max(t.fornecedor) from titulos_pagar t where t.volpe_id = x.volpe_id),
                    (select max(p.fornecedor) from titulos_pagos p where p.volpe_id = x.volpe_id)) forn_volpe
      from boletos x
     where x.arquivo is not null and not (x.status = 'descartado' and x.drive_id is null))   -- descartado que nunca foi ao Drive: nada a fazer
  select b.id, b.arquivo, b.drive_id, b.dest,
         to_char(coalesce(b.vencimento, b.recebido_em::date, current_date), 'YYYY'),
         case when b.dest = 'DESC' then coalesce(b.drive_nome, b.arquivo_nome)
              when b.dest = 'IDENT' then boleto_nome_drive(b.vencimento, coalesce(b.beneficiario, b.remetente), b.valor)
              else boleto_nome_drive(b.vencimento, coalesce(b.forn_volpe, b.beneficiario, b.remetente), b.valor) end
    from b
   where b.drive_id is null or b.drive_destino is distinct from b.dest
      or (b.dest <> 'DESC' and b.drive_nome is distinct from
          case when b.dest = 'IDENT' then boleto_nome_drive(b.vencimento, coalesce(b.beneficiario, b.remetente), b.valor)
               else boleto_nome_drive(b.vencimento, coalesce(b.forn_volpe, b.beneficiario, b.remetente), b.valor) end)
   order by b.id
   limit p_limite
$$;

-- o script avisa onde o arquivo ficou
create or replace function public.boleto_drive_ok(p_id bigint, p_drive_id text, p_url text, p_destino text, p_nome text) returns void
language sql security definer set search_path=public as $$
  update boletos set drive_id = p_drive_id, drive_url = p_url, drive_destino = p_destino, drive_nome = p_nome where id = p_id
$$;

revoke all on function public.boletos_drive_fila(int), public.boleto_drive_ok(bigint,text,text,text,text) from public, anon, authenticated;
grant execute on function public.boletos_drive_fila(int), public.boleto_drive_ok(bigint,text,text,text,text) to service_role;
grant execute on function public.boleto_nome_drive(date,text,numeric) to authenticated, service_role;
