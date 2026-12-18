-- 58 · Conciliação bancária – ajustes de 18/12/2026 (rodar depois do 56)
--   • Todas as contas que a Letícia concilia: Itaú (341F, 341N, 341B, ITCD), Bradesco (237F, 237L), BNB (BNBF),
--     Itaú Garantia (341G) e Inter (077F, 077N, 077B).
--   • O dia fica CONCILIADO quando o saldo do extrato bate com o saldo do sistema (Volpe) – não pelos recebimentos.
--     Clicar no dia do painel abre a "Conferência diária": saldo do extrato × saldo do sistema; diferente → motivo e observação.
--   • Extrato completo de qualquer banco (Excel, CSV, OFX ou colado): conc_extrato (lançamentos) e conc_banco_saldo (saldo do dia).
--   • Ligações dos recebimentos não travam mais com o dia fechado (o fechamento agora é pelo saldo).
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo.

alter table public.conc_contas add column if not exists rotulo text;      -- coluna CONTA da planilha do Drive (ITAU, BRADESCO, INTER…)
alter table public.conc_contas add column if not exists arquivo text;     -- começo do nome da planilha do banco no Drive
alter table public.conc_contas add column if not exists ordem int not null default 0;
insert into public.conc_contas(codigo, empresa, banco, nome, ordem) values
  ('237F','FOR','Bradesco','Bradesco Fortaleza',20), ('237L','LAB','Bradesco','Bradesco Next Lab',21),
  ('BNBF','FOR','BNB','BNB Fortaleza',30),
  ('341G','FOR','Itaú Garantia','Itaú Conta Garantia',40),
  ('077F','FOR','Inter','Inter Fortaleza',50), ('077N','NAT','Inter','Inter Natal',51), ('077B','BEL','Inter','Inter Belém',52)
on conflict (codigo) do nothing;
update public.conc_contas set ordem = case codigo when '341F' then 10 when '341N' then 11 when '341B' then 12 when 'ITCD' then 13 else ordem end where banco = 'Itaú';
update public.conc_contas set rotulo = coalesce(rotulo, case banco when 'Itaú' then 'ITAU' when 'Bradesco' then 'BRADESCO' when 'BNB' then 'BNBF' when 'Itaú Garantia' then 'GARANTIA' when 'Inter' then 'INTER' end),
                              arquivo = coalesce(arquivo, case banco when 'Itaú' then 'ITAU' when 'Bradesco' then 'BRADESCO' when 'BNB' then 'BNBF' when 'Itaú Garantia' then 'ITAU-GARANTIA' when 'Inter' then 'INTER' end);

-- conferência do dia pelo saldo
alter table public.conc_dias add column if not exists saldo_banco numeric(16,2);
alter table public.conc_dias add column if not exists saldo_sistema numeric(16,2);
alter table public.conc_dias add column if not exists motivo text;
alter table public.conc_dias add column if not exists obs text;
alter table public.conc_dias add column if not exists direto boolean not null default false;   -- "Marcar dia como OK direto"

create or replace function public.conc_conferir_dia(p_conta text, p_data date, p_saldo_banco numeric, p_saldo_sistema numeric,
  p_motivo text default null, p_obs text default null, p_direto boolean default false) returns text
language plpgsql security definer set search_path=public as $$
declare s text; d numeric;
begin
  if not conc_edita(p_conta) then raise exception 'Sem permissão para conciliar nesta conta.'; end if;
  p_motivo := nullif(trim(coalesce(p_motivo, '')), ''); p_obs := nullif(trim(coalesce(p_obs, '')), '');
  if not p_direto and (p_saldo_banco is null or p_saldo_sistema is null) then raise exception 'Informe o saldo do extrato e o saldo do sistema.'; end if;
  d := coalesce(p_saldo_banco, 0) - coalesce(p_saldo_sistema, 0);
  s := case when p_direto or abs(d) < 0.005 then 'ok' else 'divergencia' end;
  if s = 'divergencia' and (p_motivo is null or p_obs is null) then raise exception 'Com divergência: escolha o motivo e escreva a observação.'; end if;
  insert into conc_dias(conta, data, status, saldo_banco, saldo_sistema, diferenca, motivo, obs, justificativa, direto, por, em)
    values (p_conta, p_data, s, p_saldo_banco, p_saldo_sistema, case when p_saldo_banco is null then null else d end,
            case when s = 'ok' then null else p_motivo end, p_obs, p_obs, p_direto, auth.uid(), now())
  on conflict (conta, data) do update set status = excluded.status, saldo_banco = excluded.saldo_banco, saldo_sistema = excluded.saldo_sistema,
    diferenca = excluded.diferenca, motivo = excluded.motivo, obs = excluded.obs, justificativa = excluded.justificativa, direto = excluded.direto,
    por = excluded.por, em = excluded.em;
  return s;
end $$;
revoke execute on function public.conc_conferir_dia(text,date,numeric,numeric,text,text,boolean) from anon, public;
grant execute on function public.conc_conferir_dia(text,date,numeric,numeric,text,text,boolean) to authenticated;

-- ligações dos recebimentos: sem trava do dia fechado
create or replace function public.conc_vincular(p_conta text, p_data date, p_grupos jsonb) returns int
language plpgsql security definer set search_path=public as $$
declare g jsonb; b bigint[]; v bigint[]; n int := 0;
begin
  if not conc_edita(p_conta) then raise exception 'Sem permissão para conciliar nesta conta.'; end if;
  for g in select * from jsonb_array_elements(p_grupos) loop
    b := coalesce(array(select jsonb_array_elements_text(g->'b')::bigint), '{}');
    v := coalesce(array(select jsonb_array_elements_text(g->'v')::bigint), '{}');
    if cardinality(b) = 0 and cardinality(v) = 0 then continue; end if;
    if exists(select 1 from conc_vinculos x where x.conta = p_conta and (x.banco_ids && b or x.volpe_ids && v)) then
      raise exception 'Uma das linhas já está ligada. Desfaça a ligação antes.'; end if;
    if (select count(*) from conc_banco where id = any(b) and conta = p_conta) <> cardinality(b) then raise exception 'Linha do banco de outra conta.'; end if;
    if (select count(*) from conc_volpe where id = any(v) and conta = p_conta) <> cardinality(v) then raise exception 'Linha do Volpe não encontrada nesta conta (atualize a página).'; end if;
    insert into conc_vinculos(conta, data, banco_ids, volpe_ids, tipo, obs)
      values (p_conta, p_data, b, v, coalesce(nullif(g->>'tipo', ''), 'manual'), nullif(trim(coalesce(g->>'obs', '')), ''));
    n := n + 1;
  end loop;
  return n;
end $$;
create or replace function public.conc_desvincular(p_id bigint) returns void
language plpgsql security definer set search_path=public as $$
declare x conc_vinculos;
begin
  select * into x from conc_vinculos where id = p_id;
  if not found or not conc_edita(x.conta) then raise exception 'Ligação não encontrada.'; end if;
  delete from conc_vinculos where id = p_id;
end $$;

-- Pix colado à mão (bancos sem arquivo detalhado): identificador gerado na página
alter table public.conc_importacoes drop constraint if exists conc_importacoes_tipo_check;
alter table public.conc_importacoes add constraint conc_importacoes_tipo_check check (tipo in ('pix','extrato'));

-- extrato completo de qualquer banco
create table if not exists public.conc_extrato(
  id bigint generated always as identity primary key,
  conta text not null references public.conc_contas(codigo),
  data date not null,
  historico text not null,
  documento text,
  valor numeric(16,2) not null,                             -- crédito positivo, débito negativo
  saldo numeric(16,2),                                      -- saldo da linha, quando o banco informa
  chave text not null,                                      -- FITID do OFX ou data+histórico+valor+ordem (importar de novo não duplica)
  importacao_id bigint references public.conc_importacoes(id) on delete set null,
  criado_em timestamptz not null default now(),
  unique (conta, chave));
create index if not exists conc_extrato_dia on public.conc_extrato(conta, data);

create table if not exists public.conc_banco_saldo(           -- saldo do extrato ao fim do dia
  conta text not null references public.conc_contas(codigo), data date not null,
  saldo numeric(16,2) not null, importacao_id bigint, em timestamptz not null default now(),
  primary key (conta, data));

alter table public.conc_extrato enable row level security;
alter table public.conc_banco_saldo enable row level security;
drop policy if exists ler on public.conc_extrato; drop policy if exists ler on public.conc_banco_saldo;
create policy ler on public.conc_extrato for select to authenticated using (conc_ve(conta));
create policy ler on public.conc_banco_saldo for select to authenticated using (conc_ve(conta));
grant select on public.conc_extrato, public.conc_banco_saldo to authenticated;
grant all on public.conc_extrato, public.conc_banco_saldo to service_role;

create or replace function public.conc_importar_extrato(p_conta text, p_arquivo text, p_ini date, p_fim date, p_linhas jsonb, p_saldos jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare imp bigint; n int; s int; tot int := jsonb_array_length(p_linhas);
begin
  if not conc_edita(p_conta) then raise exception 'Sem permissão para importar nesta conta.'; end if;
  insert into conc_importacoes(conta, tipo, arquivo, ini, fim, linhas) values (p_conta, 'extrato', p_arquivo, p_ini, p_fim, tot) returning id into imp;
  insert into conc_extrato(conta, data, historico, documento, valor, saldo, chave, importacao_id)
  select p_conta, (x->>'data')::date, coalesce(nullif(trim(x->>'historico'), ''), '(sem histórico)'), nullif(trim(x->>'documento'), ''),
         (x->>'valor')::numeric, nullif(x->>'saldo', '')::numeric, x->>'chave', imp
  from jsonb_array_elements(p_linhas) x where coalesce(x->>'chave', '') <> ''
  on conflict (conta, chave) do nothing;
  get diagnostics n = row_count;
  insert into conc_banco_saldo(conta, data, saldo, importacao_id)
  select p_conta, (x->>'data')::date, (x->>'saldo')::numeric, imp from jsonb_array_elements(coalesce(p_saldos, '[]')) x
  where x->>'saldo' is not null
  on conflict (conta, data) do update set saldo = excluded.saldo, importacao_id = excluded.importacao_id, em = now();
  get diagnostics s = row_count;
  update conc_importacoes set novas = n, drive_em = case when n = 0 then now() end, drive_msg = case when n = 0 then 'nada novo' end where id = imp;
  return jsonb_build_object('importacao', imp, 'linhas', tot, 'novas', n, 'saldos', s);
end $$;
revoke execute on function public.conc_importar_extrato(text,text,date,date,jsonb,jsonb) from anon, public;
grant execute on function public.conc_importar_extrato(text,text,date,date,jsonb,jsonb) to authenticated;

-- painel: por conta × dia – movimento no Volpe e no extrato, saldos, Pix ligados
create or replace function public.conc_painel(p_ini date, p_fim date)
returns table(conta text, data date, volpe_n int, extrato_n int, pix_n int, pix_lig int, saldo_sistema numeric, saldo_banco numeric)
language sql stable security definer set search_path=public as $$
  with c as (select codigo from conc_contas where ativa and conc_ve(codigo)),
  d as (select c.codigo conta, g::date data from c cross join generate_series(p_ini, p_fim, interval '1 day') g)
  select d.conta, d.data,
    (select count(*)::int from conc_volpe v where v.conta = d.conta and v.data = d.data),
    (select count(*)::int from conc_extrato e where e.conta = d.conta and e.data = d.data),
    (select count(*)::int from conc_banco b where b.conta = d.conta and b.data = d.data),
    (select count(*)::int from conc_banco b where b.conta = d.conta and b.data = d.data and exists(select 1 from conc_vinculos x where x.conta = b.conta and b.id = any(x.banco_ids))),
    (select s.saldo from conc_volpe_saldo s where s.conta = d.conta and s.data = d.data),
    (select s.saldo from conc_banco_saldo s where s.conta = d.conta and s.data = d.data)
  from d $$;
revoke execute on function public.conc_painel(date,date) from anon, public;
grant execute on function public.conc_painel(date,date) to authenticated;

-- Backup no Drive: Pix (aba PIX RECEBIDOS) e extrato completo (aba CONTA, mesmo formato de hoje)
drop function if exists public.conc_drive_fila(int);
create or replace function public.conc_drive_fila(p_limite int default 20)
returns table(id bigint, tipo text, conta text, empresa text, banco text, rotulo text, arquivo_drive text, ano text, arquivo text, linhas jsonb)
language sql stable security definer set search_path=public as $$
  select i.id, i.tipo, i.conta, c.empresa, c.banco, c.rotulo, c.arquivo, to_char(coalesce(i.ini, i.em::date), 'YYYY'), i.arquivo,
         case when i.tipo = 'pix' then
           coalesce((select jsonb_agg(jsonb_build_object('data', b.data, 'hora', b.hora, 'tipo', b.tipo, 'e2e', b.e2e, 'valor', b.valor,
                      'recebido', b.recebido, 'tarifa', b.tarifa, 'devolvido', b.devolvido, 'doc', b.doc, 'nome', b.nome) order by b.data, b.hora)
                     from conc_banco b where b.importacao_id = i.id), '[]')
         else
           coalesce((select jsonb_agg(z.j order by z.data, z.o, z.id) from (
                       select e.data, 0 o, e.id, jsonb_build_object('data', e.data, 'historico', e.historico, 'valor', e.valor, 'saldo', e.saldo) j
                         from conc_extrato e where e.importacao_id = i.id
                       union all   -- saldo do dia no fim de cada dia, como a linha "SALDO TOTAL DISPONÍVEL DIA" da planilha
                       select s.data, 1, 0, jsonb_build_object('data', s.data, 'historico', 'SALDO TOTAL DISPONÍVEL DIA', 'valor', null, 'saldo', s.saldo)
                         from conc_banco_saldo s where s.importacao_id = i.id) z), '[]')
         end
  from conc_importacoes i join conc_contas c on c.codigo = i.conta
  where i.drive_em is null order by i.id limit p_limite $$;
revoke all on function public.conc_drive_fila(int) from public, anon, authenticated;
grant execute on function public.conc_drive_fila(int) to service_role;
