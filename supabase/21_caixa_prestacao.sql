-- 21 · Ordens de Serviço — ETAPA 3: Caixa (operadoras) e Prestação de Contas (gerentes)
--   Caixa: contagem da gaveta (abertura, conferência avulsa, fechamento), sangria, suprimento, intercorrências.
--   Prestação: cofre (caixa interno), troco e despesas de cada loja; sangria confirmada entra sozinha no cofre,
--   suprimento confirmado sai sozinho do troco; despesas com foto; depósito pedido pelo financeiro.
-- Toda gravação passa por funções (o banco confere quem pode). Operadora não vê cofre, troco nem despesas.
-- Rodar inteiro no SQL Editor do Supabase depois do 18, 19 e 20. Pode rodar de novo sem estragar nada.

-- ============ quem pode o quê ============
create or replace function public.os_empresa_de(p_local text) returns text language sql stable security definer set search_path=public as $$
  select empresa from os_locais where codigo = p_local $$;
-- caixa de uma operadora: ela mesma, o gerente da loja (Next Express/LAB → gerente de Fortaleza), o financeiro com o módulo Caixa
create or replace function public.ve_caixa(p_local text, p_operadora uuid) returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or p_operadora = uid_efetivo() or tem_papel('gerente', p_local) or pode_ver('caixa', os_empresa_de(p_local)) $$;
-- cofre/troco/despesas de uma loja: o gerente e o financeiro com o módulo Prestação de contas
create or replace function public.ve_cofre(p_cofre text) returns boolean language sql stable security definer set search_path=public as $$
  select eh_admin() or tem_papel('gerente', p_cofre) or pode_ver('prestacao', os_empresa_de(p_cofre)) $$;
create or replace function public.edita_cofre(p_cofre text) returns boolean language sql stable security definer set search_path=public as $$
  select ver_como() is null and (eh_admin() or tem_papel('gerente', p_cofre) or pode_editar('prestacao', os_empresa_de(p_cofre))) $$;
create or replace function public.fin_cofre(p_cofre text) returns boolean language sql stable security definer set search_path=public as $$
  select ver_como() is null and (eh_admin() or pode_editar('prestacao', os_empresa_de(p_cofre))) $$;
create or replace function public.hoje_sp() returns date language sql stable as $$ select (now() at time zone 'America/Sao_Paulo')::date $$;

-- total pelas cédulas/moedas: {"200":1,"0.05":3} → 200,15 (só valores de cédula/moeda válidos)
create or replace function public.total_cedulas(p jsonb) returns numeric language plpgsql immutable as $$
declare k text; v text; t numeric := 0; n int;
begin
  for k, v in select * from jsonb_each_text(coalesce(p, '{}'::jsonb)) loop
    if k not in ('200','100','50','20','10','5','2','1','0.5','0.25','0.1','0.05','0.01') then raise exception 'Cédula/moeda inválida: %', k; end if;
    begin n := v::int; exception when others then raise exception 'Quantidade inválida para R$ %', k; end;
    if n < 0 then raise exception 'Quantidade negativa para R$ %', k; end if;
    t := t + k::numeric * n;
  end loop;
  return round(t, 2);
end $$;

-- ============ CAIXA ============
create table if not exists public.caixa_contagens(
  id bigint generated always as identity primary key,
  local text not null references public.os_locais(codigo),
  operadora uuid not null references public.usuarios(id),
  tipo text not null check (tipo in ('abertura','avulsa','fechamento')),
  cedulas jsonb not null default '{}'::jsonb,
  total numeric(14,2) not null default 0,
  obs text,
  status text not null default 'ativa' check (status in ('ativa','cancelada')),
  motivo text, cancelado_por uuid references auth.users(id), cancelado_em timestamptz,
  criado_em timestamptz not null default now(),
  data date not null default ((now() at time zone 'America/Sao_Paulo')::date));
create index if not exists caixa_contagens_op on public.caixa_contagens(operadora, criado_em desc);
create index if not exists caixa_contagens_data on public.caixa_contagens(data, local);

create table if not exists public.caixa_ocorrencias(
  id bigint generated always as identity primary key,
  local text not null references public.os_locais(codigo),
  operadora uuid not null references public.usuarios(id),
  texto text not null check (length(texto) between 2 and 2000),
  valor numeric(14,2),
  criado_por uuid references auth.users(id) default auth.uid(),
  criado_em timestamptz not null default now(),
  data date not null default ((now() at time zone 'America/Sao_Paulo')::date));

-- sangria (gaveta → cofre, o gerente confirma) e suprimento (troco → gaveta, a operadora confirma)
create table if not exists public.caixa_mov(
  id bigint generated always as identity primary key,
  tipo text not null check (tipo in ('sangria','suprimento')),
  local text not null references public.os_locais(codigo),
  cofre text not null references public.os_locais(codigo),
  operadora uuid not null references public.usuarios(id),
  valor numeric(14,2) not null check (valor > 0),
  obs text,
  status text not null default 'pendente' check (status in ('pendente','confirmada','recusada','cancelada')),
  criado_por uuid references auth.users(id) default auth.uid(),
  criado_em timestamptz not null default now(),
  data date not null default ((now() at time zone 'America/Sao_Paulo')::date),
  resolvido_por uuid references auth.users(id), resolvido_em timestamptz, motivo text);
create index if not exists caixa_mov_cofre on public.caixa_mov(cofre, status);

-- ============ PRESTAÇÃO DE CONTAS ============
create table if not exists public.pc_mov(
  id bigint generated always as identity primary key,
  cofre text not null references public.os_locais(codigo),
  conta text not null check (conta in ('cofre','troco','despesas')),
  sentido text not null check (sentido in ('entrada','saida')),
  valor numeric(14,2) not null check (valor > 0),
  natureza text not null check (natureza in ('sangria','suprimento','transferencia','despesa','deposito','ajuste')),
  descricao text, categoria text, anexo text,        -- anexo: caminho no Storage (pasta pc-anexos/<cofre>/…)
  par_id bigint, caixa_mov_id bigint references public.caixa_mov(id), os_id bigint references public.os(id),
  data date not null default ((now() at time zone 'America/Sao_Paulo')::date),
  criado_por uuid references auth.users(id) default auth.uid(),
  criado_em timestamptz not null default now(),
  status text not null default 'ativo' check (status in ('ativo','cancelado')),
  motivo text, cancelado_por uuid references auth.users(id), cancelado_em timestamptz,
  volpe_por uuid references auth.users(id), volpe_em timestamptz, segmento text);  -- despesas: o Lucas define o segmento e lança no Volpe
create index if not exists pc_mov_cofre on public.pc_mov(cofre, data desc);

-- contagem física do cofre (compara com o saldo do sistema)
create table if not exists public.pc_contagens(
  id bigint generated always as identity primary key,
  cofre text not null references public.os_locais(codigo),
  conta text not null default 'cofre' check (conta in ('cofre','troco','despesas')),
  cedulas jsonb not null default '{}'::jsonb, total numeric(14,2) not null default 0,
  saldo_sistema numeric(14,2) not null default 0, obs text,
  criado_por uuid references auth.users(id) default auth.uid(), criado_em timestamptz not null default now());

create or replace function public.pc_saldo(p_cofre text, p_conta text) returns numeric language sql stable security definer set search_path=public as $$
  select coalesce(sum(case sentido when 'entrada' then valor else -valor end), 0) from pc_mov where cofre = p_cofre and conta = p_conta and status = 'ativo' $$;

-- ============ funções do Caixa ============
create or replace function public.caixa_contar(p_local text, p_tipo text, p_cedulas jsonb, p_obs text default null) returns bigint
language plpgsql security definer set search_path=public as $$
declare v_id bigint;
begin
  if ver_como() is not null then raise exception 'Modo "Ver como": somente leitura.'; end if;
  if not tem_papel('operadora', p_local) then raise exception 'Você não é operadora de caixa nesta unidade.'; end if;
  if p_tipo not in ('abertura','avulsa','fechamento') then raise exception 'Tipo de contagem inválido.'; end if;
  insert into caixa_contagens(local, operadora, tipo, cedulas, total, obs) values (p_local, auth.uid(), p_tipo, p_cedulas, total_cedulas(p_cedulas), nullif(trim(coalesce(p_obs,'')),''))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.caixa_cancelar_contagem(p_id bigint, p_motivo text) returns void language plpgsql security definer set search_path=public as $$
declare c caixa_contagens;
begin
  if ver_como() is not null then raise exception 'Modo "Ver como": somente leitura.'; end if;
  select * into c from caixa_contagens where id = p_id for update; if not found then raise exception 'Contagem não encontrada.'; end if;
  if c.status <> 'ativa' then raise exception 'Esta contagem já foi cancelada.'; end if;
  if coalesce(trim(p_motivo),'') = '' then raise exception 'Informe o motivo.'; end if;
  if not (eh_admin() or tem_papel('gerente', c.local) or pode_editar('caixa', os_empresa_de(c.local)) or (c.operadora = auth.uid() and c.data = hoje_sp())) then
    raise exception 'Só o gerente ou o financeiro cancelam contagens de outros dias.'; end if;
  update caixa_contagens set status='cancelada', motivo=p_motivo, cancelado_por=auth.uid(), cancelado_em=now() where id = p_id;
end $$;

create or replace function public.caixa_ocorrencia(p_local text, p_texto text, p_valor numeric default null) returns void language plpgsql security definer set search_path=public as $$
begin
  if ver_como() is not null then raise exception 'Modo "Ver como": somente leitura.'; end if;
  if not (tem_papel('operadora', p_local) or tem_papel('gerente', p_local)) then raise exception 'Sem papel nesta unidade.'; end if;
  insert into caixa_ocorrencias(local, operadora, texto, valor) values (p_local, auth.uid(), trim(p_texto), p_valor);
end $$;

create or replace function public.caixa_sangria(p_local text, p_valor numeric, p_obs text default null) returns bigint language plpgsql security definer set search_path=public as $$
declare v_id bigint;
begin
  if ver_como() is not null then raise exception 'Modo "Ver como": somente leitura.'; end if;
  if not tem_papel('operadora', p_local) then raise exception 'Você não é operadora de caixa nesta unidade.'; end if;
  if coalesce(p_valor,0) <= 0 then raise exception 'Informe o valor da sangria.'; end if;
  insert into caixa_mov(tipo, local, cofre, operadora, valor, obs) values ('sangria', p_local, os_cofre_de(p_local), auth.uid(), p_valor, nullif(trim(coalesce(p_obs,'')),''))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.caixa_suprimento(p_local text, p_operadora uuid, p_valor numeric, p_obs text default null) returns bigint language plpgsql security definer set search_path=public as $$
declare v_id bigint; v_cofre text := os_cofre_de(p_local);
begin
  if not edita_cofre(v_cofre) then raise exception 'Só o gerente (ou o financeiro) manda suprimento.'; end if;
  if coalesce(p_valor,0) <= 0 then raise exception 'Informe o valor do suprimento.'; end if;
  if not exists(select 1 from os_papeis where usuario_id = p_operadora and local = p_local and papel = 'operadora') then raise exception 'Esta pessoa não é operadora nesta unidade.'; end if;
  insert into caixa_mov(tipo, local, cofre, operadora, valor, obs) values ('suprimento', p_local, v_cofre, p_operadora, p_valor, nullif(trim(coalesce(p_obs,'')),''))
  returning id into v_id;
  return v_id;
end $$;

-- confirmar/recusar: sangria → gerente (entra no cofre); suprimento → a operadora (sai do troco)
create or replace function public.caixa_resolver(p_id bigint, p_aceitar boolean, p_motivo text default null) returns void language plpgsql security definer set search_path=public as $$
declare m caixa_mov;
begin
  if ver_como() is not null then raise exception 'Modo "Ver como": somente leitura.'; end if;
  select * into m from caixa_mov where id = p_id for update; if not found then raise exception 'Movimento não encontrado.'; end if;
  if m.status <> 'pendente' then raise exception 'Este movimento já foi resolvido.'; end if;
  if m.tipo = 'sangria' and not edita_cofre(m.cofre) then raise exception 'Só o gerente da loja confirma a sangria.'; end if;
  if m.tipo = 'suprimento' and not (m.operadora = auth.uid() or fin_cofre(m.cofre)) then raise exception 'Só a operadora confirma que recebeu o suprimento.'; end if;
  if not p_aceitar and coalesce(trim(p_motivo),'') = '' then raise exception 'Informe o motivo.'; end if;
  update caixa_mov set status = case when p_aceitar then 'confirmada' else 'recusada' end, resolvido_por = auth.uid(), resolvido_em = now(), motivo = nullif(trim(coalesce(p_motivo,'')),'') where id = p_id;
  if p_aceitar then
    insert into pc_mov(cofre, conta, sentido, valor, natureza, descricao, caixa_mov_id, criado_por)
      values (m.cofre, case m.tipo when 'sangria' then 'cofre' else 'troco' end, case m.tipo when 'sangria' then 'entrada' else 'saida' end, m.valor, m.tipo,
              (case m.tipo when 'sangria' then 'Sangria de ' else 'Suprimento para ' end) || coalesce((select nome from usuarios where id = m.operadora), '') ||
              (select case when m.local <> m.cofre then ' (' || nome || ')' else '' end from os_locais where codigo = m.local), m.id, auth.uid());
  end if;
end $$;

-- quem lançou pode cancelar enquanto pendente
create or replace function public.caixa_cancelar_mov(p_id bigint) returns void language plpgsql security definer set search_path=public as $$
declare m caixa_mov;
begin
  if ver_como() is not null then raise exception 'Modo "Ver como": somente leitura.'; end if;
  select * into m from caixa_mov where id = p_id for update; if not found then raise exception 'Movimento não encontrado.'; end if;
  if m.status <> 'pendente' then raise exception 'Já foi confirmado ou recusado.'; end if;
  if not (m.criado_por = auth.uid() or fin_cofre(m.cofre)) then raise exception 'Só quem lançou pode cancelar.'; end if;
  update caixa_mov set status='cancelada', resolvido_por=auth.uid(), resolvido_em=now() where id = p_id;
end $$;

-- ============ funções da Prestação ============
create or replace function public.pc_transferir(p_cofre text, p_de text, p_para text, p_valor numeric, p_obs text default null) returns void language plpgsql security definer set search_path=public as $$
declare a bigint; b bigint;
begin
  if not edita_cofre(p_cofre) then raise exception 'Sem permissão nesta unidade.'; end if;
  if p_de = p_para then raise exception 'Escolha contas diferentes.'; end if;
  if p_de not in ('cofre','troco','despesas') or p_para not in ('cofre','troco','despesas') then raise exception 'Conta inválida.'; end if;
  if coalesce(p_valor,0) <= 0 then raise exception 'Informe o valor.'; end if;
  insert into pc_mov(cofre, conta, sentido, valor, natureza, descricao) values (p_cofre, p_de, 'saida', p_valor, 'transferencia', coalesce(nullif(trim(p_obs),''), 'Transferência para ' || p_para)) returning id into a;
  insert into pc_mov(cofre, conta, sentido, valor, natureza, descricao, par_id) values (p_cofre, p_para, 'entrada', p_valor, 'transferencia', coalesce(nullif(trim(p_obs),''), 'Transferência de ' || p_de), a) returning id into b;
  update pc_mov set par_id = b where id = a;
end $$;

-- despesa paga com o dinheiro da conta Despesas: a foto do recibo é obrigatória (enviada antes para pc-anexos/<cofre>/…)
create or replace function public.pc_despesa(p_cofre text, p_valor numeric, p_descricao text, p_categoria text, p_anexo text, p_data date default null) returns bigint
language plpgsql security definer set search_path=public as $$
declare v_id bigint;
begin
  if not edita_cofre(p_cofre) then raise exception 'Sem permissão nesta unidade.'; end if;
  if coalesce(p_valor,0) <= 0 then raise exception 'Informe o valor.'; end if;
  if coalesce(trim(p_descricao),'') = '' then raise exception 'Descreva a despesa.'; end if;
  if p_anexo is null or split_part(p_anexo, '/', 1) <> p_cofre or not exists(select 1 from storage.objects where bucket_id = 'pc-anexos' and name = p_anexo) then
    raise exception 'Anexe a foto do recibo.'; end if;
  if p_data is not null and (p_data > hoje_sp() or p_data < hoje_sp() - 60) then raise exception 'Data da despesa inválida.'; end if;
  insert into pc_mov(cofre, conta, sentido, valor, natureza, descricao, categoria, anexo, data)
    values (p_cofre, 'despesas', 'saida', p_valor, 'despesa', trim(p_descricao), nullif(trim(coalesce(p_categoria,'')),''), p_anexo, coalesce(p_data, hoje_sp()))
    returning id into v_id;
  return v_id;
end $$;

-- ajuste de saldo (saldo inicial, diferença de contagem): só o financeiro/administradora, sempre com motivo
create or replace function public.pc_ajuste(p_cofre text, p_conta text, p_sentido text, p_valor numeric, p_motivo text) returns void language plpgsql security definer set search_path=public as $$
begin
  if not fin_cofre(p_cofre) then raise exception 'Só o financeiro faz ajuste de saldo.'; end if;
  if p_conta not in ('cofre','troco','despesas') or p_sentido not in ('entrada','saida') then raise exception 'Conta inválida.'; end if;
  if coalesce(p_valor,0) <= 0 then raise exception 'Informe o valor.'; end if;
  if coalesce(trim(p_motivo),'') = '' then raise exception 'Informe o motivo do ajuste.'; end if;
  insert into pc_mov(cofre, conta, sentido, valor, natureza, descricao) values (p_cofre, p_conta, p_sentido, p_valor, 'ajuste', trim(p_motivo));
end $$;

-- cancelar um lançamento (com motivo). Transferência cancela as duas pontas.
create or replace function public.pc_cancelar(p_id bigint, p_motivo text) returns void language plpgsql security definer set search_path=public as $$
declare m pc_mov;
begin
  select * into m from pc_mov where id = p_id for update; if not found then raise exception 'Lançamento não encontrado.'; end if;
  if m.status <> 'ativo' then raise exception 'Já está cancelado.'; end if;
  if coalesce(trim(p_motivo),'') = '' then raise exception 'Informe o motivo.'; end if;
  if m.natureza in ('sangria','suprimento','deposito','ajuste') and not fin_cofre(m.cofre) then raise exception 'Este lançamento só o financeiro cancela.'; end if;
  if not edita_cofre(m.cofre) then raise exception 'Sem permissão nesta unidade.'; end if;
  if m.volpe_em is not null then raise exception 'Já foi lançado no Volpe: peça ao financeiro para desfazer o lançamento primeiro.'; end if;
  update pc_mov set status='cancelado', motivo=p_motivo, cancelado_por=auth.uid(), cancelado_em=now() where id = p_id or (m.par_id is not null and id = m.par_id);
end $$;

-- o Lucas define o segmento e marca lançado no Volpe (ou desfaz)
create or replace function public.pc_volpe(p_id bigint, p_segmento text, p_desfazer boolean default false) returns void language plpgsql security definer set search_path=public as $$
declare m pc_mov;
begin
  select * into m from pc_mov where id = p_id for update; if not found then raise exception 'Lançamento não encontrado.'; end if;
  if not fin_cofre(m.cofre) then raise exception 'Só o financeiro lança no Volpe.'; end if;
  if m.status <> 'ativo' then raise exception 'Lançamento cancelado.'; end if;
  if p_desfazer then update pc_mov set volpe_por=null, volpe_em=null where id = p_id; return; end if;
  if coalesce(trim(p_segmento),'') = '' then raise exception 'Informe o segmento usado no Volpe.'; end if;
  update pc_mov set volpe_por=auth.uid(), volpe_em=now(), segmento=trim(p_segmento) where id = p_id;
end $$;

-- contagem física do cofre
create or replace function public.pc_contar(p_cofre text, p_conta text, p_cedulas jsonb, p_obs text default null) returns numeric language plpgsql security definer set search_path=public as $$
declare t numeric := total_cedulas(p_cedulas); s numeric;
begin
  if not edita_cofre(p_cofre) then raise exception 'Sem permissão nesta unidade.'; end if;
  s := pc_saldo(p_cofre, coalesce(p_conta,'cofre'));
  insert into pc_contagens(cofre, conta, cedulas, total, saldo_sistema, obs) values (p_cofre, coalesce(p_conta,'cofre'), p_cedulas, t, s, nullif(trim(coalesce(p_obs,'')),''));
  return t - s;
end $$;

-- depósito no banco: o financeiro abre uma OS tipo "deposito" (valor e unidade/cofre); o gerente anexa o comprovante
-- na OS e registra aqui (sai do cofre); o financeiro confere no extrato e marca "banco" → finaliza.
alter table public.os add column if not exists depositado_por uuid references auth.users(id);
alter table public.os add column if not exists depositado_em timestamptz;
create or replace function public.pc_depositar(p_os bigint) returns void language plpgsql security definer set search_path=public as $$
declare o os;
begin
  select * into o from os where id = p_os for update; if not found or o.tipo <> 'deposito' then raise exception 'OS de depósito não encontrada.'; end if;
  if not edita_cofre(o.local) then raise exception 'Só o gerente da loja registra o depósito.'; end if;
  if o.status <> 'em_processamento' or o.depositado_em is not null then raise exception 'Este depósito não está aguardando.'; end if;
  if not exists(select 1 from os_anexos where os_id = p_os and tipo in ('comprovante','anexo')) then raise exception 'Anexe o comprovante do depósito na OS.'; end if;
  update os set depositado_por = auth.uid(), depositado_em = now() where id = p_os;
  insert into pc_mov(cofre, conta, sentido, valor, natureza, descricao, os_id) values (o.local, 'cofre', 'saida', o.valor, 'deposito', 'Depósito no banco · OS #' || p_os, p_os);
  insert into os_eventos(os_id, acao, texto, por) values (p_os, 'depositou', 'Saiu do cofre', auth.uid());
end $$;
-- banco do depósito só depois de depositado; e o depósito finaliza com depositado + conferido no banco
create or replace function public.os_deposito_trava() returns trigger language plpgsql as $$
begin
  if new.tipo = 'deposito' and new.banco_em is not null and new.depositado_em is null then raise exception 'O gerente ainda não registrou o depósito.'; end if;
  return new;
end $$;
drop trigger if exists os_deposito_trava on public.os;
create trigger os_deposito_trava before update on public.os for each row execute function public.os_deposito_trava();
create or replace function public.os_etapas_ok(p_id bigint) returns boolean language sql stable security definer set search_path=public as $$
  select case o.tipo
    when 'voucher' then o.volpe_em is not null
    when 'cartao' then o.entregue_em is not null and o.uso_em is not null and o.devolvido_em is not null and o.volpe_em is not null
    when 'deposito' then o.depositado_em is not null and o.banco_em is not null
    else o.volpe_em is not null and o.banco_em is not null
         and (not o.quer_comprovante or exists(select 1 from os_anexos a where a.os_id = o.id and a.tipo = 'comprovante_banco'))
  end from os o where o.id = p_id $$;
create or replace function public.os_limpa_deposito() returns trigger language plpgsql as $$
begin new.depositado_por := null; new.depositado_em := null; return new; end $$;
drop trigger if exists os_limpa_deposito on public.os;
create trigger os_limpa_deposito before insert on public.os for each row execute function public.os_limpa_deposito();

-- ============ travas (RLS): leitura por papel; gravação só pelas funções acima ============
alter table public.caixa_contagens enable row level security;
alter table public.caixa_ocorrencias enable row level security;
alter table public.caixa_mov enable row level security;
alter table public.pc_mov enable row level security;
alter table public.pc_contagens enable row level security;
drop policy if exists ler on public.caixa_contagens; drop policy if exists ler on public.caixa_ocorrencias; drop policy if exists ler on public.caixa_mov;
drop policy if exists ler on public.pc_mov; drop policy if exists ler on public.pc_contagens;
create policy ler on public.caixa_contagens for select to authenticated using (ve_caixa(local, operadora));
create policy ler on public.caixa_ocorrencias for select to authenticated using (ve_caixa(local, operadora));
create policy ler on public.caixa_mov for select to authenticated using (ve_caixa(local, operadora) or ve_cofre(cofre));
create policy ler on public.pc_mov for select to authenticated using (ve_cofre(cofre));
create policy ler on public.pc_contagens for select to authenticated using (ve_cofre(cofre));
revoke insert, update, delete on public.caixa_contagens, public.caixa_ocorrencias, public.caixa_mov, public.pc_mov, public.pc_contagens from authenticated;
grant select on public.caixa_contagens, public.caixa_ocorrencias, public.caixa_mov, public.pc_mov, public.pc_contagens to authenticated;
grant all on public.caixa_contagens, public.caixa_ocorrencias, public.caixa_mov, public.pc_mov, public.pc_contagens to service_role;

-- depósito: o gerente vê a OS de depósito da loja dele (já previsto no 18) e anexa o comprovante nela
grant execute on function public.os_empresa_de(text), public.ve_caixa(text,uuid), public.ve_cofre(text), public.edita_cofre(text), public.fin_cofre(text), public.hoje_sp(),
  public.total_cedulas(jsonb), public.pc_saldo(text,text),
  public.caixa_contar(text,text,jsonb,text), public.caixa_cancelar_contagem(bigint,text), public.caixa_ocorrencia(text,text,numeric),
  public.caixa_sangria(text,numeric,text), public.caixa_suprimento(text,uuid,numeric,text), public.caixa_resolver(bigint,boolean,text), public.caixa_cancelar_mov(bigint),
  public.pc_transferir(text,text,text,numeric,text), public.pc_despesa(text,numeric,text,text,text,date), public.pc_ajuste(text,text,text,numeric,text),
  public.pc_cancelar(bigint,text), public.pc_volpe(bigint,text,boolean), public.pc_contar(text,text,jsonb,text), public.pc_depositar(bigint) to authenticated;

-- ============ fotos dos recibos de despesa ============
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  values ('pc-anexos','pc-anexos', false, 10485760, array['image/jpeg','image/png','image/webp','image/heic','application/pdf'])
  on conflict (id) do nothing;
drop policy if exists pc_anexos_ler on storage.objects;
drop policy if exists pc_anexos_enviar on storage.objects;
create policy pc_anexos_ler on storage.objects for select to authenticated
  using (bucket_id = 'pc-anexos' and public.ve_cofre((storage.foldername(name))[1]));
create policy pc_anexos_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'pc-anexos' and public.edita_cofre((storage.foldername(name))[1]));
