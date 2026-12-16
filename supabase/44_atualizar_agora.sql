-- 44 · Botão "Atualizar agora" nas páginas (Pagamentos do dia, Contas a pagar, Fluxo de caixa, Endividamento, Fechamento, DRE,
--      Apuração de impostos, Atendimento e Cobrança do lab)
-- O site grava um pedido; o servidor de sincronização confere os pedidos a cada volta (≈1 min), busca no Volpe só aquela parte
-- e marca como feito. Pedido igual pendente, rodando ou feito nos últimos 3 minutos é reaproveitado (não pesa no Volpe).
-- Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo.

create table if not exists public.atualizar_pedidos(
  id bigint generated always as identity primary key,
  alvo text not null,
  status text not null default 'pendente' check (status in ('pendente','rodando','feito','erro')),
  pedido_por uuid default auth.uid(),
  pedido_em timestamptz not null default now(),
  iniciado_em timestamptz, terminado_em timestamptz,
  mensagem text);
alter table public.atualizar_pedidos drop constraint if exists atualizar_pedidos_alvo_check;
alter table public.atualizar_pedidos add constraint atualizar_pedidos_alvo_check check (alvo in ('titulos','pagos','vendas','dre','fiscal_apuracao','lab'));
create index if not exists atualizar_pedidos_status on public.atualizar_pedidos(status, alvo);
alter table public.atualizar_pedidos enable row level security;
drop policy if exists ler on public.atualizar_pedidos;
create policy ler on public.atualizar_pedidos for select to authenticated using (true);  -- só alvo/horário/situação
grant select on public.atualizar_pedidos to authenticated; grant all on public.atualizar_pedidos to service_role;

-- quem pode pedir cada atualização: quem tem algum módulo que usa esses dados (nunca no "Ver como")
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
                   when 'fiscal_apuracao' then array['fiscal_apuracao'] end;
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

-- limpeza: pedidos com mais de 30 dias
delete from public.atualizar_pedidos where pedido_em < now() - interval '30 days';
