-- 51 · Cotações nos itens dos projetos (ex.: seguro das motos, ar-condicionado: em qual empresa comprar?)
--   • Cada item de custo pode ter várias cotações (fornecedor, valor, parcelas, condição, entrega, validade, PDF/foto do orçamento).
--   • Quem monta o projeto escolhe a cotação; o diretor também pode escolher enquanto o projeto está em análise.
--     A escolhida passa a ser o valor/fornecedor/parcelas do item (é o que vai para aprovação, Fluxo e previsto × realizado).
--   • Item pode ser criado sem valor ("vou cotar"); só envia para aprovação quando todo item tiver valor.
-- Precisa do SQL 49. Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo.

alter table public.projeto_itens drop constraint if exists projeto_itens_valor_check;
alter table public.projeto_itens add constraint projeto_itens_valor_check check (valor >= 0);
alter table public.projeto_eventos drop constraint if exists projeto_eventos_acao_check;
alter table public.projeto_eventos add constraint projeto_eventos_acao_check
  check (acao in ('criado','enviado','aprovado','reprovado','ajustar','comentario','concluido','cancelado','reaberto','cotacao'));

create table if not exists public.projeto_cotacoes(
  id bigint generated always as identity primary key,
  item_id bigint not null references public.projeto_itens(id) on delete cascade,
  projeto_id bigint not null references public.projetos(id) on delete cascade,
  fornecedor text not null check (length(fornecedor) between 2 and 200),
  valor numeric(14,2) not null check (valor > 0),
  parcelas int check (parcelas is null or parcelas between 1 and 60),
  condicao text,                 -- ex.: 3x sem juros, à vista com 5% de desconto, franquia R$ 2.000
  entrega text,                  -- prazo de entrega / vigência
  validade date,                 -- até quando a proposta vale
  obs text,
  arquivo text, arquivo_nome text,   -- PDF/foto do orçamento (pasta privada projetos-cotacoes)
  escolhida boolean not null default false,
  criado_por uuid default auth.uid() references public.usuarios(id), criado_em timestamptz not null default now());
create index if not exists projeto_cotacoes_item on public.projeto_cotacoes(item_id);

-- o projeto da cotação é sempre o do item
create or replace function public.projeto_cotacoes_proj() returns trigger language plpgsql security definer set search_path=public as $$
begin
  select projeto_id into new.projeto_id from projeto_itens where id = new.item_id;
  if tg_op = 'INSERT' then new.escolhida := false; elsif new.escolhida is distinct from old.escolhida and coalesce(current_setting('app.projeto_acao', true), '') <> '1' then
    raise exception 'Use o botão Escolher.'; end if;
  return new;
end $$;
drop trigger if exists projeto_cotacoes_proj on public.projeto_cotacoes;
create trigger projeto_cotacoes_proj before insert or update on public.projeto_cotacoes for each row execute function public.projeto_cotacoes_proj();

alter table public.projeto_cotacoes enable row level security;
drop policy if exists ler on public.projeto_cotacoes; drop policy if exists gravar on public.projeto_cotacoes;
create policy ler on public.projeto_cotacoes for select to authenticated using (exists(select 1 from projetos j where j.id=projeto_id and ve_projeto(j.empresa, j.responsavel)));
create policy gravar on public.projeto_cotacoes for all to authenticated
  using (edita_projeto(projeto_id)) with check (edita_projeto((select i.projeto_id from projeto_itens i where i.id = item_id)));
grant select, insert, update, delete on public.projeto_cotacoes to authenticated; grant all on public.projeto_cotacoes to service_role;

-- escolher a cotação: vira o valor do item
create or replace function public.projeto_cotacao_escolher(p_id bigint) returns void
language plpgsql security definer set search_path=public as $$
declare c projeto_cotacoes; j projetos; it projeto_itens;
begin
  if ver_como() is not null then raise exception 'No "Ver como" é só leitura.'; end if;
  select * into c from projeto_cotacoes where id = p_id;
  if not found then raise exception 'Cotação não encontrada.'; end if;
  select * into j from projetos where id = c.projeto_id;
  select * into it from projeto_itens where id = c.item_id;
  if not (edita_projeto(j.id) or (j.status = 'em_analise' and aprova_projetos(j.empresa))) then
    raise exception 'Só quem monta o projeto (ou o diretor, durante a análise) escolhe a cotação.'; end if;
  perform set_config('app.projeto_acao', '1', true);
  update projeto_cotacoes set escolhida = (id = p_id) where item_id = c.item_id;
  perform set_config('app.projeto_acao', '', true);
  update projeto_itens set valor = c.valor, fornecedor = c.fornecedor, parcelas = coalesce(c.parcelas, parcelas) where id = c.item_id;
  insert into projeto_eventos(projeto_id, acao, texto, por)
    values (j.id, 'cotacao', format('%s: escolheu %s (R$ %s)', it.descricao, c.fornecedor, translate(to_char(c.valor, 'FM999,999,990.00'), ',.', '.,')), auth.uid());
end $$;
revoke execute on function public.projeto_cotacao_escolher(bigint) from anon, public;
grant execute on function public.projeto_cotacao_escolher(bigint) to authenticated;

-- PDF/foto dos orçamentos (pasta privada; caminho <projeto>/<arquivo>)
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  values ('projetos-cotacoes','projetos-cotacoes', false, 15728640, array['image/jpeg','image/png','application/pdf'])
  on conflict (id) do nothing;
drop policy if exists proj_cot_ler on storage.objects;
drop policy if exists proj_cot_enviar on storage.objects;
create policy proj_cot_ler on storage.objects for select to authenticated
  using (bucket_id = 'projetos-cotacoes' and (storage.foldername(name))[1] ~ '^\d+$'
         and exists(select 1 from public.projetos j where j.id = ((storage.foldername(name))[1])::bigint and public.ve_projeto(j.empresa, j.responsavel)));
create policy proj_cot_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'projetos-cotacoes' and (storage.foldername(name))[1] ~ '^\d+$' and public.edita_projeto(((storage.foldername(name))[1])::bigint));

-- envio para aprovação: todo item precisa ter valor (igual ao SQL 49 atualizado)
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

