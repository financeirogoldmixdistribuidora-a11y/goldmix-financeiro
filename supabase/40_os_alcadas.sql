-- 40 · Alçadas de aprovação das OS (Solicitações)
--   • até alcada_auto (R$ 100): aprovação automática (já existia)
--   • cada aprovador tem uma alçada própria (os_alcadas.limite; vazio = sem limite). Sem linha = não aprova.
--     Início: Liliane até R$ 500; Rodrigo e Marcelo sem limite.
--   • a partir de alcada_dupla (R$ 10.000): duas aprovações de pessoas diferentes (ex.: Rodrigo e Marcelo)
create table if not exists public.os_alcadas(
  usuario_id uuid primary key references public.usuarios(id) on delete cascade,
  limite numeric(14,2),             -- null = sem limite
  atualizado_em timestamptz not null default now());
alter table public.os_alcadas enable row level security;
drop policy if exists ler on public.os_alcadas;
create policy ler on public.os_alcadas for select to authenticated using (true);
drop policy if exists admin on public.os_alcadas;
create policy admin on public.os_alcadas for all to authenticated using (eh_admin() and ver_como() is null) with check (eh_admin() and ver_como() is null);
grant select, insert, update, delete on public.os_alcadas to authenticated;

insert into public.os_config values ('alcada_dupla','10000','A partir deste valor (R$) a OS precisa de duas aprovações de pessoas diferentes') on conflict (chave) do nothing;
alter table public.os_config enable row level security;
drop policy if exists ler on public.os_config;
create policy ler on public.os_config for select to authenticated using (true);
drop policy if exists admin on public.os_config;
create policy admin on public.os_config for all to authenticated using (eh_admin() and ver_como() is null) with check (eh_admin() and ver_como() is null);
grant select, update on public.os_config to authenticated;

alter table public.os add column if not exists aprov1_por uuid references auth.users(id);
alter table public.os add column if not exists aprov1_em timestamptz;

create or replace function public.os_alcada_ok(p_valor numeric, p_user uuid) returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from os_alcadas a join usuarios u on u.id=a.usuario_id
    where a.usuario_id=p_user and u.ativo and (a.limite is null or a.limite >= p_valor)) $$;
grant execute on function public.os_alcada_ok(numeric, uuid) to authenticated;

insert into public.os_alcadas(usuario_id, limite) values
  ('4b8d9ce4-9b75-4b4d-9e1a-a90f480b0124', 500),   -- Liliane
  ('b61d8159-4c56-4eb2-a351-882468227f50', null),  -- Rodrigo
  ('e0c15891-746d-4dbd-a111-29623c121e63', null)   -- Marcelo
  on conflict (usuario_id) do nothing;

CREATE OR REPLACE FUNCTION public.os_acao(p_id bigint, p_acao text, p_texto text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o os; eu uuid := auth.uid(); fin boolean; dono boolean; v numeric; txt text := nullif(trim(coalesce(p_texto,'')),'');
begin
  if ver_como() is not null then raise exception 'Modo "Ver como": somente leitura.'; end if;
  select * into o from os where id = p_id for update;
  if not found then raise exception 'OS não encontrada.'; end if;
  fin := eh_admin() or os_pode_executar(o.tipo, o.empresa);
  dono := o.solicitante = eu;

  if p_acao in ('aprovar','recusar') then
    if o.aprovacao <> 'pendente' or o.status <> 'pendente' then raise exception 'Esta OS não está aguardando aprovação.'; end if;
    -- alçada: cada aprovador tem um limite (os_alcadas); sem linha = não aprova
    if not os_alcada_ok(coalesce(o.valor,0), eu) then
      raise exception 'Este valor (R$ %) está acima da sua alçada de aprovação.', to_char(coalesce(o.valor,0),'FM999G999G990D00'); end if;
    if p_acao = 'aprovar' then
      if coalesce(o.valor,0) >= coalesce((select valor::numeric from os_config where chave='alcada_dupla'), 1e15) then
        -- dupla aprovação: duas pessoas diferentes, cada uma com alçada para o valor
        if o.aprov1_por is null then
          update os set aprov1_por=eu, aprov1_em=now() where id=p_id;
          txt := coalesce(txt, '1ª de 2 aprovações (valor exige dupla aprovação)');
        elsif o.aprov1_por = eu then
          raise exception 'Você já aprovou esta OS. Falta a aprovação de outra pessoa.';
        else
          update os set aprovacao='aprovada', aprovado_por=eu, aprovado_em=now(), valor_aprovado=valor, status='em_processamento' where id=p_id;
          txt := coalesce(txt, '2ª aprovação (dupla aprovação concluída)');
        end if;
      else
        update os set aprovacao='aprovada', aprovado_por=eu, aprovado_em=now(), valor_aprovado=valor, status='em_processamento' where id=p_id;
      end if;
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
    update os set status='pendente', aprov1_por=null, aprov1_em=null, aprovacao = case when aprovacao in ('aprovada','automatica') and coalesce(valor,0) <= coalesce(valor_aprovado,0) then aprovacao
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
end $function$;
