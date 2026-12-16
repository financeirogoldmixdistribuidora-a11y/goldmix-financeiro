-- 46 · Contas a receber: grupo econômico + lembretes de cobrança por e-mail
--   • receber_clientes.grupo  → "Cadastro principal" do Volpe (grupo econômico, ex.: as 6 Visart → 14950)
--   • receber_email_config    → regras dos lembretes (antes do vencimento, no dia, depois) e se o envio é automático
--   • receber_emails          → fila e histórico: o servidor monta os lembretes do dia, envia pelo e-mail de cobrança e registra
-- Rodar inteiro no SQL Editor do Supabase (depois do 45). Pode rodar de novo.

alter table public.receber_clientes add column if not exists grupo int;

create table if not exists public.receber_email_config(
  id int primary key default 1 check (id = 1),
  automatico boolean not null default false,      -- false = o servidor só prepara; alguém aprova na página ("Enviar")
  dias_antes int[] not null default '{3}',        -- lembrete N dias antes do vencimento
  no_dia boolean not null default true,           -- lembrete no dia do vencimento
  dias_depois int[] not null default '{1,7,15}',  -- cobrança N dias depois do vencimento
  copia text,                                     -- e-mail em cópia oculta (ex.: quem cobra)
  assinatura text not null default 'Equipe de Cobrança Goldmix',
  telefone text,                                  -- WhatsApp da cobrança, aparece no e-mail
  alterado_por uuid, alterado_em timestamptz not null default now());
insert into public.receber_email_config(id) values (1) on conflict (id) do nothing;
alter table public.receber_email_config enable row level security;
drop policy if exists ler on public.receber_email_config;
create policy ler on public.receber_email_config for select to authenticated using (tem_modulo('receber'));
drop policy if exists gravar on public.receber_email_config;
create policy gravar on public.receber_email_config for update to authenticated
  using (ver_como() is null and (eh_admin() or exists(select 1 from permissoes p where p.usuario_id = auth.uid() and p.modulo = 'receber' and p.pode_editar)))
  with check (ver_como() is null);
grant select, update on public.receber_email_config to authenticated; grant all on public.receber_email_config to service_role;

create table if not exists public.receber_emails(
  id bigint generated always as identity primary key,
  cliente int not null,
  titulos int[] not null,
  tipo text not null check (tipo in ('antes','no_dia','depois','manual')),
  dias int,                                       -- quantos dias antes/depois (para não repetir o mesmo lembrete)
  para text not null, assunto text not null, corpo text not null,
  status text not null default 'aguardando' check (status in ('aguardando','enviar','enviado','erro','cancelado')),
  -- aguardando = preparado, esperando aprovação · enviar = aprovado (ou automático), o servidor envia na próxima volta
  criado_em timestamptz not null default now(), criado_por uuid,
  aprovado_por uuid, enviado_em timestamptz, erro text);
create index if not exists receber_emails_status on public.receber_emails(status);
create unique index if not exists receber_emails_unico on public.receber_emails(cliente, tipo, dias, titulos) where tipo <> 'manual';
alter table public.receber_emails enable row level security;
drop policy if exists ler on public.receber_emails;
create policy ler on public.receber_emails for select to authenticated using (tem_modulo('receber'));
grant select on public.receber_emails to authenticated; grant all on public.receber_emails to service_role;

-- aprovar / cancelar / pedir envio manual (só quem lança no módulo)
create or replace function public.receber_email_acao(p_ids bigint[], p_acao text) returns int
language plpgsql security definer set search_path=public as $$
declare n int;
begin
  if ver_como() is not null or not (eh_admin() or exists(select 1 from permissoes p where p.usuario_id = auth.uid() and p.modulo = 'receber' and p.pode_editar)) then
    raise exception 'Sem permissão.'; end if;
  if p_acao = 'enviar' then
    update receber_emails set status = 'enviar', aprovado_por = auth.uid() where id = any(p_ids) and status in ('aguardando','erro');
  elsif p_acao = 'cancelar' then
    update receber_emails set status = 'cancelado', aprovado_por = auth.uid() where id = any(p_ids) and status in ('aguardando','erro','enviar');
  else raise exception 'Ação desconhecida'; end if;
  get diagnostics n = row_count; return n;
end $$;
grant execute on function public.receber_email_acao(bigint[], text) to authenticated;

-- e-mail feito na página (botão "Enviar por e-mail" do cliente): já entra aprovado
create or replace function public.receber_email_manual(p_cliente int, p_titulos int[], p_para text, p_assunto text, p_corpo text) returns bigint
language plpgsql security definer set search_path=public as $$
declare i bigint;
begin
  if ver_como() is not null or not (eh_admin() or exists(select 1 from permissoes p where p.usuario_id = auth.uid() and p.modulo = 'receber' and p.pode_editar)) then
    raise exception 'Sem permissão.'; end if;
  if p_para !~ '^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+(\s*[,;]\s*[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+)*$' then raise exception 'E-mail inválido.'; end if;
  insert into receber_emails(cliente, titulos, tipo, para, assunto, corpo, status, criado_por, aprovado_por)
    values (p_cliente, p_titulos, 'manual', p_para, left(p_assunto, 200), left(p_corpo, 20000), 'enviar', auth.uid(), auth.uid()) returning id into i;
  return i;
end $$;
grant execute on function public.receber_email_manual(int, int[], text, text, text) to authenticated;
