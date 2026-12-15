-- 36 · Boletos no Drive no padrão do financeiro
--   nome:  "AAAA.MM.DD - BOLETO - MOTIVO.pdf"  (data = vencimento; motivo = fornecedor do Volpe + "NF nº" quando tiver;
--           pode ser trocado na tela: "renomear")
--   pasta: "<unidade>/<AAAA CIDADE>/<AAAA.MM CIDADE>"  (mês do vencimento; cria a pasta se faltar)
--   unidade: a do título do Volpe; antes de ligar, pelo CNPJ do pagador escrito no boleto (tabela empresa_cnpjs)
--   arquivo igual que já esteja na pasta (ex.: arquivado à mão) não é duplicado: o script adota o que já existe e mantém o nome.
-- Pode rodar de novo sem problema.

alter table public.boletos add column if not exists cnpjs text[];                 -- todos os CNPJs escritos no boleto
alter table public.boletos add column if not exists motivo_drive text;            -- motivo digitado na tela (vence o automático)
alter table public.boletos add column if not exists drive_mes text;   -- AAAA.MM da pasta onde está (muda se o vencimento mudar)
alter table public.boletos add column if not exists drive_manter_nome boolean not null default false;

-- CNPJs das empresas do grupo (pagador do boleto) → unidade. Pode ser o CNPJ inteiro (14) ou a raiz (8 dígitos).
create table if not exists public.empresa_cnpjs(
  cnpj text primary key check (cnpj ~ '^\d{8}(\d{6})?$'),
  empresa text not null references public.empresas(codigo));
alter table public.empresa_cnpjs enable row level security;
drop policy if exists ler on public.empresa_cnpjs;
create policy ler on public.empresa_cnpjs for select to authenticated using (true);
drop policy if exists admin on public.empresa_cnpjs;
create policy admin on public.empresa_cnpjs for all to authenticated using (eh_admin()) with check (eh_admin());
grant select, insert, update, delete on public.empresa_cnpjs to authenticated;
grant all on public.empresa_cnpjs to service_role;

create or replace function public.boleto_empresa_prevista(p_cnpjs text[], p_benef text) returns text
language sql stable security definer set search_path=public as $$
  select e.empresa from empresa_cnpjs e, unnest(coalesce(p_cnpjs, '{}')) c(x)
   where c.x is distinct from p_benef and (c.x = e.cnpj or (length(e.cnpj) = 8 and left(c.x, 8) = e.cnpj))
   order by length(e.cnpj) desc limit 1
$$;

-- texto em maiúsculas, sem acento e sem caracteres proibidos em nome de arquivo
create or replace function public.texto_arquivo(p text) returns text language sql immutable as $$
  select nullif(left(trim(regexp_replace(regexp_replace(
           translate(upper(coalesce(p, '')), 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ', 'AAAAAEEEEIIIIOOOOOUUUUCN'),
           '[\\/:*?"<>|]+', ' ', 'g'), '\s+', ' ', 'g')), 70), '')
$$;

-- "NF 28837" a partir do nº do documento do Volpe (ex.: 28837-1/3 → NF 28837); nada se não houver número
create or replace function public.nf_do_documento(p_doc text, p_tipo text) returns text language sql immutable as $$
  select case when coalesce(p_tipo, '') ~* '^(NF|NFE|NFS|DUP|FAT)' and substring(coalesce(p_doc, '') from '^\s*(\d{3,})') is not null
              then 'NF ' || substring(p_doc from '^\s*(\d{3,})') end
$$;

create or replace function public.boleto_nome_drive(p_venc date, p_motivo text) returns text language sql immutable as $$
  select coalesce(to_char(p_venc, 'YYYY.MM.DD'), 'SEM VENCIMENTO') || ' - BOLETO - ' || coalesce(texto_arquivo(p_motivo), 'A IDENTIFICAR') || '.pdf'
$$;
drop function if exists public.boleto_nome_drive(date, text, numeric);

-- motivo do boleto (vale também para a tela)
create or replace function public.boleto_motivo(p_id bigint) returns text language sql stable security definer set search_path=public as $$
  with b as (select * from boletos where id = p_id),
       t as (select coalesce(max(fornecedor), max(referencia)) forn, max(documento) doc, max(tipo_doc) tipo
               from (select fornecedor, referencia, documento, tipo_doc from titulos_pagar where volpe_id = (select volpe_id from b)
                     union all select fornecedor, referencia, documento, tipo_doc from titulos_pagos where volpe_id = (select volpe_id from b)) x)
  select coalesce(nullif(trim(b.motivo_drive), ''),
                  case when b.status = 'vinculado' and t.forn is not null then concat_ws(' ', t.forn, nf_do_documento(t.doc, t.tipo)) end,
                  b.beneficiario, b.remetente)
    from b, t
$$;
grant execute on function public.boleto_motivo(bigint) to authenticated;

drop function if exists public.boletos_drive_fila(int);
create or replace function public.boletos_drive_fila(p_limite int default 40)
returns table(id bigint, arquivo text, drive_id text, destino text, ano text, mes text, nome text, manter boolean)
language sql stable security definer set search_path=public as $$
  with b as (
    select x.*,
           case when x.status = 'descartado' then 'DESC'
                when x.status = 'vinculado' and x.empresa is not null then x.empresa
                else coalesce(boleto_empresa_prevista(x.cnpjs, x.cnpj_benef), 'IDENT') end dest,
           boleto_nome_drive(x.vencimento, boleto_motivo(x.id)) nome_novo,
           coalesce(x.vencimento, x.recebido_em::date, current_date) dref
      from boletos x
     where x.arquivo is not null and not (x.status = 'descartado' and x.drive_id is null))
  select b.id, b.arquivo, b.drive_id, b.dest, to_char(b.dref, 'YYYY'), to_char(b.dref, 'MM'),
         case when b.dest = 'DESC' or b.drive_manter_nome then coalesce(b.drive_nome, b.nome_novo) else b.nome_novo end,
         b.drive_manter_nome
    from b
   where b.drive_id is null or b.drive_destino is distinct from b.dest
      or (b.dest <> 'DESC' and not b.drive_manter_nome and b.drive_nome is distinct from b.nome_novo)
      or (b.dest not in ('DESC', 'IDENT') and b.drive_mes is distinct from to_char(b.dref, 'YYYY.MM'))
   order by b.id
   limit p_limite
$$;

drop function if exists public.boleto_drive_ok(bigint, text, text, text, text);
create or replace function public.boleto_drive_ok(p_id bigint, p_drive_id text, p_url text, p_destino text, p_nome text,
                                                  p_mes text default null, p_manter boolean default false) returns void
language sql security definer set search_path=public as $$
  update boletos set drive_id = p_drive_id, drive_url = p_url, drive_destino = p_destino, drive_nome = p_nome,
         drive_mes = p_mes, drive_manter_nome = drive_manter_nome or coalesce(p_manter, false) where id = p_id
$$;
revoke all on function public.boletos_drive_fila(int), public.boleto_drive_ok(bigint,text,text,text,text,text,boolean) from public, anon, authenticated;
grant execute on function public.boletos_drive_fila(int), public.boleto_drive_ok(bigint,text,text,text,text,text,boolean) to service_role;

-- trocar o motivo pela tela (o nome no Drive muda na próxima volta do script)
create or replace function public.boleto_renomear(p_id bigint, p_motivo text) returns void language plpgsql security definer set search_path=public as $$
begin
  if ver_como() is not null or not (eh_admin() or tem_modulo('pagamentos')) then raise exception 'Sem permissão.'; end if;
  update boletos set motivo_drive = nullif(trim(p_motivo), ''), drive_manter_nome = false where id = p_id;
end $$;
grant execute on function public.boleto_renomear(bigint, text) to authenticated;
