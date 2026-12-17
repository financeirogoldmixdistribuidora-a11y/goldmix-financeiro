-- 50 · Atividades do financeiro: o quanto a equipe lança e baixa, mês a mês (para o financeiro e os diretores)
--   • atividades_volpe    → contagem mensal por usuário do Volpe (o servidor de sincronização grava):
--       lanc_pagar · lanc_receber · lanc_banco · lanc_pdv (importação do PDV) · transf (transferências)
--       baixa_pagar_d0/d1/d3/dx e baixa_receber_d0/d1/d3/dx (dias úteis entre o pagamento e o registro da baixa)
--       baixa_cancelada (baixas estornadas, por quem cancelou)
--   • atividades_usuarios → nomes dos usuários do Volpe
--   • atividades_equipe   → quem aparece no painel e com qual nome (a administradora ajusta na página)
--   • atividades_sistema() → o que a equipe fez aqui no sistema (OS lançadas no Volpe e no banco, cobranças, comentários)
-- Módulo "atividades". Rodar inteiro no SQL Editor do Supabase. Pode rodar de novo.

insert into public.modulos values ('atividades','Atividades do financeiro') on conflict (codigo) do nothing;

create table if not exists public.atividades_volpe(
  mes date not null, usuario int not null, metrica text not null, empresa text not null default '',
  qtd int not null default 0, valor numeric(16,2) not null default 0,
  sincronizado_em timestamptz not null default now(),
  primary key (mes, usuario, metrica, empresa));
alter table public.atividades_volpe enable row level security;
drop policy if exists ler on public.atividades_volpe;
create policy ler on public.atividades_volpe for select to authenticated using (tem_modulo('atividades'));
grant select on public.atividades_volpe to authenticated; grant all on public.atividades_volpe to service_role;

create table if not exists public.atividades_usuarios(
  id int primary key, login text, nome text, sincronizado_em timestamptz not null default now());
alter table public.atividades_usuarios enable row level security;
drop policy if exists ler on public.atividades_usuarios;
create policy ler on public.atividades_usuarios for select to authenticated using (tem_modulo('atividades'));
grant select on public.atividades_usuarios to authenticated; grant all on public.atividades_usuarios to service_role;

create table if not exists public.atividades_equipe(
  volpe_id int primary key,
  usuario uuid references public.usuarios(id),   -- login deste sistema da mesma pessoa (junta Volpe + sistema)
  apelido text, ativo boolean not null default true,
  atualizado_em timestamptz not null default now());
alter table public.atividades_equipe enable row level security;
drop policy if exists ler on public.atividades_equipe; drop policy if exists admin on public.atividades_equipe;
create policy ler on public.atividades_equipe for select to authenticated using (tem_modulo('atividades'));
create policy admin on public.atividades_equipe for all to authenticated using (ver_como() is null and eh_admin()) with check (ver_como() is null and eh_admin());
grant select, insert, update, delete on public.atividades_equipe to authenticated; grant all on public.atividades_equipe to service_role;

-- o que foi feito aqui no sistema, por mês e pessoa (horas = tempo médio entre a aprovação/abertura e o lançamento)
create or replace function public.atividades_sistema(p_ini date) returns table(mes date, usuario uuid, metrica text, qtd int, horas numeric)
language plpgsql stable security definer set search_path=public as $$
begin
  if not tem_modulo('atividades') then return; end if;
  return query
  select date_trunc('month', o.volpe_em)::date, o.volpe_por, 'os_volpe'::text, count(*)::int,
         round(avg(extract(epoch from o.volpe_em - coalesce(o.aprovado_em, o.criado_em)) / 3600)::numeric, 1)
    from os o where o.volpe_em >= p_ini and o.volpe_por is not null group by 1, 2
  union all
  select date_trunc('month', o.banco_em)::date, o.banco_por, 'os_banco', count(*)::int,
         round(avg(extract(epoch from o.banco_em - coalesce(o.aprovado_em, o.criado_em)) / 3600)::numeric, 1)
    from os o where o.banco_em >= p_ini and o.banco_por is not null group by 1, 2
  union all
  select date_trunc('month', o.concluido_em)::date, o.concluido_por, 'os_concluida', count(*)::int,
         round(avg(extract(epoch from o.concluido_em - o.criado_em) / 3600)::numeric, 1)
    from os o where o.concluido_em >= p_ini and o.concluido_por is not null group by 1, 2
  union all
  select date_trunc('month', c.em)::date, c.por, 'cobranca', count(*)::int, null::numeric
    from receber_contatos c where c.em >= p_ini group by 1, 2
  union all
  select date_trunc('month', c.executado_em)::date, c.executado_por, 'comentario', count(*)::int,
         round(avg(extract(epoch from c.executado_em - c.criado_em) / 3600)::numeric, 1)
    from comentarios c where c.executado_em >= p_ini and c.executado_por is not null group by 1, 2;
end $$;
revoke execute on function public.atividades_sistema(date) from anon, public;
grant execute on function public.atividades_sistema(date) to authenticated;

-- botão "Atualizar agora" (SQL 44/45): alvo 'atividades'
alter table public.atualizar_pedidos drop constraint if exists atualizar_pedidos_alvo_check;
alter table public.atualizar_pedidos add constraint atualizar_pedidos_alvo_check check (alvo in ('titulos','pagos','vendas','dre','fiscal_apuracao','lab','receber','atividades'));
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
                   when 'receber' then array['receber']
                   when 'atividades' then array['atividades'] end;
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
revoke execute on function public.pedir_atualizacao(text[]) from anon, public;
grant execute on function public.pedir_atualizacao(text[]) to authenticated;
