-- 18 · Ordens de Serviço (substitui o Goldflow) — ETAPA 1: base
--   • locais (unidades das OS) com o cofre de cada um
--   • papéis por local: operadora de caixa, gerente, solicitante (com período de/até para substitutos)
--   • módulos do financeiro para as páginas de OS
--   • tabela de OS, histórico, anexos e as ações (aprovar, marcar Volpe/banco, devolver, cancelar…)
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo sem estragar nada.

-- ============ módulos (o financeiro / aprovadores; quem só pede usa os papéis abaixo) ============
insert into public.modulos values
  ('os_aprovar','OS · Aprovar solicitações'),
  ('solicitacoes','OS · Solicitações (financeiro)'),
  ('vouchers','OS · Vouchers (financeiro)'),
  ('caixa','OS · Caixa (financeiro)'),
  ('prestacao','OS · Prestação de contas (financeiro)')
  on conflict (codigo) do nothing;

-- ============ locais das OS ============
-- empresa = de qual empresa do Volpe é (define quem do financeiro vê); cofre = em qual cofre caem as sangrias.
create table if not exists public.os_locais(
  codigo text primary key,
  nome text not null,
  empresa text not null references public.empresas(codigo),
  cofre text references public.os_locais(codigo),
  ativo boolean not null default true,
  ordem int not null default 0);
insert into public.os_locais(codigo,nome,empresa,cofre,ordem) values
  ('FOR','Fortaleza','FOR',null,1),
  ('BEL','Belém','BEL',null,2),
  ('NAT','Natal','NAT',null,3),
  ('LAB','LAB Next (loja 7)','LAB','FOR',4),
  ('NEX','Next Express','LAB','FOR',5),
  ('GAL','Galpão','FOR',null,6)
  on conflict (codigo) do nothing;
-- cofre em branco = o próprio local
create or replace function public.os_cofre_de(p_local text) returns text language sql stable security definer set search_path=public as $$
  select coalesce(cofre, codigo) from os_locais where codigo = p_local $$;

-- ============ papéis por local ============
create table if not exists public.os_papeis(
  id bigint generated always as identity primary key,
  usuario_id uuid not null references public.usuarios(id) on delete cascade,
  local text not null references public.os_locais(codigo),
  papel text not null check (papel in ('operadora','gerente','solicitante')),
  inicio date, fim date,                      -- em branco = sem limite (substituto: preencher de/até)
  substituto boolean not null default false,
  criado_por uuid references auth.users(id) default auth.uid(), criado_em timestamptz not null default now(),
  check (fim is null or inicio is null or fim >= inicio));
create index if not exists os_papeis_usuario on public.os_papeis(usuario_id);

-- tem o papel neste local HOJE? (gerente vale também para os locais cujo cofre é o dele: Next Express e LAB → Fortaleza)
create or replace function public.tem_papel(p_papel text, p_local text) returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from os_papeis r join usuarios u on u.id = r.usuario_id
    where r.usuario_id = uid_efetivo() and u.ativo and r.papel = p_papel
      and (r.local = p_local or (p_papel = 'gerente' and r.local = os_cofre_de(p_local)))
      and (r.inicio is null or r.inicio <= (now() at time zone 'America/Sao_Paulo')::date)
      and (r.fim is null or r.fim >= (now() at time zone 'America/Sao_Paulo')::date)) $$;
-- tem algum papel ativo neste local?
create or replace function public.tem_algum_papel(p_local text) returns boolean language sql stable security definer set search_path=public as $$
  select tem_papel('operadora',p_local) or tem_papel('gerente',p_local) or tem_papel('solicitante',p_local) $$;

-- ============ configurações ============
create table if not exists public.os_config(chave text primary key, valor text not null, descricao text);
insert into public.os_config values
  ('alcada_auto','100','Solicitações até este valor (R$) são aprovadas automaticamente')
  on conflict (chave) do nothing;

-- ============ OS ============
create sequence if not exists public.os_numero start 2001;
create table if not exists public.os(
  id bigint primary key default nextval('public.os_numero'),
  tipo text not null check (tipo in ('compra','pagamento','cartao','voucher','deposito')),
  situacao text,                                   -- compra: 'financeiro_compra' | 'ja_comprei'
  local text not null references public.os_locais(codigo),
  empresa text not null references public.empresas(codigo),   -- preenchida pelo banco a partir do local
  solicitante uuid not null default auth.uid() references public.usuarios(id),
  descricao text not null check (length(descricao) between 2 and 2000),
  valor numeric(14,2) check (valor is null or valor >= 0),
  dados jsonb not null default '{}'::jsonb,        -- campos de cada tipo (link, favorecido, PIX, pedido Volpe, cliente, cartão…)
  quer_comprovante boolean not null default false,
  status text not null default 'pendente' check (status in ('pendente','devolvida','em_processamento','finalizada','cancelada')),
  aprovacao text not null default 'pendente' check (aprovacao in ('pendente','aprovada','automatica','recusada','nao_se_aplica')),
  aprovado_por uuid references auth.users(id), aprovado_em timestamptz,
  valor_aprovado numeric(14,2),                     -- se a OS for devolvida e o valor subir, volta para aprovação
  volpe_por uuid references auth.users(id), volpe_em timestamptz,
  banco_por uuid references auth.users(id), banco_em timestamptz,
  concluido_por uuid references auth.users(id), concluido_em timestamptz,
  motivo text,                                      -- último motivo de devolução/recusa/cancelamento
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now());
create index if not exists os_tipo_status on public.os(tipo, status);
create index if not exists os_solicitante on public.os(solicitante);
create index if not exists os_criado on public.os(criado_em desc);

create table if not exists public.os_eventos(
  id bigint generated always as identity primary key,
  os_id bigint not null references public.os(id) on delete cascade,
  acao text not null, texto text,
  por uuid references auth.users(id) default auth.uid(), em timestamptz not null default now());
create index if not exists os_eventos_os on public.os_eventos(os_id);

create table if not exists public.os_anexos(
  id bigint generated always as identity primary key,
  os_id bigint not null references public.os(id) on delete cascade,
  caminho text not null unique,                     -- no Storage, pasta os-anexos/<id da OS>/…
  nome text not null, tipo text not null default 'anexo' check (tipo in ('anexo','comprovante','comprovante_banco')),
  por uuid references auth.users(id) default auth.uid(), em timestamptz not null default now());
create index if not exists os_anexos_os on public.os_anexos(os_id);

-- qual módulo do financeiro cuida de cada tipo
create or replace function public.os_modulo(p_tipo text) returns text language sql immutable as $$
  select case p_tipo when 'voucher' then 'vouchers' when 'deposito' then 'prestacao' else 'solicitacoes' end $$;

-- quem vê a OS: quem pediu; o financeiro com o módulo na empresa; aprovadores (só as que precisam de aprovação)
create or replace function public.os_ve(p_solicitante uuid, p_tipo text, p_empresa text, p_local text) returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or p_solicitante = uid_efetivo() or pode_ver(os_modulo(p_tipo), p_empresa)
    or (p_tipo in ('compra','pagamento','cartao') and pode_ver('os_aprovar', p_empresa))
    or (p_tipo = 'deposito' and tem_papel('gerente', p_local)) $$;
create or replace function public.os_pode_ver(p_id bigint) returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from os o where o.id = p_id and os_ve(o.solicitante, o.tipo, o.empresa, o.local)) $$;
-- financeiro pode executar etapas da OS
create or replace function public.os_pode_executar(p_tipo text, p_empresa text) returns boolean language sql stable security definer set search_path=public as $$
  select pode_editar(os_modulo(p_tipo), p_empresa) $$;
create or replace function public.os_pode_aprovar(p_empresa text) returns boolean language sql stable security definer set search_path=public as $$
  select ver_como() is null and (eh_admin() or exists(select 1 from permissoes p join usuarios u on u.id=p.usuario_id
    where p.usuario_id=auth.uid() and u.ativo and p.modulo='os_aprovar' and p.empresa=p_empresa)) $$;

-- ao criar/editar: empresa vem do local; aprovação automática pela alçada; voucher não tem aprovação
create or replace function public.os_antes() returns trigger language plpgsql security definer set search_path=public as $$
declare lim numeric;
begin
  select empresa into new.empresa from os_locais where codigo = new.local;
  if new.empresa is null then raise exception 'Local inválido.'; end if;
  new.atualizado_em := now();
  if tg_op = 'INSERT' then   -- ninguém cria OS já aprovada/lançada
    new.status := 'pendente'; new.aprovacao := 'pendente'; new.aprovado_por := null; new.aprovado_em := null; new.valor_aprovado := null;
    new.volpe_por := null; new.volpe_em := null; new.banco_por := null; new.banco_em := null;
    new.concluido_por := null; new.concluido_em := null; new.motivo := null;
  end if;
  if tg_op = 'INSERT' or new.status = 'pendente' then
    if new.tipo in ('voucher','deposito') then
      new.aprovacao := 'nao_se_aplica';
    else
      select valor::numeric into lim from os_config where chave = 'alcada_auto';
      -- cartão: a alçada olha o valor estimado
      if coalesce(new.valor, 0) > 0 and new.valor <= coalesce(lim, 0) then
        new.aprovacao := 'automatica'; new.aprovado_em := now(); new.aprovado_por := null; new.valor_aprovado := new.valor;
      elsif new.aprovacao in ('automatica','nao_se_aplica') or tg_op = 'INSERT' then
        new.aprovacao := 'pendente'; new.aprovado_em := null; new.aprovado_por := null;
      end if;
    end if;
    if new.aprovacao in ('automatica','nao_se_aplica') and new.status = 'pendente' then new.status := 'em_processamento'; end if;
  end if;
  return new;
end $$;
drop trigger if exists os_antes on public.os;
create trigger os_antes before insert or update on public.os for each row execute function public.os_antes();

create or replace function public.os_depois_insert() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into os_eventos(os_id, acao, texto, por) values (new.id, 'criou', null, new.solicitante);
  if new.aprovacao = 'automatica' then
    insert into os_eventos(os_id, acao, texto, por) values (new.id, 'aprovou', 'Aprovada automaticamente (dentro da alçada)', null);
  end if;
  return new;
end $$;
drop trigger if exists os_depois_insert on public.os;
create trigger os_depois_insert after insert on public.os for each row execute function public.os_depois_insert();

-- ============ ações (tudo que muda etapa passa por aqui; o banco confere quem pode) ============
-- p_acao: aprovar | recusar | volpe | banco | desfazer_volpe | desfazer_banco | concluir | devolver | reenviar | cancelar | reabrir | comentar
create or replace function public.os_acao(p_id bigint, p_acao text, p_texto text default null) returns void
language plpgsql security definer set search_path=public as $$
declare o os; eu uuid := auth.uid(); fin boolean; dono boolean;
begin
  if ver_como() is not null then raise exception 'Modo "Ver como": somente leitura.'; end if;
  select * into o from os where id = p_id for update;
  if not found then raise exception 'OS não encontrada.'; end if;
  fin := eh_admin() or os_pode_executar(o.tipo, o.empresa);
  dono := o.solicitante = eu;

  if p_acao in ('aprovar','recusar') then
    if not (eh_admin() or os_pode_aprovar(o.empresa)) then raise exception 'Você não pode aprovar OS desta unidade.'; end if;
    if o.aprovacao <> 'pendente' or o.status not in ('pendente') then raise exception 'Esta OS não está aguardando aprovação.'; end if;
    if p_acao = 'aprovar' then
      update os set aprovacao='aprovada', aprovado_por=eu, aprovado_em=now(), valor_aprovado=valor, status='em_processamento' where id=p_id;
    else
      if coalesce(trim(p_texto),'') = '' then raise exception 'Informe o motivo da recusa.'; end if;
      update os set aprovacao='recusada', aprovado_por=eu, aprovado_em=now(), status='cancelada', motivo=p_texto where id=p_id;
    end if;

  elsif p_acao in ('volpe','banco','desfazer_volpe','desfazer_banco') then
    if not fin then raise exception 'Somente o financeiro marca esta etapa.'; end if;
    if o.status <> 'em_processamento' then raise exception 'A OS precisa estar em processamento (aprovada).'; end if;
    if p_acao = 'volpe' then update os set volpe_por=eu, volpe_em=now() where id=p_id;
    elsif p_acao = 'banco' then update os set banco_por=eu, banco_em=now() where id=p_id;
    elsif p_acao = 'desfazer_volpe' then update os set volpe_por=null, volpe_em=null where id=p_id;
    else update os set banco_por=null, banco_em=null where id=p_id; end if;

  elsif p_acao = 'concluir' then
    if not fin then raise exception 'Somente o financeiro conclui a OS.'; end if;
    if o.status <> 'em_processamento' then raise exception 'A OS precisa estar em processamento.'; end if;
    if o.quer_comprovante and not exists(select 1 from os_anexos where os_id=p_id and tipo='comprovante_banco') then
      raise exception 'O solicitante pediu o comprovante: anexe o comprovante do pagamento antes de concluir.'; end if;
    update os set status='finalizada', concluido_por=eu, concluido_em=now() where id=p_id;

  elsif p_acao = 'devolver' then   -- financeiro/aprovador devolve para o solicitante corrigir
    if not (fin or os_pode_aprovar(o.empresa)) then raise exception 'Sem permissão para devolver.'; end if;
    if o.status not in ('pendente','em_processamento') then raise exception 'Esta OS não pode ser devolvida.'; end if;
    if coalesce(trim(p_texto),'') = '' then raise exception 'Escreva o que precisa ser corrigido.'; end if;
    update os set status='devolvida', motivo=p_texto where id=p_id;

  elsif p_acao = 'reenviar' then   -- solicitante corrigiu e reenviou (volta a pedir aprovação, se for o caso)
    if not dono then raise exception 'Só quem pediu pode reenviar.'; end if;
    if o.status <> 'devolvida' then raise exception 'Esta OS não está devolvida.'; end if;
    -- mantém a aprovação se o valor não subiu; senão volta a pedir aprovação
    update os set status='pendente', aprovacao = case when aprovacao in ('aprovada','automatica') and coalesce(valor,0) <= coalesce(valor_aprovado,0) then aprovacao
                                                      when aprovacao = 'nao_se_aplica' then aprovacao else 'pendente' end where id=p_id;
    update os set status='em_processamento' where id=p_id and aprovacao in ('aprovada','automatica','nao_se_aplica');

  elsif p_acao = 'cancelar' then
    if not (dono or fin) then raise exception 'Sem permissão para cancelar.'; end if;
    if o.status in ('finalizada','cancelada') then raise exception 'Esta OS já está encerrada.'; end if;
    if dono and not fin and (o.volpe_em is not null or o.banco_em is not null) then
      raise exception 'O financeiro já lançou esta OS. Peça o cancelamento ao financeiro.'; end if;
    if coalesce(trim(p_texto),'') = '' then raise exception 'Informe o motivo do cancelamento.'; end if;
    update os set status='cancelada', motivo=p_texto where id=p_id;

  elsif p_acao = 'reabrir' then
    if not fin then raise exception 'Somente o financeiro reabre a OS.'; end if;
    if o.status not in ('finalizada','cancelada') then raise exception 'Esta OS não está encerrada.'; end if;
    if o.aprovacao = 'recusada' then raise exception 'OS recusada não pode ser reaberta: peça uma nova.'; end if;
    update os set status=case when aprovacao in ('aprovada','automatica','nao_se_aplica') then 'em_processamento' else 'pendente' end,
                  concluido_por=null, concluido_em=null where id=p_id;

  elsif p_acao = 'comentar' then
    if not os_pode_ver(p_id) then raise exception 'Sem acesso a esta OS.'; end if;
    if coalesce(trim(p_texto),'') = '' then raise exception 'Comentário vazio.'; end if;

  else raise exception 'Ação desconhecida: %', p_acao; end if;

  insert into os_eventos(os_id, acao, texto, por) values (p_id, p_acao, nullif(trim(coalesce(p_texto,'')),''), eu);
end $$;

-- ============ travas (RLS) ============
alter table public.os_locais enable row level security;
alter table public.os_papeis enable row level security;
alter table public.os_config enable row level security;
alter table public.os enable row level security;
alter table public.os_eventos enable row level security;
alter table public.os_anexos enable row level security;

drop policy if exists ler on public.os_locais; drop policy if exists admin on public.os_locais;
create policy ler on public.os_locais for select to authenticated using (true);
create policy admin on public.os_locais for all to authenticated using (eh_admin() and ver_como() is null) with check (eh_admin() and ver_como() is null);

drop policy if exists ler on public.os_papeis; drop policy if exists admin on public.os_papeis;
create policy ler on public.os_papeis for select to authenticated using (usuario_id = auth.uid() or usuario_id = uid_efetivo() or eh_admin());
create policy admin on public.os_papeis for all to authenticated using (eh_admin() and ver_como() is null) with check (eh_admin() and ver_como() is null);

drop policy if exists ler on public.os_config; drop policy if exists admin on public.os_config;
create policy ler on public.os_config for select to authenticated using (true);
create policy admin on public.os_config for all to authenticated using (eh_admin() and ver_como() is null) with check (eh_admin() and ver_como() is null);

drop policy if exists ler on public.os; drop policy if exists criar on public.os; drop policy if exists editar on public.os;
create policy ler on public.os for select to authenticated using (os_ve(solicitante, tipo, empresa, local));
-- criar: para si mesmo, num local onde tem papel (ou o financeiro/admin da empresa); depósito só o financeiro cria
create policy criar on public.os for insert to authenticated with check (
  ver_como() is null and solicitante = auth.uid() and status in ('pendente','em_processamento')
  and volpe_em is null and banco_em is null and concluido_em is null and aprovado_por is null
  and (case when tipo = 'deposito' then pode_editar('prestacao', (select empresa from os_locais where codigo = local))
            else (tem_algum_papel(local) or eh_admin()
                  or pode_editar(os_modulo(tipo), (select empresa from os_locais where codigo = local))) end));
-- editar os dados: só quem pediu, enquanto pendente ou devolvida (etapas só mudam por os_acao)
create policy editar on public.os for update to authenticated
  using (ver_como() is null and solicitante = auth.uid() and status in ('pendente','devolvida'))
  with check (ver_como() is null and solicitante = auth.uid() and status in ('pendente','devolvida'));
-- protege as colunas de etapa contra edição direta (só os_acao, que é security definer, mexe nelas)
revoke update on public.os from authenticated;
grant update (situacao, local, descricao, valor, dados, quer_comprovante) on public.os to authenticated;

drop policy if exists ler on public.os_eventos;
create policy ler on public.os_eventos for select to authenticated using (os_pode_ver(os_id));

drop policy if exists ler on public.os_anexos; drop policy if exists criar on public.os_anexos; drop policy if exists apagar on public.os_anexos;
create policy ler on public.os_anexos for select to authenticated using (os_pode_ver(os_id));
create policy criar on public.os_anexos for insert to authenticated with check (ver_como() is null and por = auth.uid() and os_pode_ver(os_id)
  and (tipo <> 'comprovante_banco' or exists(select 1 from os o where o.id = os_id and os_pode_executar(o.tipo, o.empresa))));
create policy apagar on public.os_anexos for delete to authenticated using (ver_como() is null and (por = auth.uid() or eh_admin()));

grant select on public.os_locais, public.os_papeis, public.os_config, public.os, public.os_eventos, public.os_anexos to authenticated;
grant insert, update, delete on public.os_locais, public.os_papeis, public.os_config to authenticated;
grant insert on public.os to authenticated;
grant insert, delete on public.os_anexos to authenticated;
grant usage on sequence public.os_numero to authenticated;
grant all on public.os_locais, public.os_papeis, public.os_config, public.os, public.os_eventos, public.os_anexos to service_role;
grant execute on function public.tem_papel(text,text), public.tem_algum_papel(text), public.os_cofre_de(text), public.os_modulo(text),
  public.os_ve(uuid,text,text,text), public.os_pode_ver(bigint), public.os_pode_executar(text,text), public.os_pode_aprovar(text), public.os_acao(bigint,text,text) to authenticated;
revoke execute on function public.os_acao(bigint,text,text) from anon, public;

-- ============ arquivos (fotos de comprovante, recibos, PDFs) ============
-- pasta privada: o arquivo só abre para quem vê a OS (caminho = <id da OS>/<nome>)
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  values ('os-anexos','os-anexos', false, 10485760, array['image/jpeg','image/png','image/webp','image/heic','application/pdf'])
  on conflict (id) do nothing;
drop policy if exists os_anexos_ler on storage.objects;
drop policy if exists os_anexos_enviar on storage.objects;
drop policy if exists os_anexos_apagar on storage.objects;
create policy os_anexos_ler on storage.objects for select to authenticated
  using (bucket_id = 'os-anexos' and (storage.foldername(name))[1] ~ '^\d+$' and public.os_pode_ver(((storage.foldername(name))[1])::bigint));
create policy os_anexos_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'os-anexos' and public.ver_como() is null and (storage.foldername(name))[1] ~ '^\d+$' and public.os_pode_ver(((storage.foldername(name))[1])::bigint));
create policy os_anexos_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'os-anexos' and public.ver_como() is null and (owner = auth.uid() or public.eh_admin()));
