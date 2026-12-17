-- 49 · Planejamento / Orçamento de projetos (ex.: Fenóptica 2027 → código FENOP27)
--   • O gestor cadastra o projeto com os itens de custo e as datas previstas de pagamento e envia para aprovação.
--   • Só os diretores aprovam (módulo "projetos_aprovar", dado a cada diretor — administrador sozinho não aprova).
--   • Aprovado: o financeiro lança os pagamentos no Volpe com o código do projeto na REFERÊNCIA.
--     O sistema soma o que foi lançado/pago no Volpe com esse código (previsto × realizado)
--     e o que ainda falta lançar entra no Fluxo de caixa.
-- Módulos: "projetos" (Ver = vê os projetos · Ver e lançar = cadastra projetos) e "projetos_aprovar" (diretores).
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo.

insert into public.modulos values ('projetos','Projetos · Planejamento e orçamento') on conflict (codigo) do nothing;
insert into public.modulos values ('projetos_aprovar','Projetos · Aprovar (diretores)') on conflict (codigo) do nothing;

create table if not exists public.projetos(
  id bigint generated always as identity primary key,
  codigo text not null unique check (codigo ~ '^[A-Z0-9]{3,15}$'),
  nome text not null check (length(nome) between 2 and 200),
  objetivo text,                               -- o que é, por que fazer
  retorno text,                                -- retorno esperado (vendas, clientes novos, marca…)
  area text,                                   -- Marketing, Comercial, Laboratório…
  empresa text not null references public.empresas(codigo),   -- quem paga
  inicio date, fim date,                       -- período do projeto/evento
  responsavel uuid not null default auth.uid() references public.usuarios(id),
  status text not null default 'rascunho' check (status in ('rascunho','em_analise','ajustar','aprovado','reprovado','concluido','cancelado')),
  valor_aprovado numeric(14,2),                -- total dos itens no momento da aprovação
  aprovado_por uuid references public.usuarios(id), aprovado_em timestamptz,
  criado_por uuid default auth.uid() references public.usuarios(id), criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now());

create table if not exists public.projeto_itens(
  id bigint generated always as identity primary key,
  projeto_id bigint not null references public.projetos(id) on delete cascade,
  descricao text not null check (length(descricao) between 2 and 300),
  categoria text not null default 'Outros',
  fornecedor text,
  valor numeric(14,2) not null check (valor > 0),
  data_pagamento date not null,                -- previsão do (primeiro) pagamento
  parcelas int not null default 1 check (parcelas between 1 and 60),   -- parcelas mensais a partir da data
  obs text,
  criado_em timestamptz not null default now());
create index if not exists projeto_itens_proj on public.projeto_itens(projeto_id);

create table if not exists public.projeto_eventos(
  id bigint generated always as identity primary key,
  projeto_id bigint not null references public.projetos(id) on delete cascade,
  acao text not null check (acao in ('criado','enviado','aprovado','reprovado','ajustar','comentario','concluido','cancelado','reaberto')),
  texto text,
  por uuid default auth.uid() references public.usuarios(id), em timestamptz not null default now());
create index if not exists projeto_eventos_proj on public.projeto_eventos(projeto_id, em);

-- quem é diretor (aprova): permissão explícita do módulo, mesmo para administrador
create or replace function public.aprova_projetos(p_empresa text) returns boolean language sql stable security definer set search_path=public as $$
  select ver_como() is null and exists(select 1 from permissoes p join usuarios u on u.id=p.usuario_id
    where p.usuario_id=auth.uid() and u.ativo and p.modulo='projetos_aprovar' and (p_empresa is null or p.empresa=p_empresa)) $$;
create or replace function public.ve_projeto(p_empresa text, p_resp uuid) returns boolean language sql stable security definer set search_path=public as $$
  select pode_ver('projetos', p_empresa) or pode_ver('projetos_aprovar', p_empresa) or p_resp = uid_efetivo() $$;
-- pode mexer no cadastro/itens: dono (ou quem lança projetos na empresa, ou admin) enquanto rascunho/ajustar
create or replace function public.edita_projeto(p_id bigint) returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from projetos j where j.id=p_id and j.status in ('rascunho','ajustar') and ver_como() is null
    and (eh_admin() or j.responsavel=auth.uid() or j.criado_por=auth.uid() or pode_editar('projetos', j.empresa))) $$;
grant execute on function public.aprova_projetos(text), public.ve_projeto(text,uuid), public.edita_projeto(bigint) to authenticated;

alter table public.projetos enable row level security;
alter table public.projeto_itens enable row level security;
alter table public.projeto_eventos enable row level security;
drop policy if exists ler on public.projetos; drop policy if exists criar on public.projetos; drop policy if exists alterar on public.projetos; drop policy if exists apagar on public.projetos;
create policy ler on public.projetos for select to authenticated using (ve_projeto(empresa, responsavel));
create policy criar on public.projetos for insert to authenticated
  with check (ver_como() is null and status='rascunho' and aprovado_por is null and valor_aprovado is null and pode_editar('projetos', empresa)
              and (responsavel=auth.uid() or eh_admin()));
create policy alterar on public.projetos for update to authenticated using (edita_projeto(id)) with check (pode_editar('projetos', empresa) or responsavel=auth.uid());
create policy apagar on public.projetos for delete to authenticated using (ver_como() is null and status='rascunho' and (criado_por=auth.uid() or eh_admin()));
grant select, insert, update, delete on public.projetos to authenticated; grant all on public.projetos to service_role;

drop policy if exists ler on public.projeto_itens; drop policy if exists gravar on public.projeto_itens;
create policy ler on public.projeto_itens for select to authenticated using (exists(select 1 from projetos j where j.id=projeto_id and ve_projeto(j.empresa, j.responsavel)));
create policy gravar on public.projeto_itens for all to authenticated using (edita_projeto(projeto_id)) with check (edita_projeto(projeto_id));
grant select, insert, update, delete on public.projeto_itens to authenticated; grant all on public.projeto_itens to service_role;

drop policy if exists ler on public.projeto_eventos;
create policy ler on public.projeto_eventos for select to authenticated using (exists(select 1 from projetos j where j.id=projeto_id and ve_projeto(j.empresa, j.responsavel)));
grant select on public.projeto_eventos to authenticated; grant all on public.projeto_eventos to service_role;

-- status e aprovação só mudam pela função projeto_acao (nunca por update direto)
create or replace function public.projetos_trava() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('app.projeto_acao', true), '') <> '1' then
    if tg_op = 'UPDATE' and (new.status is distinct from old.status or new.aprovado_por is distinct from old.aprovado_por
        or new.aprovado_em is distinct from old.aprovado_em or new.valor_aprovado is distinct from old.valor_aprovado or new.codigo is distinct from old.codigo and old.status <> 'rascunho') then
      raise exception 'Código, status e aprovação do projeto só mudam pelos botões da página.';
    end if;
  end if;
  new.codigo := upper(new.codigo); new.atualizado_em := now();
  return new;
end $$;
drop trigger if exists projetos_trava on public.projetos;
create trigger projetos_trava before insert or update on public.projetos for each row execute function public.projetos_trava();

create or replace function public.projetos_criado() returns trigger language plpgsql security definer set search_path=public as $$
begin insert into projeto_eventos(projeto_id, acao, por) values (new.id, 'criado', auth.uid()); return new; end $$;
drop trigger if exists projetos_criado on public.projetos;
create trigger projetos_criado after insert on public.projetos for each row execute function public.projetos_criado();

-- ações: enviar · aprovar · reprovar · ajustar (devolver para ajuste) · comentario · concluir · cancelar · reabrir
create or replace function public.projeto_acao(p_id bigint, p_acao text, p_texto text default null) returns text
language plpgsql security definer set search_path=public as $$
declare j projetos; dono boolean; dir boolean; fin boolean; novo text; tot numeric;
begin
  if ver_como() is not null then raise exception 'No "Ver como" é só leitura.'; end if;
  select * into j from projetos where id = p_id for update;
  if not found or not ve_projeto(j.empresa, j.responsavel) then raise exception 'Projeto não encontrado.'; end if;
  dono := j.responsavel = auth.uid() or j.criado_por = auth.uid() or eh_admin() or pode_editar('projetos', j.empresa);
  dir := aprova_projetos(j.empresa);
  fin := eh_admin() or pode_editar('contas', j.empresa) or pode_editar('pagamentos', j.empresa);
  p_texto := nullif(trim(coalesce(p_texto, '')), '');
  if p_acao = 'comentario' then
    if p_texto is null then raise exception 'Escreva o comentário.'; end if;
    insert into projeto_eventos(projeto_id, acao, texto, por) values (p_id, 'comentario', p_texto, auth.uid());
    return j.status;
  elsif p_acao = 'enviar' then
    if not dono or j.status not in ('rascunho','ajustar') then raise exception 'Só o responsável envia, e só em rascunho ou ajuste.'; end if;
    if not exists(select 1 from projeto_itens where projeto_id = p_id) then raise exception 'Cadastre pelo menos um item de custo.'; end if;
    if exists(select 1 from projeto_itens where projeto_id = p_id and valor <= 0) then raise exception 'Há item sem valor: escolha a cotação ou informe o valor.'; end if;
    novo := 'em_analise';
  elsif p_acao in ('aprovar','reprovar','ajustar') then
    if not dir then raise exception 'Só os diretores aprovam projetos.'; end if;
    if j.status <> 'em_analise' then raise exception 'O projeto não está em análise.'; end if;
    if p_acao <> 'aprovar' and p_texto is null then raise exception 'Escreva o motivo.'; end if;
    novo := case p_acao when 'aprovar' then 'aprovado' when 'reprovar' then 'reprovado' else 'ajustar' end;
  elsif p_acao = 'concluir' then
    if not (dono or dir or fin) or j.status <> 'aprovado' then raise exception 'Só projetos aprovados podem ser concluídos.'; end if;
    novo := 'concluido';
  elsif p_acao = 'cancelar' then
    if not (dir or (dono and j.status in ('rascunho','em_analise','ajustar'))) then raise exception 'Depois de aprovado, só um diretor cancela.'; end if;
    if j.status in ('concluido','cancelado') then raise exception 'O projeto já está encerrado.'; end if;
    novo := 'cancelado';
  elsif p_acao = 'reabrir' then
    if not (dir or eh_admin()) or j.status not in ('aprovado','reprovado','concluido','cancelado') then raise exception 'Só um diretor reabre projetos.'; end if;
    novo := 'ajustar';
  else raise exception 'Ação inválida.'; end if;

  perform set_config('app.projeto_acao', '1', true);
  if novo = 'aprovado' then
    select coalesce(sum(valor), 0) into tot from projeto_itens where projeto_id = p_id;
    update projetos set status = novo, aprovado_por = auth.uid(), aprovado_em = now(), valor_aprovado = tot where id = p_id;
  elsif novo in ('ajustar','reprovado','em_analise') then
    update projetos set status = novo, aprovado_por = null, aprovado_em = null, valor_aprovado = case when novo = 'ajustar' then valor_aprovado else null end where id = p_id;
  else
    update projetos set status = novo where id = p_id;
  end if;
  perform set_config('app.projeto_acao', '', true);
  insert into projeto_eventos(projeto_id, acao, texto, por)
    values (p_id, case p_acao when 'enviar' then 'enviado' when 'aprovar' then 'aprovado' when 'reprovar' then 'reprovado' when 'concluir' then 'concluido'
                              when 'cancelar' then 'cancelado' when 'reabrir' then 'reaberto' else 'ajustar' end, p_texto, auth.uid());
  return novo;
end $$;
revoke execute on function public.projeto_acao(bigint,text,text) from anon, public;
grant execute on function public.projeto_acao(bigint,text,text) to authenticated;

-- realizado no Volpe: títulos a pagar (em aberto e pagos) com o código do projeto na referência.
-- O código tem que aparecer como palavra inteira (FENOP27 não pega FENOP270).
create or replace function public.projetos_volpe() returns table(projeto_id bigint, codigo text, situacao text, volpe_id int, empresa text,
  fornecedor text, referencia text, vencimento date, pagamento date, valor numeric)
language sql stable security definer set search_path=public as $$
  with p as (select j.id, j.codigo from projetos j where ve_projeto(j.empresa, j.responsavel) or ve_fluxo())
  select p.id, p.codigo, 'aberto', t.volpe_id, t.empresa, t.fornecedor, t.referencia, t.vencimento, null::date, sum(t.valor)
    from p join titulos_pagar t on upper(t.referencia) ~ ('(^|[^A-Z0-9])' || p.codigo || '([^A-Z0-9]|$)')
    group by p.id, p.codigo, t.volpe_id, t.empresa, t.fornecedor, t.referencia, t.vencimento
  union all
  select p.id, p.codigo, 'pago', t.volpe_id, t.empresa, t.fornecedor, t.referencia, t.vencimento, max(t.pagamento), sum(coalesce(t.valor_pago, t.valor))
    from p join titulos_pagos t on upper(t.referencia) ~ ('(^|[^A-Z0-9])' || p.codigo || '([^A-Z0-9]|$)')
    group by p.id, p.codigo, t.volpe_id, t.empresa, t.fornecedor, t.referencia, t.vencimento $$;
revoke execute on function public.projetos_volpe() from anon, public;
grant execute on function public.projetos_volpe() to authenticated;

-- Fluxo de caixa: projetos aprovados e seus itens (para quem vê o fluxo, mesmo sem o módulo de projetos)
create or replace function public.projetos_fluxo() returns table(id bigint, codigo text, nome text, empresa text, itens jsonb)
language sql stable security definer set search_path=public as $$
  select j.id, j.codigo, j.nome, j.empresa,
    coalesce((select jsonb_agg(jsonb_build_object('descricao', i.descricao, 'valor', i.valor, 'data_pagamento', i.data_pagamento, 'parcelas', i.parcelas) order by i.data_pagamento)
      from projeto_itens i where i.projeto_id = j.id), '[]'::jsonb)
  from projetos j where j.status = 'aprovado' and (ve_fluxo() or ve_projeto(j.empresa, j.responsavel)) $$;
revoke execute on function public.projetos_fluxo() from anon, public;
grant execute on function public.projetos_fluxo() to authenticated;
