-- 45 · Contas a Receber / Cobrança (substitui o sistema de cobrança do Lucas Sousa)
--   • receber_titulos  → títulos a receber do Volpe (FI_MOVFIN tipo R): todos os boletos (BO) desde 2024 + qualquer título em aberto
--   • receber_clientes → cadastro dos clientes (TB_CADUNICO + VD_COMERCIAL): contato, endereço de cobrança, limite, forma, tabela, bloqueio
--   • receber_parcob   → dados de cobrança do Itaú de cada unidade (FI_PARCOB) para montar o PDF do boleto
--   • receber_contatos → histórico de cobrança feito no sistema (mensagem de WhatsApp copiada, ligação, previsão de pagamento)
-- Módulo próprio "receber". Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo.

insert into public.modulos values ('receber','Contas a receber · Cobrança') on conflict (codigo) do nothing;

create table if not exists public.receber_titulos(
  id int primary key,                         -- PK_ID do FI_MOVFIN
  empresa text not null references public.empresas(codigo),
  loja text not null,                         -- empresa do Volpe (1, 3, 5, 7...)
  cliente int,                                -- FK_CADUNICO
  doc text, nrodoc text, referencia text,
  emissao date, venc_original date, vencimento date, pagamento date,
  valor numeric(14,2) not null default 0,     -- VL_LIQUIDO
  valor_pago numeric(14,2),                   -- VL_PAGAMENTO (com juros/multa quando pago atrasado)
  conta text, parcob text, nosso_numero text, linha text, codbarras text,
  incluido_em timestamp, incluido_por int,    -- quem lançou no Volpe (FK_OWNER) — usado depois no painel de atividades
  sincronizado_em timestamptz not null default now());
create index if not exists receber_titulos_cli on public.receber_titulos(cliente);
create index if not exists receber_titulos_venc on public.receber_titulos(vencimento);
alter table public.receber_titulos enable row level security;
drop policy if exists ler on public.receber_titulos;
create policy ler on public.receber_titulos for select to authenticated using (pode_ver('receber', empresa));
grant select on public.receber_titulos to authenticated; grant all on public.receber_titulos to service_role;

create table if not exists public.receber_clientes(
  id int primary key,                         -- PK_ID do TB_CADUNICO
  nome text, razao text, cnpj text, ie text,
  cidade text, uf text, endereco text, bairro text, cep text,
  fone text, fone_cob text, email text, contato_cob text,
  limite numeric(14,2) not null default 0,
  forma_cod int, forma text, tabela text,
  bloqueado boolean not null default false, motivo_bloqueio text,
  vendedor_ext text, nao_envia_cobranca boolean not null default false,
  sincronizado_em timestamptz not null default now());
alter table public.receber_clientes enable row level security;
drop policy if exists ler on public.receber_clientes;
create policy ler on public.receber_clientes for select to authenticated using (tem_modulo('receber'));
grant select on public.receber_clientes to authenticated; grant all on public.receber_clientes to service_role;

create table if not exists public.receber_parcob(
  codigo text primary key, nome text, cedente text, cnpj text, banco text, digito_banco text,
  agencia text, conta text, digito_conta text, carteira text,
  juros_dia numeric(10,4), multa numeric(10,4), protesto_dias int, local_pagto text, instrucao text,
  sincronizado_em timestamptz not null default now());
alter table public.receber_parcob enable row level security;
drop policy if exists ler on public.receber_parcob;
create policy ler on public.receber_parcob for select to authenticated using (tem_modulo('receber'));
grant select on public.receber_parcob to authenticated; grant all on public.receber_parcob to service_role;

-- histórico de cobrança (gravado pela tela; não vai para o Volpe)
create table if not exists public.receber_contatos(
  id bigint generated always as identity primary key,
  cliente int not null,
  titulos int[] not null default '{}',
  tipo text not null check (tipo in ('whatsapp','ligacao','email','previsao','obs')),
  texto text,
  previsao date,                              -- data prometida pelo cliente
  por uuid not null default auth.uid(),
  em timestamptz not null default now());
create index if not exists receber_contatos_cli on public.receber_contatos(cliente, em desc);
alter table public.receber_contatos enable row level security;
drop policy if exists ler on public.receber_contatos;
create policy ler on public.receber_contatos for select to authenticated using (tem_modulo('receber'));
drop policy if exists gravar on public.receber_contatos;
create policy gravar on public.receber_contatos for insert to authenticated
  with check (ver_como() is null and por = auth.uid() and (eh_admin() or exists(select 1 from permissoes p where p.usuario_id = auth.uid() and p.modulo = 'receber' and p.pode_editar)));
drop policy if exists apagar on public.receber_contatos;
create policy apagar on public.receber_contatos for delete to authenticated using (ver_como() is null and (por = auth.uid() or eh_admin()));
grant select, insert, delete on public.receber_contatos to authenticated; grant all on public.receber_contatos to service_role;

-- botão "Atualizar agora" da página (SQL 44): alvo 'receber'
alter table public.atualizar_pedidos drop constraint if exists atualizar_pedidos_alvo_check;
alter table public.atualizar_pedidos add constraint atualizar_pedidos_alvo_check check (alvo in ('titulos','pagos','vendas','dre','fiscal_apuracao','lab','receber'));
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
                   when 'receber' then array['receber'] end;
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
revoke all on function public.pedir_atualizacao(text[]) from public;
grant execute on function public.pedir_atualizacao(text[]) to authenticated;
