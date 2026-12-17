-- 54 · Solicitação de boletos (cliente que compra no atacado e pede boleto)
--   • Quem vende pede: cliente, pedido/NF, valor, parcelas com vencimento, para onde enviar, anexo do pedido.
--   • O financeiro assume, gera os boletos no Volpe, anexa os PDFs (ou informa os números) e marca "gerado".
--     Também pode recusar (com motivo). Quem pediu acompanha e pode cancelar enquanto não foi gerado.
-- Módulo "boletos_sol": Ver = pede e acompanha as próprias · Ver e lançar = financeiro (vê todas e gera).
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo.

insert into public.modulos values ('boletos_sol','Solicitação de boletos') on conflict (codigo) do nothing;

create table if not exists public.boleto_sol(
  id bigint generated always as identity primary key,
  empresa text not null references public.empresas(codigo),     -- unidade que fatura
  cliente int,                                                    -- código do cliente no Volpe
  cliente_nome text not null check (length(cliente_nome) between 2 and 200),
  pedido text,                                                    -- nº do pedido / NF
  valor numeric(14,2) not null check (valor > 0),
  parcelas jsonb not null default '[]',                           -- [{"venc":"2027-01-10","valor":1000}]
  enviar_por text not null default 'solicitante' check (enviar_por in ('solicitante','email','whatsapp')),
  contato text,                                                   -- e-mail ou WhatsApp do cliente
  obs text,
  status text not null default 'aberta' check (status in ('aberta','andamento','gerado','recusada','cancelada')),
  responsavel uuid references public.usuarios(id),               -- quem do financeiro assumiu
  titulos text,                                                   -- números dos títulos no Volpe
  motivo text,                                                    -- recusa / cancelamento
  criado_por uuid not null default auth.uid() references public.usuarios(id),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  concluido_em timestamptz, concluido_por uuid references public.usuarios(id));
create index if not exists boleto_sol_status on public.boleto_sol(status, criado_em desc);

create table if not exists public.boleto_sol_eventos(
  id bigint generated always as identity primary key,
  sol_id bigint not null references public.boleto_sol(id) on delete cascade,
  acao text not null check (acao in ('criada','assumida','gerado','recusada','cancelada','reaberta','comentario','anexo')),
  texto text, por uuid default auth.uid() references public.usuarios(id), em timestamptz not null default now());
create index if not exists boleto_sol_eventos_sol on public.boleto_sol_eventos(sol_id, em);

create table if not exists public.boleto_sol_anexos(
  id bigint generated always as identity primary key,
  sol_id bigint not null references public.boleto_sol(id) on delete cascade,
  tipo text not null check (tipo in ('pedido','boleto')),
  nome text not null, caminho text not null,
  por uuid default auth.uid() references public.usuarios(id), em timestamptz not null default now());

-- quem é do financeiro para boletos (gera) e quem pode ver a solicitação
create or replace function public.boleto_sol_fin(p_empresa text) returns boolean language sql stable security definer set search_path=public as $$
  select ver_como() is null and (eh_admin() or pode_editar('boletos_sol', p_empresa)) $$;
-- vê: quem pediu, admin e quem gera boletos na unidade (pelos campos da linha; a versão por id é para anexos/eventos/arquivos)
create or replace function public.boleto_sol_ve_linha(p_empresa text, p_criado uuid) returns boolean language sql stable security definer set search_path=public as $$
  select p_criado = uid_efetivo() or eh_admin()
    or exists(select 1 from permissoes p where p.usuario_id = uid_efetivo() and p.modulo = 'boletos_sol' and p.empresa = p_empresa and p.pode_editar) $$;
create or replace function public.boleto_sol_ve(p_id bigint) returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from boleto_sol s where s.id = p_id and boleto_sol_ve_linha(s.empresa, s.criado_por)) $$;
grant execute on function public.boleto_sol_fin(text), public.boleto_sol_ve(bigint), public.boleto_sol_ve_linha(text,uuid) to authenticated;

-- parcelas: datas válidas, valores positivos e soma igual ao valor
create or replace function public.boleto_sol_valida() returns trigger language plpgsql as $$
declare s numeric := 0; p jsonb;
begin
  if jsonb_typeof(new.parcelas) <> 'array' or jsonb_array_length(new.parcelas) = 0 then raise exception 'Informe as parcelas (vencimento e valor).'; end if;
  if jsonb_array_length(new.parcelas) > 36 then raise exception 'No máximo 36 parcelas.'; end if;
  for p in select * from jsonb_array_elements(new.parcelas) loop
    if (p->>'venc') is null or (p->>'venc')::date is null then raise exception 'Parcela sem vencimento.'; end if;
    if coalesce((p->>'valor')::numeric, 0) <= 0 then raise exception 'Parcela sem valor.'; end if;
    s := s + (p->>'valor')::numeric;
  end loop;
  if abs(s - new.valor) > 0.01 then raise exception 'A soma das parcelas (%) é diferente do valor total (%).', s, new.valor; end if;
  if tg_op = 'UPDATE' and coalesce(current_setting('app.boleto_sol', true), '') <> '1'
     and (new.status is distinct from old.status or new.responsavel is distinct from old.responsavel or new.criado_por is distinct from old.criado_por) then
    raise exception 'A situação só muda pelos botões da página.'; end if;
  new.atualizado_em := now();
  return new;
end $$;
drop trigger if exists boleto_sol_valida on public.boleto_sol;
create trigger boleto_sol_valida before insert or update on public.boleto_sol for each row execute function public.boleto_sol_valida();

create or replace function public.boleto_sol_criada() returns trigger language plpgsql security definer set search_path=public as $$
begin insert into boleto_sol_eventos(sol_id, acao, por) values (new.id, 'criada', new.criado_por); return new; end $$;
drop trigger if exists boleto_sol_criada on public.boleto_sol;
create trigger boleto_sol_criada after insert on public.boleto_sol for each row execute function public.boleto_sol_criada();

alter table public.boleto_sol enable row level security;
alter table public.boleto_sol_eventos enable row level security;
alter table public.boleto_sol_anexos enable row level security;
drop policy if exists ler on public.boleto_sol; drop policy if exists criar on public.boleto_sol; drop policy if exists alterar on public.boleto_sol;
create policy ler on public.boleto_sol for select to authenticated using (boleto_sol_ve_linha(empresa, criado_por));
create policy criar on public.boleto_sol for insert to authenticated
  with check (ver_como() is null and criado_por = auth.uid() and status = 'aberta' and responsavel is null and pode_ver('boletos_sol', empresa));
-- quem pediu corrige os dados enquanto ninguém assumiu; o financeiro corrige enquanto não gerou
create policy alterar on public.boleto_sol for update to authenticated
  using (ver_como() is null and ((criado_por = auth.uid() and status = 'aberta') or (boleto_sol_fin(empresa) and status in ('aberta','andamento'))))
  with check (boleto_sol_fin(empresa) or criado_por = auth.uid());
grant select, insert, update on public.boleto_sol to authenticated; grant all on public.boleto_sol to service_role;

drop policy if exists ler on public.boleto_sol_eventos;
create policy ler on public.boleto_sol_eventos for select to authenticated using (boleto_sol_ve(sol_id));
grant select on public.boleto_sol_eventos to authenticated; grant all on public.boleto_sol_eventos to service_role;

drop policy if exists ler on public.boleto_sol_anexos; drop policy if exists enviar on public.boleto_sol_anexos;
create policy ler on public.boleto_sol_anexos for select to authenticated using (boleto_sol_ve(sol_id));
-- quem pediu anexa o pedido enquanto está aberta/em andamento; o financeiro anexa os boletos
create policy enviar on public.boleto_sol_anexos for insert to authenticated with check (ver_como() is null and por = auth.uid() and exists(select 1 from boleto_sol s where s.id = sol_id and (
  (tipo = 'pedido' and s.criado_por = auth.uid() and s.status in ('aberta','andamento'))
  or (boleto_sol_fin(s.empresa) and s.status in ('aberta','andamento','gerado')))));
grant select, insert on public.boleto_sol_anexos to authenticated; grant all on public.boleto_sol_anexos to service_role;

-- ações: assumir · gerar · recusar · cancelar · reabrir · comentario
create or replace function public.boleto_sol_acao(p_id bigint, p_acao text, p_texto text default null, p_titulos text default null) returns text
language plpgsql security definer set search_path=public as $$
declare s boleto_sol; fin boolean; dono boolean; novo text;
begin
  if ver_como() is not null then raise exception 'No "Ver como" é só leitura.'; end if;
  select * into s from boleto_sol where id = p_id for update;
  if not found or not boleto_sol_ve(p_id) then raise exception 'Solicitação não encontrada.'; end if;
  fin := boleto_sol_fin(s.empresa); dono := s.criado_por = auth.uid();
  p_texto := nullif(trim(coalesce(p_texto, '')), ''); p_titulos := nullif(trim(coalesce(p_titulos, '')), '');
  if p_acao = 'comentario' then
    if p_texto is null then raise exception 'Escreva o comentário.'; end if;
    insert into boleto_sol_eventos(sol_id, acao, texto, por) values (p_id, 'comentario', p_texto, auth.uid());
    return s.status;
  end if;
  perform set_config('app.boleto_sol', '1', true);
  if p_acao = 'assumir' then
    if not fin or s.status <> 'aberta' then raise exception 'Só o financeiro assume solicitações abertas.'; end if;
    update boleto_sol set status = 'andamento', responsavel = auth.uid() where id = p_id; novo := 'andamento';
  elsif p_acao = 'gerar' then
    if not fin or s.status not in ('aberta','andamento') then raise exception 'Só o financeiro marca como gerado.'; end if;
    if p_titulos is null and not exists(select 1 from boleto_sol_anexos where sol_id = p_id and tipo = 'boleto') then
      raise exception 'Anexe os boletos em PDF ou informe os números dos títulos no Volpe.'; end if;
    update boleto_sol set status = 'gerado', titulos = coalesce(p_titulos, titulos), responsavel = coalesce(responsavel, auth.uid()),
      concluido_em = now(), concluido_por = auth.uid() where id = p_id; novo := 'gerado';
  elsif p_acao = 'recusar' then
    if not fin or s.status not in ('aberta','andamento') then raise exception 'Só o financeiro recusa.'; end if;
    if p_texto is null then raise exception 'Escreva o motivo da recusa.'; end if;
    update boleto_sol set status = 'recusada', motivo = p_texto, responsavel = coalesce(responsavel, auth.uid()), concluido_em = now(), concluido_por = auth.uid() where id = p_id; novo := 'recusada';
  elsif p_acao = 'cancelar' then
    if not ((dono and s.status in ('aberta','andamento')) or (fin and s.status in ('aberta','andamento'))) then raise exception 'Só dá para cancelar antes de gerar.'; end if;
    update boleto_sol set status = 'cancelada', motivo = p_texto, concluido_em = now(), concluido_por = auth.uid() where id = p_id; novo := 'cancelada';
  elsif p_acao = 'reabrir' then
    if not fin or s.status not in ('gerado','recusada','cancelada') then raise exception 'Só o financeiro reabre.'; end if;
    update boleto_sol set status = 'andamento', concluido_em = null, concluido_por = null, responsavel = coalesce(responsavel, auth.uid()) where id = p_id; novo := 'andamento';
  else raise exception 'Ação inválida.'; end if;
  perform set_config('app.boleto_sol', '', true);
  insert into boleto_sol_eventos(sol_id, acao, texto, por)
    values (p_id, case p_acao when 'assumir' then 'assumida' when 'gerar' then 'gerado' when 'recusar' then 'recusada' when 'cancelar' then 'cancelada' else 'reaberta' end,
            coalesce(p_texto, case when p_acao = 'gerar' then p_titulos end), auth.uid());
  return novo;
end $$;
revoke execute on function public.boleto_sol_acao(bigint,text,text,text) from anon, public;
grant execute on function public.boleto_sol_acao(bigint,text,text,text) to authenticated;

-- busca do cliente pelo código do Volpe (nome, cidade, forma e bloqueio) para quem pede boletos
create or replace function public.boleto_sol_cliente(p_cod int) returns table(id int, nome text, cidade text, uf text, forma text, bloqueado boolean, email text)
language sql stable security definer set search_path=public as $$
  select c.id, c.nome, c.cidade, c.uf, c.forma, c.bloqueado, c.email from receber_clientes c
  where c.id = p_cod and ver_como() is null and (eh_admin() or tem_modulo('boletos_sol')) $$;
revoke execute on function public.boleto_sol_cliente(int) from anon, public;
grant execute on function public.boleto_sol_cliente(int) to authenticated;

-- arquivos (pedido e boletos em PDF/foto): pasta privada boletos-sol/<id>/arquivo
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  values ('boletos-sol','boletos-sol', false, 15728640, array['image/jpeg','image/png','application/pdf'])
  on conflict (id) do nothing;
drop policy if exists bol_sol_ler on storage.objects;
drop policy if exists bol_sol_enviar on storage.objects;
create policy bol_sol_ler on storage.objects for select to authenticated
  using (bucket_id = 'boletos-sol' and (storage.foldername(name))[1] ~ '^\d+$' and public.boleto_sol_ve(((storage.foldername(name))[1])::bigint));
create policy bol_sol_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'boletos-sol' and (storage.foldername(name))[1] ~ '^\d+$' and public.boleto_sol_ve(((storage.foldername(name))[1])::bigint));
