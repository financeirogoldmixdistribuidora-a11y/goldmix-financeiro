-- 56 · Conciliação bancária (substitui o sistema próprio da Letícia) – 1ª versão: Itaú, recebimentos por Pix
--   • conc_contas      → contas do Volpe que entram na conciliação (341F, 341N, 341B, ITCD…) e a agência/conta no banco
--   • conc_pagadores   → mapeamento "quem pagou no banco" → cliente (ótica) do Volpe; um pagador pode pagar para várias óticas
--   • conc_importacoes → cada arquivo do banco importado (Excel "extrato a receber" do Itaú)
--   • conc_banco       → linhas do arquivo do banco (chave = Identificador do Pagamento/E2E: importar de novo não duplica)
--   • conc_volpe       → movimentos das contas no Volpe (FI_MOVFIN com data de pagamento), trazidos pela sincronização
--   • conc_volpe_saldo → saldo de cada conta no Volpe ao fim de cada dia (últimos meses)
--   • conc_vinculos    → linhas do banco ligadas às do Volpe (1 × 1, 1 × várias, várias × 1)
--   • conc_dias        → fechamento de cada conta × dia: OK (tudo ligado) ou divergência justificada
-- Módulo "conciliacao" por unidade: Ver = acompanha · Ver e lançar = importa, liga, mapeia e fecha os dias.
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo.

insert into public.modulos values ('conciliacao','Conciliação bancária') on conflict (codigo) do nothing;

-- nome sem acento, maiúsculo e com espaços simples (o mesmo que a página faz)
create or replace function public.conc_norm(t text) returns text language sql immutable as $$
  select nullif(regexp_replace(translate(upper(trim(coalesce(t, ''))), 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ', 'AAAAAEEEEIIIIOOOOOUUUUCN'), '\s+', ' ', 'g'), '') $$;
create or replace function public.conc_dig(t text) returns text language sql immutable as $$
  select nullif(regexp_replace(coalesce(t, ''), '\D', '', 'g'), '') $$;

create table if not exists public.conc_contas(
  codigo text primary key,                                  -- FK_CONTA do Volpe
  empresa text not null references public.empresas(codigo),
  banco text not null default 'Itaú',
  agencia text, conta text,                                 -- como no arquivo do banco (só números); gravadas na 1ª importação de cada conta
  nome text, ativa boolean not null default true);
insert into public.conc_contas(codigo, empresa, banco, agencia, conta, nome) values
  ('341F','FOR','Itaú',null,null,'Itaú Fortaleza'),
  ('341N','NAT','Itaú',null,null,'Itaú Natal'),
  ('341B','BEL','Itaú',null,null,'Itaú Belém'),
  ('ITCD','LAB','Itaú',null,null,'Itaú Next Lab')
on conflict (codigo) do nothing;

create or replace function public.conc_ve(p_conta text) returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from conc_contas c where c.codigo = p_conta and pode_ver('conciliacao', c.empresa)) $$;
create or replace function public.conc_edita(p_conta text) returns boolean language sql stable security definer set search_path=public as $$
  select ver_como() is null and exists(select 1 from conc_contas c where c.codigo = p_conta and pode_editar('conciliacao', c.empresa)) $$;
grant execute on function public.conc_ve(text), public.conc_edita(text), public.conc_norm(text), public.conc_dig(text) to authenticated;

create table if not exists public.conc_pagadores(
  id bigint generated always as identity primary key,
  nome text not null check (length(trim(nome)) >= 2),       -- como vem no banco
  nome_norm text generated always as (public.conc_norm(nome)) stored,
  doc text,                                                 -- CPF/CNPJ (só números), aprendido dos arquivos do banco
  cliente int not null,                                     -- código do cliente no Volpe
  cliente_nome text,                                        -- ótica (referência no sistema)
  empresa text references public.empresas(codigo),          -- vazio = qualquer unidade
  data date not null default current_date,
  origem text not null default 'manual' check (origem in ('carga','manual','sugestao')),
  criado_por uuid default auth.uid(), criado_em timestamptz not null default now(),
  unique (nome_norm, cliente));
create index if not exists conc_pagadores_doc on public.conc_pagadores(doc);
create index if not exists conc_pagadores_cli on public.conc_pagadores(cliente);

create table if not exists public.conc_importacoes(
  id bigint generated always as identity primary key,
  conta text not null references public.conc_contas(codigo),
  tipo text not null default 'pix' check (tipo in ('pix')),
  arquivo text, ini date, fim date, linhas int not null default 0, novas int not null default 0,
  por uuid default auth.uid(), em timestamptz not null default now(),
  drive_em timestamptz, drive_msg text);                    -- backup na planilha do Drive (Apps Script)

create table if not exists public.conc_banco(
  id bigint generated always as identity primary key,
  conta text not null references public.conc_contas(codigo),
  data date not null,                                       -- data contábil
  hora text, tipo text,                                     -- Qr Code / Transferência
  e2e text not null unique,                                 -- Identificador do Pagamento
  valor numeric(14,2) not null,                             -- Valor Restante (recebido − devolvido)
  recebido numeric(14,2), tarifa numeric(14,2), devolvido numeric(14,2),
  doc text, nome text, chave text, txid text,
  importacao_id bigint references public.conc_importacoes(id) on delete set null,
  criado_em timestamptz not null default now());
create index if not exists conc_banco_dia on public.conc_banco(conta, data);

create table if not exists public.conc_volpe(
  id bigint primary key,                                    -- PK_ID do FI_MOVFIN
  conta text not null, empresa text, data date not null,
  movto text not null check (movto in ('C','D')),
  valor numeric(14,2) not null,
  cliente int, cliente_nome text, razao text, cnpj text,
  documento text, nrodoc text, referencia text, tipo text, origem text,
  incluido_em text, incluido_por int,
  sincronizado_em timestamptz);
create index if not exists conc_volpe_dia on public.conc_volpe(conta, data);

create table if not exists public.conc_volpe_saldo(
  conta text not null, data date not null, saldo numeric(16,2) not null, sincronizado_em timestamptz,
  primary key (conta, data));

create table if not exists public.conc_vinculos(
  id bigint generated always as identity primary key,
  conta text not null references public.conc_contas(codigo),
  data date not null,
  banco_ids bigint[] not null default '{}', volpe_ids bigint[] not null default '{}',
  tipo text not null default 'manual' check (tipo in ('auto','manual')),
  obs text, por uuid default auth.uid(), em timestamptz not null default now());
create index if not exists conc_vinculos_dia on public.conc_vinculos(conta, data);

create table if not exists public.conc_dias(
  conta text not null references public.conc_contas(codigo), data date not null,
  status text not null check (status in ('ok','divergencia')),
  banco_total numeric(14,2), sistema_total numeric(14,2), diferenca numeric(14,2),
  justificativa text, por uuid default auth.uid(), em timestamptz not null default now(),
  primary key (conta, data));

-- leitura
alter table public.conc_contas enable row level security;
alter table public.conc_pagadores enable row level security;
alter table public.conc_importacoes enable row level security;
alter table public.conc_banco enable row level security;
alter table public.conc_volpe enable row level security;
alter table public.conc_volpe_saldo enable row level security;
alter table public.conc_vinculos enable row level security;
alter table public.conc_dias enable row level security;
do $$ declare t text; begin
  foreach t in array array['conc_contas','conc_pagadores','conc_importacoes','conc_banco','conc_volpe','conc_volpe_saldo','conc_vinculos','conc_dias'] loop
    execute format('drop policy if exists ler on public.%I', t);
    execute format('drop policy if exists gravar on public.%I', t);
    execute format('drop policy if exists alterar on public.%I', t);
    execute format('drop policy if exists apagar on public.%I', t);
    execute format('grant select on public.%I to authenticated; grant all on public.%I to service_role', t, t);
  end loop; end $$;
create policy ler on public.conc_contas for select to authenticated using (tem_modulo('conciliacao'));
create policy ler on public.conc_pagadores for select to authenticated using (tem_modulo('conciliacao'));
create policy ler on public.conc_importacoes for select to authenticated using (conc_ve(conta));
create policy ler on public.conc_banco for select to authenticated using (conc_ve(conta));
create policy ler on public.conc_volpe for select to authenticated using (conc_ve(conta));
create policy ler on public.conc_volpe_saldo for select to authenticated using (conc_ve(conta));
create policy ler on public.conc_vinculos for select to authenticated using (conc_ve(conta));
create policy ler on public.conc_dias for select to authenticated using (conc_ve(conta));
-- mapeamento: quem lança na conciliação cadastra, corrige e apaga direto
create policy gravar on public.conc_pagadores for insert to authenticated with check (edita_modulo('conciliacao') and criado_por = auth.uid());
create policy alterar on public.conc_pagadores for update to authenticated using (edita_modulo('conciliacao')) with check (edita_modulo('conciliacao'));
create policy apagar on public.conc_pagadores for delete to authenticated using (edita_modulo('conciliacao'));
grant insert, update, delete on public.conc_pagadores to authenticated;
-- agência/conta do banco (para reconhecer o arquivo): administradores
create policy alterar on public.conc_contas for update to authenticated using (ver_como() is null and eh_admin()) with check (eh_admin());
grant update on public.conc_contas to authenticated;

-- carga do mapeamento (Excel exportado do sistema antigo ou do Drive): ignora o que já existe
create or replace function public.conc_pagadores_carga(p jsonb) returns int
language plpgsql security definer set search_path=public as $$
declare n int;
begin
  if not edita_modulo('conciliacao') then raise exception 'Sem permissão para lançar na conciliação.'; end if;
  insert into conc_pagadores(nome, doc, cliente, cliente_nome, empresa, data, origem, criado_por)
  select trim(x->>'nome'), conc_dig(x->>'doc'), (x->>'cliente')::int, nullif(trim(x->>'cliente_nome'), ''),
         nullif(x->>'empresa', ''), coalesce(nullif(x->>'data', '')::date, current_date), 'carga', auth.uid()
  from jsonb_array_elements(p) x
  where length(trim(coalesce(x->>'nome', ''))) >= 2 and (x->>'cliente') ~ '^\d+$'
  on conflict (nome_norm, cliente) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- importa as linhas do arquivo do banco; devolve quantas eram novas. Também ensina o CPF/CNPJ aos pagadores sem documento.
create or replace function public.conc_importar(p_conta text, p_arquivo text, p_ini date, p_fim date, p_linhas jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare imp bigint; n int; tot int := jsonb_array_length(p_linhas);
begin
  if not conc_edita(p_conta) then raise exception 'Sem permissão para importar nesta conta.'; end if;
  insert into conc_importacoes(conta, arquivo, ini, fim, linhas) values (p_conta, p_arquivo, p_ini, p_fim, tot) returning id into imp;
  insert into conc_banco(conta, data, hora, tipo, e2e, valor, recebido, tarifa, devolvido, doc, nome, chave, txid, importacao_id)
  select p_conta, (x->>'data')::date, x->>'hora', x->>'tipo', x->>'e2e', (x->>'valor')::numeric, (x->>'recebido')::numeric,
         (x->>'tarifa')::numeric, (x->>'devolvido')::numeric, conc_dig(x->>'doc'), trim(x->>'nome'), x->>'chave', x->>'txid', imp
  from jsonb_array_elements(p_linhas) x
  where coalesce(x->>'e2e', '') <> ''
  on conflict (e2e) do nothing;
  get diagnostics n = row_count;
  update conc_importacoes set novas = n, drive_em = case when n = 0 then now() end, drive_msg = case when n = 0 then 'nada novo' end where id = imp;
  update conc_pagadores p set doc = b.doc
    from (select distinct on (conc_norm(nome)) conc_norm(nome) nn, conc_dig(doc) doc from conc_banco where importacao_id = imp and doc is not null) b
   where p.doc is null and p.nome_norm = b.nn;
  return jsonb_build_object('importacao', imp, 'linhas', tot, 'novas', n);
end $$;

-- liga linhas do banco às do Volpe (cada linha só pode estar em uma ligação)
create or replace function public.conc_vincular(p_conta text, p_data date, p_grupos jsonb) returns int
language plpgsql security definer set search_path=public as $$
declare g jsonb; b bigint[]; v bigint[]; n int := 0;
begin
  if not conc_edita(p_conta) then raise exception 'Sem permissão para conciliar nesta conta.'; end if;
  if exists(select 1 from conc_dias where conta = p_conta and data = p_data) then raise exception 'Este dia já está fechado. Reabra antes de mudar.'; end if;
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
  if exists(select 1 from conc_dias where conta = x.conta and data = x.data) then raise exception 'Este dia já está fechado. Reabra antes de mudar.'; end if;
  delete from conc_vinculos where id = p_id;
end $$;

-- fecha o dia: OK se tudo estiver ligado; senão precisa de justificativa (divergência justificada)
create or replace function public.conc_fechar_dia(p_conta text, p_data date, p_justificativa text default null) returns text
language plpgsql security definer set search_path=public as $$
declare bt numeric; st numeric; soltos int; s text;
begin
  if not conc_edita(p_conta) then raise exception 'Sem permissão para conciliar nesta conta.'; end if;
  select coalesce(sum(valor), 0) into bt from conc_banco where conta = p_conta and data = p_data;
  select coalesce(sum(valor), 0) into st from conc_volpe where conta = p_conta and data = p_data and movto = 'C';
  select count(*) into soltos from (
    select id from conc_banco b where conta = p_conta and data = p_data
      and not exists(select 1 from conc_vinculos x where x.conta = p_conta and b.id = any(x.banco_ids))
    union all
    select id from conc_volpe v where conta = p_conta and data = p_data and movto = 'C'
      and not exists(select 1 from conc_vinculos x where x.conta = p_conta and v.id = any(x.volpe_ids))) z;
  p_justificativa := nullif(trim(coalesce(p_justificativa, '')), '');
  s := case when soltos = 0 and abs(bt - st) < 0.005 then 'ok' else 'divergencia' end;
  if s = 'divergencia' and p_justificativa is null then
    raise exception 'Ainda há % linha(s) sem ligação (diferença R$ %). Escreva a justificativa para fechar com divergência.', soltos, replace(to_char(round(bt - st, 2), 'FM999999990.00'), '.', ','); end if;
  insert into conc_dias(conta, data, status, banco_total, sistema_total, diferenca, justificativa, por, em)
    values (p_conta, p_data, s, bt, st, bt - st, p_justificativa, auth.uid(), now())
  on conflict (conta, data) do update set status = excluded.status, banco_total = excluded.banco_total, sistema_total = excluded.sistema_total,
    diferenca = excluded.diferenca, justificativa = excluded.justificativa, por = excluded.por, em = excluded.em;
  return s;
end $$;

create or replace function public.conc_reabrir_dia(p_conta text, p_data date) returns void
language plpgsql security definer set search_path=public as $$
begin
  if not conc_edita(p_conta) then raise exception 'Sem permissão para conciliar nesta conta.'; end if;
  delete from conc_dias where conta = p_conta and data = p_data;
end $$;

-- agência/conta do arquivo → conta do Volpe (administrador grava na 1ª importação de cada conta)
create or replace function public.conc_conta_banco(p_codigo text, p_agencia text, p_conta text) returns void
language plpgsql security definer set search_path=public as $$
begin
  if not (ver_como() is null and eh_admin()) then raise exception 'Só administradores ligam a conta do banco à conta do Volpe.'; end if;
  update conc_contas set agencia = conc_dig(p_agencia), conta = conc_dig(p_conta) where codigo = p_codigo;
end $$;

revoke execute on function public.conc_pagadores_carga(jsonb), public.conc_importar(text,text,date,date,jsonb), public.conc_vincular(text,date,jsonb),
  public.conc_desvincular(bigint), public.conc_fechar_dia(text,date,text), public.conc_reabrir_dia(text,date), public.conc_conta_banco(text,text,text) from anon, public;
grant execute on function public.conc_pagadores_carga(jsonb), public.conc_importar(text,text,date,date,jsonb), public.conc_vincular(text,date,jsonb),
  public.conc_desvincular(bigint), public.conc_fechar_dia(text,date,text), public.conc_reabrir_dia(text,date), public.conc_conta_banco(text,text,text) to authenticated;

-- painel: por conta × dia, quantas linhas e quanto há no banco e no Volpe (entradas) e quantas já estão ligadas
create or replace function public.conc_resumo(p_ini date, p_fim date)
returns table(conta text, data date, banco_n int, banco_v numeric, banco_lig int, volpe_n int, volpe_v numeric, volpe_lig int)
language sql stable security definer set search_path=public as $$
  with b as (select b.conta, b.data, count(*)::int n, sum(b.valor) v,
                    count(*) filter (where exists(select 1 from conc_vinculos x where x.conta = b.conta and b.id = any(x.banco_ids)))::int lig
               from conc_banco b where b.data between p_ini and p_fim and conc_ve(b.conta) group by 1, 2),
       v as (select v.conta, v.data, count(*)::int n, sum(v.valor) v,
                    count(*) filter (where exists(select 1 from conc_vinculos x where x.conta = v.conta and v.id = any(x.volpe_ids)))::int lig
               from conc_volpe v where v.movto = 'C' and v.data between p_ini and p_fim and conc_ve(v.conta) group by 1, 2)
  select coalesce(b.conta, v.conta), coalesce(b.data, v.data), coalesce(b.n, 0), coalesce(b.v, 0), coalesce(b.lig, 0),
         coalesce(v.n, 0), coalesce(v.v, 0), coalesce(v.lig, 0)
  from b full join v on v.conta = b.conta and v.data = b.data $$;
revoke execute on function public.conc_resumo(date,date) from anon, public;
grant execute on function public.conc_resumo(date,date) to authenticated;

-- Backup no Drive (Apps Script com a chave secreta): importações ainda não copiadas para a planilha do banco
drop function if exists public.conc_drive_fila(int);   -- (o SQL 58 troca esta função; rodar o 58 de novo depois do 56)
create or replace function public.conc_drive_fila(p_limite int default 20)
returns table(id bigint, conta text, empresa text, banco text, ano text, arquivo text, linhas jsonb)
language sql stable security definer set search_path=public as $$
  select i.id, i.conta, c.empresa, c.banco, to_char(coalesce(i.ini, i.em::date), 'YYYY'), i.arquivo,
         coalesce((select jsonb_agg(jsonb_build_object('data', b.data, 'hora', b.hora, 'tipo', b.tipo, 'e2e', b.e2e, 'valor', b.valor,
                    'recebido', b.recebido, 'tarifa', b.tarifa, 'devolvido', b.devolvido, 'doc', b.doc, 'nome', b.nome) order by b.data, b.hora)
                   from conc_banco b where b.importacao_id = i.id), '[]')
  from conc_importacoes i join conc_contas c on c.codigo = i.conta
  where i.drive_em is null order by i.id limit p_limite $$;
create or replace function public.conc_drive_ok(p_id bigint, p_msg text default null) returns void
language sql security definer set search_path=public as $$
  update conc_importacoes set drive_em = now(), drive_msg = p_msg where id = p_id $$;
revoke all on function public.conc_drive_fila(int), public.conc_drive_ok(bigint,text) from public, anon, authenticated;
grant execute on function public.conc_drive_fila(int), public.conc_drive_ok(bigint,text) to service_role;

-- botão "Atualizar agora" (SQL 44/50): novo alvo "conciliacao"
alter table public.atualizar_pedidos drop constraint if exists atualizar_pedidos_alvo_check;
alter table public.atualizar_pedidos add constraint atualizar_pedidos_alvo_check
  check (alvo in ('titulos','pagos','vendas','dre','fiscal_apuracao','lab','receber','atividades','conciliacao'));
create or replace function public.pedir_atualizacao(p_alvos text[]) returns table(id bigint, alvo text, status text)
language plpgsql security definer set search_path=public as $$
declare a text; r record; mods text[];
begin
  if ver_como() is not null then raise exception 'No "Ver como" não dá para atualizar.'; end if;
  foreach a in array p_alvos loop
    mods := case a when 'titulos' then array['pagamentos','contas','fluxo','endiv','resumo']
                   when 'lab' then array['atendimento','cobranca']
                   when 'pagos' then array['pagamentos','contas','fluxo','endiv','fechamento','dre']
                   when 'vendas' then array['fluxo','fechamento','dre']
                   when 'dre' then array['dre','fechamento']
                   when 'fiscal_apuracao' then array['fiscal_apuracao']
                   when 'receber' then array['receber']
                   when 'atividades' then array['atividades']
                   when 'conciliacao' then array['conciliacao'] end;
    if mods is null then raise exception 'Atualização desconhecida: %', a; end if;
    if not (eh_admin() or exists(select 1 from unnest(mods) m where tem_modulo(m))) then raise exception 'Sem acesso para atualizar %', a; end if;
    select p.id, p.alvo, p.status into r from atualizar_pedidos p
      where p.alvo = a and (p.status in ('pendente','rodando') or (p.status = 'feito' and p.terminado_em > now() - interval '3 minutes'))
      order by p.id desc limit 1;
    if r.id is null then
      insert into atualizar_pedidos(alvo) values (a) returning atualizar_pedidos.id, atualizar_pedidos.alvo, atualizar_pedidos.status into r;
    end if;
    id := r.id; alvo := r.alvo; status := r.status; return next;
  end loop;
end $$;
revoke execute on function public.pedir_atualizacao(text[]) from anon, public;
grant execute on function public.pedir_atualizacao(text[]) to authenticated;
