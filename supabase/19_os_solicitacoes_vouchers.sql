-- 19 · Ordens de Serviço — ETAPA 2: Solicitações (compra, pagamento, cartão) e Vouchers
-- Rodar inteiro no SQL Editor do Supabase depois do 18. Pode rodar de novo sem estragar nada.

-- Galpão é só centro de distribuição: abre solicitações, mas não tem caixa nem cofre
alter table public.os_locais add column if not exists tem_caixa boolean not null default true;
update public.os_locais set tem_caixa = false where codigo = 'GAL';

-- ============ cartão de crédito (físico) ============
alter table public.os add column if not exists cartao text;                 -- código do documento no Volpe (AM, C2, CB, CI, CM, CR)
alter table public.os add column if not exists entregue_por uuid references auth.users(id);
alter table public.os add column if not exists entregue_em timestamptz;
alter table public.os add column if not exists valor_real numeric(14,2);    -- digitado por quem usou o cartão
alter table public.os add column if not exists uso_em timestamptz;
alter table public.os add column if not exists devolvido_por uuid references auth.users(id);
alter table public.os add column if not exists devolvido_em timestamptz;
alter table public.os add column if not exists volpe_id int;                -- lançamento do Volpe conciliado (cartão)

create table if not exists public.os_cartoes(codigo text primary key, nome text not null, ativo boolean not null default true);
insert into public.os_cartoes values
  ('AM','CT AM 7422',true),('C2','CT ELO 7125',true),('CB','CT ANT 6979',true),
  ('CI','CT INTER 9301',true),('CM','CT ANT MARCELO',true),('CR','CT VISA 7287',true)
  on conflict (codigo) do nothing;
alter table public.os_cartoes enable row level security;
drop policy if exists ler on public.os_cartoes; drop policy if exists admin on public.os_cartoes;
create policy ler on public.os_cartoes for select to authenticated using (true);
create policy admin on public.os_cartoes for all to authenticated using (eh_admin() and ver_como() is null) with check (eh_admin() and ver_como() is null);
grant select on public.os_cartoes to authenticated; grant insert, update, delete on public.os_cartoes to authenticated;
grant all on public.os_cartoes to service_role;

-- ninguém cria OS já com cartão entregue/usado/conciliado
create or replace function public.os_limpa_cartao() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if tg_op = 'INSERT' then
    new.cartao := null; new.entregue_por := null; new.entregue_em := null; new.valor_real := null; new.uso_em := null;
    new.devolvido_por := null; new.devolvido_em := null; new.volpe_id := null;
  end if;
  return new;
end $$;
drop trigger if exists os_limpa_cartao on public.os;
create trigger os_limpa_cartao before insert on public.os for each row execute function public.os_limpa_cartao();

-- ============ finaliza sozinha quando todas as etapas do tipo estão feitas ============
--  compra/pagamento: Volpe + banco (+ comprovante do pagamento, se pedido)
--  cartão: entregue + uso registrado (valor e foto) + devolvido + conciliado no Volpe
--  voucher: lançado no Volpe
create or replace function public.os_etapas_ok(p_id bigint) returns boolean language sql stable security definer set search_path=public as $$
  select case o.tipo
    when 'voucher' then o.volpe_em is not null
    when 'cartao' then o.entregue_em is not null and o.uso_em is not null and o.devolvido_em is not null and o.volpe_em is not null
    when 'deposito' then false
    else o.volpe_em is not null and o.banco_em is not null
         and (not o.quer_comprovante or exists(select 1 from os_anexos a where a.os_id = o.id and a.tipo = 'comprovante_banco'))
  end from os o where o.id = p_id $$;

create or replace function public.os_finaliza_se_pronta(p_id bigint) returns void language plpgsql security definer set search_path=public as $$
begin
  if os_etapas_ok(p_id) then
    update os set status = 'finalizada', concluido_em = now(), concluido_por = null where id = p_id and status = 'em_processamento';
    if found then insert into os_eventos(os_id, acao, texto, por) values (p_id, 'concluir', 'Finalizada automaticamente: todas as etapas feitas', null); end if;
  end if;
end $$;

-- comprovante do pagamento anexado → pode finalizar
create or replace function public.os_anexo_depois() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into os_eventos(os_id, acao, texto, por) values (new.os_id, 'anexou',
    case new.tipo when 'comprovante_banco' then 'Comprovante do pagamento: ' when 'comprovante' then 'Comprovante: ' else 'Anexo: ' end || new.nome, new.por);
  if new.tipo = 'comprovante_banco' then perform os_finaliza_se_pronta(new.os_id); end if;
  return new;
end $$;
drop trigger if exists os_anexo_depois on public.os_anexos;
create trigger os_anexo_depois after insert on public.os_anexos for each row execute function public.os_anexo_depois();

-- ============ ações (substitui a do arquivo 18, com as do cartão) ============
-- p_acao: aprovar | recusar | volpe | banco | desfazer_volpe | desfazer_banco | concluir | devolver | reenviar | cancelar | reabrir | comentar
--         entregar_cartao (texto = código do cartão) | registrar_uso (texto = valor real; exige foto) | devolver_cartao
--         conciliar (texto = volpe_id do lançamento) | desconciliar
create or replace function public.os_acao(p_id bigint, p_acao text, p_texto text default null) returns void
language plpgsql security definer set search_path=public as $$
declare o os; eu uuid := auth.uid(); fin boolean; dono boolean; v numeric; txt text := nullif(trim(coalesce(p_texto,'')),'');
begin
  if ver_como() is not null then raise exception 'Modo "Ver como": somente leitura.'; end if;
  select * into o from os where id = p_id for update;
  if not found then raise exception 'OS não encontrada.'; end if;
  fin := eh_admin() or os_pode_executar(o.tipo, o.empresa);
  dono := o.solicitante = eu;

  if p_acao in ('aprovar','recusar') then
    if not (eh_admin() or os_pode_aprovar(o.empresa)) then raise exception 'Você não pode aprovar OS desta unidade.'; end if;
    if o.aprovacao <> 'pendente' or o.status <> 'pendente' then raise exception 'Esta OS não está aguardando aprovação.'; end if;
    if p_acao = 'aprovar' then
      update os set aprovacao='aprovada', aprovado_por=eu, aprovado_em=now(), valor_aprovado=valor, status='em_processamento' where id=p_id;
    else
      if txt is null then raise exception 'Informe o motivo da recusa.'; end if;
      update os set aprovacao='recusada', aprovado_por=eu, aprovado_em=now(), status='cancelada', motivo=txt where id=p_id;
    end if;

  elsif p_acao in ('volpe','banco','desfazer_volpe','desfazer_banco') then
    if not fin then raise exception 'Somente o financeiro marca esta etapa.'; end if;
    if o.status <> 'em_processamento' then raise exception 'A OS precisa estar em processamento (aprovada).'; end if;
    if o.tipo = 'cartao' and p_acao in ('volpe','banco') then raise exception 'No cartão, o Volpe é marcado pela conciliação.'; end if;
    if o.tipo = 'voucher' and p_acao = 'banco' then raise exception 'Voucher não tem etapa de banco.'; end if;
    if p_acao = 'volpe' then update os set volpe_por=eu, volpe_em=now() where id=p_id;
    elsif p_acao = 'banco' then update os set banco_por=eu, banco_em=now() where id=p_id;
    elsif p_acao = 'desfazer_volpe' then update os set volpe_por=null, volpe_em=null where id=p_id;
    else update os set banco_por=null, banco_em=null where id=p_id; end if;

  elsif p_acao = 'entregar_cartao' then
    if not fin then raise exception 'Somente o financeiro entrega o cartão.'; end if;
    if o.tipo <> 'cartao' or o.status <> 'em_processamento' then raise exception 'Esta OS não está aguardando o cartão.'; end if;
    if not exists(select 1 from os_cartoes where codigo = txt and ativo) then raise exception 'Escolha qual cartão foi entregue.'; end if;
    if exists(select 1 from os where tipo='cartao' and cartao=txt and entregue_em is not null and devolvido_em is null and id<>p_id and status='em_processamento') then
      raise exception 'Este cartão está com outra pessoa (ainda não foi devolvido).'; end if;
    update os set cartao=txt, entregue_por=eu, entregue_em=now() where id=p_id;
    txt := (select nome from os_cartoes where codigo = txt);

  elsif p_acao = 'registrar_uso' then
    if not (dono or fin) then raise exception 'Só quem pegou o cartão (ou o financeiro) registra o uso.'; end if;
    if o.tipo <> 'cartao' or o.entregue_em is null or o.status <> 'em_processamento' then raise exception 'O cartão ainda não foi entregue.'; end if;
    begin v := replace(replace(txt,'.',''),',','.')::numeric; exception when others then v := null; end;
    if v is null or v <= 0 then raise exception 'Informe o valor real gasto.'; end if;
    if not exists(select 1 from os_anexos where os_id=p_id and tipo='comprovante') then raise exception 'Anexe a foto do comprovante antes de registrar o uso.'; end if;
    update os set valor_real=v, uso_em=now() where id=p_id;
    txt := 'Valor real: R$ ' || to_char(v, 'FM999G999G990D00');

  elsif p_acao = 'devolver_cartao' then
    if not fin then raise exception 'Somente o financeiro marca a devolução.'; end if;
    if o.tipo <> 'cartao' or o.entregue_em is null then raise exception 'O cartão não foi entregue.'; end if;
    update os set devolvido_por=eu, devolvido_em=now() where id=p_id;

  elsif p_acao in ('conciliar','desconciliar') then
    if not fin then raise exception 'Somente o financeiro concilia.'; end if;
    if o.tipo <> 'cartao' then raise exception 'Só OS de cartão são conciliadas.'; end if;
    if p_acao = 'conciliar' then
      if o.uso_em is null then raise exception 'Quem usou o cartão ainda não registrou o valor e o comprovante.'; end if;
      if txt !~ '^\d+$' then raise exception 'Escolha o lançamento do Volpe.'; end if;
      if exists(select 1 from os where volpe_id = txt::int and id <> p_id) then raise exception 'Este lançamento do Volpe já foi conciliado com outra OS.'; end if;
      update os set volpe_id=txt::int, volpe_por=eu, volpe_em=now() where id=p_id;
      txt := 'Lançamento Volpe nº ' || txt;
    else
      update os set volpe_id=null, volpe_por=null, volpe_em=null where id=p_id;
    end if;

  elsif p_acao = 'concluir' then
    if not fin then raise exception 'Somente o financeiro conclui a OS.'; end if;
    if o.status <> 'em_processamento' then raise exception 'A OS precisa estar em processamento.'; end if;
    if o.quer_comprovante and o.tipo in ('compra','pagamento') and not exists(select 1 from os_anexos where os_id=p_id and tipo='comprovante_banco') then
      raise exception 'O solicitante pediu o comprovante: anexe o comprovante do pagamento antes de concluir.'; end if;
    update os set status='finalizada', concluido_por=eu, concluido_em=now() where id=p_id;

  elsif p_acao = 'devolver' then
    if not (fin or os_pode_aprovar(o.empresa)) then raise exception 'Sem permissão para devolver.'; end if;
    if o.status not in ('pendente','em_processamento') then raise exception 'Esta OS não pode ser devolvida.'; end if;
    if txt is null then raise exception 'Escreva o que precisa ser corrigido.'; end if;
    update os set status='devolvida', motivo=txt where id=p_id;

  elsif p_acao = 'reenviar' then
    if not dono then raise exception 'Só quem pediu pode reenviar.'; end if;
    if o.status <> 'devolvida' then raise exception 'Esta OS não está devolvida.'; end if;
    update os set status='pendente', aprovacao = case when aprovacao in ('aprovada','automatica') and coalesce(valor,0) <= coalesce(valor_aprovado,0) then aprovacao
                                                      when aprovacao = 'nao_se_aplica' then aprovacao else 'pendente' end where id=p_id;
    update os set status='em_processamento' where id=p_id and aprovacao in ('aprovada','automatica','nao_se_aplica');

  elsif p_acao = 'cancelar' then
    if not (dono or fin) then raise exception 'Sem permissão para cancelar.'; end if;
    if o.status in ('finalizada','cancelada') then raise exception 'Esta OS já está encerrada.'; end if;
    if dono and not fin and (o.volpe_em is not null or o.banco_em is not null or o.entregue_em is not null) then
      raise exception 'O financeiro já deu andamento a esta OS. Peça o cancelamento ao financeiro.'; end if;
    if o.tipo = 'cartao' and o.entregue_em is not null and o.devolvido_em is null then
      raise exception 'Marque a devolução do cartão antes de cancelar.'; end if;
    if txt is null then raise exception 'Informe o motivo do cancelamento.'; end if;
    update os set status='cancelada', motivo=txt where id=p_id;

  elsif p_acao = 'reabrir' then
    if not fin then raise exception 'Somente o financeiro reabre a OS.'; end if;
    if o.status not in ('finalizada','cancelada') then raise exception 'Esta OS não está encerrada.'; end if;
    if o.aprovacao = 'recusada' then raise exception 'OS recusada não pode ser reaberta: peça uma nova.'; end if;
    update os set status=case when aprovacao in ('aprovada','automatica','nao_se_aplica') then 'em_processamento' else 'pendente' end,
                  concluido_por=null, concluido_em=null where id=p_id;

  elsif p_acao = 'comentar' then
    if not os_pode_ver(p_id) then raise exception 'Sem acesso a esta OS.'; end if;
    if txt is null then raise exception 'Comentário vazio.'; end if;

  else raise exception 'Ação desconhecida: %', p_acao; end if;

  insert into os_eventos(os_id, acao, texto, por) values (p_id, p_acao, txt, eu);
  if p_acao in ('volpe','banco','conciliar','devolver_cartao','registrar_uso','entregar_cartao') then perform os_finaliza_se_pronta(p_id); end if;
end $$;
revoke execute on function public.os_acao(bigint,text,text) from anon, public;
grant execute on function public.os_acao(bigint,text,text), public.os_etapas_ok(bigint) to authenticated;
revoke execute on function public.os_finaliza_se_pronta(bigint) from anon, public, authenticated;

-- ============ conciliação do cartão: sugere lançamentos do Volpe ============
-- Mesmo documento do cartão, valor parecido (até 2% ou R$ 1) e emissão até 7 dias da data de uso; o Lucas escolhe.
create or replace function public.os_sugerir_conciliacao(p_id bigint) returns table(volpe_id int, empresa text, emissao date, vencimento date,
  fornecedor text, referencia text, valor numeric, diferenca numeric, ja_usado boolean)
language plpgsql stable security definer set search_path=public as $$
declare o os; base numeric; dia date;
begin
  select * into o from os where id = p_id;
  if not found or o.tipo <> 'cartao' or not (eh_admin() or os_pode_executar(o.tipo, o.empresa)) then return; end if;
  base := coalesce(o.valor_real, o.valor); dia := coalesce(o.uso_em, o.entregue_em, o.criado_em)::date;
  return query
  with t as (
    select tp.volpe_id, tp.empresa, max(tp.emissao) emissao, min(tp.vencimento) vencimento, max(tp.fornecedor) fornecedor, max(tp.referencia) referencia, sum(tp.valor) valor
      from titulos_pagar tp where tp.tipo_doc = o.cartao group by tp.volpe_id, tp.empresa
    union all
    select pg.volpe_id, pg.empresa, null::date, min(pg.vencimento), max(pg.fornecedor), max(pg.referencia), sum(pg.valor)
      from titulos_pagos pg where pg.tipo_doc = o.cartao and pg.vencimento >= dia - 10 group by pg.volpe_id, pg.empresa)
  select t.volpe_id, t.empresa, t.emissao, t.vencimento, t.fornecedor, t.referencia, t.valor, round(t.valor - base, 2),
         exists(select 1 from os x where x.volpe_id = t.volpe_id and x.id <> p_id)
    from t
   where abs(t.valor - base) <= greatest(1, base * 0.02)
     and (t.emissao is null or t.emissao between dia - 7 and dia + 7)
   order by abs(t.valor - base), abs(coalesce(t.emissao, dia) - dia)
   limit 20;
end $$;
revoke execute on function public.os_sugerir_conciliacao(bigint) from anon, public;
grant execute on function public.os_sugerir_conciliacao(bigint) to authenticated;
