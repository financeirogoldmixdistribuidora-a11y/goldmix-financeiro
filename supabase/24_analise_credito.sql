-- 24 · Solicitações de Análise de Crédito (substitui as tarefas com "textão" do comercial para o financeiro)
-- Módulo "credito":  Ver = abre solicitações e acompanha SÓ as próprias  ·  Ver e lançar = vê todas, edita, marca etapas.
-- Dados do titular MEI ficam em tabela separada (a lista não lê CPF/RG/CNH/endereço). Documentos em pasta privada.
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo sem estragar nada.

insert into public.modulos values ('credito','Análise de crédito') on conflict (codigo) do nothing;

-- quem vê todas / edita / marca etapas: módulo "credito" com "Ver e lançar" (qualquer unidade) ou administradora
create or replace function public.cred_editor() returns boolean language sql stable security definer set search_path=public as $$
  select ver_como() is null and (eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id = p.usuario_id
    where p.usuario_id = auth.uid() and u.ativo and p.modulo = 'credito' and p.pode_editar)) $$;
create or replace function public.cred_ve_todas() returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id = p.usuario_id
    where p.usuario_id = uid_efetivo() and u.ativo and p.modulo = 'credito' and p.pode_editar) $$;

-- validações de CNPJ e CPF (dígitos verificadores)
create or replace function public.cnpj_valido(c text) returns boolean language plpgsql immutable as $$
declare d int[]; s int; r int; p1 int[] := array[5,4,3,2,9,8,7,6,5,4,3,2]; p2 int[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2]; i int;
begin
  if c !~ '^\d{14}$' or c ~ '^(\d)\1{13}$' then return false; end if;
  d := array(select substr(c, g, 1)::int from generate_series(1, 14) g);
  s := 0; for i in 1..12 loop s := s + d[i] * p1[i]; end loop; r := s % 11; if (case when r < 2 then 0 else 11 - r end) <> d[13] then return false; end if;
  s := 0; for i in 1..13 loop s := s + d[i] * p2[i]; end loop; r := s % 11; return (case when r < 2 then 0 else 11 - r end) = d[14];
end $$;
create or replace function public.cpf_valido(c text) returns boolean language plpgsql immutable as $$
declare d int[]; s int; r int; i int;
begin
  if c !~ '^\d{11}$' or c ~ '^(\d)\1{10}$' then return false; end if;
  d := array(select substr(c, g, 1)::int from generate_series(1, 11) g);
  s := 0; for i in 1..9 loop s := s + d[i] * (11 - i); end loop; r := (s * 10) % 11; if r = 10 then r := 0; end if; if r <> d[10] then return false; end if;
  s := 0; for i in 1..10 loop s := s + d[i] * (12 - i); end loop; r := (s * 10) % 11; if r = 10 then r := 0; end if; return r = d[11];
end $$;

-- ============ listas ============
create table if not exists public.cred_formas(codigo int primary key, nome text not null, fechamento text not null, ordem int not null);
insert into public.cred_formas values
  (1,'À VISTA - ANTECIPADO','À vista',1),(32,'ESPECIAL - ACORDO','Mensal',2),(20,'M - 1 PARC 05 DIAS','Mensal',3),(33,'M - 1 PARC 10 DIAS','Mensal',4),
  (25,'M - 1 PARC 15 DIAS','Mensal',5),(31,'M - 1 PARC 20 DIAS','Mensal',6),(4,'M - 1 PARC 30 DIAS','Mensal',7),(17,'M - 2 PARC 30/60','Mensal',8),
  (21,'M - 3 PARC 10/20/30','Mensal',9),(28,'M - 3 PARC 15/30/45','Mensal',10),(24,'M - 3 PARC 30/60/90','Mensal',11),(22,'M - 4 PARC 15/30/45','Mensal',12),
  (30,'M - 4 PARC 20/40/60/','Mensal',13),(15,'M - 4 PARC 30/60/90','Mensal',14),(29,'Q - 1 PARC 05 DIAS','Quinzenal',15),(3,'Q - 1 PARC 15 DIAS','Quinzenal',16),
  (19,'Q - 2 PARC 15/30','Quinzenal',17),(18,'Q - 2 PARC 20/40','Quinzenal',18),(23,'Q - 2 PARC 30/60','Quinzenal',19),(16,'Q - 3 PARC 30/60/90','Quinzenal',20),
  (27,'Q - 4 PARC 15/30/45/','Quinzenal',21),(2,'S - 1 PARC 05 DIAS','Semanal',22)
  on conflict (codigo) do nothing;

-- vendedores: lista cuidada no sistema pelo financeiro (código do Volpe opcional, para ligar depois à sincronização)
create table if not exists public.cred_vendedores(
  id bigint generated always as identity primary key,
  nome text not null unique check (length(trim(nome)) >= 2),
  codigo_volpe text, ativo boolean not null default true);

-- ============ solicitações ============
create table if not exists public.cred_solicitacoes(
  id bigint generated always as identity primary key,
  criado_por uuid not null default auth.uid() references public.usuarios(id),
  criado_em timestamptz not null default now(),
  fantasia text not null check (length(trim(fantasia)) >= 2),
  cnpj text not null check (cnpj_valido(cnpj)),
  razao text not null check (length(trim(razao)) >= 2),
  whatsapp text not null check (whatsapp ~ '^\d{11}$'),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  mei boolean not null default false,
  limite numeric(14,2) not null check (limite > 0),
  ciclo text not null check (ciclo in ('Semanal','Quinzenal','Mensal','Atacado')),
  forma int not null references public.cred_formas(codigo),
  vendedor bigint not null references public.cred_vendedores(id),
  etapas int not null default 0,
  status text not null default 'pendente' check (status in ('pendente','andamento','concluida')),
  atualizado_em timestamptz not null default now());
create index if not exists cred_sol_cnpj on public.cred_solicitacoes(cnpj);

-- dados pessoais do titular MEI (acesso restrito; não aparecem na lista)
create table if not exists public.cred_titular(
  solicitacao bigint primary key references public.cred_solicitacoes(id) on delete cascade,
  nome text not null check (length(trim(nome)) >= 3),
  nacionalidade text not null default 'Brasileira',
  estado_civil text not null check (estado_civil in ('Solteiro(a)','Casado(a)','Divorciado(a)','Viúvo(a)','Separado(a) judicialmente','União estável')),
  doc_tipo text not null check (doc_tipo in ('RG','CNH')),
  doc_numero text not null check (length(trim(doc_numero)) >= 3 and (doc_tipo <> 'CNH' or doc_numero ~ '^\d{11}$')),
  cpf text not null check (cpf_valido(cpf)),
  cep text not null check (cep ~ '^\d{8}$'),
  logradouro text not null, numero text not null check (numero ~* '^(\d+[A-Za-z]?|S/N)$'), complemento text,
  bairro text not null, cidade text not null,
  uf text not null check (uf in ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO')));

-- etapas: 1 análise feita · 2 contrato emitido · 3 contrato assinado · 4 cadastro e limite no sistema · 5 cliente liberado
create table if not exists public.cred_etapas(
  solicitacao bigint not null references public.cred_solicitacoes(id) on delete cascade,
  etapa int not null check (etapa between 1 and 5),
  por uuid references auth.users(id), em timestamptz,
  primary key (solicitacao, etapa));

create table if not exists public.cred_docs(
  id bigint generated always as identity primary key,
  solicitacao bigint not null references public.cred_solicitacoes(id) on delete cascade,
  categoria text not null check (categoria in ('contrato','serasa')),
  caminho text not null unique, nome text not null,
  por uuid references auth.users(id) default auth.uid(), em timestamptz not null default now(),
  removido_por uuid references auth.users(id), removido_em timestamptz);

create table if not exists public.cred_obs(
  id bigint generated always as identity primary key,
  solicitacao bigint not null references public.cred_solicitacoes(id) on delete cascade,
  texto text not null check (length(trim(texto)) >= 1),
  por uuid references auth.users(id) default auth.uid(), em timestamptz not null default now());

create table if not exists public.cred_historico(
  id bigint generated always as identity primary key,
  solicitacao bigint not null references public.cred_solicitacoes(id) on delete cascade,
  acao text not null, texto text,
  por uuid references auth.users(id) default auth.uid(), em timestamptz not null default now());

-- ============ quem vê / quem mexe ============
create or replace function public.cred_ve(p_id bigint) returns boolean language sql stable security definer set search_path=public as $$
  select cred_ve_todas() or exists(select 1 from cred_solicitacoes s where s.id = p_id and s.criado_por = uid_efetivo()) $$;
-- edita os dados: o financeiro sempre; quem abriu, enquanto nenhuma etapa foi concluída
create or replace function public.cred_pode_editar(p_id bigint) returns boolean language sql stable security definer set search_path=public as $$
  select cred_editor() or (ver_como() is null and exists(select 1 from cred_solicitacoes s where s.id = p_id and s.criado_por = auth.uid() and s.etapas = 0)) $$;
create or replace function public.cred_pode_abrir() returns boolean language sql stable security definer set search_path=public as $$
  select ver_como() is null and (eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id = p.usuario_id where p.usuario_id = auth.uid() and u.ativo and p.modulo = 'credito')) $$;

-- ============ histórico automático ============
create or replace function public.cred_hist_sol() returns trigger language plpgsql security definer set search_path=public as $$
declare mud text[] := '{}'; f text;
begin
  if tg_op = 'INSERT' then insert into cred_historico(solicitacao, acao, texto, por) values (new.id, 'criou', null, new.criado_por); return new; end if;
  new.atualizado_em := now();
  foreach f in array array['fantasia','cnpj','razao','whatsapp','email','mei','limite','ciclo','forma','vendedor'] loop
    if (to_jsonb(new) -> f) is distinct from (to_jsonb(old) -> f) then mud := mud || f; end if;
  end loop;
  if array_length(mud, 1) > 0 then
    insert into cred_historico(solicitacao, acao, texto) values (new.id, 'editou', 'Campos alterados: ' || array_to_string(mud, ', ')); end if;
  return new;
end $$;
drop trigger if exists cred_hist_ins on public.cred_solicitacoes;
drop trigger if exists cred_hist_upd on public.cred_solicitacoes;
create trigger cred_hist_ins after insert on public.cred_solicitacoes for each row execute function public.cred_hist_sol();
create trigger cred_hist_upd before update on public.cred_solicitacoes for each row execute function public.cred_hist_sol();
-- quem abre não escolhe etapas/status: são do banco
create or replace function public.cred_trava() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then new.etapas := 0; new.status := 'pendente'; new.criado_por := coalesce(auth.uid(), new.criado_por); new.criado_em := now();
  elsif current_setting('cred.etapa', true) is distinct from '1' then new.etapas := old.etapas; new.status := old.status; new.criado_por := old.criado_por; new.criado_em := old.criado_em; end if;
  return new;
end $$;
drop trigger if exists cred_trava on public.cred_solicitacoes;
create trigger cred_trava before insert or update on public.cred_solicitacoes for each row execute function public.cred_trava();

create or replace function public.cred_hist_tit() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into cred_historico(solicitacao, acao, texto) values (coalesce(new.solicitacao, old.solicitacao), 'titular',
    case tg_op when 'INSERT' then 'Dados do titular MEI preenchidos' when 'UPDATE' then 'Dados do titular MEI alterados' else 'Dados do titular MEI removidos' end);
  return coalesce(new, old);
end $$;
drop trigger if exists cred_hist_tit on public.cred_titular;
create trigger cred_hist_tit after insert or update or delete on public.cred_titular for each row execute function public.cred_hist_tit();

create or replace function public.cred_hist_doc() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if tg_op = 'INSERT' then insert into cred_historico(solicitacao, acao, texto, por) values (new.solicitacao, 'anexou', (case new.categoria when 'serasa' then 'Análise de crédito (Serasa): ' else 'Contrato social / CCMEI: ' end) || new.nome, new.por);
  elsif new.removido_em is not null and old.removido_em is null then insert into cred_historico(solicitacao, acao, texto, por) values (new.solicitacao, 'removeu', new.nome, new.removido_por); end if;
  return new;
end $$;
drop trigger if exists cred_hist_doc on public.cred_docs;
create trigger cred_hist_doc after insert or update on public.cred_docs for each row execute function public.cred_hist_doc();

create or replace function public.cred_hist_obs() returns trigger language plpgsql security definer set search_path=public as $$
begin insert into cred_historico(solicitacao, acao, texto, por) values (new.solicitacao, 'observou', left(new.texto, 200), new.por); return new; end $$;
drop trigger if exists cred_hist_obs on public.cred_obs;
create trigger cred_hist_obs after insert on public.cred_obs for each row execute function public.cred_hist_obs();

-- ============ etapas (só o financeiro) ============
-- marcar a 5ª exige as 4 anteriores; desmarcar uma das 4 desmarca a 5ª. Status: pendente / andamento / concluida.
create or replace function public.cred_marcar(p_id bigint, p_etapa int, p_feito boolean) returns void language plpgsql security definer set search_path=public as $$
declare n int; nomes text[] := array['Análise de crédito realizada','Contrato emitido','Contrato assinado','Cadastro e limite atualizados no sistema','Cliente liberado para compras'];
begin
  if not cred_editor() then raise exception 'Somente o financeiro marca as etapas.'; end if;
  if p_etapa not between 1 and 5 then raise exception 'Etapa inválida.'; end if;
  perform 1 from cred_solicitacoes where id = p_id for update; if not found then raise exception 'Solicitação não encontrada.'; end if;
  if p_feito then
    if p_etapa = 5 and (select count(*) from cred_etapas where solicitacao = p_id and etapa < 5 and em is not null) < 4 then
      raise exception 'Conclua as quatro etapas anteriores antes de liberar o cliente.'; end if;
    insert into cred_etapas values (p_id, p_etapa, auth.uid(), now()) on conflict (solicitacao, etapa) do update set por = auth.uid(), em = now() where cred_etapas.em is null;
    insert into cred_historico(solicitacao, acao, texto) values (p_id, 'marcou', nomes[p_etapa]);
  else
    update cred_etapas set por = null, em = null where solicitacao = p_id and etapa = p_etapa and em is not null;
    if found then insert into cred_historico(solicitacao, acao, texto) values (p_id, 'desmarcou', nomes[p_etapa]); end if;
    if p_etapa < 5 then
      update cred_etapas set por = null, em = null where solicitacao = p_id and etapa = 5 and em is not null;
      if found then insert into cred_historico(solicitacao, acao, texto) values (p_id, 'desmarcou', nomes[5] || ' (automático: uma etapa anterior foi desmarcada)'); end if;
    end if;
  end if;
  select count(*) into n from cred_etapas where solicitacao = p_id and em is not null;
  perform set_config('cred.etapa', '1', true);
  update cred_solicitacoes set etapas = n, status = case when n = 0 then 'pendente' when n = 5 then 'concluida' else 'andamento' end where id = p_id;
  perform set_config('cred.etapa', '0', true);
end $$;

-- outra solicitação em aberto para o mesmo CNPJ? (só número e situação — não mostra dados de quem não pode ver)
create or replace function public.cred_duplicadas(p_cnpj text, p_id bigint default null) returns table(id bigint, status text, criado_em timestamptz) language sql stable security definer set search_path=public as $$
  select s.id, s.status, s.criado_em from cred_solicitacoes s
   where cred_pode_abrir() and s.cnpj = p_cnpj and s.status <> 'concluida' and (p_id is null or s.id <> p_id) order by s.id $$;

-- documento removido: some da lista, mas fica no histórico (o arquivo continua guardado)
create or replace function public.cred_remover_doc(p_doc bigint) returns void language plpgsql security definer set search_path=public as $$
declare d cred_docs;
begin
  select * into d from cred_docs where id = p_doc for update; if not found or d.removido_em is not null then raise exception 'Documento não encontrado.'; end if;
  if not (cred_editor() or (d.por = auth.uid() and cred_pode_editar(d.solicitacao))) then raise exception 'Sem permissão para remover este documento.'; end if;
  update cred_docs set removido_por = auth.uid(), removido_em = now() where id = p_doc;
end $$;

-- ============ travas (RLS) ============
alter table public.cred_formas enable row level security;
alter table public.cred_vendedores enable row level security;
alter table public.cred_solicitacoes enable row level security;
alter table public.cred_titular enable row level security;
alter table public.cred_etapas enable row level security;
alter table public.cred_docs enable row level security;
alter table public.cred_obs enable row level security;
alter table public.cred_historico enable row level security;
do $$ declare t text; begin
  foreach t in array array['cred_formas','cred_vendedores','cred_solicitacoes','cred_titular','cred_etapas','cred_docs','cred_obs','cred_historico'] loop
    execute format('drop policy if exists ler on public.%I', t); execute format('drop policy if exists criar on public.%I', t);
    execute format('drop policy if exists editar on public.%I', t); execute format('drop policy if exists apagar on public.%I', t);
  end loop; end $$;
create policy ler on public.cred_formas for select to authenticated using (true);
create policy ler on public.cred_vendedores for select to authenticated using (tem_modulo('credito'));
create policy criar on public.cred_vendedores for insert to authenticated with check (cred_editor());
create policy editar on public.cred_vendedores for update to authenticated using (cred_editor()) with check (cred_editor());
create policy ler on public.cred_solicitacoes for select to authenticated using (cred_ve_todas() or criado_por = uid_efetivo());
create policy criar on public.cred_solicitacoes for insert to authenticated with check (cred_pode_abrir() and criado_por = auth.uid());
create policy editar on public.cred_solicitacoes for update to authenticated using (cred_pode_editar(id)) with check (cred_pode_editar(id));
create policy ler on public.cred_titular for select to authenticated using (cred_ve(solicitacao));
create policy criar on public.cred_titular for insert to authenticated with check (cred_pode_editar(solicitacao));
create policy editar on public.cred_titular for update to authenticated using (cred_pode_editar(solicitacao)) with check (cred_pode_editar(solicitacao));
create policy apagar on public.cred_titular for delete to authenticated using (cred_pode_editar(solicitacao));
create policy ler on public.cred_etapas for select to authenticated using (cred_ve(solicitacao));
create policy ler on public.cred_docs for select to authenticated using (cred_ve(solicitacao));
create policy criar on public.cred_docs for insert to authenticated with check (ver_como() is null and por = auth.uid() and cred_ve(solicitacao) and removido_em is null
  and (categoria = 'contrato' or cred_editor() or exists(select 1 from cred_solicitacoes s where s.id = solicitacao and s.criado_por = auth.uid())));
create policy ler on public.cred_obs for select to authenticated using (cred_ve(solicitacao));
create policy criar on public.cred_obs for insert to authenticated with check (ver_como() is null and por = auth.uid() and cred_ve(solicitacao));
create policy ler on public.cred_historico for select to authenticated using (cred_ve(solicitacao));

revoke insert, update, delete on public.cred_formas, public.cred_etapas, public.cred_historico from authenticated;
revoke update, delete on public.cred_docs, public.cred_obs from authenticated;
grant select on public.cred_formas, public.cred_vendedores, public.cred_solicitacoes, public.cred_titular, public.cred_etapas, public.cred_docs, public.cred_obs, public.cred_historico to authenticated;
grant insert, update on public.cred_vendedores to authenticated;
grant insert on public.cred_solicitacoes, public.cred_docs, public.cred_obs to authenticated;
revoke update on public.cred_solicitacoes from authenticated;
grant update (fantasia, cnpj, razao, whatsapp, email, mei, limite, ciclo, forma, vendedor) on public.cred_solicitacoes to authenticated;
grant insert, update, delete on public.cred_titular to authenticated;
grant all on public.cred_formas, public.cred_vendedores, public.cred_solicitacoes, public.cred_titular, public.cred_etapas, public.cred_docs, public.cred_obs, public.cred_historico to service_role;
grant execute on function public.cred_editor(), public.cred_ve_todas(), public.cred_ve(bigint), public.cred_pode_editar(bigint), public.cred_pode_abrir(),
  public.cnpj_valido(text), public.cpf_valido(text), public.cred_marcar(bigint,int,boolean), public.cred_duplicadas(text,bigint), public.cred_remover_doc(bigint) to authenticated;
revoke execute on function public.cred_marcar(bigint,int,boolean), public.cred_remover_doc(bigint) from anon, public;

-- ============ documentos (pasta privada; só abre para quem vê a solicitação) ============
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  values ('cred-docs','cred-docs', false, 15728640, array['image/jpeg','image/png','application/pdf'])
  on conflict (id) do nothing;
drop policy if exists cred_docs_ler on storage.objects;
drop policy if exists cred_docs_enviar on storage.objects;
create policy cred_docs_ler on storage.objects for select to authenticated
  using (bucket_id = 'cred-docs' and (storage.foldername(name))[1] ~ '^\d+$' and public.cred_ve(((storage.foldername(name))[1])::bigint));
create policy cred_docs_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'cred-docs' and public.ver_como() is null and (storage.foldername(name))[1] ~ '^\d+$' and public.cred_ve(((storage.foldername(name))[1])::bigint));

-- avisos em tempo real (nova solicitação para o financeiro; andamento para quem pediu)
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'cred_solicitacoes') then
    alter publication supabase_realtime add table public.cred_solicitacoes; end if;
end $$;
